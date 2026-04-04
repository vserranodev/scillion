"use client";

import { useEffect, useState, useCallback, type FormEvent } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  getState,
  getStocks,
  getAuxiliaryVariables,
  getFlows,
  getFlowOperands,
  getAuxiliaryVariableOperands,
  deleteStock,
  deleteAuxiliaryVariable,
  deleteFlow,
  simulateState,
  optimizeState,
  getSimulations,
  getOptimizations,
  deleteSimulation,
  type StateRead,
  type StockRead,
  type AuxiliaryVariableRead,
  type FlowRead,
  type OptimizationExecutionResponse,
  type ChatRead,
  type SimulationRead,
} from "@/lib/api";
import { getAccessToken, clearAccessToken, logoutSession } from "@/lib/utils";
import {
  Shell,
  Card,
  CardHeader,
  Row,
  EditBtn,
  DelBtn,
  Input,
  GoldBtn,
  AuxVarPicker,
  EditVariableModal,
  EditStockModal,
  EditFlowModal,
  PatternsModal,
  AIChatWidget,
  InfoModal,
  TutorialContent,
  TheoryContent,
  type SimRun,
  toNamedFormula,
  type Operand,
  NoticeToast,
  SimulationHistoryPanel,
  SimulationResultsModal,
} from "@/lib/components";

/* ─────────────── helpers ─────────────── */

function fmt(v: number | number[] | number[][]): string {
  if (typeof v === "number") return v.toFixed(2);
  if (Array.isArray(v) && typeof v[0] === "number")
    return (v as number[]).map((n) => n.toFixed(2)).join(", ");
  return JSON.stringify(v);
}


/* ═══════════════════════════════════════════════════
   PAGE
   ═══════════════════════════════════════════════════ */

