"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  getState, getFlows, getStocks, getAuxiliaryVariables, deleteFlow,
  type StateRead, type FlowRead, type StockRead, type AuxiliaryVariableRead,
} from "@/lib/api";
import { getAccessToken, clearAccessToken, logoutSession, tokenizeFormula } from "@/lib/utils";
import { Shell, EditFlowModal, ConfirmModal, InfoButton } from "@/lib/components";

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
  const [query, setQuery] = useState("");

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
    <Shell>
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-5xl px-4 sm:px-8 pt-8 pb-24 animate-pulse">
          <div className="flex items-end justify-between mb-8">
            <div className="space-y-2">
              <div className="h-7 w-20 rounded-lg bg-white/[0.10]" />
              <div className="h-2 w-52 rounded bg-white/[0.05]" />
            </div>
            <div className="flex items-end gap-5">
              <div className="space-y-1"><div className="h-7 w-8 rounded bg-white/[0.08]" /><div className="h-2 w-12 rounded bg-white/[0.05]" /></div>
              <div className="space-y-1"><div className="h-7 w-8 rounded bg-white/[0.08]" /><div className="h-2 w-12 rounded bg-white/[0.05]" /></div>
            </div>
          </div>
          <div className="h-6 w-28 ml-auto mb-3 rounded bg-white/[0.05]" />
          <div className="rounded-2xl border border-white/[0.06]">
            {[...Array(5)].map((_, i) => (
              <div key={i} className={`grid grid-cols-[20px_1fr_1fr_44px] gap-4 px-4 py-4 items-center ${i < 4 ? "border-b border-white/[0.04]" : ""}`}>
                <div className="h-3 w-3 rounded bg-white/[0.08]" />
                <div className="h-3 rounded bg-white/[0.08]" />
                <div className="h-3 rounded bg-white/[0.06]" />
                <div className="h-3 w-8 rounded bg-white/[0.04]" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </Shell>
  );

  const inflows = flows.filter(f => !f.operation.trimStart().startsWith("-"));
  const outflows = flows.filter(f => f.operation.trimStart().startsWith("-"));
  const visibleFlows = query.trim() ? flows.filter(f => f.name.toLowerCase().includes(query.toLowerCase())) : flows;

  return (
    <Shell crumbs={[{ label: "Models", href: "/dashboard" }, { label: state.name, href: `/dashboard/${stateId}` }, { label: "Flows" }]}>
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-5xl px-4 sm:px-8 pt-8 pb-24">

          {/* Header */}
          <div className="flex items-end justify-between mb-8">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-3xl font-bold text-white tracking-tight">Flows</h1>
                <InfoButton text="Write formulas using stock and parameter names as operands. A positive result is an inflow — adds to the target stock each step. Prefix with - to make it an outflow. One flow can target multiple stocks simultaneously." />
              </div>
              <p className="text-[12px] text-white/45 mt-1">Rates of change that move value in and out of stocks</p>
            </div>
            <div className="flex items-end gap-5 text-right">
              <div>
                <span className="text-2xl font-bold font-mono tabular-nums" style={{ color: "rgba(var(--c-pos-rgb),1)" }}>{inflows.length}</span>
                <p className="text-[8px] font-bold uppercase tracking-widest mt-0.5" style={{ color: "rgba(var(--c-pos-rgb),0.7)" }}>Inflow</p>
              </div>
              <div>
                <span className="text-2xl font-bold font-mono tabular-nums" style={{ color: "rgba(var(--c-neg-rgb),1)" }}>{outflows.length}</span>
                <p className="text-[8px] font-bold uppercase tracking-widest mt-0.5" style={{ color: "rgba(var(--c-neg-rgb),0.7)" }}>Outflow</p>
              </div>
            </div>
          </div>

          <div className="flex justify-end mb-3">
            <input type="text" value={query} onChange={e => setQuery(e.target.value)} placeholder="Filter…"
              className="w-36 text-[11px] bg-transparent border-b border-white/20 text-white/80 placeholder:text-white/25 focus:outline-none focus:border-white/40 transition-colors pb-0.5" />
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
            {visibleFlows.length === 0 && (
              <div className="flex flex-col items-center gap-2 py-14 px-8 text-center">
                {query.trim() ? (
                  <p className="text-[12px]" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>No flows match "<span className="font-medium">{query}</span>"</p>
                ) : (
                  <>
                    <p className="text-[13px] font-medium" style={{ color: "rgba(var(--c-pos-rgb),0.55)" }}>No flows yet</p>
                    <p className="text-[11px] leading-relaxed max-w-[240px]" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>Flows drive how stocks change — add an inflow to grow a stock, or an outflow to drain it.</p>
                  </>
                )}
              </div>
            )}
            {visibleFlows.map((f, i) => {
              const isInflow = !f.operation.trimStart().startsWith("-");
              const targetStocks = stocks.filter(s => (f.stock_ids ?? []).includes(s.id));
              const isFirst = i === 0;
              const isLast = i === visibleFlows.length - 1;

              return (
                <div
                  key={f.id}
                  className={`group grid grid-cols-[20px_1fr_44px] sm:grid-cols-[20px_1fr_1fr_52px] lg:grid-cols-[20px_1fr_1fr_180px_60px] gap-4 items-center px-4 py-3.5 cursor-pointer transition-colors
                    ${!isLast ? "border-b border-white/[0.04]" : ""}
                    ${isFirst ? "rounded-t-2xl" : ""}
                    ${isLast ? "rounded-b-2xl" : ""}`}
                  style={{ ["--row-hover" as string]: isInflow ? "rgba(var(--c-pos-rgb),0.04)" : "rgba(var(--c-neg-rgb),0.04)" }}
                  onMouseEnter={e => (e.currentTarget as HTMLDivElement).style.background = isInflow ? "rgba(var(--c-pos-rgb),0.04)" : "rgba(var(--c-neg-rgb),0.04)"}
                  onMouseLeave={e => (e.currentTarget as HTMLDivElement).style.background = ""}
                  onClick={() => router.push(`/dashboard/${stateId}/flows/${f.id}`)}
                >
                  {/* Direction */}
                  <span className="text-sm font-bold leading-none" style={{ color: isInflow ? "rgba(var(--c-pos-rgb),1)" : "rgba(var(--c-neg-rgb),1)" }}>
                    {isInflow ? "↑" : "↓"}
                  </span>

                  {/* Name */}
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-white/80 group-hover:text-white transition-colors truncate">{f.name}</p>
                    {f.description && <p className="text-[10px] truncate mt-0.5" style={{ color: "rgba(var(--fg-rgb),0.65)" }}>{f.description}</p>}
                  </div>

                  {/* Formula with hover tooltip */}
                  <div className="relative min-w-0 hidden sm:block group/fml">
                    <code className="text-[11px] font-mono truncate block leading-relaxed transition-colors" style={{ color: isInflow ? "rgba(var(--c-pos-rgb),0.8)" : "rgba(var(--c-neg-rgb),0.8)" }}>
                      {tokenizeFormula(f.operation, stocks, auxVars).map((t, i) => (
                        <span key={i} style={t.color ? { color: t.color } : undefined}>{t.text}</span>
                      ))}
                    </code>
                    <div className="absolute left-0 top-full mt-2 z-[100] invisible opacity-0 group-hover/fml:visible group-hover/fml:opacity-100 transition-all pointer-events-none">
                      <div className="px-3 py-2.5 rounded-xl shadow-2xl shadow-black/60 max-w-sm"
                        style={{ background: "var(--bg-raised)", border: `1px solid ${isInflow ? "rgba(var(--c-pos-rgb),0.25)" : "rgba(var(--c-neg-rgb),0.25)"}` }}>
                        <p className="text-[8px] font-bold uppercase tracking-widest mb-1.5" style={{ color: isInflow ? "rgba(var(--c-pos-rgb),0.7)" : "rgba(var(--c-neg-rgb),0.7)" }}>Full formula</p>
                        <code className="text-[11px] font-mono whitespace-pre-wrap break-all leading-relaxed" style={{ color: isInflow ? "rgba(var(--c-pos-rgb),0.9)" : "rgba(var(--c-neg-rgb),0.9)" }}>
                          {tokenizeFormula(f.operation, stocks, auxVars).map((t, i) => (
                            <span key={i} style={t.color ? { color: t.color } : undefined}>{t.text}</span>
                          ))}
                        </code>
                      </div>
                    </div>
                  </div>

                  {/* Target stock(s) */}
                  <div className="hidden lg:flex items-center pl-1">
                    <div className="relative flex items-center gap-1.5 min-w-0 group/tgt">
                      {targetStocks.slice(0, 2).map(s => (
                        <span
                          key={s.id}
                          onClick={(e) => { e.stopPropagation(); router.push(`/dashboard/${stateId}/stocks/${s.id}`); }}
                          className="text-[9px] px-1.5 py-0.5 rounded cursor-pointer transition-all truncate shrink min-w-0 max-w-[76px]"
                          style={{ background: "rgba(var(--c-amber-rgb),0.08)", color: "rgba(var(--c-amber-rgb),0.8)", border: "1px solid rgba(var(--c-amber-rgb),0.18)" }}
                        >
                          {s.name}
                        </span>
                      ))}
                      {targetStocks.length > 2 && (
                        <span className="text-[9px] text-white/45 shrink-0">+{targetStocks.length - 2}</span>
                      )}
                      {targetStocks.length > 0 && (
                        <div className="absolute left-0 top-full mt-2 z-[100] invisible opacity-0 group-hover/tgt:visible group-hover/tgt:opacity-100 transition-all pointer-events-none">
                          <div className="px-3 py-2.5 rounded-xl shadow-2xl shadow-black/60 min-w-[140px]" style={{ background: "var(--bg-raised)", border: "1px solid rgba(var(--c-amber-rgb),0.2)" }}>
                            <p className="text-[8px] font-bold uppercase tracking-widest mb-2" style={{ color: "rgba(var(--c-amber-rgb),0.6)" }}>Target stocks</p>
                            <div className="flex flex-col gap-1.5">
                              {targetStocks.map((s, idx) => (
                                <div key={s.id} className="flex items-center gap-1.5">
                                  <span className="text-[9px] text-white/40 font-mono w-4 shrink-0">{idx + 1}.</span>
                                  <span className="text-[11px] font-medium whitespace-nowrap" style={{ color: "rgba(var(--c-amber-rgb),0.8)" }}>{s.name}</span>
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
            className="mt-3 w-full py-3.5 rounded-2xl border border-dashed border-white/[0.10] transition-all flex items-center justify-center gap-2 text-white/40"
            onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = "rgba(var(--c-pos-rgb),0.35)"; (e.currentTarget as HTMLButtonElement).style.color = "rgba(var(--c-pos-rgb),0.7)"; }}
            onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = ""; (e.currentTarget as HTMLButtonElement).style.color = ""; }}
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
