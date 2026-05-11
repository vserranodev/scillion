import logging
import math

import numpy as np

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from backend.engine import Element as _EngineElement, State as _EngineState  # noqa: F401
from api.routers.simulation import _build_state_from_db


def _scalar_grad(gradient) -> float:
    arr = np.asarray(gradient, dtype=np.float64).ravel()
    finite = arr[np.isfinite(arr)]
    return float(finite.mean()) if finite.size > 0 else 0.0

from services.authentication.authentication import current_active_user
from backend.database import get_db
from models.crud.simulation import get_simulation
from models.crud.stock import get_all_stocks_from_state, get_stock, update_stock
from models.crud.auxiliary_variable import (
    get_auxiliary_variables_by_state,
    get_auxiliary_variable,
    update_auxiliary_variable,
)
from models.user import User

from models.crud.calibration import (
    create_calibration,
    delete_calibration,
    get_calibrations_by_state,
    mark_calibration_applied,
)
from schemas.calibration import (
    AdjustmentSuggestion,
    ApplyCalibrationRequest,
    ApplyCalibrationResponse,
    CalibrationRecord,
    CalibrationRequest,
    CalibrationResponse,
    ComponentDrift,
    ObservedPoint,
    VariableDrift,
)
from schemas.stock import StockUpdate
from schemas.auxiliary_variable import AuxiliaryVariableUpdate

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/states", tags=["calibration"])

_LARGE_DRIFT_HINT_THRESHOLD = 0.20  # show structural hint when overall drift exceeds this


