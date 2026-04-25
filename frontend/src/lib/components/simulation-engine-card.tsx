"use client";

import { useState, type FormEvent as ReactFormEvent } from "react";
import { simulateState, type StockRead, type AuxiliaryVariableRead, type FlowRead } from "@/lib/api";
import { Card, CardHeader, Input, GoldBtn } from "./ui";
import { type SimRun } from "./simulation-results";
import { NoticeToast } from "./notice-toast";

interface SimulationEngineCardProps {
  stateId: number;
  stocks: StockRead[];
  auxVars?: AuxiliaryVariableRead[];
  flows?: FlowRead[];
  onSimulate: (result: SimRun, suggestion: any) => void;
  onError: (message: string) => void;
  onShowHistory: () => void;
  simHistory: SimRun[];
  hasSavedSims?: boolean;
}

interface ConstraintInputProps {
  name: string;
  value?: { min?: number; max?: number };
  onChange: (min: number | undefined, max: number | undefined) => void;
}

// Validates: up to 9 integer digits, optional up to 3 decimal places, optional leading minus
const CONSTRAINT_RE = /^-?\d{0,9}(\.\d{0,3})?$/;

function clampConstraintInput(raw: string): string {
  if (!raw || CONSTRAINT_RE.test(raw)) return raw;
  // Strip excess decimal places first, then excess integer digits
  const [int, dec] = raw.replace(/[^\d.\-]/g, "").split(".");
  const trimmedInt = (int ?? "").slice(0, 9);
  return dec !== undefined ? `${trimmedInt}.${dec.slice(0, 3)}` : trimmedInt;
}

function ConstraintInput({ name, value, onChange }: ConstraintInputProps) {
  function handleMin(e: React.ChangeEvent<HTMLInputElement>) {
    const raw = clampConstraintInput(e.target.value);
    e.target.value = raw;
    onChange(raw ? parseFloat(raw) : undefined, value?.max);
  }
  function handleMax(e: React.ChangeEvent<HTMLInputElement>) {
    const raw = clampConstraintInput(e.target.value);
    e.target.value = raw;
    onChange(value?.min, raw ? parseFloat(raw) : undefined);
  }

  return (
    <div className="flex items-center gap-2 group">
      <span className="flex-1 text-[11px] text-white/50 truncate min-w-0 group-hover:text-white/70 transition-colors">
        {name}
      </span>
      <input
        type="number"
        step="any"
        placeholder="—"
        value={value?.min ?? ""}
        onChange={handleMin}
        className="w-[96px] bg-white/[0.04] border border-white/[0.08] rounded-md px-2 h-[26px] text-[11px] text-white/80 placeholder-white/20 outline-none focus:border-emerald-500/40 focus:bg-white/[0.07] transition-all text-center"
      />
      <input
        type="number"
        step="any"
        placeholder="—"
        value={value?.max ?? ""}
        onChange={handleMax}
        className="w-[96px] bg-white/[0.04] border border-white/[0.08] rounded-md px-2 h-[26px] text-[11px] text-white/80 placeholder-white/20 outline-none focus:border-emerald-500/40 focus:bg-white/[0.07] transition-all text-center"
      />
    </div>
  );
}

