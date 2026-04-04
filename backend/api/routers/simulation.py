from datetime import datetime, timezone
import re
import logging

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

logger = logging.getLogger(__name__)

from backend.authentication import current_active_user
from backend.agent import (
    SimulationContext,
    analyze_simulation_context,
)
from backend.database import get_db
from backend.engine import (
    AuxiliaryVariable as engine_auxiliary_variable,
    Flow as engine_flow,
    State as engine_state,
    Stock as engine_stock,
    display_value,
)

from models.auxiliary_variable import AuxiliaryVariable as auxiliary_variable_model
from models.crud.simulation import (
    create_optimization,
    create_optimization_parameter,
    create_simulation,
)
from models.flow import Flow as flow_model
from models.crud.operations_parsing.operations import build_operation
from models.state import State as state_model
from models.user import User

from schemas.simulation import (
    OptimizationCreate,
    OptimizationExecutionRequest,
    OptimizationExecutionResponse,
    OptimizationRead,
    SimulationCreate,
    SimulationExecutionRequest,
    SimulationExecutionResponse,
    SimulationRead,
)
from models.simulation import Simulation as simulation_model, Optimization as optimization_model

router = APIRouter(prefix="/simulation", tags=["simulation"])


def _wrap_named_operation(raw_operation, formula: str, operands: list):
    """
    Wrap an operation callable to accept operands by name instead of position.

    Extracts variable names from formula and maps them to operand objects.
    The returned callable passes values to raw_operation as named kwargs.
    """
    var_names = list(dict.fromkeys(re.findall(r'\b[a-zA-Z_][a-zA-Z0-9_]*\b', formula)))
    name_map = {obj.name: obj for obj in operands}
    logger.info(f"Wrapping operation: formula='{formula}'")
    logger.info(f"  Variables needed: {var_names}")
    logger.info(f"  Operands available: {list(name_map.keys())}")
    missing = set(var_names) - set(name_map.keys())
    if missing:
        logger.warning(f"  ⚠️  Missing operands: {missing}")

    def operation_with_names(*args, **kwargs):
        # Engine calls with positional args, but we use named kwargs
        # Extract values by operand name from the name_map
        kwargs_for_call = {
            name: name_map[name].value if hasattr(name_map[name], 'value') else name_map[name]
            for name in var_names if name in name_map
        }
        logger.debug(f"Calling operation with kwargs keys: {list(kwargs_for_call.keys())}")
        try:
            result = raw_operation(**kwargs_for_call)
            logger.debug(f"Operation result: {result}")
            return result
        except Exception as e:
            logger.error(f"Operation call failed: {e}", exc_info=True)
            raise

    return operation_with_names


async def _load_state_graph(db_session: AsyncSession, state_id: int, user_id: int):
    # Load the full state graph required to build the simulation.
    result = await db_session.execute(
        select(state_model)
        .where(state_model.id == state_id, state_model.user_id == user_id)
        .options(
            selectinload(state_model.auxiliary_variables).selectinload(
                auxiliary_variable_model.output_operand_links
            ),
            selectinload(state_model.stocks),
            selectinload(state_model.flows).selectinload(flow_model.operands),
        )
    )
    return result.scalar_one_or_none()