@router.post(
    "/{state_id}/calibrate",
    response_model=CalibrationResponse,
    summary="calibrate_from_simulation",
    operation_id="calibrate_from_simulation",
)
async def calibrate_from_simulation(
    state_id: int,
    request: CalibrationRequest,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    if not request.observed:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="observed must contain at least one variable")

    # Load stored simulation — history and gradient_matrix are already there
    db_sim = await get_simulation(db_session, request.simulation_id, user_id=current_user.id)
    if db_sim is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Simulation not found")
    if db_sim.state_id != state_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Simulation does not belong to this state")
    if db_sim.status != "completed" or not db_sim.results:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Simulation has no stored results")

    results = db_sim.results
    history: dict[str, list] = results.get("history", {})
    gradient_matrix: dict[str, dict[str, float]] = results.get("gradient_matrix", {})

    if not history:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Simulation history is empty")

    # Load current state variable values (for computing suggested adjustments)
    db_stocks = await get_all_stocks_from_state(db_session, state_id, user_id=current_user.id)
    db_parameters = await get_auxiliary_variables_by_state(db_session, state_id, user_id=current_user.id)

    stock_by_name = {s.name: s for s in db_stocks}
    leaf_parameter_by_name = {param.name: param for param in db_parameters if param.operation is None}

    # ── Drift per observed variable ───────────────────────────────────────────
    drift_by_name: dict[str, float] = {}       # signed fractional drift
    observed_final_by_name: dict[str, float] = {}
    predicted_final_by_name: dict[str, float] = {}

    for observed_name, observed_point in request.observed.items():
        pred_series: list | None = history.get(observed_name)
        if pred_series is None:
            logger.warning(f"Calibrate: '{observed_name}' not in simulation history, skipping")
            continue
        step_idx = observed_point.step if observed_point.step is not None else -1
        if step_idx >= len(pred_series) or step_idx < -len(pred_series):
            logger.warning(f"Calibrate: step {step_idx} out of range for '{observed_name}' (len={len(pred_series)}), skipping")
            continue
        predicted_at_step = _scalar(pred_series[step_idx])
        observed_value = observed_point.value
        drift = (predicted_at_step - observed_value) / (abs(observed_value) + 1e-8)
        drift_by_name[observed_name] = drift
        observed_final_by_name[observed_name] = observed_value
        predicted_final_by_name[observed_name] = predicted_at_step

    if not drift_by_name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="None of the observed variable names matched variables in this simulation",
        )

    # ── Single-step path (default) ────────────────────────────────────────────
    if request.n_iterations == 1:
        # Always compute exact BPTT gradients at calibration time.
        # The stored gradient_matrix is a cheap 1-step local approximation;
        # here we run the full k-step graph per observation step so backprop
        # traces through every intermediate step → ∂stock(k)/∂params exactly.
        n_steps_stored = max(len(v) for v in history.values()) - 1
        sim_state_bptt, _, _ = await _build_state_from_db(db_session, state_id, user_id=current_user.id)
        dt_bptt = float(getattr(db_sim, "dt", 1.0))
        exact_gm = _compute_bptt_gradients(sim_state_bptt, request.observed, n_steps_stored, dt_bptt)
        # Fall back to stored gradient_matrix for any variable the BPTT run missed
        effective_gm = {**gradient_matrix, **exact_gm}

        result = _calibrate_pure(
            drift_by_name=drift_by_name,
            observed_final_by_name=observed_final_by_name,
            predicted_final_by_name=predicted_final_by_name,
            gradient_matrix=effective_gm,
            stock_by_name=stock_by_name,
            leaf_param_by_name=leaf_parameter_by_name,
        )
        vd_list = [
            VariableDrift(
                name=d["name"], kind=d["kind"], rms_drift_pct=d["rms_drift_pct"],
                components=[ComponentDrift(
                    component_index=0,
                    predicted_final=d["predicted_final"],
                    observed_final=d["observed_final"],
                    drift_pct=d["drift_pct"],
                )],
            )
            for d in result["variable_drifts"]
        ]
        sugg_list = [AdjustmentSuggestion(**s) for s in result["suggestions"]]
        cal_record = await create_calibration(
            db_session=db_session,
            state_id=state_id,
            simulation_id=request.simulation_id,
            overall_drift_pct=result["overall_drift_pct"],
            variable_drifts=[v.model_dump() for v in vd_list],
            suggestions=[s.model_dump() for s in sugg_list],
            user_id=current_user.id,
        )
        await db_session.commit()
        return CalibrationResponse(
            calibration_id=cal_record.id,
            simulation_id=request.simulation_id,
            predicted={name: [_scalar(v) for v in series] for name, series in history.items()},
            overall_drift_pct=result["overall_drift_pct"],
            variable_drifts=vd_list,
            suggestions=sugg_list,
            missing_equation_hint=result["missing_equation_hint"],
        )

    # ── Gauss-Newton iterative path (n_iterations > 1) ────────────────────────
    # Build the engine state once from DB. We mutate in-memory values across
    # iterations without touching the DB — the final suggestions are the
    # accumulated delta that the user can then apply in one shot.
    sim_state, engine_stocks_by_id, engine_vars_by_id = await _build_state_from_db(
        db_session, state_id, user_id=current_user.id
    )

    n_steps = max(len(v) for v in history.values()) - 1  # stored sim had N+1 points (step 0 … N)
    dt = float(getattr(db_sim, "dt", 1.0))
    damping = request.damping

    # Candidate list: (name, db_id, kind, original_value, engine_obj)
    iter_candidates: list[tuple[str, int, str, float, object]] = []
    for av in db_parameters:
        if av.operation is None:
            eng = engine_vars_by_id.get(av.id)
            if eng is not None:
                iter_candidates.append((av.name, av.id, "auxiliary_variable", float(av.value), eng))
    for s in db_stocks:
        if s.name not in drift_by_name:
            eng = engine_stocks_by_id.get(s.id)
            if eng is not None:
                iter_candidates.append((s.name, s.id, "stock", float(s.initial_value), eng))

    # Mutable current values — start from DB, accumulate deltas across iterations
    current_values: dict[str, float] = {
        name: orig for name, _, _, orig, _ in iter_candidates
    }

    iteration_history_pct: list[float] = []
    final_drift: dict[str, float] = drift_by_name.copy()
    final_predicted: dict[str, float] = predicted_final_by_name.copy()
    final_history: dict = history

    for _ in range(request.n_iterations):
        # 1. Push current values into engine objects and reset stocks
        for name, _, kind, _, eng in iter_candidates:
            val = current_values[name]
            if kind == "auxiliary_variable":
                eng.value = _EngineElement(val, label=name)
            else:
                eng.initial_value = _EngineElement(val, label=name)
        for stock in sim_state.stocks:
            stock.reset()

        # 2. Run simulation with full graph so backprop traces through all steps
        _sim_result = sim_state.simulate(steps=n_steps, dt=dt, attach_graph=True)
        new_history: dict = _sim_result[0] if isinstance(_sim_result, tuple) else _sim_result

        # 3. Compute drift for this iterationackend
        iter_drift_by_name: dict[str, float] = {}
        iter_predicted: dict[str, float] = {}
        for obs_name, obs_point in request.observed.items():
            pred_series = new_history.get(obs_name)
            if pred_series is None:
                continue
            step_idx = obs_point.step if obs_point.step is not None else -1
            if step_idx >= len(pred_series) or step_idx < -len(pred_series):
                step_idx = -1
            predicted_val = _scalar(pred_series[step_idx])
            drift = (predicted_val - obs_point.value) / (abs(obs_point.value) + 1e-8)
            iter_drift_by_name[obs_name] = drift
            iter_predicted[obs_name] = predicted_val

        if not iter_drift_by_name:
            break

        iter_overall = math.sqrt(
            sum(d ** 2 for d in iter_drift_by_name.values()) / len(iter_drift_by_name)
        ) * 100.0
        iteration_history_pct.append(round(iter_overall, 2))
        final_drift = iter_drift_by_name
        final_predicted = iter_predicted
        final_history = new_history

        if iter_overall < 0.5:  # converged
            break

        # 4. Backprop directly from the simulation end — exact BPTT gradient
        all_eng_vars = sim_state.auxiliary_variables
        all_eng_stocks = sim_state.stocks

        def _get_grads() -> dict[str, float]:
            return {
                **{v.name: _scalar_grad(v.gradient) for v in all_eng_vars},
                **{s.name: _scalar_grad(s.value.gradient) for s in all_eng_stocks},
            }

        iter_grad_matrix: dict[str, dict[str, float]] = {}
        for eng_stock in all_eng_stocks:
            eng_stock.value.backprop()
            iter_grad_matrix[eng_stock.name] = _get_grads()
        for obs_name in obs_list:
            if obs_name not in iter_grad_matrix:
                aux_obj = next((v for v in sim_state.auxiliary_variables if v.name == obs_name), None)
                if aux_obj is not None:
                    aux_obj.value.backprop()
                    iter_grad_matrix[obs_name] = _get_grads()

        # 5. Dimensionless lstsq solve — same scaling as _calibrate_pure
        obs_list = list(iter_drift_by_name.keys())
        n_obs = len(obs_list)
        n_cand = len(iter_candidates)
        theta_scale_iter = np.array([abs(current_values[name]) + 1e-8 for name, _, _, _, _ in iter_candidates])

        J = np.zeros((n_obs, n_cand))
        d_vec = np.zeros(n_obs)
        for i, obs in enumerate(obs_list):
            obs_scale = abs(observed_final_by_name[obs]) + 1e-8
            d_vec[i] = iter_drift_by_name[obs]
            for j, (name, _, _, _, _) in enumerate(iter_candidates):
                raw_grad = iter_grad_matrix.get(obs, {}).get(name, 0.0)
                J[i, j] = raw_grad * theta_scale_iter[j] / obs_scale

        # δ[j] is fractional change; clamp to ±80% per iteration before applying damping
        delta_frac_iter, _, _, _ = np.linalg.lstsq(J, -d_vec, rcond=None)
        delta_frac_iter = np.clip(delta_frac_iter, -0.8, 0.8)

        # 6. Apply damped update in parameter units
        for j, (name, _, _, _, _) in enumerate(iter_candidates):
            current_values[name] = current_values[name] + float(delta_frac_iter[j]) * theta_scale_iter[j] * damping

    # ── Build final suggestions from accumulated deltas ───────────────────────
    deltas = {name: current_values[name] - orig for name, _, _, orig, _ in iter_candidates}
    total_delta = sum(abs(d) for d in deltas.values()) or 1.0

    final_suggestions_raw = sorted(
        [(abs(deltas[name]), name, vid, kind, orig) for name, vid, kind, orig, _ in iter_candidates],
        reverse=True,
    )
    iter_suggestions: list[AdjustmentSuggestion] = []
    for rank, (abs_delta, name, vid, kind, orig) in enumerate(final_suggestions_raw[:10]):
        if abs_delta < 1e-10:
            continue
        label: str = "high" if rank == 0 else ("medium" if rank < 3 else "low")
        iter_suggestions.append(AdjustmentSuggestion(
            variable_name=name, variable_id=vid, kind=kind,
            current_value=orig,
            suggested_value=round(current_values[name], 6),
            impact_score=round(abs_delta / total_delta, 4),
            impact_label=label,
        ))

    # Variable drifts from final iteration
    iter_variable_drifts = []
    for obs_name, drift in final_drift.items():
        kind = "stock" if obs_name in stock_by_name else "auxiliary_variable"
        iter_variable_drifts.append(VariableDrift(
            name=obs_name, kind=kind,
            rms_drift_pct=abs(drift) * 100.0,
            components=[ComponentDrift(
                component_index=0,
                predicted_final=final_predicted.get(obs_name, 0.0),
                observed_final=observed_final_by_name.get(obs_name, 0.0),
                drift_pct=drift * 100.0,
            )],
        ))
    iter_variable_drifts.sort(key=lambda v: v.rms_drift_pct, reverse=True)

    final_overall = iteration_history_pct[-1] if iteration_history_pct else 0.0
    hint = None
    if final_overall / 100.0 > _LARGE_DRIFT_HINT_THRESHOLD:
        hint = (
            "Large residual detected. The model may be missing a structural relationship — "
            "consider reviewing whether all key interactions between variables are captured."
        )

    return CalibrationResponse(
        simulation_id=request.simulation_id,
        predicted={name: [_scalar(v) for v in series] for name, series in final_history.items()},
        overall_drift_pct=round(final_overall, 2),
        variable_drifts=iter_variable_drifts,
        suggestions=iter_suggestions,
        missing_equation_hint=hint,
        iteration_history=iteration_history_pct,
    )


