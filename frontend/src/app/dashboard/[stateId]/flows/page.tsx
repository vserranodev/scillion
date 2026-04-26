"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  getState, getFlows, getStocks, getAuxiliaryVariables, deleteFlow,
  type StateRead, type FlowRead, type StockRead, type AuxiliaryVariableRead,
} from "@/lib/api";
import { getAccessToken, clearAccessToken, logoutSession, tokenizeFormula } from "@/lib/utils";
import { Shell, EditFlowModal, ConfirmModal } from "@/lib/components";

export default function FlowsPage() {
  const params = useParams();
  const router = useRouter();
  const stateId = Number(params.stateId);

  const [state, setState] = useState<StateRead | null>(null);
  const [flows, setFlows] = useState<FlowRead[]>([]);
  const [stocks, setStocks] = useState<StockRead[]>([]);
  const [auxVars, setAuxVars] = useState<AuxiliaryVariableRead[]>([]);
  const [editingFlow, setEditingFlow] = useState<FlowRead | null>(null);
  const [creatingFlow, setCreatingFlow] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const handleAuthError = useCallback(async () => {
    clearAccessToken();
    try { if (typeof logoutSession === "function") await logoutSession(); } catch {}
    router.replace("/");
  }, [router]);

  const load = useCallback(async () => {
    if (!getAccessToken()) { await handleAuthError(); return; }
    const [sRes, fRes, stRes, avRes] = await Promise.all([
      getState({ path: { state_id: stateId } }),
      getFlows({ query: { state_id: stateId } }),
      getStocks({ query: { state_id: stateId } }),
      getAuxiliaryVariables({ query: { state_id: stateId } }),
    ]);
    if ([sRes, fRes, stRes, avRes].some(r => r.response?.status === 401 || r.response?.status === 403)) {
      await handleAuthError(); return;
    }
    setState(sRes.data ?? null);
    setFlows(fRes.data ?? []);
    setStocks(stRes.data ?? []);
    setAuxVars(avRes.data ?? []);
  }, [stateId, handleAuthError]);

  useEffect(() => { void load(); }, [load]);

  if (!state) return (
    <Shell><div className="py-20 text-center text-white/40 text-sm">Loading…</div></Shell>
  );

  const inflows = flows.filter(f => !f.operation.trimStart().startsWith("-"));
  const outflows = flows.filter(f => f.operation.trimStart().startsWith("-"));

  return (
    <Shell>
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-5xl px-4 sm:px-8 pt-8 pb-24">

          {/* Back */}
          <Link
            href={`/dashboard/${stateId}`}
            className="inline-flex items-center gap-1.5 text-[11px] text-white/30 hover:text-white/60 transition-colors mb-10"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            {state.name}
          </Link>

          {/* Header */}
          <div className="flex items-end justify-between mb-8">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-500/70 block mb-1.5">Model</span>
              <div className="flex items-center gap-2">
                <h1 className="text-3xl font-bold text-white tracking-tight">Flows</h1>
                <div className="relative group/info inline-flex mb-0.5">
                  <button type="button" className="flex h-4 w-4 items-center justify-center rounded-full bg-white/5 border border-white/10 text-white/40 hover:text-white/70 hover:bg-white/10 transition-all">
                    <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
                  </button>
                  <div className="pointer-events-none absolute top-full left-0 mt-2 w-64 opacity-0 group-hover/info:opacity-100 transition-opacity z-50">
                    <div className="ml-2 w-2 h-2 -mb-1 rotate-45" style={{ background: "var(--bg-overlay)", borderLeft: "1px solid var(--border-default)", borderTop: "1px solid var(--border-default)" }} />
                    <div className="rounded-xl px-3 py-2.5 text-[11px] leading-relaxed text-white/70" style={{ background: "var(--bg-overlay)", border: "1px solid var(--border-default)", boxShadow: "0 8px 32px rgba(0,0,0,0.4)" }}>Write formulas using stock and parameter names as operands. A positive result is an inflow — adds to the target stock each step. Prefix with <span style={{ color: "rgba(var(--c-pos-rgb),0.8)", fontFamily: "monospace" }}>-</span> to make it an outflow. One flow can target multiple stocks simultaneously.</div>
                  </div>
                </div>
              </div>
              <p className="text-[12px] text-white/45 mt-1">Rates of change that move value in and out of stocks</p>
            </div>
            <div className="flex items-end gap-5 text-right">
              <div>
                <span className="text-2xl font-bold font-mono text-emerald-400">{inflows.length}</span>
                <p className="text-[8px] font-bold uppercase tracking-widest text-emerald-500/70 mt-0.5">Inflow</p>
              </div>
              <div>
                <span className="text-2xl font-bold font-mono text-red-400">{outflows.length}</span>
                <p className="text-[8px] font-bold uppercase tracking-widest text-red-400/70 mt-0.5">Outflow</p>
              </div>
            </div>
          </div>

          {/* Column headers */}
          <div className="grid grid-cols-[20px_1fr_44px] sm:grid-cols-[20px_1fr_1fr_52px] lg:grid-cols-[20px_1fr_1fr_180px_60px] gap-4 px-4 mb-2">
            <span />
            <span className="text-[9px] font-bold uppercase tracking-widest text-white/40">Name</span>
            <span className="hidden sm:block text-[9px] font-bold uppercase tracking-widest text-white/40">Formula</span>
            <span className="hidden lg:block text-[9px] font-bold uppercase tracking-widest text-white/40 pl-1">Target stock(s)</span>
            <span />
          </div>

          {/* Unified table */}
          <div className="rounded-2xl border border-white/[0.06]">
            {flows.map((f, i) => {
              const isInflow = !f.operation.trimStart().startsWith("-");
              const targetStocks = stocks.filter(s => (f.stock_ids ?? []).includes(s.id));
              const isFirst = i === 0;
              const isLast = i === flows.length - 1;

              return (
                <div
                  key={f.id}
                  className={`group grid grid-cols-[20px_1fr_44px] sm:grid-cols-[20px_1fr_1fr_52px] lg:grid-cols-[20px_1fr_1fr_180px_60px] gap-4 items-center px-4 py-3.5 cursor-pointer transition-colors
                    ${isInflow ? "hover:bg-emerald-500/[0.03]" : "hover:bg-red-500/[0.03]"}
                    ${!isLast ? "border-b border-white/[0.04]" : ""}
                    ${isFirst ? "rounded-t-2xl" : ""}
                    ${isLast ? "rounded-b-2xl" : ""}`}
                  onClick={() => router.push(`/dashboard/${stateId}/flows/${f.id}`)}
                >
                  {/* Direction */}
                  <span
                    className="text-sm font-bold leading-none"
                    style={{ color: isInflow ? "rgba(var(--c-pos-rgb),1)" : "rgba(var(--c-neg-rgb),1)" }}
                  >
                    {isInflow ? "↑" : "↓"}
                  </span>

                  {/* Name */}
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-white/80 group-hover:text-white transition-colors truncate">{f.name}</p>
                    {f.description && <p className="text-[10px] text-white/50 truncate mt-0.5">{f.description}</p>}
                  </div>

                  {/* Formula with hover tooltip */}
                  <div className="relative group/formula min-w-0 hidden sm:block">
                    <code
                      className={`text-[11px] font-mono truncate block leading-relaxed transition-colors ${isInflow ? "text-emerald-400/80 group-hover/formula:text-emerald-300/95" : "text-red-400/80 group-hover/formula:text-red-300/95"}`}
                    >
                      {tokenizeFormula(f.operation, stocks, auxVars).map((t, i) => (
                        <span key={i} style={t.color ? { color: t.color } : undefined}>{t.text}</span>
                      ))}
                    </code>
                    {/* Tooltip */}
                    <div className="absolute left-0 top-full mt-2 z-[100] pointer-events-none opacity-0 group-hover/formula:opacity-100 transition-opacity duration-150">
                      <div className="px-3 py-2.5 rounded-xl border shadow-2xl shadow-black/60 max-w-sm"
                        style={{ background: "#0d1121", borderColor: isInflow ? "rgba(var(--c-pos-rgb),0.25)" : "rgba(var(--c-neg-rgb),0.25)" }}>
                        <p className="text-[8px] font-bold uppercase tracking-widest mb-1.5" style={{ color: isInflow ? "rgba(var(--c-pos-rgb),0.7)" : "rgba(var(--c-neg-rgb),0.7)" }}>Full formula</p>
                        <code className={`text-[11px] font-mono whitespace-pre-wrap break-all leading-relaxed ${isInflow ? "text-emerald-200/90" : "text-red-200/90"}`}>
                          {tokenizeFormula(f.operation, stocks, auxVars).map((t, i) => (
                            <span key={i} style={t.color ? { color: t.color } : undefined}>{t.text}</span>
                          ))}
                        </code>
                      </div>
                    </div>
                  </div>

                  {/* Target stock(s) */}
                  <div className="hidden lg:flex items-center pl-1">
                    <div className="relative group/targets flex items-center gap-1.5 min-w-0">
                      {targetStocks.slice(0, 2).map(s => (
                        <span
                          key={s.id}
                          onClick={(e) => { e.stopPropagation(); router.push(`/dashboard/${stateId}/stocks/${s.id}`); }}
                          className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/[0.08] text-amber-400/80 border border-amber-500/[0.18] hover:border-amber-500/30 hover:text-amber-300 cursor-pointer transition-all truncate shrink min-w-0 max-w-[76px]"
                        >
                          {s.name}
                        </span>
                      ))}
                      {targetStocks.length > 2 && (
                        <span className="text-[9px] text-white/45 shrink-0">+{targetStocks.length - 2}</span>
                      )}
                      {targetStocks.length > 0 && (
                        <div className="absolute left-0 top-full mt-2 z-[100] pointer-events-none opacity-0 group-hover/targets:opacity-100 transition-opacity duration-150">
                          <div className="px-3 py-2.5 rounded-xl border border-amber-500/20 shadow-2xl shadow-black/60 min-w-[140px]" style={{ background: "var(--bg-overlay)" }}>
                            <p className="text-[8px] font-bold uppercase tracking-widest text-amber-500/60 mb-2">Target stocks</p>
                            <div className="flex flex-col gap-1.5">
                              {targetStocks.map((s, idx) => (
                                <div key={s.id} className="flex items-center gap-1.5">
                                  <span className="text-[9px] text-white/40 font-mono w-4 shrink-0">{idx + 1}.</span>
                                  <span className="text-[11px] font-medium text-amber-400/80 whitespace-nowrap">{s.name}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity justify-end">
                    <button
                      onClick={(e) => { e.stopPropagation(); setEditingFlow(f); }}
                      className="h-6 w-6 flex items-center justify-center rounded text-white/25 hover:text-white hover:bg-white/[0.08] transition-all"
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(f.id); }}
                      className="h-6 w-6 flex items-center justify-center rounded text-white/25 hover:text-red-400 hover:bg-red-500/[0.08] transition-all"
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Add */}
          <button
            onClick={() => setCreatingFlow(true)}
            className="mt-3 w-full py-3.5 rounded-2xl border border-dashed border-white/[0.10] hover:border-emerald-500/35 hover:bg-emerald-500/[0.02] transition-all flex items-center justify-center gap-2 text-white/40 hover:text-emerald-400/70"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            <span className="text-[9px] font-bold uppercase tracking-widest">Add Flow</span>
          </button>
        </div>
      </div>

      {editingFlow && (
        <EditFlowModal mode="edit" flow={editingFlow} stocks={stocks} auxVars={auxVars} onClose={() => setEditingFlow(null)} onSaved={() => { setEditingFlow(null); load(); }} />
      )}
      {creatingFlow && (
        <EditFlowModal mode="create" stateId={stateId} stocks={stocks} auxVars={auxVars} onClose={() => setCreatingFlow(false)} onSaved={() => { setCreatingFlow(false); load(); }} />
      )}
      <ConfirmModal
        open={confirmDeleteId !== null}
        title="Delete this flow?"
        description="This flow and its operands will be permanently removed."
        confirmLabel="Delete"
        onConfirm={() => {
          if (confirmDeleteId !== null) { deleteFlow({ path: { flow_id: confirmDeleteId } }).then(load); setConfirmDeleteId(null); }
        }}
        onCancel={() => setConfirmDeleteId(null)}
      />
    </Shell>
  );
}