export default function StateDetailPage() {
  const [isInfoOpen, setIsInfoOpen] = useState(false);
  const params = useParams();
  const router = useRouter();
  const stateId = Number(params.stateId);

  const [state, setState] = useState<StateRead | null>(null);
  const [stocks, setStocks] = useState<StockRead[]>([]);
  const [auxVars, setAuxVars] = useState<AuxiliaryVariableRead[]>([]);
  const [flows, setFlows] = useState<FlowRead[]>([]);
  const [operandMap, setOperandMap] = useState<Record<string, Operand[]>>({});
  const [error, setError] = useState<string | null>(null);

  const [activeChat, setActiveChat] = useState<ChatRead | null>(null);

  /* ── edit modals ── */
  const [editingVar, setEditingVar] = useState<AuxiliaryVariableRead | null>(null);
  const [editingStock, setEditingStock] = useState<StockRead | null>(null);
  const [editingFlow, setEditingFlow] = useState<FlowRead | null>(null);

  /* ── auth handling ── */
  const handleAuthError = useCallback(async () => {
    console.warn("Session expired. Redirecting...");
    clearAccessToken();
    try {
      if (typeof logoutSession === "function") {
        await logoutSession();
      }
    } catch (e) {
      // Ignorar error de red en logout
    }
    router.replace("/");
  }, [router]);

  /* ── data ── */
  const load = useCallback(async () => {
    if (!getAccessToken()) { await handleAuthError(); return; }
    
    const [sRes, stRes, avRes, fRes] = await Promise.all([
      getState({ path: { state_id: stateId } }),
      getStocks({ query: { state_id: stateId } }),
      getAuxiliaryVariables({ query: { state_id: stateId } }),
      getFlows({ query: { state_id: stateId } }),
    ]);

    const authFailed = [sRes, stRes, avRes, fRes].some(
      r => r.response?.status === 401 || r.response?.status === 403
    );

    if (authFailed) {
      await handleAuthError();
      return;
    }

    if (sRes.error) { setError("State not found"); return; }
    const loadedStocks = stRes.data ?? [];
    const loadedAuxVars = avRes.data ?? [];
    const loadedFlows = fRes.data ?? [];
    setState(sRes.data ?? null);
    setStocks(loadedStocks);
    setAuxVars(loadedAuxVars);
    setFlows(loadedFlows);

    // Fetch operands for all flows and aux vars in parallel to resolve formula display
    const [flowOpResults, auxOpResults] = await Promise.all([
      Promise.all(loadedFlows.filter(f => f.operation).map(f =>
        getFlowOperands({ path: { flow_id: f.id } }).then(r => ({ id: f.id, data: r.data ?? [] }))
      )),
      Promise.all(loadedAuxVars.filter(a => a.operation).map(a =>
        getAuxiliaryVariableOperands({ path: { auxiliary_variable_id: a.id } }).then(r => ({ id: a.id, data: r.data ?? [] }))
      )),
    ]);
    const newMap: Record<string, Operand[]> = {};
    for (const { id, data } of flowOpResults) {
      const sorted = [...data].sort((a, b) => a.position - b.position);
      newMap[`flow_${id}`] = sorted.map(op => {
        if (op.operand_stock_id != null) {
          const s = loadedStocks.find(s => s.id === op.operand_stock_id);
          return { kind: "stock" as const, id: op.operand_stock_id, name: s?.name ?? `x${op.position}` };
        }
        const a = loadedAuxVars.find(a => a.id === op.operand_auxiliary_variable_id);
        return { kind: "aux" as const, id: op.operand_auxiliary_variable_id!, name: a?.name ?? `x${op.position}` };
      });
    }
    for (const { id, data } of auxOpResults) {
      const sorted = [...data].sort((a, b) => a.position - b.position);
      newMap[`aux_${id}`] = sorted.map(op => {
        if (op.operand_stock_id != null) {
          const s = loadedStocks.find(s => s.id === op.operand_stock_id);
          return { kind: "stock" as const, id: op.operand_stock_id, name: s?.name ?? `x${op.position}` };
        }
        const a = loadedAuxVars.find(a => a.id === op.operand_auxiliary_variable_id);
        return { kind: "aux" as const, id: op.operand_auxiliary_variable_id!, name: a?.name ?? `x${op.position}` };
      });
    }
    setOperandMap(newMap);
  }, [stateId, handleAuthError]);

  useEffect(() => { void load(); }, [load]);

  /* ── load past simulations ── */
  useEffect(() => {
    async function loadPastSimulations() {
      if (!getAccessToken()) return;
      const res = await getSimulations({ query: { state_id: stateId } });
      console.log("getSimulations response:", res);
      if (res.data && Array.isArray(res.data)) {
        const past = res.data
          .filter(sim => sim.results && typeof sim.results === 'object')
          .map((sim) => {
            const results = sim.results as Record<string, unknown>;
            if (!results.history || !results.gradients) return null;
            return {
              state_id: results.state_id as number,
              target_stock_id: results.target_stock_id as number,
              target_stock_name: results.target_stock_name as string,
              target_value: results.target_value,
              final_stocks: (results.final_stocks ?? {}) as Record<string, unknown>,
              history: (results.history ?? {}) as Record<string, (number | number[] | number[][])[]>,
              gradients: (results.gradients ?? {}) as Record<string, unknown>,
              agent_suggestion: (results.agent_suggestion ?? null),
              runAt: sim.created_at || new Date().toISOString(),
              simulationId: sim.id,
            };
          })
          .filter((x) => x !== null) as SimRun[];
        console.log("Processed past simulations:", past.length);
        if (past.length > 0) {
          setSimHistory(past);
          setSimResult(past[0]);
          setActiveResultTab("sim");
        }
      } else {
        console.log("No simulation data returned or invalid format");
      }
    }
    void loadPastSimulations();
  }, [stateId]);

  /* ── delete simulation ── */
  const handleDeleteSimulation = async (sim: SimRun) => {
    if (!sim.simulationId) return;
    await deleteSimulation({ path: { simulation_id: sim.simulationId } });
    setSimHistory(prev => prev.filter(s => s.simulationId !== sim.simulationId));
    if (simResult?.simulationId === sim.simulationId) {
      setSimResult(simHistory.find(s => s.simulationId !== sim.simulationId) ?? null);
    }
  };

  /* ── creation modals ── */
  const [creatingStock, setCreatingStock] = useState(false);
  const [creatingVar, setCreatingVar] = useState(false);
  const [creatingFlow, setCreatingFlow] = useState(false);

  /* ── agent session fix ── */
  const [agentSessionId, setAgentSessionId] = useState<string>("");

  useEffect(() => {
    // FIX: localStorage access only on client
    const key = `agentSession-${stateId}`;
    const stored = localStorage.getItem(key);
    const id = stored || `state-${stateId}-${Date.now()}`;
    
    if (!stored) localStorage.setItem(key, id);
    
    setAgentSessionId(id);
    localStorage.setItem("lastAgentStateId", String(stateId));
    localStorage.setItem("lastAgentSessionId", id);
  }, [stateId]);

  /* ── simulation ── */
  const [simSteps, setSimSteps] = useState("12");
  const [simDt, setSimDt] = useState("1");
  const [simTarget, setSimTarget] = useState("");
  const [simResult, setSimResult] = useState<SimRun | null>(null);
  const [simHistory, setSimHistory] = useState<SimRun[]>([]);
  const [activeResultTab, setActiveResultTab] = useState<"sim" | "opt">("sim");
  const [simBusy, setSimBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeAction, setNoticeAction] = useState<{ label: string; onClick: () => void } | undefined>(undefined);
  const [showSimHistoryModal, setShowSimHistoryModal] = useState(false);
  const [showSimResultsModal, setShowSimResultsModal] = useState(false);
  const [selectedSimulation, setSelectedSimulation] = useState<SimulationRead | null>(null);
  async function handleSimulate(e: FormEvent) {
    e.preventDefault(); if (!simTarget) return;
    setSimBusy(true); setError(null);
    const simulationBody: Record<string, unknown> = {
      state_id: stateId,
      steps: parseInt(simSteps, 10) || 12,
      dt: parseFloat(simDt) || 1,
      target_stock_id: parseInt(simTarget, 10),
      with_agent: true,
      agent_session_id: agentSessionId,
    };
    const res = await simulateState({ body: simulationBody as never });
    if (res.response?.status === 401) { await handleAuthError(); return; }
    if (res.error) {
      setError("Simulation failed.");
    } else {
      const run: SimRun = { ...(res.data as NonNullable<typeof res.data>), runAt: new Date().toISOString() };
      setSimResult(run);
      setSimHistory((prev) => [run, ...prev].slice(0, 5));
      setActiveResultTab("sim");
      setNotice("✓ Simulation completed successfully!");
      setNoticeAction({
        label: "View results",
        onClick: () => setShowSimHistoryModal(true),
      });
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
    if (res.response?.status === 401) { await handleAuthError(); return; }
    if (res.error) {
      setError("Optimization failed.");
    } else {
      setOptResult(res.data ?? null);
      setActiveResultTab("opt");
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
  if (!state) return <Shell><div className="py-20 text-center opacity-50 text-white">Initializing engine...</div></Shell>;

  return (
    <Shell>
      {/* Toast Notification */}
      <NoticeToast
        message={notice}
        onClose={() => setNotice(null)}
        tone="success"
        action={noticeAction}
      />

      {/* Simulation Results Modal */}
      {showSimResultsModal && selectedSimulation && selectedSimulation.state_id === stateId && (
        <SimulationResultsModal
          simulation={selectedSimulation}
          onClose={() => setShowSimResultsModal(false)}
          stocks={stocks}
          parameters={auxVars}
          flows={flows}
        />
      )}

      {/* Simulation History Panel Modal */}
      {showSimResultsModal && !selectedSimulation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center dv-overlay-in p-4" onClick={() => setShowSimResultsModal(false)}>
          <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }} />
          <div
            className="relative w-full max-w-md rounded-2xl p-6 dv-scale-in"
            style={{ background: "var(--bg-raised)", border: "1px solid var(--border-subtle)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-[14px] font-semibold" style={{ color: "white" }}>
                Simulation history
              </h3>
              <button
                type="button"
                onClick={() => setShowSimResultsModal(false)}
                className="text-[18px] leading-none transition-opacity duration-150"
                style={{ color: "white", opacity: 0.4 }}
                onMouseEnter={(e) => (e.currentTarget.style.opacity = "1")}
                onMouseLeave={(e) => (e.currentTarget.style.opacity = "0.4")}
              >
                ×
              </button>
            </div>
            <SimulationHistoryPanel
              stateId={stateId}
              onSelectSimulation={(sim) => {
                setSelectedSimulation(sim);
              }}
            />
          </div>
        </div>
      )}

      <div className="mx-auto max-w-7xl px-4 sm:px-8 pt-8 sm:pt-12 pb-20 sm:pb-32">
        {/* ── Header ── */}
        <header className="mb-12 flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/5 pb-8">
        <div className="space-y-1">
          <div className="flex items-center gap-4">
            <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-white">{state.name}</h1>
            {/* BOTÓN DE INFO AQUÍ */}
            <button 
              onClick={() => setIsInfoOpen(true)}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white/5 border border-white/10 text-white/60 hover:text-white hover:bg-white/10 hover:border-white/20 transition-all mt-1"
              title="How it works"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="12" y1="16" x2="12" y2="12"></line>
                <line x1="12" y1="8" x2="12.01" y2="8"></line>
              </svg>
            </button>
          </div>
          <p className="text-sm text-white/40 max-w-2xl">{state.description || "No system definition provided."}</p>
        </div>
        
        <button
          onClick={() => setPatternsOpen(true)}
          className="flex items-center gap-2 rounded-full bg-white/5 px-3 sm:px-5 py-2.5 text-[11px] sm:text-[12px] font-bold text-white border border-white/10 hover:bg-white/10 transition-all hover:scale-[1.02] active:scale-95 whitespace-nowrap"
        >
          <span className="text-amber-500">◈</span> <span className="hidden sm:inline">Pattern recognition from data (BETA)</span><span className="sm:hidden">Pattern recognition from data (BETA)</span>
        </button> 
      </header>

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


      {/* ── Information Panel (Tutorial/Theory) ── */}
      <InfoModal isOpen={isInfoOpen} onClose={() => setIsInfoOpen(false)} />


        {/* ── Grid: System Entities (Fixed Height & Scrollable) ── */}
        <section className="mb-12 grid grid-cols-1 gap-6 lg:grid-cols-3">
          
          {/* STOCKS CARD */}
          <Card className="group relative flex flex-col border-white/5 bg-white/[0.02] h-[280px] sm:h-[360px] lg:h-[400px]">
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-500/50 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
            <CardHeader label="Stocks" icon={
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="7" width="20" height="14" rx="2" ry="2"/>
                <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/>
                <line x1="12" y1="12" x2="12" y2="17"/>
                <line x1="9" y1="14.5" x2="15" y2="14.5"/>
              </svg>
            } count={stocks.length} />
            
            {/* Scrollable Container */}
            <div className="mt-4 flex-1 overflow-y-auto pr-1 space-y-1 custom-scrollbar">
              {stocks.map((s) => (
                <Row key={s.id} className="group/row hover:bg-white/[0.03] transition-colors rounded-lg px-2">
                  <div className="flex flex-1 flex-col">
                    <span className="text-sm font-medium text-white/90">{s.name}</span>
                    <span className="text-[10px] font-mono text-white/30">Initial State</span>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="font-mono text-sm text-amber-500/90">{s.initial_value}</span>
                    <div className="flex opacity-0 group-hover/row:opacity-100 transition-opacity">
                      <EditBtn onClick={() => setEditingStock(s)} />
                      <DelBtn onClick={() => deleteStock({ path: { stock_id: s.id } }).then(load)} />
                    </div>
                  </div>
                </Row>
              ))}
            </div>
            
            <button onClick={() => setCreatingStock(true)} className="mt-4 w-full py-3 border border-dashed border-white/10 rounded-xl text-[10px] font-bold text-white/30 hover:border-white/20 hover:text-white/60 transition-all flex-shrink-0">
              + INITIALIZE STOCK
            </button>
          </Card>

          {/* AUX VARS CARD (Parameters) */}
          <Card className="group relative flex flex-col border-white/5 bg-white/[0.02] h-[260px] sm:h-[320px] lg:h-[400px]">
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-blue-500/50 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
            <CardHeader label="Parameters" icon="ƒ" count={auxVars.length} />
            
            {/* Scrollable Container */}
            <div className="mt-4 flex-1 overflow-y-auto pr-1 space-y-1 custom-scrollbar">
              {auxVars.map((v) => (
                <Row key={v.id} className="group/row hover:bg-white/[0.03] transition-colors rounded-lg px-2">
                  <div className="flex flex-1 flex-col">
                    <span className="text-sm font-medium text-white/90">{v.name}</span>
                    <code className="text-[9px] text-blue-400/70 truncate max-w-[120px]">{v.operation ? toNamedFormula(v.operation, operandMap[`aux_${v.id}`] ?? []) : "Constant"}</code>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="font-mono text-sm text-white/60">{v.value}</span>
                    <div className="flex opacity-0 group-hover/row:opacity-100 transition-opacity">
                      <EditBtn onClick={() => setEditingVar(v)} />
                      <DelBtn onClick={() => deleteAuxiliaryVariable({ path: { variable_id: v.id } }).then(load)} />
                    </div>
                  </div>
                </Row>
              ))}
            </div>

            <button onClick={() => setCreatingVar(true)} className="mt-4 w-full py-3 border border-dashed border-white/10 rounded-xl text-[10px] font-bold text-white/30 hover:border-white/20 hover:text-white/60 transition-all flex-shrink-0">
              + DEFINE PARAMETER
            </button>
          </Card>

          {/* FLOWS CARD (Dynamics) */}
          <Card className="group relative flex flex-col border-white/5 bg-white/[0.02] h-[260px] sm:h-[320px] lg:h-[400px]">
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-500/50 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
            <CardHeader label="Flow dynamics" icon="⇄" count={flows.length} />
            
            {/* Scrollable Container */}
            <div className="mt-4 flex-1 overflow-y-auto pr-1 space-y-3 custom-scrollbar">
              {flows.map((f) => (
                <div key={f.id} className="p-3 rounded-xl bg-white/[0.03] border border-white/5 hover:border-emerald-500/30 transition-all">
                  <div className="flex justify-between items-start mb-2">
                    <span className="text-xs font-bold text-white/80">{f.name}</span>
                    <div className="flex gap-1">
                      <EditBtn onClick={() => setEditingFlow(f)} />
                      <DelBtn onClick={() => deleteFlow({ path: { flow_id: f.id } }).then(load)} />
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] font-mono text-emerald-500/80 mb-2">
                    <span>Δt</span>
                    <div className="h-px flex-1 bg-emerald-500/20" />
                    <span>{stocks.find(s => s.id === f.stock_id)?.name}</span>
                  </div>
                  <code className="block p-2 bg-black/20 rounded text-[11px] text-white/50 truncate">{f.operation ? toNamedFormula(f.operation, operandMap[`flow_${f.id}`] ?? []) : ""}</code>
                </div>
              ))}
            </div>

            <button onClick={() => setCreatingFlow(true)} className="mt-4 w-full py-3 border border-dashed border-white/10 rounded-xl text-[10px] font-bold text-white/30 hover:border-white/20 hover:text-white/60 transition-all flex-shrink-0">
              + MAP FLOW DYNAMIC
            </button>
          </Card>

        </section>
        {/* ── Divider ── */}
        <div className="my-10" style={{ height: "1px", background: "var(--border-default)" }} />

        {/* ── Execution Engines ── */}
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
          
          {/* ── SIMULATION PANEL ── */}
        <Card accentBorder="emerald" className="bg-[#0a0c12] border-emerald-500/10 shadow-2xl shadow-emerald-500/5 flex flex-col">
          <div className="flex items-center justify-between pb-4 border-b border-white/5">
            <CardHeader label="Simulation Engine" icon="⏵" />
            <div className="flex items-center gap-2">
              {simHistory.length > 0 && (
                <button
                  onClick={() => setShowSimHistoryModal(true)}
                  className="flex items-center justify-center w-8 h-8 rounded-lg transition-colors"
                  style={{
                    background: "rgba(255,255,255,0.05)",
                    color: "rgba(255,255,255,0.6)",
                  }}
                  title="Browse all simulations"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="1"></circle>
                    <circle cx="19" cy="12" r="1"></circle>
                    <circle cx="5" cy="12" r="1"></circle>
                  </svg>
                </button>
              )}
            </div>
          </div>

          <form onSubmit={handleSimulate} className="mt-6 flex-1 flex flex-col">
            {/* Stacked Inputs para mayor recorrido vertical */}
            <div className="flex flex-col gap-5 mb-6">
              <Input 
                label="STEPS" 
                value={simSteps} 
                onChange={setSimSteps} 
                placeholder="12"
              />
              <Input
                label={<>Δ<sub style={{fontSize: "0.85em", textTransform: "lowercase"}}>t</sub></>}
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
                {stocks.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>

            <div className="mt-auto pt-6 flex justify-end border-t border-white/5">
              <GoldBtn type="submit" disabled={simBusy}>
                {simBusy ? "Computing..." : <><span className="hidden sm:inline">Execute simulation engine</span></>}
              </GoldBtn>
            </div>
          </form>
        </Card>

          {/* OPTIMIZATION PANEL */}
          <div className="relative">
          {process.env.NEXT_PUBLIC_DEBUG?.toLowerCase() === "false" && (
            <div className="absolute inset-0 z-10 rounded-2xl flex flex-col items-center justify-center gap-3 backdrop-blur-[2px]"
              style={{ background: "rgba(7,10,20,0.72)", border: "1px solid rgba(129,140,248,0.25)" }}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="rgba(129,140,248,0.7)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
              </svg>
              <p className="text-[12px] font-semibold" style={{ color: "rgba(255,255,255,0.7)" }}>Upgrade to unlock</p>
              <p className="text-[10px] text-center max-w-[160px]" style={{ color: "rgba(255,255,255,0.35)" }}>Optimization engine is only available on personalized plans.</p>
            </div>
          )}
          <Card accentBorder="violet" className="bg-[#0a0c12] border-violet-500/10 shadow-2xl shadow-violet-500/5 flex flex-col">
            <CardHeader label="Optimization engine" icon="◎" />
            <form onSubmit={handleOptimize} className="mt-6 flex-1 flex flex-col space-y-4">
              <div className="flex flex-col gap-5 mb-2">
                <Input
                  label="STEPS"
                  value={optSteps}
                  onChange={setOptSteps}
                  placeholder="12"
                />
                <Input
                  label={<>Δ<sub style={{fontSize: "0.85em", textTransform: "lowercase"}}>t</sub></>}
                  value={optDt}
                  onChange={setOptDt}
                  placeholder="1"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Input label="EPOCHS" value={optEpochs} onChange={setOptEpochs} />
                <Input label="LR" value={optLr} onChange={setOptLr} />
              </div>
              <AuxVarPicker
                label="TRAINABLE PARAMETERS" 
                selectedIds={optParamIds} 
                onChange={setOptParamIds} 
                auxVars={auxVars.filter(a => !a.operation)} 
              />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold text-white/40 uppercase tracking-widest mb-2 block">Mode</label>
                  <select value={optMode} onChange={(e:any) => setOptMode(e.target.value)} className="w-full h-10 bg-white/5 border border-white/10 rounded-lg px-3 text-sm text-white outline-none focus:border-violet-500/50">
                    <option value="maximize">Max</option>
                    <option value="minimize">Min</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-white/40 uppercase tracking-widest mb-2 block">Target</label>
                  <select value={optTarget} onChange={(e) => setOptTarget(e.target.value)} className="w-full h-10 bg-white/5 border border-white/10 rounded-lg px-3 text-sm text-white outline-none focus:border-violet-500/50">
                    <option value="">Stock</option>
                    {stocks.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
              </div>

              {/* RE-DESIGNED BUTTON: Adjusted and Gold */}
              <div className="mt-auto pt-4 flex justify-end border-t border-white/5">
                <GoldBtn
                  type="submit"
                  disabled={optBusy}
                >
                  {optBusy ? (
                    <span className="flex items-center gap-2">
                      <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                      </svg>
                      Optimizing...
                    </span>
                  ) : (
                    <span className="flex items-center gap-2">
                      <span className="hidden sm:inline"> Execute optimization engine</span>
                    </span>
                  )}
                </GoldBtn>
              </div>
            </form>

          </Card>
          </div>
        </div>
      </div>

      {/* ── Modals ── */}
      {creatingStock && (
        <EditStockModal mode="create" stateId={stateId} onClose={() => setCreatingStock(false)} onSaved={() => { setCreatingStock(false); load(); }} />
      )}
      {editingStock && (
        <EditStockModal mode="edit" stock={editingStock} onClose={() => setEditingStock(null)} onSaved={() => { setEditingStock(null); load(); }} />
      )}
      {creatingVar && (
        <EditVariableModal mode="create" stateId={stateId} stocks={stocks} auxVars={auxVars} onClose={() => setCreatingVar(false)} onSaved={() => { setCreatingVar(false); load(); }} />
      )}
      {editingVar && (
        <EditVariableModal mode="edit" variable={editingVar} stocks={stocks} auxVars={auxVars} onClose={() => setEditingVar(null)} onSaved={() => { setEditingVar(null); load(); }} />
      )}
      {creatingFlow && (
        <EditFlowModal mode="create" stateId={stateId} stocks={stocks} auxVars={auxVars} onClose={() => setCreatingFlow(false)} onSaved={() => { setCreatingFlow(false); load(); }} />
      )}
      {editingFlow && (
        <EditFlowModal mode="edit" flow={editingFlow} stocks={stocks} auxVars={auxVars} onClose={() => setEditingFlow(null)} onSaved={() => { setEditingFlow(null); load(); }} />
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
      {showSimHistoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center dv-overlay-in p-4" onClick={() => setShowSimHistoryModal(false)}>
          <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }} />
          <div
            className="relative w-full max-w-2xl max-h-[90vh] rounded-2xl overflow-auto dv-scale-in flex flex-col p-6"
            style={{ background: "var(--bg-raised)", border: "1px solid var(--border-subtle)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[14px] font-semibold text-white">Simulation history</h2>
              <button
                type="button"
                onClick={() => setShowSimHistoryModal(false)}
                className="text-[18px] leading-none transition-opacity duration-150"
                style={{ color: "white", opacity: 0.4 }}
                onMouseEnter={(e) => (e.currentTarget.style.opacity = "1")}
                onMouseLeave={(e) => (e.currentTarget.style.opacity = "0.4")}
              >
                ×
              </button>
            </div>
            <SimulationHistoryPanel
              stateId={stateId}
              onSelectSimulation={(sim) => {
                setSelectedSimulation(sim);
                setShowSimHistoryModal(false);
                setShowSimResultsModal(true);
              }}
            />
          </div>
        </div>
      )}

      {showSimResultsModal && selectedSimulation && selectedSimulation.state_id === stateId && (
        <SimulationResultsModal
          simulation={selectedSimulation}
          onClose={() => setShowSimResultsModal(false)}
          stocks={stocks}
          parameters={auxVars}
          flows={flows}
        />
      )}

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
        onDataChanged={load}
      />
    </Shell>
  );
}