@router.post(
    "/{state_id}/apply_calibration",
    response_model=ApplyCalibrationResponse,
    summary="apply_calibration",
    operation_id="apply_calibration",
)
async def apply_calibration(
    state_id: int,
    request: ApplyCalibrationRequest,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    applied = 0

    for update in request.updates:
        if update.kind == "stock":
            db_stock = await get_stock(db_session, update.variable_id, user_id=current_user.id)
            if db_stock is None or db_stock.state_id != state_id:
                continue
            await update_stock(
                db_session,
                update.variable_id,
                StockUpdate(initial_value=update.new_value),
                user_id=current_user.id,
            )
            applied += 1

        elif update.kind == "auxiliary_variable":
            db_av = await get_auxiliary_variable(db_session, update.variable_id, user_id=current_user.id)
            if db_av is None or db_av.state_id != state_id:
                continue
            await update_auxiliary_variable(
                db_session,
                update.variable_id,
                AuxiliaryVariableUpdate(value=update.new_value),
                user_id=current_user.id,
            )
            applied += 1

    if request.calibration_id is not None:
        await mark_calibration_applied(
            db_session, request.calibration_id,
            [u.model_dump() for u in request.updates],
            user_id=current_user.id,
        )
    await db_session.commit()
    return ApplyCalibrationResponse(applied=applied)


@router.get(
    "/{state_id}/calibrations",
    response_model=list[CalibrationRecord],
    summary="list_calibrations",
    operation_id="list_calibrations",
)
async def list_calibrations(
    state_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    return await get_calibrations_by_state(db_session, state_id, user_id=current_user.id)


@router.delete(
    "/{state_id}/calibrations/{calibration_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="delete_calibration",
    operation_id="delete_calibration",
)
async def delete_calibration_endpoint(
    state_id: int,
    calibration_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    deleted = await delete_calibration(db_session, calibration_id, state_id=state_id, user_id=current_user.id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Calibration not found")
    await db_session.commit()


def _compute_bptt_gradients(
    sim_state: _EngineState,
    observed: dict[str, ObservedPoint],
    n_steps: int,
    dt: float,
) -> dict[str, dict[str, float]]:
    """Compute exact BPTT gradients for each observed variable at its step.

    Runs the full k-step simulation with the computation graph kept in memory,
    then backprops directly from stock(k) — giving the true ∂stock(k)/∂params
    traced through every intermediate step, not just a 1-step local approximation.
    One simulation run per unique observation step.
    """
    step_groups: dict[int, list[str]] = {}
    for obs_name, obs_point in observed.items():
        step = obs_point.step if obs_point.step is not None else n_steps
        step_groups.setdefault(step, []).append(obs_name)

    result_gm: dict[str, dict[str, float]] = {}
    all_eng_stocks = sim_state.stocks
    all_eng_vars = sim_state.auxiliary_variables

    def _get_grads() -> dict[str, float]:
        return {
            **{v.name: _scalar_grad(v.gradient) for v in all_eng_vars},
            **{s.name: _scalar_grad(s.value.gradient) for s in all_eng_stocks},
        }

    for target_step, obs_names in step_groups.items():
        if target_step < 1:
            continue  # can't backprop at step 0
        for stock in all_eng_stocks:
            stock.reset()
        # Full graph through all target_step steps — exact BPTT
        sim_state.simulate(steps=target_step, dt=dt, attach_graph=True)

        for obs_name in obs_names:
            stock_obj = next((s for s in all_eng_stocks if s.name == obs_name), None)
            if stock_obj is not None:
                stock_obj.value.backprop()
                result_gm[obs_name] = _get_grads()
            else:
                aux_obj = next((v for v in all_eng_vars if v.name == obs_name), None)
                if aux_obj is not None:
                    aux_obj.value.backprop()
                    result_gm[obs_name] = _get_grads()

    return result_gm


def _calibrate_pure(
    drift_by_name: dict[str, float],
    observed_final_by_name: dict[str, float],
    predicted_final_by_name: dict[str, float],
    gradient_matrix: dict[str, dict[str, float]],
    stock_by_name: dict,
    leaf_param_by_name: dict,
) -> dict:
    """Pure calibration math — no DB, no HTTP. Shared by the HTTP endpoint and the agent tool.

    Returns a plain dict with keys: overall_drift_pct, variable_drifts, suggestions,
    missing_equation_hint. Each suggestion dict has the same fields as AdjustmentSuggestion.
    """
    # ── Variable drift summary ────────────────────────────────────────────────
    variable_drifts = []
    for name, drift in drift_by_name.items():
        kind = "stock" if name in stock_by_name else "auxiliary_variable"
        variable_drifts.append({
            "name": name, "kind": kind,
            "rms_drift_pct": abs(drift) * 100.0,
            "predicted_final": predicted_final_by_name[name],
            "observed_final": observed_final_by_name[name],
            "drift_pct": drift * 100.0,
        })
    variable_drifts.sort(key=lambda v: v["rms_drift_pct"], reverse=True)

    overall_drift_pct = math.sqrt(
        sum(d ** 2 for d in drift_by_name.values()) / len(drift_by_name)
    ) * 100.0

    # ── Joint least-squares solve across all candidates and all observed variables ──
    # Build the Jacobian J (n_obs × n_cand) from gradient_matrix, normalised by
    # each observed variable's magnitude so large-valued stocks don't dominate.
    # Then solve:  Δv = argmin ‖J Δv + d‖²  via numpy lstsq (handles rank-deficiency).
    # This gives the jointly-optimal parameter shifts that minimise total squared
    # drift across ALL observed variables simultaneously, accounting for cross-parameter
    # interactions (unlike the per-column independent solve used previously).

    obs_names = list(drift_by_name.keys())
    candidates: list[tuple[str, int, str, float]] = []  # (name, id, kind, current_value)
    for av in leaf_param_by_name.values():
        candidates.append((av.name, av.id, "auxiliary_variable", float(av.value)))
    for s in stock_by_name.values():
        if s.name not in drift_by_name:  # skip observed stocks as self-calibration targets
            candidates.append((s.name, s.id, "stock", float(s.initial_value)))

    suggestions: list[dict] = []
    if candidates and obs_names:
        n_obs  = len(obs_names)
        n_cand = len(candidates)

        # Scale vectors — dimensionless formulation so small parameters (0.38)
        # and large ones (20 000 000) are treated as equally expensive to change.
        theta_scale = np.array([abs(cv) + 1e-8 for _, _, _, cv in candidates])

        J = np.zeros((n_obs, n_cand))
        d = np.zeros(n_obs)
        for i, obs in enumerate(obs_names):
            obs_scale = abs(observed_final_by_name[obs]) + 1e-8
            d[i] = drift_by_name[obs]  # fractional drift (dimensionless)
            for j, (name, _, _, _) in enumerate(candidates):
                raw_grad = gradient_matrix.get(obs, {}).get(name, 0.0)
                # J_scaled[i,j] = (∂ŷ_i/∂θ_j) * |θ_j| / |y*_i|  — fully dimensionless
                J[i, j] = raw_grad * theta_scale[j] / obs_scale

        # Solve for fractional parameter changes: δ[j] = Δθ_j / |θ_j|
        delta_frac, _, _, _ = np.linalg.lstsq(J, -d, rcond=None)

        # Trust-region scaling: the Gauss-Newton step is exact under the linear
        # approximation but overshoots badly in non-linear models with large residuals.
        # Cap the maximum fractional change per variable inversely with residual size
        # so the step shrinks the further we are from the solution.
        rms_drift_frac = math.sqrt(sum(v ** 2 for v in drift_by_name.values()) / max(1, len(drift_by_name)))
        max_frac = min(0.05, 0.03 / (rms_drift_frac + 0.5))
        max_abs_frac = float(np.max(np.abs(delta_frac))) if len(delta_frac) else 0.0
        if max_abs_frac > max_frac:
            delta_frac = delta_frac * (max_frac / max_abs_frac)

        # Recover actual delta in parameter units (direction preserved, step bounded)
        delta_v = delta_frac * theta_scale

        # Impact: share of total correction attributed to each parameter
        impacts = np.array([float(np.linalg.norm(J[:, j] * delta_frac[j])) for j in range(n_cand)])
        total_impact = impacts.sum()

        order = np.argsort(impacts)[::-1]
        for rank, j in enumerate(order[:10]):
            name, variable_id, kind, current_value = candidates[j]
            if impacts[j] < 1e-12:
                continue  # zero-gradient parameter — skip
            norm_impact = float(impacts[j] / total_impact) if total_impact > 0 else 0.0
            label = "high" if rank == 0 else ("medium" if rank < 3 else "low")
            suggestions.append({
                "variable_name": name,
                "variable_id": variable_id,
                "kind": kind,
                "current_value": current_value,
                "suggested_value": round(float(current_value + delta_v[j]), 6),
                "impact_score": norm_impact,
                "impact_label": label,
            })

    hint = None
    if overall_drift_pct / 100.0 > _LARGE_DRIFT_HINT_THRESHOLD:
        hint = (
            "Large residual detected. The model may be missing a structural relationship — "
            "consider reviewing whether all key interactions between variables are captured."
        )

    return {
        "overall_drift_pct": round(overall_drift_pct, 2),
        "variable_drifts": variable_drifts,
        "suggestions": suggestions,
        "missing_equation_hint": hint,
    }


def _scalar(value) -> float:
    """Collapse a stored simulation value to a scalar mean.

    Scalar simulations store each step as a float; Monte Carlo runs store a
    list of N realizations. Averaging gives the expected value rather than
    picking an arbitrary sample.
    """
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, list):
        if not value:
            return 0.0
        means = [_scalar(v) for v in value]
        return sum(means) / len(means)
    return float(value)
