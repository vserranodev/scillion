from datetime import datetime, timezone
import asyncio
import re
import logging
import numpy as np

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

logger = logging.getLogger(__name__)

from services.authentication.authentication import current_active_user
from backend.database import Session as db_session_factory
from services.agent.agent import (
    SimulationContext,
    analyze_simulation_context,
)
from backend.database import get_db
from backend.engine import (
    AuxiliaryVariable as engine_auxiliary_variable,
    Element as engine_element,
    Stock as engine_stock,
    display_value,
)

from services.state_builder import build_state_from_db as _build_state_from_db_service
from models.auxiliary_variable import AuxiliaryVariable as auxiliary_variable_model
from models.crud.simulation import (
    create_optimization,
    create_optimization_parameter,
    create_simulation,
    delete_simulation as crud_delete_simulation,
    get_all_operations,
    get_bulk_simulation_group,
    get_simulation,
    get_simulations_by_state,
    get_optimizations_by_state,
    update_simulation as crud_update_simulation,
)
from models.flow import Flow as flow_model
from models.state import State as state_model
from models.user import User

from schemas.simulation import (
    BulkSimulationRequest,
    BulkSimulationResponse,
    CheckpointItem,
    OptimizationCreate,
    OptimizationExecutionRequest,
    OptimizationExecutionResponse,
    OptimizationRead,
    SimulationCreate,
    SimulationExecutionRequest,
    SimulationExecutionResponse,
    SimulationRead,
    SimulationSummary,
    SimulationUpdate,
    ValueConstraints,
)
from models.simulation import BulkSimulation as bulk_simulation_model, Simulation as simulation_model, Optimization as optimization_model

router = APIRouter(prefix="/simulation", tags=["simulation"])


def _serialize_constraints(constraints: dict[str, ValueConstraints] | None) -> dict[str, dict] | None:
    """Convert ValueConstraints objects to plain dicts for the engine's simulate() call."""
    if not constraints:
        return None
    return {name: vc.model_dump(exclude_none=True) for name, vc in constraints.items()}


async def _build_state_from_db(db_session: AsyncSession, state_id: int, user_id: int):
    try:
        return await _build_state_from_db_service(db_session, state_id, user_id)
    except ValueError as exc:
        msg = str(exc)
        if "not found" in msg.lower():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=msg) from exc
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=msg) from exc


def _get_simulation_target_stock(
    simulation_stocks_by_id: dict[int, engine_stock],
    target_stock_id: int | None,
):
    if target_stock_id is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="target_stock_id is required")

    target_stock = simulation_stocks_by_id.get(target_stock_id)
    if not target_stock:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target stock not found in the state")
    return target_stock


def _get_simulation_parameters(
    simulation_variables_by_id: dict[int, engine_auxiliary_variable],
    parameter_ids: list[int],
):
    parameter_variables = []
    for parameter_id in parameter_ids:
        simulation_variable = simulation_variables_by_id.get(parameter_id)
        
        if not simulation_variable:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Auxiliary variable {parameter_id} not found in this state")
        
        parameter_variables.append(simulation_variable)
    
    return parameter_variables


def _scalar_grad(gradient) -> float:
    """Average a gradient array to a finite scalar (handles Monte Carlo realizations)."""
    arr = np.asarray(gradient, dtype=np.float64).ravel()
    finite = arr[np.isfinite(arr)]
    return float(finite.mean()) if finite.size > 0 else 0.0