export function SimulationEngineCard({
  stateId,
  stocks,
  auxVars = [],
  flows = [],
  onSimulate,
  onError,
  onShowHistory,
  simHistory,
  hasSavedSims = false,
}: SimulationEngineCardProps) {
  const [simSteps, setSimSteps] = useState("10");
  const [simDt, setSimDt] = useState("1");
  const [simBusy, setSimBusy] = useState(false);
  const [simConstraints, setSimConstraints] = useState<{
    [key: string]: { min?: number; max?: number };
  }>(() => {
    const defaults: { [key: string]: { min?: number; max?: number } } = {};
    for (const s of stocks) defaults[s.name] = { min: 0 };
    for (const a of auxVars) defaults[a.name] = { min: 0 };
    return defaults;
  });

  async function handleSimulate(e: ReactFormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSimBusy(true);

    const simulationBody: Record<string, unknown> = {
      state_id: stateId,
      steps: parseInt(simSteps, 10) || 10,
      dt: parseFloat(simDt) || 1,
      with_agent: true,
    };

    const constraintValues = Object.fromEntries(
      Object.entries(simConstraints).filter(
        ([_, bounds]) => bounds.min !== undefined || bounds.max !== undefined
      )
    );
    if (Object.keys(constraintValues).length > 0) {
      simulationBody.constraints = constraintValues;
    }
    const res = await simulateState({ body: simulationBody as never });

    if (res.response?.status === 401) {
      onError("Session expired");
      setSimBusy(false);
      return;
    }

    if (res.error) {
      onError("Simulation failed");
    } else {
      const run: SimRun = {
        ...(res.data as NonNullable<typeof res.data>),
        runAt: new Date().toISOString(),
      };
      const suggestion = (res.data as unknown as {
        agent_suggestion?: {
          status?: "ok" | "warning" | "critical";
          findings?: string[];
          actions?: string[];
          confidence?: number;
        } | null;
      })?.agent_suggestion;
      onSimulate(run, suggestion ?? null);
    }

    setSimBusy(false);
  }

  return (
    <Card
      accentBorder="emerald"
      className="bg-[#0a0c12] border-emerald-500/10 shadow-2xl shadow-emerald-500/5 flex flex-col"
    >
      <div className="flex items-center justify-between pb-4 border-b border-white/5">
        <div className="flex items-center gap-1">
          <CardHeader label="Simulation Engine" icon="⏵" />
          <div className="relative group/info inline-flex ml-1">
            <button type="button" className="flex h-5 w-5 items-center justify-center rounded-full bg-white/5 border border-white/10 text-white/40 hover:text-white/70 hover:bg-white/10 transition-all">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
            </button>
            <div className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-60 opacity-0 group-hover/info:opacity-100 transition-opacity z-50">
              <div className="rounded-xl px-3 py-2.5 text-[11px] leading-relaxed text-white/70" style={{ background: "var(--bg-overlay)", border: "1px solid var(--border-default)", boxShadow: "0 8px 32px rgba(0,0,0,0.4)" }}>
                Run your system dynamics model forward in time. Set the number of steps and time interval (Δt), apply value constraints to keep variables in range, and optionally train a predictive model on the results.
              </div>
              <div className="mx-auto w-2 h-2 -mt-1 rotate-45" style={{ background: "var(--bg-overlay)", borderRight: "1px solid var(--border-default)", borderBottom: "1px solid var(--border-default)" }} />
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {(simHistory.length > 0 || hasSavedSims) && (
            <button
              onClick={onShowHistory}
              className="flex items-center justify-center w-8 h-8 rounded-lg transition-colors"
              style={{
                background: "rgba(var(--fg-rgb),0.05)",
                color: "rgba(var(--fg-rgb),0.6)",
              }}
              title="Browse all simulations"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <circle cx="12" cy="12" r="1"></circle>
                <circle cx="19" cy="12" r="1"></circle>
                <circle cx="5" cy="12" r="1"></circle>
              </svg>
            </button>
          )}
        </div>
      </div>

      <form onSubmit={handleSimulate} className="mt-6 flex-1 flex flex-col">
        <div className="flex flex-col gap-5 mb-6">
          <Input
            label="STEPS"
            value={simSteps}
            onChange={setSimSteps}
            placeholder="10"
          />
          <Input
            label={<>Δ<sub style={{ fontSize: "0.85em", textTransform: "lowercase" }}>t</sub></>}
            value={simDt}
            onChange={setSimDt}
            placeholder="1"
          />
        </div>

        <div className="mb-6">
          <div className="flex items-center gap-1 mb-3">
            <label className="text-[10px] font-bold text-white/40 uppercase tracking-widest">
              Value constraints (Optional)
            </label>
            <div className="relative group/cinfo inline-flex ml-1">
              <button type="button" className="flex h-5 w-5 items-center justify-center rounded-full bg-white/5 border border-white/10 text-white/40 hover:text-white/70 hover:bg-white/10 transition-all">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
              </button>
              <div className="pointer-events-none absolute top-full left-1/2 -translate-x-1/2 mt-2 w-64 opacity-0 group-hover/cinfo:opacity-100 transition-opacity z-50">
                <div className="mx-auto w-2 h-2 -mb-1 rotate-45" style={{ background: "var(--bg-overlay)", borderTop: "1px solid rgba(var(--fg-rgb),0.1)", borderLeft: "1px solid rgba(var(--fg-rgb),0.1)" }} />
                <div className="rounded-xl px-3 py-2.5 text-[11px] leading-relaxed text-white/70" style={{ background: "var(--bg-overlay)", border: "1px solid var(--border-default)", boxShadow: "0 8px 32px rgba(0,0,0,0.4)" }}>
                  Stocks and computed parameters appear here. Fixed parameters are excluded — they never change during the simulation. All variables are pre-filled with min=0 for convenience but you can adjust or clear them. If you train a model on this simulation, these bounds are stored and applied at prediction time.
                </div>
              </div>
            </div>
          </div>
          {/* Column headers */}
          <div className="flex items-center gap-2 mb-2">
            <span className="flex-1" />
            <span className="w-[96px] text-center text-[9px] font-bold text-white/25 uppercase tracking-wider">Min</span>
            <span className="w-[96px] text-center text-[9px] font-bold text-white/25 uppercase tracking-wider">Max</span>
          </div>

          <div className="space-y-1.5 max-h-[200px] overflow-y-auto">
            {stocks.length > 0 && (
              <div className="text-[9px] font-bold text-white/20 uppercase tracking-widest pb-1 pt-0.5">Stocks</div>
            )}
            {stocks.map((stock) => (
              <ConstraintInput
                key={`stock-${stock.id}`}
                name={stock.name}
                value={simConstraints[stock.name]}
                onChange={(min, max) =>
                  setSimConstraints({ ...simConstraints, [stock.name]: { min, max } })
                }
              />
            ))}
            {auxVars.filter(a => a.operation !== null).length > 0 && (
              <div className="text-[9px] font-bold text-white/20 uppercase tracking-widest pb-1 pt-3">Parameters</div>
            )}
            {auxVars.filter(a => a.operation !== null).map((auxVar) => (
              <ConstraintInput
                key={`auxvar-${auxVar.id}`}
                name={auxVar.name}
                value={simConstraints[auxVar.name]}
                onChange={(min, max) =>
                  setSimConstraints({ ...simConstraints, [auxVar.name]: { min, max } })
                }
              />
            ))}
          </div>
        </div>

        <div className="mt-auto pt-6 flex justify-end border-t border-white/5">
          <GoldBtn type="submit" disabled={simBusy}>
            <svg className="sm:hidden w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
              <path d="M8 5v14l11-7z" />
            </svg>
            <span className="hidden sm:inline">Simulate</span>
          </GoldBtn>
        </div>
      </form>

      <NoticeToast
        message={simBusy ? "Running your system forward in time…" : null}
        onClose={() => {}}
        tone="loading"
      />
    </Card>
  );
}
