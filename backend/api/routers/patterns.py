import re
import logging

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from services.authentication.authentication import current_active_user
from services.agent.agent import SimulationContext, analyze_simulation_context
from backend.database import get_db
from backend.engine import Model as EngineModel, Patterns as EnginePatterns, PolynomialLibrary, STLSQ
from models.auxiliary_variable import AuxiliaryVariable as auxiliary_variable_model, AuxiliaryVariableOperand as aux_operand_model
from models.flow import Flow as flow_model
from models.flow import FlowOperand as flow_operand_model
from models.flow import FlowTarget as flow_target_model
from models.state import State as state_model
from models.stock import Stock as stock_model
from models.user import User
from schemas.patterns import PatternsRequest, PatternsResponse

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
    if request.state_id is not None:
        await state_ownership_verification(db_session, request.state_id, user_id=current_user.id)

    try:
        import numpy as np

        df = pd.DataFrame(request.data)
        if df.empty:
            raise HTTPException(status_code=400, detail="data is empty")

        logger.info("patterns: received rows=%d cols=%s state_id=%s apply=%s",
                    len(df), list(df.columns), request.state_id, request.apply_if_pass)

        # Auto-detect and strip the time column (non-numeric, or named time/date/step/index/t).
        _TIME_NAME_HINTS = {"time", "date", "timestamp", "datetime", "step", "index", "t", "period"}
        effective_time_step = request.time_step or 1.0
        time_col: str | None = None
        for col in df.columns:
            is_time_name = col.lower().strip() in _TIME_NAME_HINTS
            is_non_numeric = not pd.api.types.is_numeric_dtype(df[col])
            if is_time_name or is_non_numeric:
                numeric_vals = pd.to_numeric(df[col], errors="coerce").dropna().values
                if len(numeric_vals) > 1:
                    effective_time_step = float(np.median(np.diff(numeric_vals)))
                time_col = col
                break
        if time_col:
            logger.info("patterns: time column detected=%s dt=%.4f", time_col, effective_time_step)
            df = df.drop(columns=[time_col])

        numeric_columns_raw = list(df.select_dtypes(include="number").columns)
        if not numeric_columns_raw:
            raise HTTPException(status_code=400, detail="No numeric columns found after stripping time column")

        # Normalize column names: spaces → underscores, so the engine model and SINDy agree.
        col_rename = {col: col.replace(" ", "_") for col in numeric_columns_raw if " " in col}
        if col_rename:
            df = df.rename(columns=col_rename)
            logger.info("patterns: renamed columns with spaces: %s", col_rename)
        numeric_columns = list(df.select_dtypes(include="number").columns)

        logger.info("patterns: numeric columns=%s", numeric_columns)

        simulation_model = EngineModel()
        for column in numeric_columns:
            simulation_model.stock(column, 0.0)

        patterns_engine = EnginePatterns(simulation_model)

        logger.info(
            "patterns: starting fit_sindy (rows=%s, cols=%s, degree=%s, threshold=%s, r2_pass=%s, apply_if_pass=%s, dt=%s)",
            len(df), len(numeric_columns), request.degree, request.threshold,
            request.r2_pass, request.apply_if_pass, effective_time_step,
        )
        response = patterns_engine.fit_sindy(
            data=df,
            epsilon=request.epsilon or 1e-2,
            feature_library=PolynomialLibrary(degree=request.degree or 3),
            optimizer=STLSQ(threshold=request.threshold or 0.01, max_iter=request.max_iter or 20, normalize_columns=True),
            time_step=effective_time_step,
        )

        score = float(response["score"])
        # apply_if_pass = user explicitly confirmed creation (button click) — always create.
        # below_threshold = informational only, score vs r2_pass, never blocks creation.
        should_apply = bool(request.apply_if_pass)
        equations = request.equations_override or response["equations"]
        below_threshold = score < (request.r2_pass or 0.0)
        created_flows: list[str] = []
        logger.info("patterns: score=%.6f, equations=%s, should_apply=%s, below_threshold=%s", score, list(equations.keys()), should_apply, below_threshold)
        agent_suggestion = None

        applied_state_id: int | None = request.state_id

        if should_apply:
            # ── Create a new state if no state_id was provided ────────────────
            if applied_state_id is None:
                state_name = (request.state_name or "SINDy model").strip()[:120] or "SINDy model"
                new_state = state_model(
                    user_id=current_user.id,
                    name=state_name,
                    description=f"Auto-generated from SINDy pattern discovery (R²={score:.4f})",
                )
                db_session.add(new_state)
                await db_session.flush()
                applied_state_id = int(new_state.id)
                logger.info("patterns: created new state id=%d name='%s'", applied_state_id, state_name)

            # Normalize roles keys to match renamed columns (spaces → underscores).
            raw_roles = request.roles or {}
            roles = {col_rename.get(k, k): v for k, v in raw_roles.items()}
            # Default: all columns treated as stocks when no roles provided.
            stock_cols = {col for col in numeric_columns if roles.get(col, "stock") == "stock"}
            param_cols = {col for col in numeric_columns if roles.get(col) == "parameter"}

            # Normalize first_row keys too.
            raw_first_row = request.data[0] if request.data else {}
            first_row = {col_rename.get(k, k): v for k, v in raw_first_row.items()}

            stocks_result = await db_session.execute(
                select(stock_model).where(stock_model.state_id == applied_state_id)
            )
            stocks_by_name = {stock.name: stock for stock in stocks_result.scalars().all()}

            aux_result = await db_session.execute(
                select(auxiliary_variable_model).where(auxiliary_variable_model.state_id == applied_state_id)
            )
            aux_by_name = {aux.name: aux for aux in aux_result.scalars().all()}

            # 0a) Auto-create DB stocks for 'stock' columns that don't exist yet.
            for col_name in stock_cols:
                if col_name not in stocks_by_name:
                    new_stock = stock_model(
                        state_id=applied_state_id,
                        name=col_name,
                        initial_value=float(first_row.get(col_name) or 0.0),
                    )
                    db_session.add(new_stock)
                    stocks_by_name[col_name] = new_stock
            await db_session.flush()

            # 0b) Auto-create DB aux_vars for 'parameter' columns.
            # If SINDy found an equation for the parameter, store it as a computed operation
            # (aux_var that references stocks); otherwise store as a fixed value.
            param_operands_pending: list[tuple] = []  # (aux_var_db_obj, operand_names_list)
            for col_name in param_cols:
                if col_name not in aux_by_name:
                    expr = equations.get(col_name)
                    operation_expr = None
                    operand_names: list[str] = []
                    if expr:
                        tokens = list(dict.fromkeys(re.findall(r"\b[A-Za-z_][A-Za-z0-9_]*\b", expr)))
                        operand_names = [t for t in tokens if t in stocks_by_name or t in aux_by_name]
                        if operand_names:
                            operation_expr = expr  # keep actual names — simulation.py wraps them at runtime
                    new_aux_param = auxiliary_variable_model(
                        state_id=applied_state_id,
                        name=col_name,
                        value=float(first_row.get(col_name) or 0.0),
                        operation=operation_expr,
                    )
                    db_session.add(new_aux_param)
                    aux_by_name[col_name] = new_aux_param
                    if operand_names:
                        param_operands_pending.append((new_aux_param, operand_names))
            await db_session.flush()

            # Wire operands for computed parameter aux_vars.
            for aux_obj, operand_names in param_operands_pending:
                for position, name in enumerate(operand_names):
                    db_session.add(aux_operand_model(
                        auxiliary_variable_id=aux_obj.id,
                        position=position,
                        operand_stock_id=stocks_by_name[name].id if name in stocks_by_name else None,
                        operand_auxiliary_variable_id=aux_by_name[name].id if name in aux_by_name and name not in stocks_by_name else None,
                    ))
            await db_session.flush()

            # 1) Persist SINDy coefficients as auxiliary variables (leaf nodes).
            for aux_name, aux_variable in simulation_model.auxiliary_variables.items():
                if aux_name in aux_by_name:
                    continue
                raw_value = aux_variable.value.value
                scalar_value = float(raw_value.reshape(-1)[0]) if hasattr(raw_value, "reshape") else float(raw_value)
                new_aux = auxiliary_variable_model(
                    state_id=applied_state_id,
                    name=aux_name,
                    value=scalar_value,
                    operation=None,
                )
                db_session.add(new_aux)
                aux_by_name[aux_name] = new_aux
            await db_session.flush()

            # 1b) Validate every named token in every equation is a known stock or aux var.
            # If equations_override references a name that doesn't exist, reject early
            # rather than saving a broken formula to the DB.
            for target, expr in equations.items():
                for token in re.findall(r"\b[A-Za-z_][A-Za-z0-9_]*\b", expr):
                    if token not in stocks_by_name and token not in aux_by_name:
                        raise HTTPException(
                            status_code=400,
                            detail=f"Formula for '{target}' references unknown variable '{token}'. "
                                   "All names in the equation must be existing stocks or parameters.",
                        )

            # 1b) Guarantee every named token in every equation has a DB record.
            # equations_override / second-run mismatch can leave coefficient names
            # unresolved — scan all expressions and create fallback aux vars for any
            # token that is neither a known stock nor an already-created aux var.
            for expr in equations.values():
                for token in re.findall(r"\b[A-Za-z_][A-Za-z0-9_]*\b", expr):
                    if token in stocks_by_name or token in aux_by_name:
                        continue
                    # Try to get the value from the engine model; default to 0.0.
                    coeff_val = 0.0
                    if token in simulation_model.auxiliary_variables:
                        try:
                            raw = simulation_model.auxiliary_variables[token].value.value
                            coeff_val = float(raw.reshape(-1)[0]) if hasattr(raw, "reshape") else float(raw)
                        except Exception:
                            pass
                    fallback = auxiliary_variable_model(
                        state_id=applied_state_id,
                        name=token,
                        value=coeff_val,
                        operation=None,
                    )
                    db_session.add(fallback)
                    aux_by_name[token] = fallback
            await db_session.flush()

            # 2) Persist one flow per stock column (skip parameter columns — no flow for them).
            for target_stock_name, expression in equations.items():
                if target_stock_name not in stock_cols:
                    continue
                target_stock = stocks_by_name.get(target_stock_name)
                if target_stock is None:
                    continue

                tokens = list(dict.fromkeys(re.findall(r"\b[A-Za-z_][A-Za-z0-9_]*\b", expression)))
                operand_names = [token for token in tokens if token in stocks_by_name or token in aux_by_name]

                if not operand_names:
                    continue

                # Store the expression with actual variable names — simulation.py's
                # [WRAP] layer replaces them with positional v{index} at runtime.
                new_flow = flow_model(
                    state_id=applied_state_id,
                    stock_id=target_stock.id,
                    name=f"{target_stock_name}_flow",
                    operation=expression,
                )
                db_session.add(new_flow)
                await db_session.flush()
                db_session.add(flow_target_model(flow_id=new_flow.id, stock_id=target_stock.id))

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
            logger.info("patterns: committed — stocks=%s params=%s flows=%s",
                        list(stock_cols), list(param_cols), created_flows)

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
            agent_suggestion = analyze_simulation_context(context).model_dump()

        return PatternsResponse(
            score=score,
            equations=equations,
            coefficients=response["coefficients"],
            applied=should_apply,
            below_threshold=below_threshold,
            created_flows=created_flows,
            state_id=applied_state_id,
            agent_suggestion=agent_suggestion,
        )
    except HTTPException as http_exc:
        logger.exception("patterns: HTTPException: %s", getattr(http_exc, "detail", http_exc))
        raise
    except Exception as exc:
        await db_session.rollback()
        logger.exception("patterns: unexpected error")
        raise HTTPException(status_code=400, detail=f"Unable to run SINDy: {repr(exc)}") from exc

