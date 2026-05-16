"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  getState, getFlows, getStocks, getAuxiliaryVariables, deleteFlow,
  type StateRead, type FlowRead, type StockRead, type AuxiliaryVariableRead,
} from "@/lib/api";
import { getAccessToken, clearAccessToken, logoutSession, formatNumber, tokenizeFormula } from "@/lib/utils";
import { Shell, EditFlowModal, InfoButton } from "@/lib/components";

function Sparkline({ name, values, color }: { name: string; values: number[]; color: string }) {
  const [hover, setHover] = useState<number | null>(null);
  if (values.length < 2) return null;

  const W = 200, H = 120, PL = 4, PR = 6, PT = 16, PB = 30;
  const iW = W - PL - PR, iH = H - PT - PB;
  const mn = Math.min(...values), mx = Math.max(...values);
  const rng = mx - mn || 1;
  const n = values.length;
  const gradId = `sg-${name.replace(/\W/g, "")}`;
  const px = (i: number) => PL + (i / (n - 1)) * iW;
  const py = (v: number) => PT + iH - ((v - mn) / rng) * iH;
  const pts = values.map((v, i) => `${px(i).toFixed(1)},${py(v).toFixed(1)}`);

  return (
    <div className="select-none flex" onMouseLeave={() => setHover(null)}>
      {/* Y-axis labels in HTML to avoid SVG stretch distortion */}
      <div className="flex-none flex flex-col justify-between pr-1.5" style={{ width: 34, height: H, paddingTop: PT, paddingBottom: PB }}>
        <span className="text-[7px] leading-none text-right block font-mono" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>{formatNumber(mx)}</span>
        <span className="text-[7px] leading-none text-right block font-mono" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>{formatNumber(mn)}</span>
      </div>
      <div className="flex-1 relative">
        <svg
          style={{ display: "block", width: "100%", height: H }}
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const i = Math.round(((e.clientX - r.left) / r.width * W - PL) / iW * (n - 1));
            setHover(Math.max(0, Math.min(n - 1, i)));
          }}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.18" />
              <stop offset="100%" stopColor={color} stopOpacity="0.01" />
            </linearGradient>
          </defs>
          <line x1={PL} y1={py((mx + mn) / 2)} x2={PL + iW} y2={py((mx + mn) / 2)} stroke="rgba(var(--fg-rgb),0.05)" strokeWidth="0.5" />
          <line x1={PL} y1={PT} x2={PL} y2={PT + iH} stroke="rgba(var(--fg-rgb),0.10)" strokeWidth="0.8" />
          <line x1={PL} y1={PT + iH} x2={PL + iW} y2={PT + iH} stroke="rgba(var(--fg-rgb),0.10)" strokeWidth="0.8" />
          <text x={PL} y={H - 3} textAnchor="start" fontSize="6" fill="rgba(var(--fg-rgb),0.55)">t0</text>
          <text x={PL + iW} y={H - 3} textAnchor="end" fontSize="6" fill="rgba(var(--fg-rgb),0.55)">t{n - 1}</text>
          <path d={`M${px(0).toFixed(1)},${PT + iH} ${pts.join(" ")} L${px(n - 1).toFixed(1)},${PT + iH} Z`} fill={`url(#${gradId})`} />
          <path d={`M${pts.join("L")}`} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          {hover !== null && (
            <>
              <line x1={px(hover)} y1={PT} x2={px(hover)} y2={PT + iH} stroke="rgba(var(--fg-rgb),0.18)" strokeWidth="0.8" strokeDasharray="2 2" />
              <circle cx={px(hover)} cy={py(values[hover])} r="4" fill={color} opacity="0.15" />
              <circle cx={px(hover)} cy={py(values[hover])} r="2.5" fill={color} opacity="0.9" />
            </>
          )}
        </svg>
        {hover !== null && (
          <div className="absolute top-0 right-0 pointer-events-none flex items-baseline gap-1">
            <span className="text-[8px] font-mono text-white/25">t={hover}</span>
            <span className="text-[9px] font-mono font-semibold tabular-nums" style={{ color }}>{formatNumber(values[hover])}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export default function FlowDetailPage() {
  const params = useParams();
  const router = useRouter();
  const stateId = Number(params.stateId);
  const flowId = Number(params.flowId);

  const [state, setState] = useState<StateRead | null>(null);
  const [flow, setFlow] = useState<FlowRead | null>(null);
  const [stocks, setStocks] = useState<StockRead[]>([]);
  const [auxVars, setAuxVars] = useState<AuxiliaryVariableRead[]>([]);
  const [simHistory, setSimHistory] = useState<Record<string, unknown[]> | null>(null);
  const [editing, setEditing] = useState(false);
  const [openFormulaId, setOpenFormulaId] = useState<number | null>(null);
  const [showTargets, setShowTargets] = useState(false);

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
    setFlow((fRes.data ?? []).find(f => f.id === flowId) ?? null);
    setStocks(stRes.data ?? []);
    setAuxVars(avRes.data ?? []);
    setSimHistory(null);
  }, [stateId, flowId, handleAuthError]);

  useEffect(() => { void load(); }, [load]);

  if (!state || !flow) return (
    <Shell><div className="py-20 text-center text-white/40 text-sm">Loading…</div></Shell>
  );

  const isInflow = !flow.operation.trimStart().startsWith("-");
  const targetStocks = stocks.filter(s => (flow.stock_ids ?? []).includes(s.id));
  const referencedStocks = stocks.filter(s => !targetStocks.includes(s) && flow.operation.includes(s.name));
  const referencedVars = auxVars.filter(v => flow.operation.includes(v.name));

  return (
    <Shell crumbs={[{ label: "Models", href: "/dashboard" }, { label: state.name, href: `/dashboard/${stateId}` }, { label: "Flows", href: `/dashboard/${stateId}/flows` }, { label: flow.name }]}>
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-2xl px-4 sm:px-8 pt-8 pb-24">

          {/* Header */}
          <div className="flex items-start justify-between mb-6">
            <div>
              <div className="flex items-center gap-2 mb-1.5">
                <span className="text-[9px] font-bold uppercase tracking-widest" style={{ color: "rgba(var(--c-pos-rgb),0.85)" }}>Flow</span>
                <span
                  className="text-[8px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded"
                  style={isInflow
                    ? { background: "rgba(var(--c-pos-rgb),0.14)", color: "rgba(var(--c-pos-rgb),1)", border: "1px solid rgba(var(--c-pos-rgb),0.35)" }
                    : { background: "rgba(var(--c-neg-rgb),0.14)", color: "rgba(var(--c-neg-rgb),1)", border: "1px solid rgba(var(--c-neg-rgb),0.35)" }
                  }
                >
                  {isInflow ? "Inflow" : "Outflow"}
                </span>
              </div>
              <h1 className="text-2xl font-bold text-white tracking-tight">{flow.name}</h1>
            </div>
            <div className="flex items-center gap-1.5 shrink-0 mt-1">
              <button
                onClick={() => setEditing(true)}
                className="h-7 w-7 flex items-center justify-center rounded-lg border border-white/10 text-white/40 hover:text-white hover:border-white/25 transition-all"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
              </button>
              <button
                onClick={async () => {
                  await deleteFlow({ path: { flow_id: flow.id } });
                  router.push(`/dashboard/${stateId}/flows`);
                }}
                className="h-7 w-7 flex items-center justify-center rounded-lg border border-red-500/[0.12] text-red-400/40 hover:text-red-400 hover:border-red-500/30 transition-all"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
              </button>
            </div>
          </div>

          {/* Target Stock(s) */}
          {targetStocks.length > 0 && (
            <div className="mb-6">
              <p className="text-[9px] font-bold uppercase tracking-widest text-white/45 mb-2">Target Stock(s)</p>
              <div className="relative inline-flex flex-wrap gap-1.5 items-center">
                {targetStocks.slice(0, 2).map(s => (
                  <Link
                    key={s.id}
                    href={`/dashboard/${stateId}/stocks/${s.id}`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg transition-all"
                    style={{ background: "rgba(var(--c-amber-rgb),0.05)", border: "1px solid rgba(var(--c-amber-rgb),0.15)" }}
                    onMouseEnter={e => { (e.currentTarget as HTMLAnchorElement).style.background = "rgba(var(--c-amber-rgb),0.08)"; (e.currentTarget as HTMLAnchorElement).style.borderColor = "rgba(var(--c-amber-rgb),0.30)"; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLAnchorElement).style.background = "rgba(var(--c-amber-rgb),0.05)"; (e.currentTarget as HTMLAnchorElement).style.borderColor = "rgba(var(--c-amber-rgb),0.15)"; }}
                    onClick={e => e.stopPropagation()}
                  >
                    <span className="text-[8px] font-bold uppercase tracking-widest" style={{ color: "rgba(var(--c-amber-rgb),0.6)" }}>Stock</span>
                    <span className="text-[12px] font-medium" style={{ color: "rgba(var(--c-amber-rgb),0.85)" }}>{s.name}</span>
                  </Link>
                ))}
                {targetStocks.length > 2 && (
                  <button
                    type="button"
                    className="inline-flex items-center px-2 py-1 rounded-lg text-[11px] text-white/30 bg-white/[0.03] border border-white/[0.06] hover:text-white/60 hover:border-white/20 transition-all cursor-pointer"
                    onClick={() => setShowTargets(v => !v)}
                  >
                    +{targetStocks.length - 2} more
                  </button>
                )}
                {showTargets && (
                  <div className="absolute left-0 top-full mt-2 z-[100]">
                    <div className="fixed inset-0 z-[-1]" onClick={() => setShowTargets(false)} />
                    <div className="px-3 py-2.5 rounded-xl shadow-2xl shadow-black/60 min-w-[160px]" style={{ background: "var(--bg-overlay)", border: "1px solid rgba(var(--c-amber-rgb),0.20)" }}>
                      <p className="text-[8px] font-bold uppercase tracking-widest mb-2" style={{ color: "rgba(var(--c-amber-rgb),0.6)" }}>All target stocks</p>
                      <div className="flex flex-col gap-1.5">
                        {targetStocks.map((s, i) => (
                          <div key={s.id} className="flex items-center gap-1.5">
                            <span className="text-[9px] text-white/40 font-mono w-4 shrink-0">{i + 1}.</span>
                            <span className="text-[12px] font-medium" style={{ color: "rgba(var(--c-amber-rgb),0.8)" }}>{s.name}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Formula */}
          <div
            className="mb-6 rounded-xl px-4 py-3 border"
            style={isInflow
              ? { background: "transparent", borderColor: "rgba(var(--c-pos-rgb),0.20)" }
              : { background: "transparent", borderColor: "rgba(var(--c-neg-rgb),0.20)" }
            }
          >
            <p
              className="text-[8px] font-bold uppercase tracking-widest mb-2"
              style={{ color: isInflow ? "rgba(var(--c-pos-rgb),0.65)" : "rgba(var(--c-neg-rgb),0.65)" }}
            >
              Formula
            </p>
            <code
              className="text-[12px] font-mono leading-relaxed whitespace-pre-wrap break-all"
              style={{ color: isInflow ? "rgba(var(--c-pos-rgb),1)" : "rgba(var(--c-neg-rgb),1)" }}
            >
              {tokenizeFormula(flow.operation, stocks, auxVars).map((t, i) => (
                <span key={i} style={t.color ? { color: t.color } : undefined}>{t.text}</span>
              ))}
            </code>
          </div>

          {/* Description */}
          {flow.description && (
            <div className="mb-6">
              <p className="text-[9px] font-bold uppercase tracking-widest mb-2" style={{ color: "rgba(var(--fg-rgb),0.45)" }}>Description</p>
              <p className="text-[13px] leading-relaxed" style={{ color: "rgba(var(--fg-rgb),0.75)" }}>{flow.description}</p>
            </div>
          )}

          {/* Simulation trends */}
          {simHistory && (referencedStocks.length > 0 || referencedVars.length > 0) && (
            <div className="mb-6">
              <div className="flex items-center gap-1.5 mb-3">
                <p className="text-[9px] font-bold uppercase tracking-widest text-white/45">Simulation trends</p>
                <InfoButton text="Each chart shows how a referenced variable evolved across time steps in the last simulation run. Useful for spotting which inputs are driving the behaviour of this flow." />
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[
                  ...referencedStocks.map(s => ({ name: s.name, color: "rgba(251,191,36,0.8)", bg: "rgba(251,191,36,0.04)", border: "rgba(251,191,36,0.10)" })),
                  ...referencedVars.map(v => ({ name: v.name, color: "rgba(96,165,250,0.8)", bg: "rgba(96,165,250,0.04)", border: "rgba(96,165,250,0.10)" })),
                ].map(({ name, color, bg, border }) => {
                  const raw = simHistory[name] ?? [];
                  if (!raw.length) return null;
                  const nums = raw.map((v) => Array.isArray(v) ? (v as number[]).reduce((a, b) => a + b, 0) / v.length : Number(v));
                  const last = nums[nums.length - 1];
                  return (
                    <div key={name} className="rounded-xl px-3 pt-2 pb-2.5" style={{ background: bg, border: `1px solid ${border}` }}>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[9px] font-mono text-white/40 truncate">{name}</span>
                        <span className="text-[9px] font-mono tabular-nums shrink-0 ml-1" style={{ color }}>{formatNumber(last)}</span>
                      </div>
                      <Sparkline name={name} values={nums} color={color} />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* References */}
          {(referencedStocks.length > 0 || referencedVars.length > 0) && (
            <div>
              <p className="text-[9px] font-bold uppercase tracking-widest text-white/45 mb-2">References in formula</p>
              <div className="rounded-xl border border-white/[0.06]">
                {referencedStocks.map((s, si) => {
                  const isFirst = si === 0;
                  const isLast = si === referencedStocks.length - 1 && referencedVars.length === 0;
                  return (
                    <Link
                      key={s.id}
                      href={`/dashboard/${stateId}/stocks/${s.id}`}
                      className={`flex items-center justify-between px-4 py-2.5 transition-colors group
                        ${si > 0 ? "border-t border-white/[0.04]" : ""}
                        ${isFirst ? "rounded-t-xl" : ""}
                        ${isLast ? "rounded-b-xl" : ""}`}
                      onMouseEnter={e => (e.currentTarget as HTMLAnchorElement).style.background = "rgba(var(--c-amber-rgb),0.04)"}
                      onMouseLeave={e => (e.currentTarget as HTMLAnchorElement).style.background = ""}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[8px] font-bold uppercase tracking-widest shrink-0" style={{ color: "rgba(var(--c-amber-rgb),0.6)" }}>Stock</span>
                        <span className="text-[13px] font-medium text-white/65 group-hover:text-white transition-colors truncate">{s.name}</span>
                      </div>
                      <span className="text-[12px] font-mono tabular-nums shrink-0 ml-4" style={{ color: "rgba(var(--c-amber-rgb),0.55)" }}>{formatNumber(s.initial_value)}</span>
                    </Link>
                  );
                })}
                {referencedVars.map((v, vi) => {
                  const isFirst = vi === 0 && referencedStocks.length === 0;
                  const isLast = vi === referencedVars.length - 1;
                  return (
                    <Link
                      key={v.id}
                      href={`/dashboard/${stateId}/parameters/${v.id}`}
                      className={`flex items-center justify-between px-4 py-2.5 transition-colors group
                        ${vi > 0 || referencedStocks.length > 0 ? "border-t border-white/[0.04]" : ""}
                        ${isFirst ? "rounded-t-xl" : ""}
                        ${isLast ? "rounded-b-xl" : ""}`}
                      onMouseEnter={e => (e.currentTarget as HTMLAnchorElement).style.background = "rgba(var(--c-blue-rgb),0.04)"}
                      onMouseLeave={e => (e.currentTarget as HTMLAnchorElement).style.background = ""}
                    >
                      <div className="flex items-center gap-2 min-w-0 shrink">
                        <span className="text-[8px] font-bold uppercase tracking-widest shrink-0" style={{ color: "rgba(var(--c-blue-rgb),0.6)" }}>Param</span>
                        <span className="text-[13px] font-medium text-white/65 group-hover:text-white transition-colors truncate">{v.name}</span>
                      </div>
                      {v.operation ? (
                        <div className="relative shrink-0 ml-4 max-w-[45%]">
                          <code
                            className="text-[10px] font-mono transition-colors truncate block cursor-pointer"
                            style={{ color: "rgba(var(--c-blue-rgb),0.7)" }}
                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpenFormulaId(openFormulaId === v.id ? null : v.id); }}
                          >{v.operation}</code>
                          {openFormulaId === v.id && (
                            <div className="absolute right-0 top-full mt-1.5 z-[100]">
                              <div className="fixed inset-0 z-[-1]" onClick={(e) => { e.stopPropagation(); setOpenFormulaId(null); }} />
                              <div className="px-3 py-2.5 rounded-xl shadow-2xl shadow-black/60 max-w-[280px]" style={{ background: "var(--bg-overlay)", border: "1px solid rgba(var(--c-blue-rgb),0.25)" }}>
                                <p className="text-[8px] font-bold uppercase tracking-widest mb-1.5" style={{ color: "rgba(var(--c-blue-rgb),0.7)" }}>Formula</p>
                                <code className="text-[11px] font-mono whitespace-pre-wrap break-all leading-relaxed" style={{ color: "rgba(var(--c-blue-rgb),0.9)" }}>
                                  {tokenizeFormula(v.operation!, stocks, auxVars).map((t, i) => (
                                    <span key={i} style={t.color ? { color: t.color } : undefined}>{t.text}</span>
                                  ))}
                                </code>
                              </div>
                            </div>
                          )}
                        </div>
                      ) : (
                        <code className="text-[10px] font-mono shrink-0 ml-4" style={{ color: "rgba(var(--c-blue-rgb),0.65)" }}>{formatNumber(v.value)}</code>
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {editing && (
        <EditFlowModal
          mode="edit"
          flow={flow}
          stocks={stocks}
          auxVars={auxVars}
          onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); load(); }}
        />
      )}
    </Shell>
  );
}
