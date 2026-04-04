"use client";

import { useState, type FormEvent as ReactFormEvent } from "react";
import { simulateState, type StockRead, type AuxiliaryVariableRead, type FlowRead } from "@/lib/api";
import { Card, CardHeader, Input, GoldBtn } from "./ui";
import { type SimRun } from "./simulation-results";

interface SimulationEngineCardProps {
  stateId: number;
  stocks: StockRead[];
  auxVars?: AuxiliaryVariableRead[];
  flows?: FlowRead[];
  onSimulate: (result: SimRun, suggestion: any) => void;
  onError: (message: string) => void;
  onShowHistory: () => void;
  simHistory: SimRun[];
  agentSessionId: string;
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
  agentSessionId,
}: SimulationEngineCardProps) {
  const [simSteps, setSimSteps] = useState("12");
  const [simDt, setSimDt] = useState("1");
  const [simTarget, setSimTarget] = useState("");
  const [simBusy, setSimBusy] = useState(false);
  const [simConstraints, setSimConstraints] = useState<{
    [key: string]: { min?: number; max?: number };
  }>({});

  async function handleSimulate(e: ReactFormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!simTarget) return;
    setSimBusy(true);

    const simulationBody: Record<string, unknown> = {
      state_id: stateId,
      steps: parseInt(simSteps, 10) || 12,
      dt: parseFloat(simDt) || 1,
      target_stock_id: parseInt(simTarget, 10),
      with_agent: true,
      agent_session_id: agentSessionId,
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
        <CardHeader label="Simulation Engine" icon="⏵" />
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
            placeholder="12"
          />
          <Input
            label={<>Δ<sub style={{ fontSize: "0.85em", textTransform: "lowercase" }}>t</sub></>}
            value={simDt}
            onChange={setSimDt}
            placeholder="1"
          />
        </div>

        <div className="mb-6">
          <label className="text-[10px] font-bold text-white/40 uppercase tracking-widest mb-2 block">
            Target Stock
          </label>
          <select
            value={simTarget}
            onChange={(e) => setSimTarget(e.target.value)}
            className="w-full bg-white/5 border border-white/10 rounded-lg h-10 px-3 text-sm text-white outline-none focus:border-emerald-500/50 transition-colors"
            required
          >
            <option value="">Select Target...</option>
            {stocks.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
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

        <div className="mt-auto pt-6 flex justify-end border-t border-white/5">
          <GoldBtn type="submit" disabled={simBusy}>
            {simBusy ? (
              "Computing..."
            ) : (
              <>
                <svg className="sm:hidden w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M8 5v14l11-7z" />
                </svg>
                <span className="hidden sm:inline">Execute simulation engine</span>
              </>
            )}
          </GoldBtn>
        </div>
      </form>
    </Card>
  );
}