async def _build_state_from_db(db_session: AsyncSession, state_id: int, user_id: int):
    db_state_object = await _load_state_graph(db_session, state_id, user_id=user_id)
    if not db_state_object:
        raise HTTPException(status_code=404, detail="State not found")

    try:
        # Phase 1: build stock runtime objects (base nodes).
        simulation_stocks_by_id: dict[int, engine_stock] = {
            db_stock.id: engine_stock(
                name=db_stock.name,
                value=db_stock.initial_value,
                flows=[],
            )
            for db_stock in db_state_object.stocks
        }

        # Phase 2: build auxiliary variables (leafs first, formulas when dependencies are ready).
        simulation_variables_by_id: dict[int, engine_auxiliary_variable] = {}
        db_auxiliary_variables_by_id = {
            db_auxiliary_variable.id: db_auxiliary_variable
            for db_auxiliary_variable in db_state_object.auxiliary_variables
        }

        pending_auxiliary_variable_ids = set(db_auxiliary_variables_by_id.keys())
        while pending_auxiliary_variable_ids:
            built_in_this_pass = False

            for auxiliary_variable_id in list(pending_auxiliary_variable_ids):
                db_auxiliary_variable = db_auxiliary_variables_by_id[auxiliary_variable_id]

                # Leaf auxiliary variable: a direct value with no operation.
                if db_auxiliary_variable.operation is None:
                    simulation_variables_by_id[auxiliary_variable_id] = engine_auxiliary_variable(
                        name=db_auxiliary_variable.name,
                        operands=[db_auxiliary_variable.value],
                        operation=None,
                    )
                    pending_auxiliary_variable_ids.remove(auxiliary_variable_id)
                    built_in_this_pass = True
                    continue

                ordered_operand_links = sorted(
                    db_auxiliary_variable.output_operand_links,
                    key=lambda item: item.position,
                )
                if not ordered_operand_links:
                    raise ValueError(
                        f"Auxiliary variable {db_auxiliary_variable.id} has operation "
                        "but no operand links"
                    )

                simulation_auxiliary_operands = []
                dependencies_resolved = True
                for operand_link in ordered_operand_links:
                    if operand_link.operand_auxiliary_variable_id is not None:
                        operand_auxiliary_variable = simulation_variables_by_id.get(
                            operand_link.operand_auxiliary_variable_id
                        )
                        if operand_auxiliary_variable is None:
                            dependencies_resolved = False
                            break
                        simulation_auxiliary_operands.append(operand_auxiliary_variable)
                    elif operand_link.operand_stock_id is not None:
                        operand_stock = simulation_stocks_by_id.get(operand_link.operand_stock_id)
                        if operand_stock is None:
                            raise ValueError(
                                f"Auxiliary variable operand stock {operand_link.operand_stock_id} "
                                "not found in state stocks"
                            )
                        simulation_auxiliary_operands.append(operand_stock)

                if not dependencies_resolved:
                    continue

                operation_callable = build_operation(db_auxiliary_variable.operation)
                logger.debug(f"Building auxiliary variable '{db_auxiliary_variable.name}' with operation: {db_auxiliary_variable.operation}")
                wrapped_operation = _wrap_named_operation(operation_callable, db_auxiliary_variable.operation, simulation_auxiliary_operands)
                simulation_variables_by_id[auxiliary_variable_id] = engine_auxiliary_variable(
                    name=db_auxiliary_variable.name,
                    operands=simulation_auxiliary_operands,
                    operation=wrapped_operation,
                )
                pending_auxiliary_variable_ids.remove(auxiliary_variable_id)
                built_in_this_pass = True

            if not built_in_this_pass:
                unresolved_ids = ", ".join(str(item) for item in sorted(pending_auxiliary_variable_ids))
                raise ValueError(
                    "Unable to resolve auxiliary variable dependencies. "
                    f"Potential cycle or missing operand links for: {unresolved_ids}"
                )

        # Phase 3: build flows using already-built stocks and auxiliary variables.
        for db_flow in db_state_object.flows:
            logger.debug(f"Building flow '{db_flow.name}' with operation: {db_flow.operation}")
            operation_callable = build_operation(db_flow.operation)
            ordered_flow_operands = sorted(db_flow.operands, key=lambda item: item.position)

            simulation_operands = []
            for operand in ordered_flow_operands:
                if operand.operand_auxiliary_variable_id is not None:
                    simulation_operands.append(
                        simulation_variables_by_id[operand.operand_auxiliary_variable_id]
                    )
                elif operand.operand_stock_id is not None:
                    simulation_operands.append(simulation_stocks_by_id[operand.operand_stock_id])

            logger.debug(f"Flow '{db_flow.name}' has {len(simulation_operands)} operands: {[op.name for op in simulation_operands]}")
            wrapped_operation = _wrap_named_operation(operation_callable, db_flow.operation, simulation_operands)
            simulation_flow = engine_flow(
                name=db_flow.name,
                operation=wrapped_operation,
                operands=simulation_operands,
            )
            simulation_stocks_by_id[db_flow.stock_id].flows.append(simulation_flow)

        # Phase 4: assemble the runtime state object consumed by simulate/optimize endpoints.
        simulation_state = engine_state(
            stocks=list(simulation_stocks_by_id.values()),
            auxiliary_variables=list(simulation_variables_by_id.values()),
        )

        return simulation_state, simulation_stocks_by_id, simulation_variables_by_id
    except Exception as exc:
        logger.error(f"Failed to build state from db: {exc}", exc_info=True)
        raise HTTPException(status_code=400, detail=f"Unable to build state model from db: {exc}") from exc


def _get_simulation_target_stock(
    simulation_stocks_by_id: dict[int, engine_stock],
    target_stock_id: int | None,
):
    if target_stock_id is None:
        raise HTTPException(status_code=400, detail="target_stock_id is required")

    target_stock = simulation_stocks_by_id.get(target_stock_id)
    if not target_stock:
        raise HTTPException(status_code=404, detail="Target stock not found in the state")
    return target_stock


