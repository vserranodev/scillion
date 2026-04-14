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
}

interface ConstraintInputProps {
  name: string;
  value?: { min?: number; max?: number };
  onChange: (min: number | undefined, max: number | undefined) => void;
}

function ConstraintInput({ name, value, onChange }: ConstraintInputProps) {
  return (
    <div className="bg-white/5 rounded-lg p-3 border border-white/10">
      <p className="text-[11px] text-white/70 font-medium mb-2">{name}</p>
      <div className="flex gap-2">
        <input
          type="number"
          step="any"
          placeholder="Min"
          value={value?.min ?? ""}
          onChange={(e) =>
            onChange(e.target.value ? parseFloat(e.target.value) : undefined, value?.max)
          }
          className="flex-1 bg-white/5 border border-white/10 rounded px-2 h-8 text-xs text-white placeholder-white/30 outline-none focus:border-emerald-500/50"
        />
        <input
          type="number"
          step="any"
          placeholder="Max"
          value={value?.max ?? ""}
          onChange={(e) =>
            onChange(value?.min, e.target.value ? parseFloat(e.target.value) : undefined)
          }
          className="flex-1 bg-white/5 border border-white/10 rounded px-2 h-8 text-xs text-white placeholder-white/30 outline-none focus:border-emerald-500/50"
        />
      </div>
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
}: SimulationEngineCardProps) {
  const [simSteps, setSimSteps] = useState("10");
  const [simDt, setSimDt] = useState("1");
  const [simBusy, setSimBusy] = useState(false);
  const [trainNet, setTrainNet] = useState(false);
  const [trainEpochs, setTrainEpochs] = useState("50");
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
    simulationBody.train_net = trainNet;
    if (trainNet) simulationBody.train_epochs = Math.min(100, Math.max(1, parseInt(trainEpochs, 10) || 50));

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
              <div className="rounded-xl px-3 py-2.5 text-[11px] leading-relaxed text-white/70" style={{ background: "rgba(15,18,30,0.97)", border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 8px 32px rgba(0,0,0,0.4)" }}>
                Run your system dynamics model forward in time. Set the number of steps and time interval (Δt), apply value constraints to keep variables in range, and optionally train a predictive model on the results.
              </div>
              <div className="mx-auto w-2 h-2 -mt-1 rotate-45" style={{ background: "rgba(15,18,30,0.97)", borderRight: "1px solid rgba(255,255,255,0.1)", borderBottom: "1px solid rgba(255,255,255,0.1)" }} />
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {simHistory.length > 0 && (
            <button
              onClick={onShowHistory}
              className="flex items-center justify-center w-8 h-8 rounded-lg transition-colors"
              style={{
                background: "rgba(255,255,255,0.05)",
                color: "rgba(255,255,255,0.6)",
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
          <label className="text-[10px] font-bold text-white/40 uppercase tracking-widest mb-3 block">
            Value constraints (Optional)
          </label>
          <div className="space-y-2 max-h-[200px] overflow-y-auto">
            {/* Stocks */}
            {stocks.length > 0 && (
              <div className="text-[9px] font-bold text-white/30 px-1 pt-2 pb-1">STOCKS</div>
            )}
            {stocks.map((stock) => (
              <ConstraintInput
                key={`stock-${stock.id}`}
                name={stock.name}
                value={simConstraints[stock.name]}
                onChange={(min, max) =>
                  setSimConstraints({
                    ...simConstraints,
                    [stock.name]: { min, max },
                  })
                }
              />
            ))}

            {/* Auxiliary Variables */}
            {auxVars.length > 0 && (
              <div className="text-[9px] font-bold text-white/30 px-1 pt-2 pb-1">PARAMETERS</div>
            )}
            {auxVars.map((auxVar) => (
              <ConstraintInput
                key={`auxvar-${auxVar.id}`}
                name={auxVar.name}
                value={simConstraints[auxVar.name]}
                onChange={(min, max) =>
                  setSimConstraints({
                    ...simConstraints,
                    [auxVar.name]: { min, max },
                  })
                }
              />
            ))}

            {/* Flows */}
            {flows.length > 0 && (
              <div className="text-[9px] font-bold text-white/30 px-1 pt-2 pb-1">FLOWS</div>
            )}
            {flows.map((flow) => (
              <ConstraintInput
                key={`flow-${flow.id}`}
                name={flow.name}
                value={simConstraints[flow.name]}
                onChange={(min, max) =>
                  setSimConstraints({
                    ...simConstraints,
                    [flow.name]: { min, max },
                  })
                }
              />
            ))}
          </div>
        </div>

        <label
          className="flex items-center gap-3 cursor-pointer select-none mb-6 mt-2"
          onClick={() => setTrainNet((v) => !v)}
        >
          <div className={`relative w-9 h-5 rounded-full transition-colors flex-shrink-0 ${trainNet ? "bg-teal-500/70" : "bg-white/10"}`}>
            <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${trainNet ? "translate-x-4" : ""}`} />
          </div>
          <span className="text-[11px] text-white/50 leading-snug">
            Train predictive model on simulation data
          </span>
        </label>

        {trainNet && (
          <Input label="EPOCHS" value={trainEpochs} onChange={setTrainEpochs} placeholder="50" />
        )}

        <div className="mt-auto pt-6 flex justify-end border-t border-white/5">
          <GoldBtn type="submit" disabled={simBusy}>
            <svg className="sm:hidden w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
              <path d="M8 5v14l11-7z" />
            </svg>
            <span className="hidden sm:inline">Execute simulation</span>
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
