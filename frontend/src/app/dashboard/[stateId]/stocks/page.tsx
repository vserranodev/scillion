"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  getState, getStocks, getFlows, deleteStock,
  type StateRead, type StockRead, type FlowRead,
} from "@/lib/api";
import { getAccessToken, clearAccessToken, logoutSession, formatNumber } from "@/lib/utils";
import { Shell, EditStockModal, ConfirmModal } from "@/lib/components";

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
    <Shell><div className="py-20 text-center text-white/40 text-sm">Loading…</div></Shell>
  );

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
              <span className="text-[10px] font-bold uppercase tracking-widest text-amber-500/50 block mb-1.5">Model</span>
              <div className="flex items-center gap-2">
                <h1 className="text-3xl font-bold text-white tracking-tight">Stocks</h1>
                <div className="relative group/info inline-flex mb-0.5">
                  <button type="button" className="flex h-4 w-4 items-center justify-center rounded-full bg-white/5 border border-white/10 text-white/40 hover:text-white/70 hover:bg-white/10 transition-all">
                    <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
                  </button>
                  <div className="pointer-events-none absolute top-full left-0 mt-2 w-64 opacity-0 group-hover/info:opacity-100 transition-opacity z-50">
                    <div className="ml-2 w-2 h-2 -mb-1 rotate-45" style={{ background: "rgba(15,18,30,0.97)", borderLeft: "1px solid rgba(255,255,255,0.1)", borderTop: "1px solid rgba(255,255,255,0.1)" }} />
                    <div className="rounded-xl px-3 py-2.5 text-[11px] leading-relaxed text-white/70" style={{ background: "rgba(15,18,30,0.97)", border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 8px 32px rgba(0,0,0,0.4)" }}>Set initial values and uncertainty (deviation %) for each stock. Deviation is used in Monte Carlo runs — the higher it is, the wider the spread of simulated outcomes. Connect stocks to flows to start building causal structure.</div>
                  </div>
                </div>
              </div>
              <p className="text-[12px] text-white/25 mt-1">Accumulators, values that grow or decay over time</p>
            </div>
            <span className="text-7xl font-bold font-mono text-amber-500/10 leading-none select-none">{stocks.length}</span>
          </div>

          {/* Column headers */}
          <div className="grid grid-cols-[1fr_110px_72px_56px] sm:grid-cols-[1fr_120px_72px_1fr_56px] gap-4 px-4 mb-2">
            <span className="text-[9px] font-bold uppercase tracking-widest text-white/20">Name</span>
            <span className="text-[9px] font-bold uppercase tracking-widest text-white/20">Initial Value</span>
            <span className="text-[9px] font-bold uppercase tracking-widest text-white/20">Deviation</span>
            <span className="hidden sm:block text-[9px] font-bold uppercase tracking-widest text-white/20">Flows</span>
            <span />
          </div>

          {/* Table */}
          <div className="rounded-2xl border border-white/[0.06]">
            {stocks.map((s, i) => {
              const relatedFlows = flows.filter(f => (f.stock_ids ?? []).includes(s.id));
              const inflows = relatedFlows.filter(f => !f.operation.trimStart().startsWith("-"));
              const outflows = relatedFlows.filter(f => f.operation.trimStart().startsWith("-"));
              const isFirst = i === 0;
              const isLast = i === stocks.length - 1;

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
                    <p className="text-[13px] font-medium text-white/80 group-hover:text-white transition-colors truncate">{s.name}</p>
                    {s.description && <p className="text-[10px] text-white/30 truncate mt-0.5">{s.description}</p>}
                  </div>

                  {/* Initial Value */}
                  <span className="text-[13px] font-mono font-semibold text-amber-400 tabular-nums">{formatNumber(s.initial_value)}</span>

                  {/* Deviation */}
                  <span className="text-[13px] font-mono text-white/50 tabular-nums">±{Math.round((s.deviation ?? 0) * 100)}%</span>

                  {/* Flows */}
                  <div className="hidden sm:flex flex-wrap gap-1.5 min-w-0 relative group/flows">
                    {inflows.slice(0, 2).map(f => (
                      <span
                        key={f.id}
                        onClick={(e) => { e.stopPropagation(); router.push(`/dashboard/${stateId}/flows/${f.id}`); }}
                        className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/[0.08] text-emerald-400/70 border border-emerald-500/12 hover:border-emerald-500/30 hover:text-emerald-300 cursor-pointer transition-all truncate max-w-[90px]"
                      >↑ {f.name}</span>
                    ))}
                    {outflows.slice(0, 2).map(f => (
                      <span
                        key={f.id}
                        onClick={(e) => { e.stopPropagation(); router.push(`/dashboard/${stateId}/flows/${f.id}`); }}
                        className="text-[9px] px-1.5 py-0.5 rounded bg-red-500/[0.08] text-red-400/70 border border-red-500/12 hover:border-red-500/30 hover:text-red-300 cursor-pointer transition-all truncate max-w-[90px]"
                      >↓ {f.name}</span>
                    ))}
                    {relatedFlows.length > 4 && (
                      <span className="text-[9px] text-white/20 self-center">+{relatedFlows.length - 4}</span>
                    )}
                    {relatedFlows.length > 0 && (
                      <div className="pointer-events-none absolute bottom-full left-0 mb-2 z-50 opacity-0 group-hover/flows:opacity-100 transition-opacity">
                        <div className="rounded-xl px-3 py-2.5 flex flex-col gap-1.5 min-w-[160px]" style={{ background: "rgba(15,18,30,0.97)", border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 8px 32px rgba(0,0,0,0.4)" }}>
                          {relatedFlows.map(f => {
                            const isIn = !f.operation.trimStart().startsWith("-");
                            return (
                              <div key={f.id} className="flex items-center gap-1.5">
                                <span style={{ color: isIn ? "rgba(52,211,153,0.7)" : "rgba(248,113,113,0.7)" }}>{isIn ? "↑" : "↓"}</span>
                                <span className="text-[11px] text-white/70 truncate">{f.name}</span>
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
            className="mt-3 w-full py-3.5 rounded-2xl border border-dashed border-white/[0.07] hover:border-amber-500/25 hover:bg-amber-500/[0.02] transition-all flex items-center justify-center gap-2 text-white/20 hover:text-amber-400/50"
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