@router.post(
    "/simulate",
    response_model=SimulationExecutionResponse,
    summary="simulate_state",
    operation_id="simulate_state",
)
async def simulate_endpoint(
    request: SimulationExecutionRequest,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    logger.info(f"Simulate endpoint called: state_id={request.state_id}, steps={request.steps}, dt={request.dt}, save={request.save}")

    db_simulation = None
    if request.save:
        schema = SimulationCreate(
            state_id=request.state_id,
            name=request.name,
            steps=request.steps,
            dt=request.dt,
            time_config=request.time_config,
        )
        db_simulation = await create_simulation(db_session, schema, user_id=current_user.id)
        logger.info(f"Created simulation record: id={db_simulation.id}")

        if request.time_config is not None:
            await db_session.commit()
            from services.operations.simulation import run_simulation
            run_simulation.apply_async(  # type: ignore[attr-defined]
                args=[db_simulation.id],
                eta=request.time_config.start_time,
            )
            logger.info(f"Simulation {db_simulation.id} scheduled at {request.time_config.start_time}")
            return SimulationExecutionResponse(
                state_id=request.state_id,
                stocks={}, history={}, gradients={}, gradient_matrix={},
                scheduled_at=request.time_config.start_time.isoformat(),
            )

    try:
        logger.info("Building state from database...")
        simulation_state, simulation_stocks_by_id, simulation_variables_by_id = (
            await _build_state_from_db(db_session, request.state_id, user_id=current_user.id)
        )
        logger.info(f"State built successfully. Stocks: {len(simulation_stocks_by_id)}, Variables: {len(simulation_variables_by_id)}")

        # Apply one-shot overrides (not persisted to DB)
        if request.stock_overrides:
            for stock_id, override_value in request.stock_overrides.items():
                stock = simulation_stocks_by_id.get(stock_id)
                if stock:
                    existing = np.asarray(stock.initial_value.value)
                    new_val = np.ones_like(existing) * float(override_value) if existing.ndim > 0 and existing.size > 1 else float(override_value)
                    stock.initial_value = engine_element(new_val, label=stock.name)
                    stock.reset()
        if request.param_overrides:
            for param_id, override_value in request.param_overrides.items():
                av = simulation_variables_by_id.get(param_id)
                if av and av.operation is None:
                    existing = np.asarray(av.value.value)
                    new_val = np.ones_like(existing) * float(override_value) if existing.ndim > 0 and existing.size > 1 else float(override_value)
                    av.value = engine_element(new_val, label=av.name)

        logger.info(f"Running simulation for {request.steps} steps with dt={request.dt}")
        try:
            history = simulation_state.simulate(steps=request.steps, dt=request.dt, attach_graph=request.attach_graph, constraints=_serialize_constraints(request.constraints))
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc))
        logger.info(f"Simulation completed successfully")

        # One extra step with the graph attached — cheap way to get last-step gradients
        # without keeping the full N-step computational graph in memory.
        simulation_state.step(dt=request.dt, attach_graph=True)
        gradient_matrix: dict = {}
        all_vars = list(simulation_variables_by_id.values())
        all_stocks = list(simulation_stocks_by_id.values())

        def gradients() -> dict:
            return {
                **{var.name: _scalar_grad(var.gradient) for var in all_vars},
                **{s.name: _scalar_grad(s.value.gradient) for s in all_stocks},
            }

        # Backprop from each stock target
        for stock in all_stocks:
            stock.value.backprop()
            gradient_matrix[stock.name] = gradients()
        # Backprop from each derived parameter target (captures param→param and stock→param edges)
        for var in all_vars:
            if var.operation is not None and var.name not in gradient_matrix:
                try:
                    var.value.backprop()
                    gradient_matrix[var.name] = gradients()
                except Exception:
                    pass

        simulation_response = SimulationExecutionResponse(
            state_id=request.state_id,
            stocks={
                stock.name: display_value(stock.value.value)
                for stock in simulation_stocks_by_id.values()
            },
            parameters={
                var.name: display_value(var.value.value)
                for var in simulation_variables_by_id.values()
                if "_operand_" not in var.name
            },
            history=history,
            gradients={
                variable.name: display_value(variable.gradient)
                for variable in simulation_variables_by_id.values()
            } if request.attach_graph else {},
            gradient_matrix=gradient_matrix,
            constraints=request.constraints,
            labels=simulation_state.labels,
        )

        if request.with_agent:
            context = SimulationContext(
                source="simulate",
                stocks={
                    stock.name: display_value(stock.value.value)
                    for stock in simulation_stocks_by_id.values()
                    if isinstance(display_value(stock.value.value), float)
                },
                optimization_history={},
                stock_value=0.0,
            )
            simulation_response.agent_suggestion = analyze_simulation_context(context).model_dump()

        if db_simulation is not None:
            db_simulation.status = "completed"
            results_dict = simulation_response.model_dump()
            db_simulation.results = results_dict
            db_simulation.finished_at = datetime.now(timezone.utc)
            await db_session.commit()

        return simulation_response
    except HTTPException as exc:
        logger.error(f"HTTP exception during simulation: {exc.detail}")
        if db_simulation is not None:
            db_simulation.status = "failed"
            db_simulation.results = {"error": str(exc.detail)}
            db_simulation.finished_at = datetime.now(timezone.utc)
            await db_session.commit()
        raise
    except Exception as exc:
        logger.error(f"Unexpected error during simulation: {exc}", exc_info=True)
        if db_simulation is not None:
            db_simulation.status = "failed"
            db_simulation.results = {"error": str(exc)}
            db_simulation.finished_at = datetime.now(timezone.utc)
            await db_session.commit()
        raise


