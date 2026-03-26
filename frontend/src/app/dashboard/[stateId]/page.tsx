"use client";

import { useEffect, useState, useCallback, type FormEvent } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  getState,
  getStocks,
  getAuxiliaryVariables,
  getFlows,
  createStock,
  createAuxiliaryVariable,
  createFlow,
  createFlowOperand,
  createAuxiliaryVariableOperand,
  deleteStock,
  deleteAuxiliaryVariable,
  deleteFlow,
  simulateState,
  optimizeState,
  type StateRead,
  type StockRead,
  type AuxiliaryVariableRead,
  type FlowRead,
  type SimulationExecutionResponse,
  type OptimizationExecutionResponse,
} from "@/lib/api";
import { getAccessToken } from "@/lib/utils";
import {
  type Operand,
  type Series,
  Shell,
  Card,
  CardHeader,
  Row,
  EditBtn,
  DelBtn,
  Input,
  GoldBtn,
  Hint,
  M,
  ResultPanel,
  ResultKV,
  ResultGroup,
  ResultDivider,
  OperandPicker,
  AuxVarPicker,
  EditVariableModal,
  EditStockModal,
  EditFlowModal,
  PatternsModal,
  AIChatWidget,
  LineChart,
} from "@/lib/components";

/* ─────────────── helpers ─────────────── */

function fmt(v: number | number[] | number[][]): string {
  if (typeof v === "number") return v.toFixed(4);
  if (Array.isArray(v) && typeof v[0] === "number")
    return (v as number[]).map((n) => n.toFixed(4)).join(", ");
  return JSON.stringify(v);
}


/* ═══════════════════════════════════════════════════
   PAGE
   ═══════════════════════════════════════════════════ */

