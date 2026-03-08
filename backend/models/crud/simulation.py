from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi import HTTPException

from backend.models.auxiliary_variable import AuxiliaryVariable
from backend.models.state import State
from backend.models.stock import Stock
from backend.models.simulation import Optimization, OptimizationParameter, Simulation
from backend.schemas.simulation import OptimizationCreate, SimulationCreate

async def create_simulation(
    db_session: AsyncSession,
    simulation_schema: SimulationCreate,
    user_id: int,
):
    state_result = await db_session.execute(
        select(State).where(State.id == simulation_schema.state_id, State.user_id == user_id)
    )
    db_state = state_result.scalar_one_or_none()
    if not db_state:
        raise HTTPException(status_code=404, detail="State not found")

    simulation_data = simulation_schema.model_dump(
        include={"state_id", "steps", "dt"},
    )
    db_object = Simulation(**simulation_data)
    db_session.add(db_object)
    await db_session.flush()
    await db_session.refresh(db_object)
    return db_object

async def create_optimization(
    db_session: AsyncSession,
    optimization_schema: OptimizationCreate,
    user_id: int,
    simulation_id: int | None = None,
):
    state_result = await db_session.execute(
        select(State).where(State.id == optimization_schema.state_id, State.user_id == user_id)
    )
    db_state = state_result.scalar_one_or_none()
    if not db_state:
        raise HTTPException(status_code=404, detail="State not found")

    stock_result = await db_session.execute(
        select(Stock).where(
            Stock.id == optimization_schema.target_stock_id,
            Stock.state_id == optimization_schema.state_id,
        )
    )
    db_target_stock = stock_result.scalar_one_or_none()
    if not db_target_stock:
        raise HTTPException(status_code=404, detail="Target stock not found")

    if simulation_id is not None:
        simulation_result = await db_session.execute(
            select(Simulation)
            .join(State, Simulation.state_id == State.id)
            .where(
                Simulation.id == simulation_id,
                Simulation.state_id == optimization_schema.state_id,
                State.user_id == user_id,
            )
        )
        db_simulation = simulation_result.scalar_one_or_none()
        if not db_simulation:
            raise HTTPException(status_code=404, detail="Simulation not found")

    optimization_data = optimization_schema.model_dump(
        include={
            "state_id",
            "target_stock_id",
            "dt",
            "steps",
            "mode",
            "learning_rate",
            "epochs",
        },
    )
    optimization_data["simulation_id"] = simulation_id

    db_object = Optimization(**optimization_data)
    db_session.add(db_object)
    await db_session.flush()
    await db_session.refresh(db_object)
    return db_object


async def create_optimization_parameter(
    db_session: AsyncSession,
    optimization_id: int,
    optimization_parameter_id: int,
    user_id: int,
):
    optimization_result = await db_session.execute(
        select(Optimization)
        .join(State, Optimization.state_id == State.id)
        .where(Optimization.id == optimization_id, State.user_id == user_id)
    )
    db_optimization = optimization_result.scalar_one_or_none()
    if not db_optimization:
        raise HTTPException(status_code=404, detail="Optimization not found")

    parameter_result = await db_session.execute(
        select(AuxiliaryVariable).where(
            AuxiliaryVariable.id == optimization_parameter_id,
            AuxiliaryVariable.state_id == db_optimization.state_id,
        )
    )
    db_parameter = parameter_result.scalar_one_or_none()
    if not db_parameter:
        raise HTTPException(status_code=404, detail="Optimization parameter variable not found")

    db_object = OptimizationParameter(
        optimization_id=optimization_id,
        optimization_parameter_id=optimization_parameter_id,
    )
    db_session.add(db_object)
    await db_session.flush()
    await db_session.refresh(db_object)
    return db_object


async def get_simulation(db_session: AsyncSession, simulation_id: int, user_id: int):
    result = await db_session.execute(
        select(Simulation)
        .join(State, Simulation.state_id == State.id)
        .where(Simulation.id == simulation_id, State.user_id == user_id)
    )
    return result.scalar_one_or_none()

async def get_optimization(db_session: AsyncSession, optimization_id: int, user_id: int):
    result = await db_session.execute(
        select(Optimization)
        .join(State, Optimization.state_id == State.id)
        .where(Optimization.id == optimization_id, State.user_id == user_id)
    )
    return result.scalar_one_or_none()

async def get_simulations_by_state(db_session: AsyncSession, state_id: int, user_id: int):
    result = await db_session.execute(
        select(Simulation)
        .join(State, Simulation.state_id == State.id)
        .where(Simulation.state_id == state_id, State.user_id == user_id)
    )
    return result.scalars().all()


async def get_optimizations_by_state(db_session: AsyncSession, state_id: int, user_id: int):
    result = await db_session.execute(
        select(Optimization)
        .join(State, Optimization.state_id == State.id)
        .where(Optimization.state_id == state_id, State.user_id == user_id)
    )
    return result.scalars().all()

async def get_optimization_parameters_by_optimization(
    db_session: AsyncSession,
    optimization_id: int,
    user_id: int,
):
    result = await db_session.execute(
        select(OptimizationParameter)
        .join(Optimization, OptimizationParameter.optimization_id == Optimization.id)
        .join(State, Optimization.state_id == State.id)
        .where(OptimizationParameter.optimization_id == optimization_id, State.user_id == user_id)
    )
    return result.scalars().all()


# async def update_simulation_result(
#     db_session: AsyncSession,
#     simulation_id: int,
#     status: str,
#     results: dict | None,
# ):
#     db_object = await get_simulation(db_session, simulation_id)
#     if db_object:
#         db_object.status = status
#         db_object.results = results
#         db_object.finished_at = datetime.now(timezone.utc)
#         await db_session.commit()
#         await db_session.refresh(db_object)
#     return db_object



# async def update_optimization_result(
#     db_session: AsyncSession,
#     optimization_id: int,
#     status: str,
#     optimized_values: dict | None,
# ):
#     db_object = await get_optimization(db_session, optimization_id)
#     if db_object:
#         db_object.status = status
#         db_object.optimized_values = optimized_values
#         db_object.finished_at = datetime.now(timezone.utc)
#         await db_session.commit()
#         await db_session.refresh(db_object)
#     return db_object


async def delete_simulation(db_session: AsyncSession, simulation_id: int, user_id: int):
    db_object = await get_simulation(db_session, simulation_id, user_id=user_id)
    if db_object:
        await db_session.delete(db_object)
        return True
    return False


async def delete_optimization(db_session: AsyncSession, optimization_id: int, user_id: int):
    db_object = await get_optimization(db_session, optimization_id, user_id=user_id)
    if db_object:
        await db_session.delete(db_object)
        return True
    return False


async def delete_optimization_parameter(
    db_session: AsyncSession,
    optimization_parameter_link_id: int,
    user_id: int,
):
    result = await db_session.execute(
        select(OptimizationParameter)
        .join(Optimization, OptimizationParameter.optimization_id == Optimization.id)
        .join(State, Optimization.state_id == State.id)
        .where(OptimizationParameter.id == optimization_parameter_link_id, State.user_id == user_id)
    )
    db_object = result.scalar_one_or_none()
    if db_object:
        await db_session.delete(db_object)
        return True
    return False
