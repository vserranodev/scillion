"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  getState, getStocks, getFlows, deleteStock,
  type StateRead, type StockRead, type FlowRead,
} from "@/lib/api";
import { getAccessToken, clearAccessToken, logoutSession, formatNumber, tokenizeFormula } from "@/lib/utils";
import { Shell, EditStockModal, ConfirmModal, InfoButton } from "@/lib/components";

export default function StocksPage() {
  const params = useParams();
  const router = useRouter();
  const stateId = Number(params.stateId);

  const [state, setState] = useState<StateRead | null>(null);
  const [stocks, setStocks] = useState<StockRead[]>([]);
  const [flows, setFlows] = useState<FlowRead[]>([]);
  const [editingStock, setEditingStock] = useState<StockRead | null>(null);
  const [creatingStock, setCreatingStock] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [query, setQuery] = useState("");

  const handleAuthError = useCallback(async () => {
    clearAccessToken();
    try { if (typeof logoutSession === "function") await logoutSession(); } catch {}
    router.replace("/");
  }, [router]);

  const load = useCallback(async () => {
    if (!getAccessToken()) { await handleAuthError(); return; }
    const [sRes, stRes, fRes] = await Promise.all([
      getState({ path: { state_id: stateId } }),
      getStocks({ query: { state_id: stateId } }),
      getFlows({ query: { state_id: stateId } }),
    ]);
    if ([sRes, stRes, fRes].some(r => r.response?.status === 401 || r.response?.status === 403)) {
      await handleAuthError(); return;
    }
    setState(sRes.data ?? null);
    setStocks(stRes.data ?? []);
    setFlows(fRes.data ?? []);
  }, [stateId, handleAuthError]);

  useEffect(() => { void load(); }, [load]);

  if (!state) return (
    <Shell>
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-5xl px-4 sm:px-8 pt-8 pb-24 animate-pulse">
          <div className="flex items-end justify-between mb-8">
            <div className="space-y-2">
              <div className="h-2 w-10 rounded bg-white/[0.07]" />
              <div className="h-7 w-28 rounded-lg bg-white/[0.10]" />
              <div className="h-2 w-48 rounded bg-white/[0.05]" />
            </div>
            <div className="h-12 w-12 rounded bg-white/[0.06]" />
          </div>
          <div className="h-6 w-28 ml-auto mb-3 rounded bg-white/[0.05]" />
          <div className="rounded-2xl border border-white/[0.06]">
            {[...Array(5)].map((_, i) => (
              <div key={i} className={`grid grid-cols-[1fr_100px_60px_44px] gap-4 px-4 py-4 items-center ${i < 4 ? "border-b border-white/[0.04]" : ""}`}>
                <div className="h-3 rounded bg-white/[0.08]" />
                <div className="h-3 rounded bg-white/[0.06]" />
                <div className="h-3 rounded bg-white/[0.05]" />
                <div className="h-3 w-8 rounded bg-white/[0.04]" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </Shell>
  );

  const visibleStocks = query.trim() ? stocks.filter(s => s.name.toLowerCase().includes(query.toLowerCase())) : stocks;

  return (
    <Shell crumbs={[{ label: "Models", href: "/dashboard" }, { label: state.name, href: `/dashboard/${stateId}` }, { label: "Stocks" }]}>
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-5xl px-4 sm:px-8 pt-8 pb-24">

          {/* Header */}
          <div className="flex items-end justify-between mb-8">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-widest block mb-1.5" style={{ color: "rgba(var(--c-amber-rgb),0.7)" }}>Model</span>
              <div className="flex items-center gap-2">
                <h1 className="text-3xl font-bold text-white tracking-tight">Stocks</h1>
                <InfoButton text="Set initial values and uncertainty (deviation %) for each stock. Deviation is used in Monte Carlo runs — the higher it is, the wider the spread of simulated outcomes. Connect stocks to flows to start building causal structure." />
              </div>
              <p className="text-[12px] text-white/45 mt-1">Accumulators, values that grow or decay over time</p>
            </div>
            <span className="text-7xl font-bold font-mono leading-none select-none" style={{ color: "rgba(var(--c-amber-rgb),0.1)" }}>{stocks.length}</span>
          </div>

          <div className="flex justify-end mb-3">
            <input type="text" value={query} onChange={e => setQuery(e.target.value)} placeholder="Filter…"
              className="w-36 text-[11px] bg-transparent border-b border-white/20 text-white/80 placeholder:text-white/25 focus:outline-none focus:border-white/40 transition-colors pb-0.5" />
          </div>

          {/* Column headers */}
          <div className="grid grid-cols-[1fr_110px_72px_56px] sm:grid-cols-[1fr_120px_72px_1fr_56px] gap-4 px-4 mb-2">
            <span className="text-[9px] font-bold uppercase tracking-widest text-white/40">Name</span>
            <span className="text-[9px] font-bold uppercase tracking-widest text-white/40">Initial Value</span>
            <span className="text-[9px] font-bold uppercase tracking-widest text-white/40">Deviation</span>
            <span className="hidden sm:block text-[9px] font-bold uppercase tracking-widest text-white/40">Flows</span>
            <span />
          </div>

          {/* Table */}
          <div className="rounded-2xl border border-white/[0.06]">
            {visibleStocks.length === 0 && (
              <div className="flex flex-col items-center gap-2 py-14 px-8 text-center">
                {query.trim() ? (
                  <p className="text-[12px]" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>No stocks match "<span className="font-medium">{query}</span>"</p>
                ) : (
                  <>
                    <p className="text-[13px] font-medium" style={{ color: "rgba(var(--c-amber-rgb),0.55)" }}>No stocks yet</p>
                    <p className="text-[11px] leading-relaxed max-w-[220px]" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>Add your first stock to start modelling how values accumulate and decay over time.</p>
                  </>
                )}
              </div>
            )}
            {visibleStocks.map((s, i) => {
              const relatedFlows = flows.filter(f => (f.stock_ids ?? []).includes(s.id));
              const inflows = relatedFlows.filter(f => !f.operation.trimStart().startsWith("-"));
              const outflows = relatedFlows.filter(f => f.operation.trimStart().startsWith("-"));
              const isFirst = i === 0;
              const isLast = i === visibleStocks.length - 1;

              return (
                <div
                  key={s.id}
                  className={`group grid grid-cols-[1fr_110px_72px_56px] sm:grid-cols-[1fr_120px_72px_1fr_56px] gap-4 items-center px-4 py-3.5 cursor-pointer hover:bg-amber-500/[0.04] transition-colors
                    ${!isLast ? "border-b border-white/[0.04]" : ""}
                    ${isFirst ? "rounded-t-2xl" : ""}
                    ${isLast ? "rounded-b-2xl" : ""}`}
                  onClick={() => router.push(`/dashboard/${stateId}/stocks/${s.id}`)}
                >
                  {/* Name */}
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-white/80 group-hover:text-white transition-colors flex items-center gap-1.5">
                      {s.data_source && (
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" style={{ color: "rgba(var(--c-teal-rgb),1)" }}>
                          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
                          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
                        </svg>
                      )}
                      <span className="truncate">{s.name}</span>
                    </p>
                    {s.description && <p className="text-[10px] text-white/50 truncate mt-0.5">{s.description}</p>}
                  </div>

                  {/* Initial Value */}
                  <span className="text-[13px] font-mono font-semibold tabular-nums" style={{ color: "rgba(var(--c-amber-rgb),0.9)" }}>{formatNumber(s.initial_value)}</span>

                  {/* Deviation */}
                  <span className="text-[13px] font-mono text-white/50 tabular-nums">±{Math.round((s.deviation ?? 0) * 100)}%</span>

                  {/* Flows */}
                  <div className="hidden sm:flex flex-wrap gap-1.5 min-w-0 relative group/stflows">
                    {inflows.slice(0, 2).map(f => (
                      <span
                        key={f.id}
                        onClick={(e) => { e.stopPropagation(); router.push(`/dashboard/${stateId}/flows/${f.id}`); }}
                        className="text-[9px] px-1.5 py-0.5 rounded cursor-pointer transition-all truncate max-w-[90px]"
                        style={{ background: "rgba(var(--c-pos-rgb),0.08)", color: "rgba(var(--c-pos-rgb),0.85)", border: "1px solid rgba(var(--c-pos-rgb),0.25)" }}
                      >↑ {f.name}</span>
                    ))}
                    {outflows.slice(0, 2).map(f => (
                      <span
                        key={f.id}
                        onClick={(e) => { e.stopPropagation(); router.push(`/dashboard/${stateId}/flows/${f.id}`); }}
                        className="text-[9px] px-1.5 py-0.5 rounded cursor-pointer transition-all truncate max-w-[90px]"
                        style={{ background: "rgba(var(--c-neg-rgb),0.08)", color: "rgba(var(--c-neg-rgb),0.85)", border: "1px solid rgba(var(--c-neg-rgb),0.25)" }}
                      >↓ {f.name}</span>
                    ))}
                    {relatedFlows.length > 4 && (
                      <span className="text-[9px] text-white/40 self-center">+{relatedFlows.length - 4}</span>
                    )}
                    {relatedFlows.length > 0 && (
                      <div className="absolute top-full left-0 mt-2 z-50 invisible opacity-0 group-hover/stflows:visible group-hover/stflows:opacity-100 transition-all pointer-events-none">
                        <div className="rounded-xl px-3 py-2.5 flex flex-col gap-2 min-w-[200px]" style={{ background: "var(--bg-overlay)", border: "1px solid var(--border-default)", boxShadow: "0 8px 32px rgba(0,0,0,0.4)" }}>
                          {relatedFlows.map(f => {
                            const isIn = !f.operation.trimStart().startsWith("-");
                            return (
                              <div key={f.id} className="flex flex-col gap-0.5">
                                <div className="flex items-center gap-1.5">
                                  <span style={{ color: isIn ? "rgba(var(--c-pos-rgb),1)" : "rgba(var(--c-neg-rgb),1)" }}>{isIn ? "↑" : "↓"}</span>
                                  <span className="text-[11px] font-medium" style={{ color: isIn ? "rgba(var(--c-pos-rgb),0.85)" : "rgba(var(--c-neg-rgb),0.85)" }}>{f.name}</span>
                                </div>
                                <code className="text-[10px] font-mono ml-4 leading-relaxed" style={{ color: isIn ? "rgba(var(--c-pos-rgb),0.85)" : "rgba(var(--c-neg-rgb),0.85)" }}>
                                  {tokenizeFormula(f.operation, stocks, []).map((t, i) => (
                                    <span key={i} style={t.color ? { color: t.color } : undefined}>{t.text}</span>
                                  ))}
                                </code>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity justify-end">
                    <button
                      onClick={(e) => { e.stopPropagation(); setEditingStock(s); }}
                      className="h-6 w-6 flex items-center justify-center rounded text-white/25 hover:text-white hover:bg-white/[0.08] transition-all"
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(s.id); }}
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
            onClick={() => setCreatingStock(true)}
            className="mt-3 w-full py-3.5 rounded-2xl border border-dashed border-white/[0.10] transition-all flex items-center justify-center gap-2 text-white/40"
            style={{ ["--hover-color" as string]: "rgba(var(--c-amber-rgb),0.7)" }}
            onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = "rgba(var(--c-amber-rgb),0.35)"; (e.currentTarget as HTMLButtonElement).style.color = "rgba(var(--c-amber-rgb),0.7)"; }}
            onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = ""; (e.currentTarget as HTMLButtonElement).style.color = ""; }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            <span className="text-[9px] font-bold uppercase tracking-widest">Initialize Stock</span>
          </button>
        </div>
      </div>

      {editingStock && (
        <EditStockModal mode="edit" stock={editingStock} onClose={() => setEditingStock(null)} onSaved={() => { setEditingStock(null); load(); }} />
      )}
      {creatingStock && (
        <EditStockModal mode="create" stateId={stateId} onClose={() => setCreatingStock(false)} onSaved={() => { setCreatingStock(false); load(); }} />
      )}
      <ConfirmModal
        open={confirmDeleteId !== null}
        title="Delete this stock?"
        description="This stock and all flows referencing it will be affected."
        confirmLabel="Delete"
        onConfirm={() => {
          if (confirmDeleteId !== null) { deleteStock({ path: { stock_id: confirmDeleteId } }).then(load); setConfirmDeleteId(null); }
        }}
        onCancel={() => setConfirmDeleteId(null)}
      />
    </Shell>
  );
}
