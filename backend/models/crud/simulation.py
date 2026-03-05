from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.models.simulation import Optimization, OptimizationParameter, Simulation
from backend.schemas.simulation import OptimizationCreate, SimulationCreate

async def create_simulation(db_session: AsyncSession, simulation_schema: SimulationCreate):
    simulation_data = simulation_schema.model_dump(
        include={"state_id", "steps", "dt"},
    )
    db_object = Simulation(**simulation_data)
    db_session.add(db_object)
    await db_session.commit()
    await db_session.refresh(db_object)
    return db_object

async def create_optimization(
    db_session: AsyncSession,
    optimization_schema: OptimizationCreate,
    simulation_id: int | None = None,
    persist: bool = True,
):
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
    if persist:
        await db_session.commit()
        await db_session.refresh(db_object)
    else:
        await db_session.flush()
    return db_object


async def create_optimization_parameter(
    db_session: AsyncSession,
    optimization_id: int,
    optimization_parameter_id: int,
    persist: bool = True,
):
    db_object = OptimizationParameter(
        optimization_id=optimization_id,
        optimization_parameter_id=optimization_parameter_id,
    )
    db_session.add(db_object)
    if persist:
        await db_session.commit()
        await db_session.refresh(db_object)
    return db_object


async def get_simulation(db_session: AsyncSession, simulation_id: int):
    result = await db_session.execute(
        select(Simulation).where(Simulation.id == simulation_id)
    )
    return result.scalar_one_or_none()

async def get_optimization(db_session: AsyncSession, optimization_id: int):
    result = await db_session.execute(
        select(Optimization).where(Optimization.id == optimization_id)
    )
    return result.scalar_one_or_none()

async def get_simulations_by_state(db_session: AsyncSession, state_id: int):
    result = await db_session.execute(
        select(Simulation).where(Simulation.state_id == state_id)
    )
    return result.scalars().all()


async def get_optimizations_by_state(db_session: AsyncSession, state_id: int):
    result = await db_session.execute(
        select(Optimization).where(Optimization.state_id == state_id)
    )
    return result.scalars().all()

async def get_optimization_parameters_by_optimization(
    db_session: AsyncSession,
    optimization_id: int,
):
    result = await db_session.execute(
        select(OptimizationParameter).where(
            OptimizationParameter.optimization_id == optimization_id
        )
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


async def delete_simulation(db_session: AsyncSession, simulation_id: int):
    db_object = await get_simulation(db_session, simulation_id)
    if db_object:
        await db_session.delete(db_object)
        await db_session.commit()
        return True
    return False


async def delete_optimization(db_session: AsyncSession, optimization_id: int):
    db_object = await get_optimization(db_session, optimization_id)
    if db_object:
        await db_session.delete(db_object)
        await db_session.commit()
        return True
    return False


async def delete_optimization_parameter(db_session: AsyncSession, optimization_parameter_link_id: int):
    result = await db_session.execute(
        select(OptimizationParameter).where(
            OptimizationParameter.id == optimization_parameter_link_id
        )
    )
    db_object = result.scalar_one_or_none()
    if db_object:
        await db_session.delete(db_object)
        await db_session.commit()
        return True
    return False
