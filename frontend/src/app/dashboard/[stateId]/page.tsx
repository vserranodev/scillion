"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  getState,
  getStocks,
  getAuxiliaryVariables,
  getFlows,
  deleteStock,
  deleteAuxiliaryVariable,
  deleteFlow,
  type StateRead,
  type StockRead,
  type AuxiliaryVariableRead,
  type FlowRead,
  type ChatRead,
} from "@/lib/api";
import { getAccessToken, clearAccessToken, logoutSession, formatNumber, compactNumber } from "@/lib/utils";
import {
  Shell,
  Card,
  CardHeader,
  Row,
  EditBtn,
  DelBtn,
  ConfirmModal,
  EditVariableModal,
  EditStockModal,
  EditFlowModal,
  AIChatWidget,
  UserSettingsWidget,
  ExpandableText,
  InfoButton,
} from "@/lib/components";
import { ModelStructureGraph } from "@/lib/components/model-structure-graph";

/* ═══════════════════════════════════════════════════
   PAGE
   ═══════════════════════════════════════════════════ */

export default function StateDetailPage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const fromOperations = searchParams.get("from") === "operations";
  const stateId = Number(params.stateId);

  const [state, setState] = useState<StateRead | null>(null);
  const [stocks, setStocks] = useState<StockRead[]>([]);
  const [auxVars, setAuxVars] = useState<AuxiliaryVariableRead[]>([]);
  const [flows, setFlows] = useState<FlowRead[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [activeChat, setActiveChat] = useState<ChatRead | null>(null);

  /* ── edit modals ── */
  const [editingVar, setEditingVar] = useState<AuxiliaryVariableRead | null>(null);
  const [editingStock, setEditingStock] = useState<StockRead | null>(null);
  const [editingFlow, setEditingFlow] = useState<FlowRead | null>(null);

  /* ── model graph ── */
  const [showModelGraph, setShowModelGraph] = useState(false);
  const [graphMinimized, setGraphMinimized] = useState(false);
  const [graphPos, setGraphPos] = useState<{ x: number; y: number } | null>(null);
  const [graphInteracting, setGraphInteracting] = useState(false);
  const graphDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  /* ── creation modals ── */
  const [creatingStock, setCreatingStock] = useState(false);
  const [creatingVar, setCreatingVar] = useState(false);
  const [creatingFlow, setCreatingFlow] = useState(false);
  const [confirmDeleteFlowId, setConfirmDeleteFlowId] = useState<number | null>(null);

  /* ── agent session ── */
  const [agentSessionId, setAgentSessionId] = useState<string>("");

  /* ── auth handling ── */
  const handleAuthError = useCallback(async () => {
    clearAccessToken();
    try { if (typeof logoutSession === "function") await logoutSession(); } catch {}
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
    if ([sRes, stRes, avRes, fRes].some(r => r.response?.status === 401 || r.response?.status === 403)) {
      await handleAuthError(); return;
    }
    if (sRes.error) { setError("State not found"); return; }
    setState(sRes.data ?? null);
    setStocks(stRes.data ?? []);
    setAuxVars(avRes.data ?? []);
    setFlows(fRes.data ?? []);
  }, [stateId, handleAuthError]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const key = `agentSession-${stateId}`;
    const stored = localStorage.getItem(key);
    const id = stored || `state-${stateId}-${Date.now()}`;
    if (!stored) localStorage.setItem(key, id);
    setAgentSessionId(id);
    localStorage.setItem("lastAgentStateId", String(stateId));
    localStorage.setItem("lastAgentSessionId", id);
  }, [stateId]);

  /* ── loading / error states ── */
  if (error && !state) {
    return (
      <Shell>
        <div className="flex flex-col items-center justify-center py-32 text-center">
          <p className="text-[14px] mb-3" style={{ color: "var(--error)" }}>{error}</p>
          <Link href="/dashboard" className="text-[13px] font-medium text-white">← Back to dashboard</Link>
        </div>
      </Shell>
    );
  }
  if (!state) return <Shell><div className="py-20 text-center opacity-50 text-white">Initializing engine...</div></Shell>;

  const onGraphDragStart = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    const W = 720, NAVBAR_H = 52;
    const vW = Math.min(W, window.innerWidth - 16);
    const resolved = graphPos ?? { x: Math.max(8, (window.innerWidth - vW) / 2), y: NAVBAR_H + 16 };
    graphDragRef.current = { startX: e.clientX, startY: e.clientY, origX: resolved.x, origY: resolved.y };
    setGraphInteracting(true);
    const onMove = (ev: MouseEvent) => {
      if (!graphDragRef.current) return;
      const w = Math.min(W, window.innerWidth - 16);
      setGraphPos({
        x: Math.max(8, Math.min(graphDragRef.current.origX + ev.clientX - graphDragRef.current.startX, window.innerWidth - w)),
        y: Math.max(NAVBAR_H, graphDragRef.current.origY + ev.clientY - graphDragRef.current.startY),
      });
    };
    const onUp = () => {
      graphDragRef.current = null;
      setGraphInteracting(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <Shell crumbs={
      fromOperations
        ? [{ label: "Models", href: "/dashboard" }, { label: "Operations", href: "/dashboard/operations" }, { label: state.name }]
        : [{ label: "Models", href: "/dashboard" }, { label: state.name }]
    }>
      <div className="mx-auto max-w-7xl px-4 sm:px-8 pt-8 sm:pt-12 pb-20 sm:pb-32">

        {/* ── Header ── */}
        <header className="mb-12 flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/5 pb-8">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl sm:text-4xl font-bold tracking-tight" style={{ color: "var(--fg)" }}>{state.name}</h1>
              <InfoButton align="left" text="A model is made of three building blocks: Stocks (things that accumulate — inventory, users, cash), Flows (rates that move value into or out of stocks each step — sales, churn, spend), and Parameters (constants or formulas that drive flows — price, growth rate, conversion). Wire them together and run a simulation to see how the system evolves over time." />
            </div>
            <ExpandableText
              text={state.description || "No system definition provided."}
              limit={280}
              className="text-sm max-w-2xl"
              style={{ color: "rgba(var(--fg-rgb),0.55)" }}
            />
          </div>

          <div className="flex items-center gap-2">
            {/* Model graph */}
            <button
              type="button"
              title="Model graph"
              onClick={() => setShowModelGraph(true)}
              className="inline-flex items-center justify-center p-2.5 rounded-xl transition-all"
              style={{ background: "rgba(var(--fg-rgb),0.05)", border: "1px solid rgba(var(--fg-rgb),0.1)", color: "rgba(var(--fg-rgb),0.6)" }}
              onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(var(--fg-rgb),0.09)"; e.currentTarget.style.color = "rgba(var(--fg-rgb),0.85)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = "rgba(var(--fg-rgb),0.05)"; e.currentTarget.style.color = "rgba(var(--fg-rgb),0.6)"; }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>
                <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
              </svg>
            </button>

            {/* Playground CTA */}
            <Link
              href={`/dashboard/${stateId}/playground`}
              title="Playground"
              data-onboarding="ob-playground-btn"
              className="inline-flex items-center justify-center p-2.5 rounded-xl transition-all"
              style={{
                background: "rgba(var(--c-teal-rgb),0.10)",
                border: "1px solid rgba(var(--c-teal-rgb),0.45)",
                color: "rgba(var(--c-teal-rgb),0.95)",
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(var(--c-teal-rgb),0.18)"; e.currentTarget.style.borderColor = "rgba(var(--c-teal-rgb),0.65)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = "rgba(var(--c-teal-rgb),0.10)"; e.currentTarget.style.borderColor = "rgba(var(--c-teal-rgb),0.45)"; }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2L2 7l10 5 10-5-10-5z" />
                <path d="M2 17l10 5 10-5" />
                <path d="M2 12l10 5 10-5" />
              </svg>
            </Link>

            {/* Calibration CTA */}
            <Link
              href={`/dashboard/${stateId}/calibration`}
              title="Calibration"
              className="inline-flex items-center justify-center p-2.5 rounded-xl transition-all"
              style={{
                background: "rgba(var(--c-amber-rgb),0.10)",
                border: "1px solid rgba(var(--c-amber-rgb),0.40)",
                color: "rgba(var(--c-amber-rgb),0.95)",
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(var(--c-amber-rgb),0.18)"; e.currentTarget.style.borderColor = "rgba(var(--c-amber-rgb),0.65)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = "rgba(var(--c-amber-rgb),0.10)"; e.currentTarget.style.borderColor = "rgba(var(--c-amber-rgb),0.40)"; }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>
                <line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/>
                <line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/>
              </svg>
            </Link>
          </div>
        </header>

        {/* ── Model graph floating panel ── */}
        {showModelGraph && typeof document !== "undefined" && createPortal(
          <div
            className="flex flex-col overflow-hidden dv-scale-in"
            style={{
              position: "fixed",
              left: (() => { const w = Math.min(720, window.innerWidth - 16); return graphPos?.x ?? Math.max(8, (window.innerWidth - w) / 2); })(),
              top: graphPos?.y ?? 68,
              zIndex: 200,
              width: Math.min(720, window.innerWidth - 16),
              height: graphMinimized ? 44 : "70vh",
              maxHeight: "calc(100vh - 52px)",
              borderRadius: 16,
              background: "var(--bg-raised)",
              border: "1px solid rgba(var(--fg-rgb),0.09)",
              boxShadow: "0 24px 80px rgba(0,0,0,0.28)",
              transition: graphInteracting ? "none" : "height 0.2s cubic-bezier(0.16,1,0.3,1)",
            }}
          >
            <div
              onMouseDown={onGraphDragStart}
              className="flex items-center justify-between px-4 flex-shrink-0"
              style={{ height: 44, borderBottom: graphMinimized ? "none" : "1px solid rgba(var(--fg-rgb),0.07)", cursor: "grab", userSelect: "none" }}
            >
              <div className="flex items-center gap-2">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>
                  <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>
                  <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
                </svg>
                <span className="text-[12px] font-semibold" style={{ color: "rgba(var(--fg-rgb),0.75)" }}>Model graph</span>
              </div>
              <div className="flex items-center gap-1">
                <button type="button" title={graphMinimized ? "Expand" : "Minimize"} onClick={() => setGraphMinimized(v => !v)}
                  className="h-6 w-6 flex items-center justify-center rounded transition-colors"
                  style={{ color: "rgba(var(--fg-rgb),0.3)" }}
                  onMouseEnter={e => (e.currentTarget.style.color = "rgba(var(--fg-rgb),0.7)")}
                  onMouseLeave={e => (e.currentTarget.style.color = "rgba(var(--fg-rgb),0.3)")}>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                    style={{ transform: graphMinimized ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s" }}>
                    <polyline points="6 9 12 15 18 9"/>
                  </svg>
                </button>
                <button type="button" title="Close" onClick={() => setShowModelGraph(false)}
                  className="h-6 w-6 flex items-center justify-center rounded transition-colors"
                  style={{ color: "rgba(var(--fg-rgb),0.3)" }}
                  onMouseEnter={e => (e.currentTarget.style.color = "rgba(var(--fg-rgb),0.7)")}
                  onMouseLeave={e => (e.currentTarget.style.color = "rgba(var(--fg-rgb),0.3)")}>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                  </svg>
                </button>
              </div>
            </div>
            {!graphMinimized && (
              <div className="flex-1 overflow-auto px-2 py-2">
                <ModelStructureGraph stocks={stocks} parameters={auxVars} flows={flows} overrides={{}} onOverride={() => {}} readOnly />
              </div>
            )}
          </div>,
          document.body
        )}

        {/* ── Error ── */}
        {error && (
          <div className="mb-8 flex items-center justify-between rounded-xl px-4 py-3" style={{ background: "rgba(var(--c-neg-rgb),0.08)", border: "1px solid rgba(var(--c-neg-rgb),0.15)" }}>
            <p className="text-[13px]" style={{ color: "var(--error)" }}>{error}</p>
            <button onClick={() => setError(null)} className="text-[12px] font-medium underline" style={{ color: "var(--error)", opacity: 0.8 }}>dismiss</button>
          </div>
        )}

        {/* ── Declarative layer: Stocks / Parameters / Flows ── */}
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">

          {/* STOCKS */}
          <div data-onboarding="ob-stocks-card" className="cursor-pointer" onClick={() => router.push(`/dashboard/${stateId}/stocks`)}>
          <Card className="group relative flex flex-col border-white/5 bg-white/[0.02] h-[380px] sm:h-[360px] lg:h-[400px] hover:border-amber-500/20 transition-colors">
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-500/50 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
            <CardHeader label="Stocks" icon={
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="7" width="20" height="14" rx="2" ry="2" />
                <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" />
                <line x1="12" y1="12" x2="12" y2="17" />
                <line x1="9" y1="14.5" x2="15" y2="14.5" />
              </svg>
            } count={stocks.length} tooltip="Stocks are the accumulators of your system: they hold a value that changes over time. Think of them as the things you measure: cash, users, inventory. Each simulation step, flows move value in or out of them." />
            <div className="flex items-center px-2 mb-1">
              <span className="flex-1 text-[9px] font-bold uppercase tracking-widest text-white/40">Name</span>
              <span className="w-16 text-left text-[9px] font-bold uppercase tracking-widest text-white/40 mr-12">Value</span>
            </div>
            <div className="flex-1 overflow-y-auto pr-1 space-y-1 custom-scrollbar">
              {stocks.map((s) => (
                <Row key={s.id} className="group/row hover:bg-amber-500/[0.04] transition-colors rounded-lg px-2">
                  <span onClick={(e) => { e.stopPropagation(); router.push(`/dashboard/${stateId}/stocks/${s.id}`); }} className="flex-1 min-w-0 flex items-center gap-1.5 truncate text-sm font-medium text-white/90 hover:text-amber-300 transition-colors cursor-pointer">
                    {s.data_source && (
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" style={{ color: "rgba(var(--c-teal-rgb),1)" }}>
                        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
                        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
                      </svg>
                    )}
                    <span className="truncate">{s.name}</span>
                  </span>
                  <span className="w-16 text-left font-mono text-sm text-amber-500/90 shrink-0" title={formatNumber(s.initial_value)}>{compactNumber(s.initial_value)}</span>
                  <div className="flex w-12 justify-end shrink-0">
                    <EditBtn onClick={() => setEditingStock(s)} />
                    <DelBtn onClick={() => deleteStock({ path: { stock_id: s.id } }).then(load)} />
                  </div>
                </Row>
              ))}
            </div>
            <button onClick={(e) => { e.stopPropagation(); setCreatingStock(true); }} className="mt-4 w-full py-3 border border-dashed border-white/10 rounded-xl text-[10px] font-bold text-white/50 hover:border-amber-500/25 hover:text-amber-400/60 transition-all flex-shrink-0">
              + INITIALIZE STOCK
            </button>
          </Card>
          </div>

          {/* PARAMETERS */}
          <div data-onboarding="ob-parameters-card" className="cursor-pointer" onClick={() => router.push(`/dashboard/${stateId}/parameters`)}>
          <Card className="group relative flex flex-col border-white/5 bg-white/[0.02] h-[380px] sm:h-[360px] lg:h-[400px] hover:border-blue-500/20 transition-colors">
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-blue-500/50 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
            <CardHeader label="Parameters" icon="ƒ" count={auxVars.length} tooltip="Parameters are the levers you control: values that stay constant or follow a rule, but don't accumulate. They can influence how fast stocks grow or shrink by using them in a Flow formula. Examples: price, conversion rate, monthly churn." />
            <div className="flex items-center px-2 mb-1">
              <span className="flex-1 text-[9px] font-bold uppercase tracking-widest text-white/40">Name</span>
              <span className="w-20 text-right text-[9px] font-bold uppercase tracking-widest text-white/40 mr-12">Value</span>
            </div>
            <div className="flex-1 overflow-y-auto pr-1 space-y-1 custom-scrollbar">
              {auxVars.map((v) => (
                <Row key={v.id} className="group/row hover:bg-blue-500/[0.04] transition-colors rounded-lg px-2">
                  <span onClick={(e) => { e.stopPropagation(); router.push(`/dashboard/${stateId}/parameters/${v.id}`); }} className="flex-1 min-w-0 cursor-pointer">
                    <span className="flex items-center gap-1.5 text-sm font-medium text-white/90 hover:text-blue-300 transition-colors">
                      {v.data_source && !v.operation && (
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" style={{ color: "rgba(var(--c-teal-rgb),1)" }}>
                          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
                          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
                        </svg>
                      )}
                      <span className="truncate">{v.name}</span>
                    </span>
                    {v.operation && <code className="formula-code text-[9px] text-blue-400 truncate block max-w-full px-1.5 py-0.5 rounded">{v.operation}</code>}
                  </span>
                  <span className="w-20 text-right font-mono text-sm text-white/60 shrink-0">
                    {v.operation ? <span className="text-white/40">—</span> : formatNumber(v.value)}
                  </span>
                  <div className="flex w-12 justify-end shrink-0">
                    <EditBtn onClick={() => setEditingVar(v)} />
                    <DelBtn onClick={() => deleteAuxiliaryVariable({ path: { variable_id: v.id } }).then(load)} />
                  </div>
                </Row>
              ))}
            </div>
            <button onClick={(e) => { e.stopPropagation(); setCreatingVar(true); }} className="mt-4 w-full py-3 border border-dashed border-white/10 rounded-xl text-[10px] font-bold text-white/50 hover:border-blue-500/25 hover:text-blue-400/60 transition-all flex-shrink-0">
              + DEFINE PARAMETER
            </button>
          </Card>
          </div>

          {/* FLOWS */}
          <div data-onboarding="ob-flows-card" className="cursor-pointer" onClick={() => router.push(`/dashboard/${stateId}/flows`)}>
          <Card className="group relative flex flex-col border-white/5 bg-white/[0.02] h-[380px] sm:h-[360px] lg:h-[400px] hover:border-emerald-500/20 transition-colors">
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-500/50 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
            <CardHeader label="Flows" icon="⇄" count={flows.length} tooltip="Flows are the rates of change that move value into or out of stocks each time step. They define how your system evolves. Examples: new sales adding to revenue, churn reducing your user base, costs draining cash." />
            <div className="mt-4 flex-1 overflow-y-auto pr-1 space-y-3 custom-scrollbar">
              {flows.map((f) => (
                <div key={f.id} className="relative p-3 rounded-xl bg-white/[0.03] border border-white/5 hover:border-emerald-500/25 transition-all group/flow">
                  <div className="flex justify-between items-start mb-2">
                    <span onClick={(e) => { e.stopPropagation(); router.push(`/dashboard/${stateId}/flows/${f.id}`); }} className="text-xs font-bold text-white/80 hover:text-emerald-300 transition-colors cursor-pointer">{f.name}</span>
                    <div className="flex gap-1 items-center">
                      <EditBtn onClick={() => setEditingFlow(f)} />
                      <DelBtn onClick={() => setConfirmDeleteFlowId(f.id)} />
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] font-mono text-emerald-500/70 mb-2 min-w-0">
                    <span className="shrink-0">Δt</span>
                    <div className="flex-1 flex items-center min-w-[8px]">
                      <div className="h-px flex-1 bg-emerald-500/20" />
                      <svg width="5" height="8" viewBox="0 0 5 8" fill="none" className="shrink-0">
                        <path d="M1 1l3 3-3 3" stroke="rgba(var(--c-pos-rgb),0.35)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                      </svg>
                    </div>
                    <div className="flex flex-col gap-0.5 shrink-0 max-w-[45%]">
                      {(f.stock_ids ?? []).map(sid => stocks.find(s => s.id === sid)?.name).filter(Boolean).map(name => (
                        <span key={name} className="truncate">{name}</span>
                      ))}
                    </div>
                  </div>
                  <code className="formula-code block p-2 rounded text-[11px] truncate">{f.operation || ""}</code>
                </div>
              ))}
            </div>
            <button onClick={(e) => { e.stopPropagation(); setCreatingFlow(true); }} className="mt-4 w-full py-3 border border-dashed border-white/10 rounded-xl text-[10px] font-bold text-white/50 hover:border-emerald-500/25 hover:text-emerald-400/60 transition-all flex-shrink-0">
              + ADD FLOW
            </button>
          </Card>
          </div>

        </section>
      </div>

      {/* ── Modals ── */}
      {creatingStock && <EditStockModal mode="create" stateId={stateId} onClose={() => setCreatingStock(false)} onSaved={() => { setCreatingStock(false); load(); }} />}
      {editingStock && <EditStockModal mode="edit" stock={editingStock} onClose={() => setEditingStock(null)} onSaved={() => { setEditingStock(null); load(); }} />}
      {creatingVar && <EditVariableModal mode="create" stateId={stateId} stocks={stocks} auxVars={auxVars} onClose={() => setCreatingVar(false)} onSaved={() => { setCreatingVar(false); load(); }} />}
      {editingVar && <EditVariableModal mode="edit" variable={editingVar} stocks={stocks} auxVars={auxVars} onClose={() => setEditingVar(null)} onSaved={() => { setEditingVar(null); load(); }} />}
      {creatingFlow && <EditFlowModal mode="create" stateId={stateId} stocks={stocks} auxVars={auxVars} onClose={() => setCreatingFlow(false)} onSaved={() => { setCreatingFlow(false); load(); }} />}
      {editingFlow && <EditFlowModal mode="edit" flow={editingFlow} stocks={stocks} auxVars={auxVars} onClose={() => setEditingFlow(null)} onSaved={() => { setEditingFlow(null); load(); }} />}
      <ConfirmModal
        open={confirmDeleteFlowId !== null}
        title="Delete this flow?"
        description="This flow and its operands will be permanently removed."
        confirmLabel="Delete"
        onConfirm={() => { if (confirmDeleteFlowId !== null) { deleteFlow({ path: { flow_id: confirmDeleteFlowId } }).then(load); setConfirmDeleteFlowId(null); } }}
        onCancel={() => setConfirmDeleteFlowId(null)}
      />

      <AIChatWidget
        stateId={stateId}
        sessionId={agentSessionId}
        onDataChanged={load}
      />
      <UserSettingsWidget />
    </Shell>
  );
}
