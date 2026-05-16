"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  getState, getAuxiliaryVariables, getStocks, deleteAuxiliaryVariable,
  type StateRead, type AuxiliaryVariableRead, type StockRead,
} from "@/lib/api";
import { getAccessToken, clearAccessToken, logoutSession, formatNumber, tokenizeFormula } from "@/lib/utils";
import { Shell, EditVariableModal, ConfirmModal, InfoButton } from "@/lib/components";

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
  const [query, setQuery] = useState("");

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
    <Shell>
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-4xl px-4 sm:px-8 pt-8 pb-24 animate-pulse">
          <div className="flex items-end justify-between mb-8">
            <div className="space-y-2">
              <div className="h-2 w-10 rounded bg-white/[0.07]" />
              <div className="h-7 w-36 rounded-lg bg-white/[0.10]" />
              <div className="h-2 w-52 rounded bg-white/[0.05]" />
            </div>
            <div className="flex items-end gap-5">
              <div className="space-y-1"><div className="h-7 w-8 rounded bg-white/[0.08]" /><div className="h-2 w-14 rounded bg-white/[0.05]" /></div>
              <div className="space-y-1"><div className="h-7 w-8 rounded bg-white/[0.08]" /><div className="h-2 w-14 rounded bg-white/[0.05]" /></div>
            </div>
          </div>
          <div className="h-6 w-28 ml-auto mb-3 rounded bg-white/[0.05]" />
          <div className="rounded-2xl border border-white/[0.06]">
            {[...Array(5)].map((_, i) => (
              <div key={i} className={`grid grid-cols-[1fr_72px_1fr_56px_44px] gap-4 px-4 py-3.5 items-center ${i < 4 ? "border-b border-white/[0.04]" : ""}`}>
                <div className="h-3 rounded bg-white/[0.08]" />
                <div className="h-4 w-16 rounded-md bg-white/[0.06]" />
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

  const sorted = [
    ...auxVars.filter(v => !v.operation),
    ...auxVars.filter(v => !!v.operation),
  ];

  const constants = auxVars.filter(v => !v.operation).length;
  const computed = auxVars.filter(v => !!v.operation).length;
  const visibleParams = query.trim() ? sorted.filter(v => v.name.toLowerCase().includes(query.toLowerCase())) : sorted;

  return (
    <Shell crumbs={[{ label: "Models", href: "/dashboard" }, { label: state.name, href: `/dashboard/${stateId}` }, { label: "Parameters" }]}>
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-4xl px-4 sm:px-8 pt-8 pb-24">

          {/* Header */}
          <div className="flex items-end justify-between mb-8">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-widest block mb-1.5" style={{ color: "rgba(var(--c-blue-rgb),0.7)" }}>Model</span>
              <div className="flex items-center gap-2">
                <h1 className="text-3xl font-bold text-white tracking-tight">Parameters</h1>
                <InfoButton text="Fixed parameters hold a constant value referenced by name in flow formulas. Computed parameters derive their value from other stocks or parameters via a formula. Leaf parameters can be tuned automatically by the optimizer to hit any target stock." />
              </div>
              <p className="text-[12px] text-white/45 mt-1">Levers and computed rules that drive system flows</p>
            </div>
            <div className="flex items-end gap-5 text-right">
              <div>
                <span className="text-2xl font-bold font-mono text-white/55">{constants}</span>
                <p className="text-[8px] font-bold uppercase tracking-widest text-white/45 mt-0.5">Constant</p>
              </div>
              <div>
                <span className="text-2xl font-bold font-mono tabular-nums" style={{ color: "rgba(var(--c-blue-rgb),0.7)" }}>{computed}</span>
                <p className="text-[8px] font-bold uppercase tracking-widest mt-0.5" style={{ color: "rgba(var(--c-blue-rgb),0.55)" }}>Function</p>
              </div>
            </div>
          </div>

          <div className="flex justify-end mb-3">
            <input type="text" value={query} onChange={e => setQuery(e.target.value)} placeholder="Filter…"
              className="w-36 text-[11px] bg-transparent border-b border-white/20 text-white/80 placeholder:text-white/25 focus:outline-none focus:border-white/40 transition-colors pb-0.5" />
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
            {visibleParams.length === 0 && (
              <div className="flex flex-col items-center gap-2 py-14 px-8 text-center">
                {query.trim() ? (
                  <p className="text-[12px]" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>No parameters match "<span className="font-medium">{query}</span>"</p>
                ) : (
                  <>
                    <p className="text-[13px] font-medium" style={{ color: "rgba(var(--c-blue-rgb),0.55)" }}>No parameters yet</p>
                    <p className="text-[11px] leading-relaxed max-w-[240px]" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>Define constants or computed rules that your flow formulas can reference by name.</p>
                  </>
                )}
              </div>
            )}
            {visibleParams.map((v, i) => {
              const isComputed = !!v.operation;
              const referencedStocks = isComputed ? stocks.filter(s => v.operation!.includes(s.name)) : [];
              const referencedVars = isComputed ? auxVars.filter(a => a.id !== v.id && v.operation!.includes(a.name)) : [];
              const isFirst = i === 0;
              const isLast = i === visibleParams.length - 1;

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
                      <p className="text-[10px] truncate mt-0.5" style={{ color: "rgba(var(--fg-rgb),0.65)" }}>{v.description}</p>
                    )}
                  </div>

                  {/* Type */}
                  <div className="hidden sm:block">
                    {isComputed ? (
                      <span className="text-[8px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded" style={{ background: "rgba(var(--c-blue-rgb),0.08)", color: "rgba(var(--c-blue-rgb),0.85)", border: "1px solid rgba(var(--c-blue-rgb),0.2)" }}>
                        Function
                      </span>
                    ) : (
                      <span className="text-[8px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded" style={{ background: "rgba(var(--fg-rgb),0.04)", color: "rgba(var(--fg-rgb),0.50)", border: "1px solid rgba(var(--fg-rgb),0.10)" }}>
                        Constant
                      </span>
                    )}
                  </div>

                  {/* Value / Formula */}
                  <div className="min-w-0">
                    {isComputed ? (
                      <div className="relative group/fml">
                        <code className="text-[11px] font-mono truncate block leading-relaxed" style={{ color: "rgba(var(--c-blue-rgb),0.85)" }}>
                          {v.operation}
                        </code>
                        <div className="absolute left-0 top-full mt-2 z-[100] invisible opacity-0 group-hover/fml:visible group-hover/fml:opacity-100 transition-all pointer-events-none">
                          <div className="px-3 py-2.5 rounded-xl shadow-2xl shadow-black/60 max-w-sm" style={{ background: "var(--bg-raised)", border: "1px solid rgba(var(--c-blue-rgb),0.2)" }}>
                            <p className="text-[8px] font-bold uppercase tracking-widest mb-1.5" style={{ color: "rgba(var(--c-blue-rgb),0.7)" }}>Full formula</p>
                            <code className="text-[11px] font-mono whitespace-pre-wrap break-all leading-relaxed" style={{ color: "rgba(var(--c-blue-rgb),0.9)" }}>
                              {tokenizeFormula(v.operation!, stocks, auxVars).map((t, i) => (
                                <span key={i} style={t.color ? { color: t.color } : undefined}>{t.text}</span>
                              ))}
                            </code>
                            {(referencedStocks.length > 0 || referencedVars.length > 0) && (
                              <div className="flex flex-wrap gap-1 mt-2 pt-2 border-t border-white/[0.08]">
                                {referencedStocks.map(s => (
                                  <span key={s.id} className="text-[8px] px-1 py-0.5 rounded" style={{ background: "rgba(var(--c-amber-rgb),0.1)", color: "rgba(var(--c-amber-rgb),0.85)", border: "1px solid rgba(var(--c-amber-rgb),0.2)" }}>{s.name}</span>
                                ))}
                                {referencedVars.map(a => (
                                  <span key={a.id} className="text-[8px] px-1 py-0.5 rounded" style={{ background: "rgba(var(--c-blue-rgb),0.1)", color: "rgba(var(--c-blue-rgb),0.85)", border: "1px solid rgba(var(--c-blue-rgb),0.2)" }}>{a.name}</span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <span className="text-[13px] font-mono font-semibold tabular-nums" style={{ color: "rgba(var(--c-blue-rgb),0.85)" }}>{formatNumber(v.value)}</span>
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
            className="mt-3 w-full py-3.5 rounded-2xl border border-dashed border-white/[0.10] transition-all flex items-center justify-center gap-2 text-white/40"
            onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = "rgba(var(--c-blue-rgb),0.35)"; (e.currentTarget as HTMLButtonElement).style.color = "rgba(var(--c-blue-rgb),0.7)"; }}
            onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = ""; (e.currentTarget as HTMLButtonElement).style.color = ""; }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            <span className="text-[9px] font-bold uppercase tracking-widest">Define Parameter</span>
          </button>
        </div>
      </div>

      {editingVar && (
        <EditVariableModal mode="edit" variable={editingVar} stocks={stocks} auxVars={auxVars} onClose={() => setEditingVar(null)} onSaved={() => { setEditingVar(null); load(); }} />
      )}
      {creatingVar && (
        <EditVariableModal mode="create" stateId={stateId} stocks={stocks} auxVars={auxVars} onClose={() => setCreatingVar(false)} onSaved={() => { setCreatingVar(false); load(); }} />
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