export default function StateDetailPage() {
  const params = useParams();
  const router = useRouter();
  const stateId = Number(params.stateId);

  const [state, setState] = useState<StateRead | null>(null);
  const [stocks, setStocks] = useState<StockRead[]>([]);
  const [auxVars, setAuxVars] = useState<AuxiliaryVariableRead[]>([]);
  const [flows, setFlows] = useState<FlowRead[]>([]);
  const [error, setError] = useState<string | null>(null);

  /* ── edit modals ── */
  const [editingVar, setEditingVar] = useState<AuxiliaryVariableRead | null>(null);
  const [editingStock, setEditingStock] = useState<StockRead | null>(null);
  const [editingFlow, setEditingFlow] = useState<FlowRead | null>(null);

  /* ── data ── */
  const load = useCallback(async () => {
    if (!getAccessToken()) { router.replace("/auth"); return; }
    const [sRes, stRes, avRes, fRes] = await Promise.all([
      getState({ path: { state_id: stateId } }),
      getStocks({ query: { state_id: stateId } }),
      getAuxiliaryVariables({ query: { state_id: stateId } }),
      getFlows({ query: { state_id: stateId } }),
    ]);
    if (sRes.error) { setError("State not found"); return; }
    setState(sRes.data ?? null);
    setStocks(stRes.data ?? []);
    setAuxVars(avRes.data ?? []);
    setFlows(fRes.data ?? []);
  }, [stateId, router]);

  useEffect(() => { void load(); }, [load]);

  /* ── stock form ── */
  const [stockName, setStockName] = useState("");
  const [stockValue, setStockValue] = useState("0");
  async function handleCreateStock(e: FormEvent) {
    e.preventDefault();
    if (!stockName.trim()) return;
    const res = await createStock({ body: { state_id: stateId, name: stockName.trim(), initial_value: parseFloat(stockValue) || 0 } });
    if (res.error) { setError("Failed to create stock"); } else { setStockName(""); setStockValue("0"); await load(); }
  }

  /* ── aux form ── */
  const [avName, setAvName] = useState("");
  const [avValue, setAvValue] = useState("0");
  const [avOp, setAvOp] = useState("");
  const [avOperands, setAvOperands] = useState<Operand[]>([]);
  async function handleCreateAuxVar(e: FormEvent) {
    e.preventDefault();
    if (!avName.trim()) return;
    const res = await createAuxiliaryVariable({ body: { state_id: stateId, name: avName.trim(), value: parseFloat(avValue) || 0, operation: avOp.trim() || null } });
    if (res.error) { setError("Failed to create auxiliary variable"); return; }
    const created = res.data!;
    if (avOp.trim() && avOperands.length > 0) {
      for (let i = 0; i < avOperands.length; i++) {
        const op = avOperands[i];
        await createAuxiliaryVariableOperand({ path: { auxiliary_variable_id: created.id }, body: { auxiliary_variable_id: created.id, operand_stock_id: op.kind === "stock" ? op.id : null, operand_auxiliary_variable_id: op.kind === "aux" ? op.id : null, position: i } });
      }
    }
    setAvName(""); setAvValue("0"); setAvOp(""); setAvOperands([]); await load();
  }

  /* ── flow form ── */
  const [flowName, setFlowName] = useState("");
  const [flowStockId, setFlowStockId] = useState("");
  const [flowOp, setFlowOp] = useState("");
  const [flowOperands, setFlowOperands] = useState<Operand[]>([]);
  async function handleCreateFlow(e: FormEvent) {
    e.preventDefault();
    if (!flowName.trim() || !flowStockId || !flowOp.trim()) return;
    const res = await createFlow({ body: { state_id: stateId, stock_id: parseInt(flowStockId, 10), name: flowName.trim(), operation: flowOp.trim() } });
    if (res.error) { setError("Failed to create flow"); return; }
    const created = res.data!;
    if (flowOperands.length > 0) {
      for (let i = 0; i < flowOperands.length; i++) {
        const op = flowOperands[i];
        await createFlowOperand({ path: { flow_id: created.id }, body: { flow_id: created.id, operand_stock_id: op.kind === "stock" ? op.id : null, operand_auxiliary_variable_id: op.kind === "aux" ? op.id : null, position: i } });
      }
    }
    setFlowName(""); setFlowStockId(""); setFlowOp(""); setFlowOperands([]); await load();
  }

  /* ── simulation ── */
  const [simSteps, setSimSteps] = useState("12");
  const [simDt, setSimDt] = useState("1");
  const [simTarget, setSimTarget] = useState("");
  const [simResult, setSimResult] = useState<SimulationExecutionResponse | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  async function handleSimulate(e: FormEvent) {
    e.preventDefault(); if (!simTarget) return;
    setSimBusy(true); setSimResult(null); setError(null);
    const simulationBody: Record<string, unknown> = {
      state_id: stateId,
      steps: parseInt(simSteps, 10) || 12,
      dt: parseFloat(simDt) || 1,
      target_stock_id: parseInt(simTarget, 10),
      with_agent: true,
      agent_session_id: agentSessionId,
    };
    const res = await simulateState({ body: simulationBody as never });
    if (res.error) {
      setError("Simulation failed.");
    } else {
      setSimResult(res.data ?? null);
      const suggestion = (res.data as unknown as { agent_suggestion?: { status?: "ok" | "warning" | "critical"; findings?: string[]; actions?: string[]; confidence?: number } | null })?.agent_suggestion;
      setLatestAgentSuggestion(suggestion ?? null);
    }
    setSimBusy(false);
  }

  /* ── optimization ── */
  const [optSteps, setOptSteps] = useState("12");
  const [optDt, setOptDt] = useState("1");
  const [optTarget, setOptTarget] = useState("");
  const [optParamIds, setOptParamIds] = useState<number[]>([]);
  const [optMode, setOptMode] = useState<"maximize" | "minimize">("maximize");
  const [optLr, setOptLr] = useState("0.01");
  const [optEpochs, setOptEpochs] = useState("20");
  const [optResult, setOptResult] = useState<OptimizationExecutionResponse | null>(null);
  const [optBusy, setOptBusy] = useState(false);
  const [agentSessionId] = useState(() => `state-${stateId}-${Date.now()}`);
  const [latestAgentSuggestion, setLatestAgentSuggestion] = useState<{
    status?: "ok" | "warning" | "critical";
    findings?: string[];
    actions?: string[];
    confidence?: number;
  } | null>(null);
  const [latestPatternsScore, setLatestPatternsScore] = useState<number | null>(null);
  async function handleOptimize(e: FormEvent) {
    e.preventDefault(); if (!optTarget || optParamIds.length === 0) return;
    setOptBusy(true); setOptResult(null); setError(null);
    const optimizationBody: Record<string, unknown> = {
      state_id: stateId,
      steps: parseInt(optSteps, 10) || 12,
      dt: parseFloat(optDt) || 1,
      target_stock_id: parseInt(optTarget, 10),
      parameter_variable_ids: optParamIds,
      mode: optMode,
      learning_rate: parseFloat(optLr) || 0.01,
      epochs: parseInt(optEpochs, 10) || 20,
      with_agent: true,
      agent_session_id: agentSessionId,
    };
    const res = await optimizeState({ body: optimizationBody as never });
    if (res.error) {
      setError("Optimization failed.");
    } else {
      setOptResult(res.data ?? null);
      const suggestion = (res.data as unknown as { agent_suggestion?: { status?: "ok" | "warning" | "critical"; findings?: string[]; actions?: string[]; confidence?: number } | null })?.agent_suggestion;
      setLatestAgentSuggestion(suggestion ?? null);
    }
    setOptBusy(false);
  }

  /* ── patterns (SINDy) ── */
  const [patternsOpen, setPatternsOpen] = useState(false);

  /* ── loading / error states ── */
  if (error && !state) {
    return (
      <Shell>
        <div className="flex flex-col items-center justify-center py-32 text-center">
          <p className="text-[14px] mb-3" style={{ color: "var(--error)" }}>{error}</p>
          <Link href="/dashboard" className="text-[13px] font-medium" style={{ color: "white" }}>← Back to dashboard</Link>
        </div>
      </Shell>
    );
  }
  if (!state) {
    return (
      <Shell>
        <div className="flex items-center justify-center py-32">
          <div className="flex items-center gap-3">
            <div className="h-4 w-4 rounded-full animate-pulse" style={{ background: "var(--accent)" }} />
            <p className="text-[13px]" style={{ color: "white", opacity: 0.7 }}>Loading…</p>
          </div>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <div className="mx-auto max-w-6xl px-6 pt-10 pb-20">
        {/* ── Header ── */}
        <div className="flex items-start justify-between mb-10">
          <div>
            <Link
              href="/dashboard"
              className="mb-3 inline-flex items-center gap-1.5 text-[12px] font-medium transition-opacity duration-200"
              style={{ color: "black", opacity: 0.7 }}
              onMouseEnter={(e) => (e.currentTarget.style.opacity = "1")}
              onMouseLeave={(e) => (e.currentTarget.style.opacity = "0.7")}
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M10 12L6 8l4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
              Dashboard
            </Link>
            <h1 className="text-[28px] font-semibold tracking-[-0.03em]" style={{ color: "black" }}>
              {state.name}
            </h1>
            {state.description && (
              <p className="mt-1 text-[13px]" style={{ color: "black", opacity: 0.75 }}>{state.description}</p>
            )}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPatternsOpen(true)}
              className="h-[30px] rounded-lg px-3 text-[11px] font-semibold transition-all duration-200"
              style={{ background: "var(--bg-surface)", color: "white", border: "1px solid var(--border-default)" }}
            >
              Get patterns from data
            </button>          </div>
        </div>

        {/* ── Error ── */}
        {error && (
          <div
            className="mb-8 flex items-center justify-between rounded-xl px-4 py-3"
            style={{ background: "rgba(248, 113, 113, 0.08)", border: "1px solid rgba(248, 113, 113, 0.15)" }}
          >
            <p className="text-[13px]" style={{ color: "var(--error)" }}>{error}</p>
            <button onClick={() => setError(null)} className="text-[12px] font-medium underline" style={{ color: "var(--error)", opacity: 0.8 }}>dismiss</button>
          </div>
        )}

        {/* ── Model section label ── */}
        <p className="text-[10px] font-semibold uppercase tracking-[0.15em] mb-4" style={{ color: "white", opacity: 0.5 }}>Model definition</p>

        {/* ── Layout: two-column grid for model entities ── */}
        <div className="grid gap-5 lg:grid-cols-2 lg:items-stretch mb-5">

          {/* ═══ STOCKS ═══ */}
          <Card className="h-full lg:h-[560px] flex flex-col">
            <CardHeader label="Stocks" />
            {stocks.length > 0 && (
              <div className="mb-4 flex-1 min-h-0 overflow-y-auto pr-1">
                {stocks.map((s, i) => (
                  <Row key={s.id} last={i === stocks.length - 1}>
                    <div className="flex-1 min-w-0">
                      <span className="text-[13px] font-medium" style={{ color: "white" }}>{s.name}</span>
                    </div>
                    <span className="text-[12px] font-mono tabular-nums" style={{ color: "white" }}>{s.initial_value}</span>
                    <EditBtn onClick={() => setEditingStock(s)} />
                    <DelBtn onClick={() => deleteStock({ path: { stock_id: s.id } }).then(load)} />
                  </Row>
                ))}
              </div>
            )}
            {stocks.length === 0 && <div className="flex-1" />}
            <form onSubmit={handleCreateStock} className="flex items-end gap-2.5 mt-auto">
              <Input label="Name" value={stockName} onChange={setStockName} placeholder="population" grow required />
              <Input label="Value" value={stockValue} onChange={setStockValue} placeholder="100" w="w-24" />
              <GoldBtn type="submit">Add</GoldBtn>
            </form>
          </Card>

          {/* ═══ AUX VARS ═══ */}
          <Card className="h-full lg:h-[560px] flex flex-col">
            <CardHeader label="Auxiliary Variables" />
            {auxVars.length > 0 && (
              <div className="mb-4 flex-1 min-h-0 overflow-y-auto pr-1">
                {auxVars.map((v, i) => (
                  <Row key={v.id} last={i === auxVars.length - 1}>
                    <div className="flex-1 min-w-0">
                      <span className="text-[13px] font-medium" style={{ color: "white" }}>{v.name}</span>
                      {v.operation && (
                        <span
                          className="ml-2 rounded px-1.5 py-0.5 text-[11px] font-mono"
                          style={{ background: "var(--accent-subtle)", color: "white" }}
                        >
                          {v.operation}
                        </span>
                      )}
                    </div>
                    <span className="text-[12px] font-mono tabular-nums" style={{ color: "white" }}>{v.value}</span>
                    <EditBtn onClick={() => setEditingVar(v)} />
                    <DelBtn onClick={() => deleteAuxiliaryVariable({ path: { variable_id: v.id } }).then(load)} />
                  </Row>
                ))}
              </div>
            )}
            {auxVars.length === 0 && <div className="flex-1" />}
            <form onSubmit={handleCreateAuxVar} className="space-y-2.5 mt-auto">
              <div className="flex items-end gap-2.5">
                <Input label="Name" value={avName} onChange={setAvName} placeholder="birth_rate" grow required />
                <Input label="Value" value={avValue} onChange={setAvValue} placeholder="0.03" w="w-20" />
              </div>
              <Input label="Operation" value={avOp} onChange={setAvOp} placeholder="x0 * x1" grow />
              {avOp.trim() && (
                <OperandPicker
                  operands={avOperands}
                  onChange={setAvOperands}
                  stocks={stocks}
                  auxVars={auxVars}
                />
              )}
              <div className="flex justify-end">
                <GoldBtn type="submit">Add</GoldBtn>
              </div>
              {avOp.trim() && (
                <Hint>
                  Use <M>x0</M>, <M>x1</M>… in the operation. Each maps to the operand at that position.
                </Hint>
              )}
            </form>
          </Card>
        </div>

        {/* ═══ FLOWS (full width) ═══ */}
        <Card className="mb-5">
          <CardHeader label="Flows" />
          {flows.length > 0 && (
            <div className="mb-4">
              {flows.map((f, i) => (
                <Row key={f.id} last={i === flows.length - 1}>
                  <div className="flex-1 min-w-0 flex items-center gap-3">
                    <span className="text-[13px] font-medium" style={{ color: "white" }}>{f.name}</span>
                    {(() => {
                      const targetStock = stocks.find((stock) => stock.id === f.stock_id);
                      return (
                        <span
                          className="rounded-md px-2 py-0.5 text-[10px] font-mono"
                          style={{ background: "var(--bg-surface)", color: "white", opacity: 0.78 }}
                        >
                          → {targetStock?.name ?? `stock ${f.stock_id}`}
                        </span>
                      );
                    })()}
                  </div>
                  <span
                    className="rounded px-1.5 py-0.5 text-[12px] font-mono"
                    style={{ background: "var(--bg-surface)", color: "white" }}
                  >
                    {f.operation}
                  </span>
                  <EditBtn onClick={() => setEditingFlow(f)} />
                  <DelBtn onClick={() => deleteFlow({ path: { flow_id: f.id } }).then(load)} />
                </Row>
              ))}
            </div>
          )}
          <form onSubmit={handleCreateFlow} className="space-y-2.5">
            <div className="flex items-end gap-2.5 flex-wrap">
              <Input label="Name" value={flowName} onChange={setFlowName} placeholder="births" grow required />
              <div>
                <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-widest" style={{ color: "white", opacity: 0.7 }}>Stock</label>
                <select
                  value={flowStockId}
                  onChange={(e) => setFlowStockId(e.target.value)}
                  className="h-[38px] rounded-lg px-3 text-[13px] transition-all duration-200"
                  style={{ background: "var(--bg-surface)", border: "1px solid var(--border-default)", color: "white" }}
                  onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(212, 168, 67, 0.4)")}
                  onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                  required
                >
                  <option value="">Select…</option>
                  {stocks.map((s) => <option key={s.id} value={s.id}>{s.name} (id {s.id})</option>)}
                </select>
              </div>
              <Input label="Operation" value={flowOp} onChange={setFlowOp} placeholder="x0 * x1" grow required />
            </div>
            <OperandPicker
              operands={flowOperands}
              onChange={setFlowOperands}
              stocks={stocks}
              auxVars={auxVars}
            />
            <div className="flex justify-end">
              <GoldBtn type="submit">Add</GoldBtn>
            </div>
            <Hint>
              Use <M>x0</M>, <M>x1</M>… in the operation. Each maps to the operand at that position.
            </Hint>
          </form>
        </Card>

        {/* ── Divider ── */}
        <div className="my-10" style={{ height: "1px", background: "var(--border-default)" }} />

        {/* ── Execution section label ── */}
        <p className="text-[10px] font-semibold uppercase tracking-[0.15em] mb-4" style={{ color: "white", opacity: 0.5 }}>Execution</p>

        {/* ── Execution panels (side by side) ── */}
        <div className="grid gap-5 lg:grid-cols-2 lg:items-start">

          {/* ═══ SIMULATION ═══ */}
          <Card accentBorder="emerald">
            <CardHeader label="Simulate" icon="▹" iconColor="var(--success)" />
            <form onSubmit={handleSimulate} className="space-y-3">
              <div className="flex items-end gap-2.5">
                <Input label="Steps" value={simSteps} onChange={setSimSteps} placeholder="12" w="w-20" />
                <Input label="dt" value={simDt} onChange={setSimDt} placeholder="1" w="w-20" />
                <div className="flex-1">
                  <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-widest" style={{ color: "white", opacity: 0.7 }}>Target stock</label>
                  <select
                    value={simTarget}
                    onChange={(e) => setSimTarget(e.target.value)}
                    className="w-full h-[38px] rounded-lg px-3 text-[13px] transition-all duration-200"
                    style={{ background: "var(--bg-surface)", border: "1px solid var(--border-default)", color: "white" }}
                    onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(52, 211, 153, 0.4)")}
                    onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                    required
                  >
                    <option value="">Select…</option>
                    {stocks.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
              </div>
              <button
                type="submit"
                disabled={simBusy}
                className="w-full rounded-lg py-2.5 text-[13px] font-semibold transition-all duration-200 disabled:opacity-40"
                style={{ background: "rgba(52, 211, 153, 0.12)", color: "var(--success)", border: "1px solid rgba(52, 211, 153, 0.2)" }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(52, 211, 153, 0.2)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "rgba(52, 211, 153, 0.12)")}
              >
                {simBusy ? "Running…" : "Run simulation"}
              </button>
            </form>
            {simResult && (
              <>
                <ResultPanel>
                  <ResultKV label="Target" value={`${simResult.target_stock_name} = ${fmt(simResult.target_value)}`} accent />
                  <ResultDivider />
                  <ResultGroup label="Final stocks">
                    {Object.entries(simResult.final_stocks).map(([n, v]) => <ResultKV key={n} label={n} value={fmt(v)} />)}
                  </ResultGroup>
                  {simResult.gradients && Object.keys(simResult.gradients).length > 0 && (
                    <>
                      <ResultDivider />
                      <ResultGroup label="Gradients">
                        {Object.entries(simResult.gradients).map(([n, v]) => <ResultKV key={n} label={n} value={fmt(v)} />)}
                      </ResultGroup>
                    </>
                  )}
                </ResultPanel>
                {simResult.history && Object.keys(simResult.history).length > 0 && (
                  <>
                    <p className="mt-4 mb-1 text-[10px] font-semibold uppercase tracking-[0.1em]" style={{ color: "white", opacity: 0.6 }}>Stock evolution</p>
                    <LineChart
                      series={Object.entries(simResult.history)
                        .filter(([name]) => stocks.some((s) => s.name === name))
                        .map(([name, values]): Series => ({ name, values: (values as number[]) }))}
                      x_label="Step"
                      y_label="Value"
                    />
                  </>
                )}
              </>
            )}
          </Card>

          {/* ═══ OPTIMIZATION ═══ */}
          <Card accentBorder="violet">
            <CardHeader label="Optimize" icon="◎" iconColor="var(--info)" />
            <form onSubmit={handleOptimize} className="space-y-3">
              <div className="flex items-end gap-2.5">
                <Input label="Steps" value={optSteps} onChange={setOptSteps} placeholder="12" w="w-20" />
                <Input label="dt" value={optDt} onChange={setOptDt} placeholder="1" w="w-20" />
                <div className="flex-1">
                  <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-widest" style={{ color: "white", opacity: 0.7 }}>Target stock</label>
                  <select
                    value={optTarget}
                    onChange={(e) => setOptTarget(e.target.value)}
                    className="w-full h-[38px] rounded-lg px-3 text-[13px] transition-all duration-200"
                    style={{ background: "var(--bg-surface)", border: "1px solid var(--border-default)", color: "white" }}
                    onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(129, 140, 248, 0.4)")}
                    onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                    required
                  >
                    <option value="">Select…</option>
                    {stocks.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
              </div>
              <div className="flex items-end gap-2.5">
                <div className="flex-1 min-w-0">
                  <AuxVarPicker
                    label="Parameters (leafs)"
                    selectedIds={optParamIds}
                    onChange={setOptParamIds}
                    auxVars={auxVars.filter((a) => !a.operation)}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-widest" style={{ color: "white", opacity: 0.7 }}>Mode</label>
                  <select
                    value={optMode}
                    onChange={(e) => setOptMode(e.target.value as "maximize" | "minimize")}
                    className="h-[38px] rounded-lg px-3 text-[13px] transition-all duration-200"
                    style={{ background: "var(--bg-surface)", border: "1px solid var(--border-default)", color: "white" }}
                    onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(129, 140, 248, 0.4)")}
                    onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                  >
                    <option value="maximize">maximize</option>
                    <option value="minimize">minimize</option>
                  </select>
                </div>
              </div>
              <div className="flex items-end gap-2.5">
                <Input label="Learning rate" value={optLr} onChange={setOptLr} placeholder="0.01" grow />
                <Input label="Epochs" value={optEpochs} onChange={setOptEpochs} placeholder="20" w="w-20" />
              </div>
              <button
                type="submit"
                disabled={optBusy}
                className="w-full rounded-lg py-2.5 text-[13px] font-semibold transition-all duration-200 disabled:opacity-40"
                style={{ background: "rgba(129, 140, 248, 0.12)", color: "var(--info)", border: "1px solid rgba(129, 140, 248, 0.2)" }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(129, 140, 248, 0.2)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "rgba(129, 140, 248, 0.12)")}
              >
                {optBusy ? "Optimizing…" : "Run optimization"}
              </button>
            </form>
            {optResult && (
              <>
                <ResultPanel>
                  <ResultKV label="Target" value={`${optResult.target_stock_name} = ${fmt(optResult.target_value)}`} accent />
                  <ResultDivider />
                  <ResultGroup label="Optimized parameters">
                    {Object.entries(optResult.optimized_parameters).map(([n, v]) => <ResultKV key={n} label={n} value={fmt(v)} />)}
                  </ResultGroup>
                </ResultPanel>
                {optResult.epoch_history && Object.keys(optResult.epoch_history).length > 0 && (() => {
                  const history = optResult.epoch_history as unknown as Record<string, number[]>;
                  const target_series = history[optResult.target_stock_name];
                  const parameter_series = Object.entries(history)
                    .filter(([name]) => name !== optResult.target_stock_name)
                    .map(([name, values]): Series => ({ name, values }));
                  return (
                    <>
                      {target_series && (
                        <>
                          <p className="mt-4 mb-1 text-[10px] font-semibold uppercase tracking-[0.1em]" style={{ color: "white", opacity: 0.6 }}>Target convergence</p>
                          <LineChart
                            series={[{ name: optResult.target_stock_name, values: target_series }]}
                            x_label="Epoch"
                            y_label={optResult.target_stock_name}
                          />
                        </>
                      )}
                      {parameter_series.length > 0 && (
                        <>
                          <p className="mt-4 mb-1 text-[10px] font-semibold uppercase tracking-[0.1em]" style={{ color: "white", opacity: 0.6 }}>Parameter trajectories</p>
                          <LineChart
                            series={parameter_series}
                            x_label="Epoch"
                            y_label="Value"
                            height={200}
                          />
                        </>
                      )}
                    </>
                  );
                })()}
              </>
            )}
          </Card>
        </div>
      </div>

      {/* ── Edit modals ── */}
      {editingVar && (
        <EditVariableModal
          variable={editingVar}
          stocks={stocks}
          auxVars={auxVars}
          onClose={() => setEditingVar(null)}
          onSaved={() => { setEditingVar(null); load(); }}
        />
      )}
      {editingStock && (
        <EditStockModal
          stock={editingStock}
          onClose={() => setEditingStock(null)}
          onSaved={() => { setEditingStock(null); load(); }}
        />
      )}
      {editingFlow && (
        <EditFlowModal
          flow={editingFlow}
          stocks={stocks}
          auxVars={auxVars}
          onClose={() => setEditingFlow(null)}
          onSaved={() => { setEditingFlow(null); load(); }}
        />
      )}
      <PatternsModal
        open={patternsOpen}
        stateId={stateId}
        agentSessionId={agentSessionId}
        onClose={() => setPatternsOpen(false)}
        onApplied={load}
        onSuggestion={(suggestion) => setLatestAgentSuggestion(suggestion ?? null)}
        onPatternsScore={setLatestPatternsScore}
      />
      <AIChatWidget
        stateId={stateId}
        sessionId={agentSessionId}
        targetLabel={optResult?.target_stock_name ?? simResult?.target_stock_name}
        targetValue={optResult ? fmt(optResult.target_value) : simResult ? fmt(simResult.target_value) : undefined}
        optimizationSummary={
          optResult
            ? Object.entries(optResult.optimized_parameters).map(([name, value]) => `${name}=${fmt(value)}`)
            : undefined
        }
        patternsScore={latestPatternsScore}
        latestSuggestion={latestAgentSuggestion}
      />
    </Shell>
  );
}
