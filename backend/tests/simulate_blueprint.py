"""
simulate_blueprint.py — run a blueprint JSON through the Scillion engine without the DB.

Replicates the _build_state_from_db logic from the simulation router, but reads
directly from a Blueprint object (parsed from JSON). No database required.

Usage:
    from simulate_blueprint import simulate_blueprint
    df = simulate_blueprint("saas_growth", steps=1000)
    df = simulate_blueprint("investment_portfolio_agency", steps=1200, dt=1.0)
    df = simulate_blueprint("ecommerce_marketplace", steps=1200, seed=42)
"""
import json
import re
import sys
import logging
from pathlib import Path

import numpy as np
import pandas as pd

BACKEND_ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_ROOT))

from schemas.blueprint import Blueprint
from backend.engine import (
    AuxiliaryVariable as EngineAuxVar,
    Flow               as EngineFlow,
    State              as EngineState,
    Stock              as EngineStock,
)

BLUEPRINTS_DIR = BACKEND_ROOT / "blueprints"

logging.disable(logging.CRITICAL)   # silence engine noise in notebooks

# Script-level logger (re-enabled regardless of the disable above)
_log = logging.getLogger("simulate_blueprint")
_log.disabled = False


def _wrap_operation(formula: str, operands: list):
    """
    Wrap a formula string into a callable — same logic as simulation router.
    Replaces named operands with numbered placeholders (v0, v1, …) for safe eval.
    """
    name_map   = {obj.name: obj for obj in operands}
    var_names  = list(name_map.keys())
    normalized = formula
    name_to_ph: dict[str, str] = {}

    for idx, name in sorted(enumerate(var_names), key=lambda x: len(x[1]), reverse=True):
        ph      = f"v{idx}"
        pattern = r'(?<![a-zA-Z0-9_])' + re.escape(name) + r'(?![a-zA-Z0-9_])'
        normalized = re.sub(pattern, ph, normalized)
        name_to_ph[name] = ph

    def _call(*_):
        scope = {
            ph: (name_map[n].value if hasattr(name_map[n], "value") else name_map[n])
            for n, ph in name_to_ph.items()
        }
        return eval(normalized, {"__builtins__": {}}, scope) if scope else 0

    return _call


def build_engine_state(blueprint: Blueprint, seed: int | None = None) -> EngineState:
    """
    Build a runtime EngineState from a Blueprint object.
    Mirrors _build_state_from_db — uses name-keyed dicts instead of DB IDs.
    """
    # Phase 1 — stocks
    stocks_by_name: dict[str, EngineStock] = {
        s.name: EngineStock(name=s.name, value=s.initial_value, flows=[])
        for s in blueprint.stocks
    }

    # Phase 2 — auxiliary variables (topological order via pending set)
    aux_by_name: dict[str, EngineAuxVar] = {}
    pending = list(blueprint.auxiliary_variables)

    max_passes = len(pending) + 1
    for _ in range(max_passes):
        if not pending:
            break
        next_pending = []
        for av in pending:
            if av.operation is None:
                # Leaf: plain constant value
                aux_by_name[av.name] = EngineAuxVar(
                    name=av.name, operands=[av.value], operation=None
                )
                continue

            # Ordered operands for this variable
            sorted_ops = sorted(av.operands, key=lambda o: o.position)
            resolved: list = []
            skip = False
            for op in sorted_ops:
                if op.stock_name:
                    resolved.append(stocks_by_name[op.stock_name])
                else:
                    dep = aux_by_name.get(op.aux_name)  # type: ignore[arg-type]
                    if dep is None:
                        skip = True
                        break
                    resolved.append(dep)

            if skip:
                next_pending.append(av)
                continue

            wrapped = _wrap_operation(av.operation, resolved)
            aux_by_name[av.name] = EngineAuxVar(
                name=av.name, operands=resolved, operation=wrapped
            )

        if next_pending and len(next_pending) == len(pending):
            unresolved = [a.name for a in next_pending]
            raise ValueError(f"Circular or missing dependency in aux vars: {unresolved}")
        pending = next_pending

    # Phase 3 — flows
    for flow in blueprint.flows:
        sorted_ops = sorted(flow.operands, key=lambda o: o.position)
        operands: list = []
        for op in sorted_ops:
            if op.stock_name:
                operands.append(stocks_by_name[op.stock_name])
            else:
                operands.append(aux_by_name[op.aux_name])  # type: ignore[arg-type]

        wrapped = _wrap_operation(flow.operation, operands)
        engine_flow = EngineFlow(name=flow.name, operation=wrapped, operands=operands)
        stocks_by_name[flow.stock_name].flows.append(engine_flow)

    # Phase 4 — assemble state
    deviations = {s.name: getattr(s, "deviation", 0.0) for s in blueprint.stocks}
    deviations.update({
        a.name: getattr(a, "deviation", 0.0)
        for a in blueprint.auxiliary_variables
        if a.operation is None
    })

    return EngineState(
        stocks             = list(stocks_by_name.values()),
        auxiliary_variables= list(aux_by_name.values()),
        dimensionality     = blueprint.dimensionality or 1,
        deviations         = deviations,
    )


