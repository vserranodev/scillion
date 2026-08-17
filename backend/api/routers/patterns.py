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
from models.parameter import Parameter as parameter_model
from models.state import State as state_model
from models.user import User
from schemas.patterns import PatternsRequest, PatternsResponse

router = APIRouter(prefix="/patterns", tags=["patterns"])
logger = logging.getLogger(__name__)


async def state_ownership_verification(db_session: AsyncSession, state_id: int, user_id: int) -> None:
    result = await db_session.execute(
        select(state_model.id).where(state_model.id == state_id, state_model.user_id == user_id)
    )
    if result.scalar_one_or_none() is None:
        raise HTTPException(status_code=404, detail="Model not found")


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
            simulation_model.stateful(column, 0.0)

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
        created_parameters: list[str] = []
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
            # Default: all columns treated as stateful when no roles provided.
            stateful_cols = {col for col in numeric_columns if roles.get(col, "stateful") == "stateful"}
            stateless_cols = {col for col in numeric_columns if roles.get(col) == "stateless"}

            # Normalize first_row keys too.
            raw_first_row = request.data[0] if request.data else {}
            first_row = {col_rename.get(k, k): v for k, v in raw_first_row.items()}

            existing_result = await db_session.execute(
                select(parameter_model).where(parameter_model.state_id == applied_state_id)
            )
            parameters_by_name = {p.name: p for p in existing_result.scalars().all()}

            # 0a) Create stateful parameters for stateful-role columns.
            for col_name in stateful_cols:
                if col_name not in parameters_by_name:
                    new_stateful = parameter_model(
                        state_id=applied_state_id,
                        name=col_name,
                        kind="stateful",
                        value=float(first_row.get(col_name) or 0.0),
                    )
                    db_session.add(new_stateful)
                    parameters_by_name[col_name] = new_stateful
            await db_session.flush()

            # 0b) Create stateless parameters for explicit "parameter" role columns.
            for col_name in stateless_cols:
                if col_name not in parameters_by_name:
                    operation = equations.get(col_name)
                    new_stateless = parameter_model(
                        state_id=applied_state_id,
                        name=col_name,
                        kind="stateless",
                        value=float(first_row.get(col_name) or 0.0),
                        operation=operation,
                    )
                    db_session.add(new_stateless)
                    parameters_by_name[col_name] = new_stateless
            await db_session.flush()

            # 1) Persist SINDy coefficients as stateless constant parameters.
            for coeff_name, engine_parameter in simulation_model.stateless_parameters.items():
                if coeff_name in parameters_by_name:
                    continue
                raw_value = engine_parameter.value.value
                scalar_value = float(raw_value.reshape(-1)[0]) if hasattr(raw_value, "reshape") else float(raw_value)
                new_coefficient = parameter_model(
                    state_id=applied_state_id,
                    name=coeff_name,
                    kind="stateless",
                    value=scalar_value,
                )
                db_session.add(new_coefficient)
                parameters_by_name[coeff_name] = new_coefficient

            # 1b) Guarantee every named token in every equation has a parameter record.
            for expr in equations.values():
                for token in re.findall(r"\b[A-Za-z_][A-Za-z0-9_]*\b", expr):
                    if token in parameters_by_name:
                        continue
                    coeff_val = 0.0
                    if token in simulation_model.stateless_parameters:
                        try:
                            raw = simulation_model.stateless_parameters[token].value.value
                            coeff_val = float(raw.reshape(-1)[0]) if hasattr(raw, "reshape") else float(raw)
                        except Exception:
                            pass
                    fallback = parameter_model(
                        state_id=applied_state_id,
                        name=token,
                        kind="stateless",
                        value=coeff_val,
                    )
                    db_session.add(fallback)
                    parameters_by_name[token] = fallback
            await db_session.flush()

            # 2) Create one stateless "rate" parameter per stateful-role equation,
            #    then set the stateful parameter's operation to reference it.
            for target_name, expression in equations.items():
                if target_name not in stateful_cols:
                    continue
                target_parameter = parameters_by_name.get(target_name)
                if target_parameter is None:
                    continue

                flow_name = f"{target_name}_flow"
                if flow_name not in parameters_by_name:
                    flow_parameter = parameter_model(
                        state_id=applied_state_id,
                        name=flow_name,
                        kind="stateless",
                        operation=expression,
                    )
                    db_session.add(flow_parameter)
                    parameters_by_name[flow_name] = flow_parameter
                    await db_session.flush()

                target_parameter.operation = flow_name
                created_parameters.append(flow_name)

            await db_session.commit()
            logger.info("patterns: committed — stateful=%s stateless=%s created=%s",
                        list(stateful_cols), list(stateless_cols), created_parameters)

        if request.with_agent:
            latest_values = {}
            if request.data:
                latest_row = request.data[-1]
                latest_values = {
                    key: float(value)
                    for key, value in latest_row.items()
                    if isinstance(value, (int, float))
                }
            context = SimulationContext(
                source="patterns",
                parameters=latest_values,
                optimization_history={},
                target_value=score,
            )
            agent_suggestion = analyze_simulation_context(context).model_dump()

        return PatternsResponse(
            score=score,
            equations=equations,
            coefficients=response["coefficients"],
            applied=should_apply,
            below_threshold=below_threshold,
            created_parameters=created_parameters,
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