def _get_simulation_parameters(
    simulation_variables_by_id: dict[int, engine_auxiliary_variable],
    parameter_ids: list[int],
):
    parameter_variables = []
    for parameter_id in parameter_ids:
        simulation_variable = simulation_variables_by_id.get(parameter_id)
        
        if not simulation_variable:
            raise HTTPException(status_code=404, detail=f"Auxiliary variable {parameter_id} not found in this state")
        
        parameter_variables.append(simulation_variable)
    
    return parameter_variables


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
    logger.info(f"Simulate endpoint called: state_id={request.state_id}, steps={request.steps}, dt={request.dt}")
    schema = SimulationCreate(
        state_id=request.state_id,
        steps=request.steps,
        dt=request.dt,
    )
    db_simulation = await create_simulation(db_session, schema, user_id=current_user.id)
    logger.info(f"Created simulation record: id={db_simulation.id}")

    try:
        logger.info("Building state from database...")
        simulation_state, simulation_stocks_by_id, simulation_variables_by_id = (
            await _build_state_from_db(db_session, request.state_id, user_id=current_user.id)
        )
        logger.info(f"State built successfully. Stocks: {len(simulation_stocks_by_id)}, Variables: {len(simulation_variables_by_id)}")

        logger.info(f"Running simulation for {request.steps} steps with dt={request.dt}")
        history = simulation_state.simulate(steps=request.steps, dt=request.dt, attach_graph=request.attach_graph)
        logger.info(f"Simulation completed successfully")

        target_stock = _get_simulation_target_stock(
            simulation_stocks_by_id,
            request.target_stock_id,
        )
        if request.attach_graph:
            target_stock.value.backprop()

        simulation_response = SimulationExecutionResponse(
            state_id=request.state_id,
            target_stock_id=next(
                stock_id for stock_id, stock in simulation_stocks_by_id.items() if stock is target_stock
            ),
            target_stock_name=target_stock.name,
            target_value=display_value(target_stock.value.value),
            final_stocks={
                stock.name: display_value(stock.value.value)
                for stock in simulation_stocks_by_id.values()
            },
            history=history,
            gradients={
                variable.name: display_value(variable.gradient)
                for variable in simulation_variables_by_id.values()
            } if request.attach_graph else {},
        )

        if request.with_agent:
            context = SimulationContext(
                source="simulate",
                stocks={
                    stock.name: display_value(stock.value.value)
                    for stock in simulation_stocks_by_id.values()
                    if isinstance(display_value(stock.value.value), float)
                },
                optimization_history={
                    target_stock.name: [
                        float(item)
                        for item in history.get(target_stock.name, [])
                        if isinstance(item, (int, float))
                    ]
                },
                stock_value=float(display_value(target_stock.value.value)),
            )
            simulation_response.agent_suggestion = analyze_simulation_context(context).model_dump()

        db_simulation.status = "completed"
        db_simulation.results = simulation_response.model_dump()
        db_simulation.finished_at = datetime.now(timezone.utc)
        await db_session.commit()

        return simulation_response
    except HTTPException as exc:
        logger.error(f"HTTP exception during simulation: {exc.detail}")
        db_simulation.status = "failed"
        db_simulation.results = {"error": str(exc.detail)}
        db_simulation.finished_at = datetime.now(timezone.utc)
        await db_session.commit()
        raise
    except Exception as exc:
        logger.error(f"Unexpected error during simulation: {exc}", exc_info=True)
        db_simulation.status = "failed"
        db_simulation.results = {"error": str(exc)}
        db_simulation.finished_at = datetime.now(timezone.utc)
        await db_session.commit()
        raise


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
        simulation_id=None,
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
    "",
    response_model=list[SimulationRead],
    summary="get_simulations",
    operation_id="get_simulations",
)
async def get_simulations(
    state_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    result = await db_session.execute(
        select(simulation_model)
        .join(state_model)
        .where(
            simulation_model.state_id == state_id,
            state_model.user_id == current_user.id,
        )
        .order_by(simulation_model.created_at.desc())
        .limit(10)
    )
    return result.scalars().all()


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
    result = await db_session.execute(
        select(optimization_model)
        .join(state_model)
        .where(
            optimization_model.state_id == state_id,
            state_model.user_id == current_user.id,
        )
        .order_by(optimization_model.created_at.desc())
        .limit(10)
    )
    return result.scalars().all()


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
    # Load simulation with state relationship
    result = await db_session.execute(
        select(simulation_model)
        .join(state_model)
        .where(
            simulation_model.id == simulation_id,
            state_model.user_id == current_user.id,
        )
    )
    simulation = result.scalar_one_or_none()

    if not simulation:
        raise HTTPException(status_code=404, detail="Simulation not found or unauthorized")

    await db_session.delete(simulation)
    await db_session.commit()

    return {"status": "deleted"}