def simulate_blueprint(
    blueprint_id: str,
    steps:        int   = 1000,
    dt:           float = 1.0,
    seed:         int | None = None,
) -> pd.DataFrame:
    """
    Load blueprint by ID, run the engine for `steps` steps, return a tidy DataFrame.

    Columns:
        timestep  — 0 … steps
        <all stock names>
        <all auxiliary variable names>
    """
    import time

    path = BLUEPRINTS_DIR / f"{blueprint_id}.json"
    if not path.exists():
        raise FileNotFoundError(f"Blueprint not found: {path}")

    _log.info(f"[{blueprint_id}]  loading blueprint from {path}")
    blueprint = Blueprint.model_validate(json.loads(path.read_text()))

    n_stocks = len(blueprint.stocks)
    n_aux    = len(blueprint.auxiliary_variables)
    n_flows  = len(blueprint.flows)
    _log.info(
        f"[{blueprint_id}]  parsed — "
        f"{n_stocks} stocks, {n_aux} aux vars, {n_flows} flows"
    )

    _log.info(f"[{blueprint_id}]  building engine state (seed={seed}) …")
    state = build_engine_state(blueprint, seed=seed)

    if seed is not None:
        np.random.seed(seed)

    _log.info(f"[{blueprint_id}]  simulating {steps} steps (dt={dt}) …")
    t0      = time.perf_counter()
    history = state.simulate(steps=steps, dt=dt)
    elapsed = time.perf_counter() - t0
    _log.info(f"[{blueprint_id}]  simulation done in {elapsed:.2f}s — {len(history)} variables tracked")

    # `history` is a dict {var_name: [v0, v1, ..., vT]}
    # values may be scalar, list (MC), or nested — collapse to scalar for benchmarking
    rows: dict[str, list] = {}
    for name, values in history.items():
        flat: list[float] = []
        for v in values:
            if isinstance(v, (list, np.ndarray)):
                v = float(np.mean(v))
            flat.append(float(v))
        rows[name] = flat

    df = pd.DataFrame(rows)
    df.insert(0, "timestep", range(len(df)))
    _log.info(f"[{blueprint_id}]  dataframe ready — {df.shape[0]} rows × {df.shape[1]-1} variables")
    return df


def save_blueprint_csv(
    blueprint_id: str,
    steps:        int   = 1200,
    dt:           float = 1.0,
    seed:         int   = 42,
    out_dir:      Path  = Path(__file__).parent,
) -> Path:
    """Generate and save a simulation CSV for a blueprint."""
    df       = simulate_blueprint(blueprint_id, steps=steps, dt=dt, seed=seed)
    out_path = out_dir / f"{blueprint_id}_{steps}steps.csv"
    df.to_csv(out_path, index=False, float_format="%.6g")
    n_vars   = df.shape[1] - 1  # exclude timestep
    print(f"[{blueprint_id}]  {len(df)} steps × {n_vars} variables → {out_path}")
    return out_path


if __name__ == "__main__":
    import argparse
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s  %(message)s",
        datefmt="%H:%M:%S",
    )

    parser = argparse.ArgumentParser(description="Simulate a blueprint and save to CSV")
    parser.add_argument("blueprint_id", nargs="?", default=None,
                        help="Blueprint ID (e.g. saas_growth). Omit to generate all three benchmark blueprints.")
    parser.add_argument("--steps", type=int,   default=1200)
    parser.add_argument("--dt",    type=float, default=1.0)
    parser.add_argument("--seed",  type=int,   default=42)
    args = parser.parse_args()

    BENCHMARK_BLUEPRINTS = [
        "saas_growth",
        "investment_portfolio_agency",
        "ecommerce_marketplace",
    ]

    targets = [args.blueprint_id] if args.blueprint_id else BENCHMARK_BLUEPRINTS
    for bp_id in targets:
        save_blueprint_csv(bp_id, steps=args.steps, dt=args.dt, seed=args.seed)