@router.post(
    "/simulate-bulk",
    response_model=BulkSimulationResponse,
    summary="simulate_bulk",
    operation_id="simulate_bulk",
)
async def simulate_bulk_endpoint(
    request: BulkSimulationRequest,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    """Run up to 5 models in parallel, persist each as a Simulation row grouped under a BulkSimulation record."""

    # Commit the group header first — parallel workers use separate sessions and
    # need the FK row to be visible before they can reference it.
    bulk_record = bulk_simulation_model(steps=request.steps, dt=request.dt)
    db_session.add(bulk_record)
    await db_session.commit()
    await db_session.refresh(bulk_record)
    bulk_id: int = int(bulk_record.id)

    async def _execute_simulation(state_id: int) -> tuple[int, str, SimulationExecutionResponse | None, str | None]:
        async with db_session_factory() as session:
            state_obj = await session.get(state_model, state_id)
            if not state_obj or state_obj.user_id != current_user.id:
                return state_id, f"State {state_id}", None, "State not found or unauthorized"
            name: str = str(state_obj.name) if state_obj.name else f"State {state_id}"
            state_constraints = (request.constraints or {}).get(state_id)
            try:
                simulation_state, stocks_by_id, _ = await _build_state_from_db(
                    session, state_id, user_id=current_user.id
                )
                history = simulation_state.simulate(
                    steps=request.steps,
                    dt=request.dt,
                    constraints=_serialize_constraints(state_constraints),
                )
                result = SimulationExecutionResponse(
                    state_id=state_id,
                    stocks={s.name: display_value(s.value.value) for s in stocks_by_id.values()},
                    history=history,
                    gradients={},
                    gradient_matrix={},
                    constraints=state_constraints,
                )
                # Persist individual simulation linked to the bulk group.
                sim_row = simulation_model(
                    state_id=state_id,
                    bulk_simulation_id=bulk_id,
                    steps=request.steps,
                    dt=request.dt,
                    status="completed",
                    results=result.model_dump(),
                    finished_at=datetime.now(timezone.utc),
                )
                session.add(sim_row)
                await session.commit()
                return state_id, name, result, None
            except HTTPException as exc:
                return state_id, name, None, exc.detail
            except Exception as exc:
                logger.error(f"Bulk simulation failed for state {state_id}: {exc}", exc_info=True)
                return state_id, name, None, str(exc)

    outcomes = await asyncio.gather(*[_execute_simulation(sid) for sid in request.state_ids])

    successful_runs: list[SimulationExecutionResponse] = []
    state_names: dict[int, str] = {}
    errors: dict[int, str] = {}
    for state_id, name, result, error in outcomes:
        state_names[state_id] = name
        if result is not None:
            successful_runs.append(result)
        else:
            errors[state_id] = error or "Unknown error"

    return BulkSimulationResponse(
        bulk_simulation_id=bulk_id,
        runs=successful_runs,
        state_names=state_names,
        errors=errors or None,
    )


@router.get(
    "/bulk-group/{bulk_simulation_id}",
    response_model=BulkSimulationResponse,
    summary="get_bulk_simulation_group",
    operation_id="get_bulk_simulation_group",
)
async def get_bulk_simulation_group_endpoint(
    bulk_simulation_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    """Reconstruct a bulk run from persisted simulation rows."""
    sims = await get_bulk_simulation_group(db_session, bulk_simulation_id, user_id=current_user.id)
    if not sims:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bulk simulation group not found")

    state_ids = list({sim.state_id for sim in sims})
    states_result = await db_session.execute(
        select(state_model.id, state_model.name).where(state_model.id.in_(state_ids))
    )
    state_name_map: dict[int, str] = {
        row.id: (row.name or f"State {row.id}") for row in states_result.mappings()
    }

    runs: list[SimulationExecutionResponse] = []
    simulation_ids: list[int] = []
    state_names: dict[int, str] = {}
    for sim in sims:
        state_names[sim.state_id] = state_name_map.get(sim.state_id, f"State {sim.state_id}")
        if sim.results:
            runs.append(SimulationExecutionResponse(**sim.results))
            simulation_ids.append(sim.id)

    return BulkSimulationResponse(
        bulk_simulation_id=bulk_simulation_id,
        simulation_ids=simulation_ids,
        runs=runs,
        state_names=state_names,
        errors=None,
    )


@router.post(
    "/optimize",
    response_model=OptimizationExecutionResponse,
    summary="optimize_state",
    operation_id="optimize_state",
)
async def optimize_endpoint(
    request: OptimizationExecutionRequest,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    schema = OptimizationCreate(
        state_id=request.state_id,
        target_stock_id=request.target_stock_id,
        steps=request.steps,
        dt=request.dt,
        mode=request.mode,
        learning_rate=request.learning_rate,
        epochs=request.epochs,
    )
    db_optimization = await create_optimization(
        db_session,
        schema,
        user_id=current_user.id,
    )

    try:
        simulation_state, simulation_stocks_by_id, simulation_variables_by_id = (
            await _build_state_from_db(db_session, request.state_id, user_id=current_user.id)
        )

        target_stock = _get_simulation_target_stock(
            simulation_stocks_by_id,
            request.target_stock_id,
        )
        parameter_variables = _get_simulation_parameters(
            simulation_variables_by_id,
            request.parameter_variable_ids,
        )

        for parameter_id in request.parameter_variable_ids:
            await create_optimization_parameter(
                db_session=db_session,
                optimization_id=db_optimization.id,
                optimization_parameter_id=parameter_id,
                user_id=current_user.id,
            )

        epoch_history = simulation_state.optimize(
            steps=request.steps,
            dt=request.dt,
            target_stock=target_stock,
            parameters=parameter_variables,
            mode=request.mode,
            learning_rate=request.learning_rate,
            epochs=request.epochs,
        )

        optimized_parameters = {
            variable.name: display_value(variable.value.value)
            for variable in parameter_variables
        }
        optimization_response = OptimizationExecutionResponse(
            state_id=request.state_id,
            target_stock_id=request.target_stock_id,
            target_stock_name=target_stock.name,
            target_value=display_value(target_stock.value.value),
            optimized_parameters=optimized_parameters,
            epoch_history=epoch_history,
        )

        if request.with_agent:
            context = SimulationContext(
                source="optimize",
                stocks={
                    stock.name: display_value(stock.value.value)
                    for stock in simulation_stocks_by_id.values()
                    if isinstance(display_value(stock.value.value), float)
                },
                optimization_history={
                    key: [float(item) for item in values]
                    for key, values in epoch_history.items()
                    if isinstance(values, list)
                    and all(isinstance(item, (int, float)) for item in values)
                },
                stock_value=float(display_value(target_stock.value.value)),
            )
            optimization_response.agent_suggestion = analyze_simulation_context(context).model_dump()

        db_optimization.status = "completed"
        db_optimization.optimized_values = optimization_response.model_dump()
        db_optimization.finished_at = datetime.now(timezone.utc)
        await db_session.commit()

        return optimization_response
    except HTTPException as exc:
        db_optimization.status = "failed"
        db_optimization.optimized_values = {"error": str(exc.detail)}
        db_optimization.finished_at = datetime.now(timezone.utc)
        await db_session.commit()
        raise
    except Exception as exc:
        db_optimization.status = "failed"
        db_optimization.optimized_values = {"error": str(exc)}
        db_optimization.finished_at = datetime.now(timezone.utc)
        await db_session.commit()
        raise


@router.get(
    "/operations",
    response_model=list[SimulationSummary],
    summary="get_operations",
    operation_id="get_operations",
)
async def get_operations_endpoint(
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    """Return all scheduled operations (simulations with time_config) across all states for the current user."""
    return await get_all_operations(db_session, user_id=current_user.id)


@router.get(
    "/operations/{operation_id}",
    response_model=SimulationRead,
    summary="get_operation",
    operation_id="get_operation",
)
async def get_operation_endpoint(
    operation_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    """Return a single scheduled operation (simulation with time_config) by ID."""
    sim = await get_simulation(db_session, operation_id, user_id=current_user.id)
    if not sim or not sim.time_config:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Operation not found")
    return sim


@router.get(
    "/checkpoints",
    response_model=list[CheckpointItem],
    summary="get_checkpoints",
    operation_id="get_checkpoints",
)
async def get_checkpoints_endpoint(
    limit: int = 30,
    offset: int = 0,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    """Return simulations across all states as a unified checkpoint timeline, paginated."""
    from models.crud.simulation import get_all_checkpoints
    rows = await get_all_checkpoints(db_session, user_id=current_user.id, limit=limit, offset=offset)
    def _kind(row) -> str:
        if row.get("notification_data") is not None:
            return "notification"
        return "operation" if row["time_config"] else "simulation"
    return [{**dict(row), "kind": _kind(row)} for row in rows]


@router.get(
    "",
    response_model=list[SimulationSummary],
    summary="get_simulations",
    operation_id="get_simulations",
)
async def get_simulations(
    state_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    return await get_simulations_by_state(db_session, state_id, user_id=current_user.id)


@router.get(
    "/optimization",
    response_model=list[OptimizationRead],
    summary="get_optimizations",
    operation_id="get_optimizations",
)
async def get_optimizations(
    state_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    return await get_optimizations_by_state(db_session, state_id, user_id=current_user.id)


@router.get(
    "/{simulation_id}",
    response_model=SimulationRead,
    summary="get_simulation",
    operation_id="get_simulation",
)
async def get_simulation_endpoint(
    simulation_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    sim = await get_simulation(db_session, simulation_id, user_id=current_user.id)
    if not sim:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Simulation not found")
    return sim


@router.patch(
    "/{simulation_id}",
    response_model=SimulationRead,
    summary="update_simulation",
    operation_id="update_simulation",
)
async def update_simulation_endpoint(
    simulation_id: int,
    update: SimulationUpdate,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    sim = await crud_update_simulation(db_session, simulation_id, update, user_id=current_user.id)
    if not sim:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Simulation not found")
    await db_session.commit()
    return sim


@router.delete(
    "/{simulation_id}",
    summary="delete_simulation",
    operation_id="delete_simulation",
)
async def delete_simulation(
    simulation_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    deleted = await crud_delete_simulation(db_session, simulation_id, user_id=current_user.id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Simulation not found or unauthorized")
    await db_session.commit()
    return {"status": "deleted"}


@router.post(
    "/{simulation_id}/cancel",
    response_model=SimulationRead,
    summary="cancel_simulation",
    operation_id="cancel_simulation",
)
async def cancel_simulation(
    simulation_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    sim = await get_simulation(db_session, simulation_id, user_id=current_user.id)
    if not sim:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Simulation not found")
    if sim.status not in ("pending", "running"):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Cannot cancel simulation with status '{sim.status}'")
    sim.status = "cancelled"
    sim.finished_at = datetime.now(timezone.utc)
    await db_session.commit()
    await db_session.refresh(sim)
    return sim