import re
import logging

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.backend.authentication import current_active_user
from backend.backend.agent import SimulationContext, analyze_simulation_context, update_session_context
from backend.backend.database import get_db
from backend.backend.engine import Model as EngineModel, Patterns as EnginePatterns, PolynomialLibrary, STLSQ
from backend.models.auxiliary_variable import AuxiliaryVariable as auxiliary_variable_model
from backend.models.flow import Flow as flow_model
from backend.models.flow import FlowOperand as flow_operand_model
from backend.models.state import State as state_model
from backend.models.stock import Stock as stock_model
from backend.models.user import User
from backend.schemas.patterns import PatternsRequest, PatternsResponse

router = APIRouter(prefix="/patterns", tags=["patterns"])
logger = logging.getLogger(__name__)


async def state_ownership_verification(db_session: AsyncSession, state_id: int, user_id: int) -> None:
    result = await db_session.execute(
        select(state_model.id).where(state_model.id == state_id, state_model.user_id == user_id)
    )
    if result.scalar_one_or_none() is None:
        raise HTTPException(status_code=404, detail="State not found")


@router.post(
    "",
    response_model=PatternsResponse,
    summary="discover_patterns",
    operation_id="discover_patterns",
)
async def patterns(
    request: PatternsRequest,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    await state_ownership_verification(db_session, request.state_id, user_id=current_user.id)

    try:
        df = pd.DataFrame(request.data)
        if df.empty:
            raise HTTPException(status_code=400, detail="data is empty")

        simulation_model = EngineModel()
        numeric_columns = list(df.select_dtypes(include="number").columns)
        for column in numeric_columns:
            simulation_model.stock(column, 0.0)

        patterns_engine = EnginePatterns(simulation_model)

        logger.info("patterns: starting fit_sindy (rows=%s, cols=%s, degree=%s, threshold=%s, r2_pass=%s, apply_if_pass=%s)",
                    len(df), len(df.columns), request.degree, request.threshold, request.r2_pass, request.apply_if_pass)
        response = patterns_engine.fit_sindy(
            data=df,
            epsilon=request.epsilon or 1e-2,
            feature_library=PolynomialLibrary(degree=request.degree or 3),
            optimizer=STLSQ(threshold=request.threshold or 0.01, max_iter=request.max_iter or 20, normalize_columns=True),
            time_step=request.time_step or 1.0,
        )

        score = float(response["score"])
        r2_pass = bool(request.apply_if_pass) and score >= (request.r2_pass or 0.0)
        created_flows: list[str] = []
        equations = request.equations_override or response["equations"]
        logger.info("patterns: score=%.6f, equations=%s, r2_pass=%s", score, list(equations.keys()), r2_pass)
        agent_suggestion = None

        if r2_pass:
            stocks_result = await db_session.execute(
                select(stock_model).where(stock_model.state_id == request.state_id)
            )
            stocks_by_name = {stock.name: stock for stock in stocks_result.scalars().all()}

            aux_result = await db_session.execute(
                select(auxiliary_variable_model).where(auxiliary_variable_model.state_id == request.state_id)
            )
            aux_by_name = {aux.name: aux for aux in aux_result.scalars().all()}

            # 1) Persist coefficients as auxiliary variables (leaf nodes).
            for aux_name, aux_variable in simulation_model.auxiliary_variables.items():
                if aux_name in aux_by_name:
                    continue

                raw_value = aux_variable.value.value
                scalar_value = float(raw_value.reshape(-1)[0]) if hasattr(raw_value, "reshape") else float(raw_value)
                new_aux = auxiliary_variable_model(
                    state_id=request.state_id,
                    name=aux_name,
                    value=scalar_value,
                    operation=None,
                )
                db_session.add(new_aux)
                aux_by_name[aux_name] = new_aux

            # Ensure newly created auxiliary variables have DB ids for operand relations.
            await db_session.flush()

            # 2) Persist discovered/editable flows and their operands.
            for target_stock_name, expression in equations.items():
                target_stock = stocks_by_name.get(target_stock_name)
                if target_stock is None:
                    continue

                tokens = list(dict.fromkeys(re.findall(r"\b[A-Za-z_][A-Za-z0-9_]*\b", expression)))
                operand_names = [token for token in tokens if token in stocks_by_name or token in aux_by_name]

                if not operand_names:
                    continue

                operation_expr = expression
                for index, name in enumerate(operand_names):
                    operation_expr = re.sub(rf"\b{re.escape(name)}\b", f"x{index}", operation_expr)

                new_flow = flow_model(
                    state_id=request.state_id,
                    stock_id=target_stock.id,
                    name=f"{target_stock_name}_flow",
                    operation=operation_expr,
                )
                db_session.add(new_flow)
                await db_session.flush()

                for position, name in enumerate(operand_names):
                    new_operand = flow_operand_model(
                        flow_id=new_flow.id,
                        position=position,
                        operand_stock_id=stocks_by_name[name].id if name in stocks_by_name else None,
                        operand_auxiliary_variable_id=aux_by_name[name].id if name in aux_by_name else None,
                    )
                    db_session.add(new_operand)

                created_flows.append(new_flow.name)

            await db_session.commit()
            logger.info("patterns: committed %s flows", len(created_flows))

        if request.with_agent:
            latest_stocks = {}
            if request.data:
                latest_row = request.data[-1]
                latest_stocks = {
                    key: float(value)
                    for key, value in latest_row.items()
                    if isinstance(value, (int, float))
                }
            context = SimulationContext(
                source="patterns",
                stocks=latest_stocks,
                optimization_history={},
                stock_value=score,
            )
            update_session_context(
                user_id=current_user.id,
                state_id=request.state_id,
                session_id=request.agent_session_id or "default",
                stock_value=score,
                source="patterns",
                stocks=latest_stocks,
            )
            agent_suggestion = analyze_simulation_context(context).model_dump()

        return PatternsResponse(
            score=score,
            equations=equations,
            coefficients=response["coefficients"],
            applied=r2_pass,
            created_flows=created_flows,
            agent_suggestion=agent_suggestion,
        )
    except HTTPException as http_exc:
        logger.exception("patterns: HTTPException: %s", getattr(http_exc, "detail", http_exc))
        raise
    except Exception as exc:
        await db_session.rollback()
        logger.exception("patterns: unexpected error")
        raise HTTPException(status_code=400, detail=f"Unable to run SINDy: {repr(exc)}") from exc

