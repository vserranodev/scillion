"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  getState, getAuxiliaryVariables, getStocks, deleteAuxiliaryVariable,
  type StateRead, type AuxiliaryVariableRead, type StockRead,
} from "@/lib/api";
import { getAccessToken, clearAccessToken, logoutSession, formatNumber, tokenizeFormula } from "@/lib/utils";
import { Shell, EditVariableModal, ConfirmModal } from "@/lib/components";

export default function ParametersPage() {
  const params = useParams();
  const router = useRouter();
  const stateId = Number(params.stateId);

  const [state, setState] = useState<StateRead | null>(null);
  const [auxVars, setAuxVars] = useState<AuxiliaryVariableRead[]>([]);
  const [stocks, setStocks] = useState<StockRead[]>([]);
  const [editingVar, setEditingVar] = useState<AuxiliaryVariableRead | null>(null);
  const [creatingVar, setCreatingVar] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const handleAuthError = useCallback(async () => {
    clearAccessToken();
    try { if (typeof logoutSession === "function") await logoutSession(); } catch {}
    router.replace("/");
  }, [router]);

  const load = useCallback(async () => {
    if (!getAccessToken()) { await handleAuthError(); return; }
    const [sRes, avRes, stRes] = await Promise.all([
      getState({ path: { state_id: stateId } }),
      getAuxiliaryVariables({ query: { state_id: stateId } }),
      getStocks({ query: { state_id: stateId } }),
    ]);
    if ([sRes, avRes, stRes].some(r => r.response?.status === 401 || r.response?.status === 403)) {
      await handleAuthError(); return;
    }
    setState(sRes.data ?? null);
    setAuxVars(avRes.data ?? []);
    setStocks(stRes.data ?? []);
  }, [stateId, handleAuthError]);

  useEffect(() => { void load(); }, [load]);

  if (!state) return (
    <Shell><div className="py-20 text-center text-white/40 text-sm">Loading…</div></Shell>
  );

  // Constants first, then computed
  const sorted = [
    ...auxVars.filter(v => !v.operation),
    ...auxVars.filter(v => !!v.operation),
  ];

  const constants = auxVars.filter(v => !v.operation).length;
  const computed = auxVars.filter(v => !!v.operation).length;

  return (
    <Shell>
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-4xl px-4 sm:px-8 pt-8 pb-24">

          {/* Back */}
          <Link
            href={`/dashboard/${stateId}`}
            className="inline-flex items-center gap-1.5 text-[11px] text-white/50 hover:text-white/70 transition-colors mb-10"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            {state.name}
          </Link>

          {/* Header */}
          <div className="flex items-end justify-between mb-8">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-widest text-blue-400/70 block mb-1.5">Model</span>
              <div className="flex items-center gap-2">
                <h1 className="text-3xl font-bold text-white tracking-tight">Parameters</h1>
                <div className="relative group/info inline-flex mb-0.5">
                  <button type="button" className="flex h-4 w-4 items-center justify-center rounded-full bg-white/5 border border-white/10 text-white/40 hover:text-white/70 hover:bg-white/10 transition-all">
                    <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
                  </button>
                  <div className="pointer-events-none absolute top-full left-0 mt-2 w-64 opacity-0 group-hover/info:opacity-100 transition-opacity z-50">
                    <div className="ml-2 w-2 h-2 -mb-1 rotate-45" style={{ background: "var(--bg-overlay)", borderLeft: "1px solid var(--border-default)", borderTop: "1px solid var(--border-default)" }} />
                    <div className="rounded-xl px-3 py-2.5 text-[11px] leading-relaxed text-white/70" style={{ background: "var(--bg-overlay)", border: "1px solid var(--border-default)", boxShadow: "0 8px 32px rgba(0,0,0,0.4)" }}>Fixed parameters hold a constant value referenced by name in flow formulas. Computed parameters derive their value from other stocks or parameters via a formula. Leaf parameters can be tuned automatically by the optimizer to hit any target stock.</div>
                  </div>
                </div>
              </div>
              <p className="text-[12px] text-white/45 mt-1">Levers and computed rules that drive system flows</p>
            </div>
            <div className="flex items-end gap-5 text-right">
              <div>
                <span className="text-2xl font-bold font-mono text-white/55">{constants}</span>
                <p className="text-[8px] font-bold uppercase tracking-widest text-white/45 mt-0.5">Constant</p>
              </div>
              <div>
                <span className="text-2xl font-bold font-mono text-blue-400/70">{computed}</span>
                <p className="text-[8px] font-bold uppercase tracking-widest text-blue-400/55 mt-0.5">Computed</p>
              </div>
            </div>
          </div>

          {/* Column headers */}
          <div className="grid grid-cols-[1fr_1fr_44px] sm:grid-cols-[1fr_80px_1fr_72px_56px] gap-4 px-4 mb-2">
            <span className="text-[9px] font-bold uppercase tracking-widest text-white/40">Name</span>
            <span className="hidden sm:block text-[9px] font-bold uppercase tracking-widest text-white/40">Type</span>
            <span className="text-[9px] font-bold uppercase tracking-widest text-white/40">Value / Formula</span>
            <span className="hidden sm:block text-[9px] font-bold uppercase tracking-widest text-white/40">Deviation</span>
            <span />
          </div>

          {/* Unified parameter list */}
          <div className="rounded-2xl border border-white/[0.06]">
            {sorted.map((v, i) => {
              const isComputed = !!v.operation;
              const referencedStocks = isComputed ? stocks.filter(s => v.operation!.includes(s.name)) : [];
              const referencedVars = isComputed ? auxVars.filter(a => a.id !== v.id && v.operation!.includes(a.name)) : [];
              const isFirst = i === 0;
              const isLast = i === sorted.length - 1;

              return (
                <div
                  key={v.id}
                  className={`group grid grid-cols-[1fr_1fr_44px] sm:grid-cols-[1fr_80px_1fr_72px_56px] gap-4 items-center px-4 py-3 cursor-pointer hover:bg-blue-500/[0.04] transition-colors
                    ${!isLast ? "border-b border-white/[0.04]" : ""}
                    ${isFirst ? "rounded-t-2xl" : ""}
                    ${isLast ? "rounded-b-2xl" : ""}`}
                  onClick={() => router.push(`/dashboard/${stateId}/parameters/${v.id}`)}
                >
                  {/* Name */}
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-white/80 group-hover:text-white transition-colors flex items-center gap-1.5">
                      {(v as any).data_source && !isComputed && (
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" style={{ color: "rgba(var(--c-teal-rgb),1)" }}>
                          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
                          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
                        </svg>
                      )}
                      <span className="truncate">{v.name}</span>
                    </p>
                    {v.description && (
                      <p className="text-[10px] text-white/50 truncate mt-0.5">{v.description}</p>
                    )}
                  </div>

                  {/* Type */}
                  <div className="hidden sm:block">
                    {isComputed ? (
                      <span className="text-[8px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded" style={{ background: "rgba(96,165,250,0.08)", color: "rgba(96,165,250,0.80)", border: "1px solid rgba(96,165,250,0.22)" }}>
                        Computed
                      </span>
                    ) : (
                      <span className="text-[8px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded" style={{ background: "rgba(var(--fg-rgb),0.04)", color: "rgba(var(--fg-rgb),0.50)", border: "1px solid rgba(var(--fg-rgb),0.10)" }}>
                        Constant
                      </span>
                    )}
                  </div>

                  {/* Value / Formula with tooltip */}
                  <div className="min-w-0">
                    {isComputed ? (
                      <div className="relative group/formula">
                        <code className="text-[11px] font-mono text-blue-300/70 group-hover/formula:text-blue-200/85 transition-colors truncate block leading-relaxed">{v.operation}</code>
                        {/* Hover tooltip */}
                        <div className="absolute left-0 top-full mt-2 z-[100] pointer-events-none opacity-0 group-hover/formula:opacity-100 transition-opacity duration-150">
                          <div className="px-3 py-2.5 rounded-xl border border-blue-500/25 shadow-2xl shadow-black/60 max-w-sm" style={{ background: "#0d1121" }}>
                            <p className="text-[8px] font-bold uppercase tracking-widest text-blue-400/70 mb-1.5">Full formula</p>
                            <code className="text-[11px] font-mono text-blue-200/90 whitespace-pre-wrap break-all leading-relaxed">
                              {tokenizeFormula(v.operation!, stocks, auxVars).map((t, i) => (
                                <span key={i} style={t.color ? { color: t.color } : undefined}>{t.text}</span>
                              ))}
                            </code>
                            {(referencedStocks.length > 0 || referencedVars.length > 0) && (
                              <div className="flex flex-wrap gap-1 mt-2 pt-2 border-t border-white/[0.08]">
                                {referencedStocks.map(s => (
                                  <span key={s.id} className="text-[8px] px-1 py-0.5 rounded bg-amber-500/[0.12] text-amber-300/90 border border-amber-500/25">{s.name}</span>
                                ))}
                                {referencedVars.map(a => (
                                  <span key={a.id} className="text-[8px] px-1 py-0.5 rounded bg-blue-500/[0.12] text-blue-300/90 border border-blue-500/25">{a.name}</span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <span className="text-[13px] font-mono font-semibold text-blue-300 tabular-nums">{formatNumber(v.value)}</span>
                    )}
                  </div>

                  {/* Deviation */}
                  <span className="hidden sm:block text-[13px] font-mono text-white/50 tabular-nums">
                    {isComputed ? <span className="text-white/40">—</span> : `±${Math.round((v.deviation ?? 0) * 100)}%`}
                  </span>

                  {/* Actions */}
                  <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity justify-end">
                    <button
                      onClick={(e) => { e.stopPropagation(); setEditingVar(v); }}
                      className="h-6 w-6 flex items-center justify-center rounded text-white/25 hover:text-white hover:bg-white/[0.08] transition-all"
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(v.id); }}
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
            onClick={() => setCreatingVar(true)}
            className="mt-3 w-full py-3.5 rounded-2xl border border-dashed border-white/[0.10] hover:border-blue-500/35 hover:bg-blue-500/[0.02] transition-all flex items-center justify-center gap-2 text-white/40 hover:text-blue-400/70"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            <span className="text-[9px] font-bold uppercase tracking-widest">Define Parameter</span>
          </button>
        </div>
      </div>

      {editingVar && (
        <EditVariableModal
          mode="edit"
          variable={editingVar}
          stocks={stocks}
          auxVars={auxVars}
          onClose={() => setEditingVar(null)}
          onSaved={() => { setEditingVar(null); load(); }}
        />
      )}
      {creatingVar && (
        <EditVariableModal
          mode="create"
          stateId={stateId}
          stocks={stocks}
          auxVars={auxVars}
          onClose={() => setCreatingVar(false)}
          onSaved={() => { setCreatingVar(false); load(); }}
        />
      )}
      <ConfirmModal
        open={confirmDeleteId !== null}
        title="Delete this parameter?"
        description="This parameter and any formulas referencing it will be affected."
        confirmLabel="Delete"
        onConfirm={() => {
          if (confirmDeleteId !== null) {
            deleteAuxiliaryVariable({ path: { variable_id: confirmDeleteId } }).then(load);
            setConfirmDeleteId(null);
          }
        }}
        onCancel={() => setConfirmDeleteId(null)}
      />
    </Shell>
  );
}
