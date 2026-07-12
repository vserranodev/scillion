"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  getState, getParameters, deleteParameter, updateParameter, getSimulations, loadExternalValues, simulateState,
  type StateRead, type ParameterRead,
} from "@/lib/api";
import { getAccessToken, clearAccessToken, logoutSession, formatNumber, compactNumber, tokenizeOperation, useUnitSymbols, unitSymbol } from "@/lib/utils";
import { Shell, EditVariableModal, ConnectSourceModal, NoticeToast, InfoButton, AIChatWidget } from "@/lib/components";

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
          <text x={PL} y={H - 3} textAnchor="start" fontSize="6" fill="rgba(var(--fg-rgb),0.55)">step 0</text>
          <text x={PL + iW} y={H - 3} textAnchor="end" fontSize="6" fill="rgba(var(--fg-rgb),0.55)">step {n - 1}</text>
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
            <span className="text-[8px] font-mono text-white/25">step {hover}</span>
            <span className="text-[9px] font-mono font-semibold tabular-nums" style={{ color }}>{formatNumber(values[hover])}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export default function ParameterDetailPage() {
  const params = useParams();
  const router = useRouter();
  const stateId = Number(params.stateId);
  const variableId = Number(params.parameterId);

  const [state, setState] = useState<StateRead | null>(null);
  const [variable, setVariable] = useState<ParameterRead | null>(null);
  const [allParameters, setAllParameters] = useState<ParameterRead[]>([]);
  const unitSymbols = useUnitSymbols();
  const [simHistory, setSimHistory] = useState<Record<string, unknown[]> | null>(null);
  const [editing, setEditing] = useState(false);
  const [connectingSource, setConnectingSource] = useState(false);
  const [connectingSourceDimIndex, setConnectingSourceDimIndex] = useState<number | undefined>(undefined);
  const [showSourceInfo, setShowSourceInfo] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncToast, setSyncToast] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [openFormulaId, setOpenFormulaId] = useState<number | null>(null);
  const [dimValues, setDimValues] = useState<(string | undefined)[]>([]);
  const [dimValuesBusy, setDimValuesBusy] = useState(false);
  const [dimValuesOpen, setDimValuesOpen] = useState(false);
  const [trajectory, setTrajectory] = useState<number[] | null>(null);
  const [trajectoryError, setTrajectoryError] = useState<string | null>(null);

  const handleAuthError = useCallback(async () => {
    clearAccessToken();
    try { if (typeof logoutSession === "function") await logoutSession(); } catch {}
    router.replace("/");
  }, [router]);

  const load = useCallback(async () => {
    if (!getAccessToken()) { await handleAuthError(); return; }
    const [sRes, paramsRes, simRes] = await Promise.all([
      getState({ path: { state_id: stateId } }),
      getParameters({ query: { state_id: stateId } }),
      getSimulations({ query: { state_id: stateId } }),
    ]);
    if ([sRes, paramsRes].some(r => r.response?.status === 401 || r.response?.status === 403)) {
      await handleAuthError(); return;
    }
    setState(sRes.data ?? null);
    const parameters = paramsRes.data ?? [];
    setAllParameters(parameters);
    setVariable(parameters.find(p => p.id === variableId) ?? null);
    const sims = (simRes.data ?? []) as Array<{ results?: { history?: Record<string, unknown[]> } }>;
    const lastSim = sims.filter(s => s.results?.history).at(-1);
    if (lastSim?.results?.history) setSimHistory(lastSim.results.history); else setSimHistory(null);
  }, [stateId, variableId, handleAuthError]);

  useEffect(() => { void load(); }, [load]);

  // Trajectory for the mini-chart: reuse this parameter's history from the latest run if present,
  // otherwise a default 21-step projection (ephemeral — not persisted). n-dim values collapse to a mean.
  useEffect(() => {
    const name = variable?.name;
    if (!name) return;
    let cancelled = false;
    const toScalars = (arr: unknown[]): number[] =>
      arr.map(v => Array.isArray(v)
        ? (v as number[]).reduce((a, b) => a + Number(b), 0) / ((v as number[]).length || 1)
        : Number(v));
    (async () => {
      if (!cancelled) setTrajectoryError(null);
      const existing = simHistory?.[name];
      if (existing && existing.length >= 2) { if (!cancelled) setTrajectory(toScalars(existing)); return; }
      try {
        const res = await simulateState({ body: { state_id: stateId, steps: 21, save: false } });
        if (cancelled) return;
        if (res.error) { setTrajectory(null); setTrajectoryError((res.error as { detail?: string })?.detail ?? "the model couldn't simulate"); return; }
        const projected = res.data?.history?.[name] as unknown[] | undefined;
        if (projected && projected.length >= 2) { setTrajectory(toScalars(projected)); }
        else { setTrajectory(null); setTrajectoryError("no trajectory returned"); }
      } catch { if (!cancelled) { setTrajectory(null); setTrajectoryError("the model couldn't simulate"); } }
    })();
    return () => { cancelled = true; };
  }, [variable?.name, simHistory, stateId]);

  if (!state || !variable) return (
    <Shell><div className="py-20 text-center text-white/40 text-sm">Loading…</div></Shell>
  );

  const flatDim = Array.isArray(state.dimensionality) ? state.dimensionality.reduce((a, b) => a * b, 1) : (state.dimensionality ?? 1);
  const isComputed = !!variable.operation;
  const scalarValue = Array.isArray(variable.value) ? (variable.value[0] ?? 0) : (variable.value ?? 0);
  const scalarDeviation = typeof variable.deviation === "number" ? variable.deviation : 0;
  const scalarDataSource = Array.isArray(variable.data_source) ? null : (variable.data_source ?? null);
  const hasAnyDataSource = Array.isArray(variable.data_source) ? variable.data_source.length > 0 : !!variable.data_source;
  const referencedParameters = isComputed
    ? allParameters.filter(p => p.id !== variableId && new RegExp(`(?<![a-zA-Z0-9_])${p.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-zA-Z0-9_])`).test(variable.operation!))
    : [];

  return (
    <Shell crumbs={[{ label: "Master Panel", href: "/os" }, { label: "Models", href: "/dashboard" }, { label: state.name, href: `/dashboard/${stateId}` }, { label: "Parameters", href: `/dashboard/${stateId}/parameters` }, { label: variable.name }]}>
      <NoticeToast
        message={syncToast?.message ?? null}
        tone={syncToast?.tone ?? "success"}
        onClose={() => setSyncToast(null)}
        autoCloseMs={syncToast?.tone === "success" ? 5000 : 20000}
      />
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-2xl px-4 sm:px-8 pt-8 pb-24">

          {/* Header */}
          <div className="flex items-start justify-between mb-6">
            <div>
              <div className="flex items-center gap-2 mb-1.5">
                <span
                  className="text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded"
                  style={variable.kind === "stateful"
                    ? { background: "rgba(var(--c-amber-rgb),0.08)", color: "rgba(var(--c-amber-rgb),0.85)", border: "1px solid rgba(var(--c-amber-rgb),0.22)" }
                    : { background: "rgba(var(--c-blue-rgb),0.08)", color: "rgba(var(--c-blue-rgb),0.75)", border: "1px solid rgba(var(--c-blue-rgb),0.18)" }
                  }
                >
                  {variable.kind === "stateful" ? "Stateful" : "Stateless"}
                </span>
                <span
                  className="text-[8px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded"
                  style={variable.kind === "stateful"
                    ? { background: "rgba(var(--c-amber-rgb),0.05)", color: "rgba(var(--c-amber-rgb),0.6)", border: "1px solid rgba(var(--c-amber-rgb),0.15)" }
                    : { background: "rgba(var(--c-blue-rgb),0.05)", color: "rgba(var(--c-blue-rgb),0.55)", border: "1px solid rgba(var(--c-blue-rgb),0.12)" }
                  }
                >
                  {isComputed ? "Function" : "Constant"}
                </span>
              </div>
              <h1 className="text-2xl font-bold text-white tracking-tight">
                {variable.name}
                {unitSymbol(variable.unit, unitSymbols) && (
                  <span className="ml-1.5 text-base font-normal text-white/30">({unitSymbol(variable.unit, unitSymbols)})</span>
                )}
              </h1>
            </div>
            <div className="flex items-center gap-1.5 shrink-0 mt-1">
              {!isComputed && flatDim === 1 && (
                <button
                  onClick={() => setConnectingSource(true)}
                  title="Connect data source"
                  className={`h-7 w-7 flex items-center justify-center rounded-lg border transition-all ${hasAnyDataSource ? "" : "border-white/10 text-white/40 hover:text-white hover:border-white/25"}`}
                  style={hasAnyDataSource ? { border: "1px solid rgba(var(--c-teal-rgb),0.45)", color: "rgba(var(--c-teal-rgb),0.9)", background: "rgba(var(--c-teal-rgb),0.08)" } : undefined}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
                    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
                  </svg>
                </button>
              )}
              <button
                onClick={() => setEditing(true)}
                className="h-7 w-7 flex items-center justify-center rounded-lg border border-white/10 text-white/40 hover:text-white hover:border-white/25 transition-all"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
              </button>
              <button
                onClick={async () => {
                  await deleteParameter({ path: { parameter_id: variable.id } });
                  router.push(`/dashboard/${stateId}/parameters`);
                }}
                className="h-7 w-7 flex items-center justify-center rounded-lg border border-red-500/[0.12] text-red-400/40 hover:text-red-400 hover:border-red-500/30 transition-all"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
              </button>
            </div>
          </div>

          {/* Stats — constant only */}
          {!isComputed && (
            <div className="flex items-center gap-6 mb-6 pb-6 border-b border-white/[0.06]">
              <div>
                <p className="text-[8px] font-bold uppercase tracking-widest mb-0.5" style={{ color: "rgba(var(--c-blue-rgb),0.7)" }}>{flatDim > 1 ? "Default" : "Value"}</p>
                <p className="text-[18px] font-bold font-mono tabular-nums" style={{ color: "rgba(var(--c-blue-rgb),1)" }}>{compactNumber(Number(scalarValue))}</p>
                {hasAnyDataSource && flatDim === 1 && (
                  <div className="relative inline-flex items-center gap-1.5 mt-1">
                    {showSourceInfo && scalarDataSource && (
                      <>
                        <div className="fixed inset-0 z-40" onClick={() => setShowSourceInfo(false)} />
                        <div className="absolute left-0 top-full mt-1.5 z-50 w-64 rounded-xl px-3.5 py-3 space-y-2" style={{ background: "var(--bg-overlay)", border: "1px solid rgba(var(--fg-rgb),0.1)", boxShadow: "0 8px 32px rgba(0,0,0,0.5)" }}>
                          <p className="text-[9px] font-bold uppercase tracking-widest" style={{ color: "rgba(var(--fg-rgb),0.4)" }}>Data source</p>
                          <div className="space-y-1.5">
                            <div>
                              <p className="text-[9px] font-semibold uppercase tracking-widest mb-0.5" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>URL</p>
                              <p className="text-[11px] font-mono break-all" style={{ color: "rgba(var(--fg-rgb),0.75)" }}>{scalarDataSource.url}</p>
                            </div>
                            {scalarDataSource.json_path && (
                              <div>
                                <p className="text-[9px] font-semibold uppercase tracking-widest mb-0.5" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>JSON path</p>
                                <p className="text-[11px] font-mono" style={{ color: "rgba(var(--fg-rgb),0.75)" }}>{scalarDataSource.json_path}</p>
                              </div>
                            )}
                          </div>
                        </div>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowSourceInfo(v => !v)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9px] font-semibold transition-opacity hover:opacity-80"
                      style={{ background: "rgba(var(--c-teal-rgb),0.12)", border: "1px solid rgba(var(--c-teal-rgb),0.35)", color: "rgba(var(--c-teal-rgb),1)" }}
                    >
                      <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
                        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
                      </svg>
                      {Array.isArray(variable.data_source)
                        ? `${variable.data_source.length} sources`
                        : (() => { try { const h = new URL(scalarDataSource?.url ?? "").hostname; return h.split(".").at(-2) ?? h; } catch { return "live"; } })()}
                    </button>
                    <button
                      type="button"
                      title="Fetch latest value from data source"
                      disabled={syncBusy}
                      onClick={async () => {
                        setSyncBusy(true); setSyncToast(null);
                        const { data } = await loadExternalValues({ path: { state_id: stateId } });
                        const hit = data?.find(r => r.kind === "parameter" && r.name === variable.name);
                        if (hit?.status === "error") {
                          setSyncToast({ tone: "error", message: hit.error ?? "Fetch failed" });
                        } else if (hit?.status === "ok" && hit.value != null) {
                          setVariable(prev => prev ? { ...prev, value: hit.value! } : prev);
                          setSyncToast({ tone: "success", message: `Fetched ${hit.value}` });
                        } else {
                          setSyncToast({ tone: "error", message: "No data returned from source" });
                        }
                        setSyncBusy(false);
                      }}
                      className="h-5 w-5 flex items-center justify-center rounded transition-all disabled:opacity-40"
                      style={{ color: "rgba(var(--c-teal-rgb),0.6)" }}
                      onMouseEnter={(e) => (e.currentTarget.style.color = "rgba(var(--c-teal-rgb),1)")}
                      onMouseLeave={(e) => (e.currentTarget.style.color = "rgba(var(--c-teal-rgb),0.6)")}
                    >
                      {syncBusy ? (
                        <svg className="animate-spin h-3 w-3" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                      ) : (
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
                      )}
                    </button>
                  </div>
                )}
              </div>
              <div className="w-px h-7 bg-white/[0.06]" />
              <div>
                <p className="text-[8px] font-bold uppercase tracking-widest text-white/50 mb-0.5">Deviation</p>
                <p className="text-[18px] font-bold font-mono text-white/55 tabular-nums">±{Math.round(scalarDeviation * 100)}%</p>
              </div>
            </div>
          )}

          {/* Projection — how this parameter evolves over a default 21-step run */}
          {trajectory && trajectory.length >= 2 ? (
            <div className="mb-6 pb-6 border-b border-white/[0.06]">
              <p className="text-[8px] font-bold uppercase tracking-widest mb-2 ml-8" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>
                Projection <span className="font-normal opacity-60">· {trajectory.length - 1} steps</span>
              </p>
              <div className="max-w-[300px] ml-8">
                <Sparkline name={variable.name} values={trajectory} color={variable.kind === "stateful" ? "rgba(var(--c-amber-rgb),0.9)" : "rgba(var(--c-blue-rgb),0.9)"} />
              </div>
            </div>
          ) : trajectoryError ? (
            <div className="mb-6 pb-6 border-b border-white/[0.06]">
              <p className="text-[8px] font-bold uppercase tracking-widest mb-1" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>Projection</p>
              <p className="text-[10px] font-mono" style={{ color: "rgba(var(--c-neg-rgb),0.7)" }}>Unavailable — {trajectoryError}</p>
            </div>
          ) : null}

          {/* Per-dimension initial values */}
          {flatDim > 1 && !isComputed && (() => {
            const dim = flatDim;
            const labels = state.labels ?? [];
            const v = variable!;
            const savedValues = Array.isArray(v.value) ? v.value as number[] : null;
            const baseScalar = Array.isArray(v.value) ? Number(v.value[0] ?? 0) : Number(v.value ?? 0);

            const getVal = (i: number) =>
              dimValues[i] !== undefined ? dimValues[i]! : String(savedValues?.[i] ?? baseScalar);

            const allSameAsScalar = Array.from({ length: dim }, (_, i) => parseFloat(getVal(i))).every(val => val === baseScalar);

            async function saveDimValues() {
              setDimValuesBusy(true);
              const resolved = Array.from({ length: dim }, (_, i) => parseFloat(getVal(i)) || baseScalar);
              const allSame = resolved.every(val => val === baseScalar);
              await updateParameter({
                path: { parameter_id: v.id },
                body: { value: allSame ? baseScalar : resolved },
              });
              setDimValues([]);
              await load();
              setDimValuesBusy(false);
            }

            const isDirty = dimValues.some(val => val !== undefined);

            return (
              <div className="mb-6" style={{ border: "1px solid rgba(var(--fg-rgb),0.08)", borderRadius: "10px", overflow: "hidden" }}>
                <button
                  type="button"
                  onClick={() => setDimValuesOpen(v => !v)}
                  className="w-full flex items-center justify-between px-3 py-2 text-[11px] font-semibold uppercase tracking-widest transition-colors duration-150"
                  style={{ color: "rgba(var(--fg-rgb),0.5)", background: "rgba(var(--fg-rgb),0.02)" }}
                >
                  <span>Per-dimension values{!allSameAsScalar && !dimValuesOpen ? " ·" : ""}</span>
                  <span style={{ opacity: 0.4 }}>{dimValuesOpen ? "▲" : "▼"}</span>
                </button>
                {dimValuesOpen && (() => {
                  const isMultiIndex = Array.isArray(labels[0]);
                  if (isMultiIndex) {
                    const axis0Labels = labels[0] as string[];
                    const axis1Labels = labels[1] as string[];
                    const axis1Length = axis1Labels.length;
                    return (
                      <div className="px-3 py-2">
                        <div style={{ overflowX: "auto" }}>
                          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                            <thead>
                              <tr>
                                <th style={{ padding: "4px 6px", textAlign: "left", color: "rgba(var(--fg-rgb),0.35)", fontWeight: 600 }} />
                                {axis0Labels.map(label => (
                                  <th key={label} style={{ padding: "4px 6px", textAlign: "right", color: "rgba(var(--fg-rgb),0.55)", fontWeight: 600, whiteSpace: "nowrap" }}>{label}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {axis1Labels.map((skuLabel, j) => (
                                <tr key={j} style={{ borderTop: "1px solid rgba(var(--fg-rgb),0.04)" }}>
                                  <td style={{ padding: "3px 6px", color: "rgba(var(--fg-rgb),0.45)", whiteSpace: "nowrap", fontSize: 11 }}>{skuLabel}</td>
                                  {axis0Labels.map((_, i) => {
                                    const flatIndex = i * axis1Length + j;
                                    const isConnected = Array.isArray(v.data_source) && v.data_source.some(ds => ds.dimension_index === flatIndex);
                                    return (
                                      <td key={i} style={{ padding: "2px 4px" }}>
                                        <div className="flex items-center gap-1">
                                          <input
                                            type="number"
                                            step="any"
                                            value={getVal(flatIndex)}
                                            onChange={(e) => setDimValues(prev => { const next = [...prev]; next[flatIndex] = e.target.value; return next; })}
                                            className="h-[24px] rounded px-1.5 text-[11px] font-mono text-right w-20"
                                            style={{ background: "rgba(var(--fg-rgb),0.04)", border: "1px solid rgba(var(--fg-rgb),0.08)", color: "rgba(var(--fg-rgb),0.9)" }}
                                          />
                                          <button
                                            type="button"
                                            title="Connect data source"
                                            onClick={() => { setConnectingSource(true); setConnectingSourceDimIndex(flatIndex); }}
                                            className="h-[20px] w-[20px] flex-none flex items-center justify-center rounded transition-all"
                                            style={isConnected
                                              ? { border: "1px solid rgba(var(--c-teal-rgb),0.45)", color: "rgba(var(--c-teal-rgb),0.9)", background: "rgba(var(--c-teal-rgb),0.10)" }
                                              : { border: "1px solid rgba(var(--fg-rgb),0.08)", color: "rgba(var(--fg-rgb),0.25)" }}
                                          >
                                            <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
                                              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
                                            </svg>
                                          </button>
                                        </div>
                                      </td>
                                    );
                                  })}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {isDirty && (
                          <div className="pt-2 flex justify-end">
                            <button
                              type="button"
                              onClick={saveDimValues}
                              disabled={dimValuesBusy}
                              className="h-[24px] rounded-lg px-2.5 text-[10px] font-semibold transition-opacity"
                              style={{ background: "rgba(var(--c-blue-rgb),0.12)", border: "1px solid rgba(var(--c-blue-rgb),0.30)", color: "rgba(var(--c-blue-rgb),0.9)" }}
                            >
                              {dimValuesBusy ? "Saving…" : "Save"}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  }
                  return (
                    <div className="px-3 py-2 space-y-0">
                      <div className="divide-y divide-white/[0.04]">
                        {Array.from({ length: dim }, (_, i) => {
                          const isConnected = Array.isArray(v.data_source) && v.data_source.some(ds => ds.dimension_index === i);
                          return (
                            <div key={i} className="flex items-center justify-between py-2">
                              <span className="text-[12px]" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>
                                {labels[i] ?? `D${i + 1}`}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  title="Connect data source"
                                  onClick={() => { setConnectingSource(true); setConnectingSourceDimIndex(i); }}
                                  className="h-[22px] w-[22px] flex items-center justify-center rounded transition-all"
                                  style={isConnected
                                    ? { border: "1px solid rgba(var(--c-teal-rgb),0.45)", color: "rgba(var(--c-teal-rgb),0.9)", background: "rgba(var(--c-teal-rgb),0.10)" }
                                    : { border: "1px solid rgba(var(--fg-rgb),0.08)", color: "rgba(var(--fg-rgb),0.25)" }}
                                >
                                  <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
                                    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
                                  </svg>
                                </button>
                                <input
                                  type="number"
                                  step="any"
                                  value={getVal(i)}
                                  onChange={(e) => setDimValues(prev => { const n = [...prev]; n[i] = e.target.value; return n; })}
                                  className="w-28 h-[28px] rounded-lg px-2 text-[12px] font-mono text-right"
                                  style={{ background: "rgba(var(--fg-rgb),0.04)", border: "1px solid rgba(var(--fg-rgb),0.08)", color: "rgba(var(--fg-rgb),0.9)" }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      {isDirty && (
                        <div className="pt-2 flex justify-end">
                          <button
                            type="button"
                            onClick={saveDimValues}
                            disabled={dimValuesBusy}
                            className="h-[24px] rounded-lg px-2.5 text-[10px] font-semibold transition-opacity"
                            style={{ background: "rgba(var(--c-blue-rgb),0.12)", border: "1px solid rgba(var(--c-blue-rgb),0.30)", color: "rgba(var(--c-blue-rgb),0.9)" }}
                          >
                            {dimValuesBusy ? "Saving…" : "Save"}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            );
          })()}

          {/* Operation — computed only */}
          {isComputed && (
            <div className="mb-6 rounded-xl px-4 py-3" style={{ background: "transparent", border: "1px solid rgba(var(--c-blue-rgb),0.20)" }}>
              <p className="text-[8px] font-bold uppercase tracking-widest mb-2" style={{ color: "rgba(var(--c-blue-rgb),0.55)" }}>Operation</p>
              <code className="text-[12px] font-mono leading-relaxed whitespace-pre-wrap break-all" style={{ color: "rgba(var(--c-blue-rgb),0.92)" }}>
                {tokenizeOperation(variable.operation!, allParameters).map((t: { text: string; color?: string }, i: number) => (
                  <span key={i} style={t.color ? { color: t.color } : undefined}>{t.text}</span>
                ))}
              </code>
            </div>
          )}

          {/* Description */}
          {variable.description && (
            <div className="mb-6">
              <p className="text-[9px] font-bold uppercase tracking-widest mb-2" style={{ color: "rgba(var(--fg-rgb),0.45)" }}>Description</p>
              <p className="text-[13px] leading-relaxed" style={{ color: "rgba(var(--fg-rgb),0.75)" }}>{variable.description}</p>
            </div>
          )}

          {/* Simulation trends */}
          {simHistory && referencedParameters.length > 0 && (
            <div className="mb-6">
              <div className="flex items-center gap-1.5 mb-3">
                <p className="text-[9px] font-bold uppercase tracking-widest text-white/45">Simulation trends</p>
                <InfoButton text="Each chart shows how a referenced parameter evolved across time steps in the last simulation run." />
              </div>
              <div className="grid grid-cols-2 gap-2">
                {referencedParameters.map(p => {
                  const isStateful = p.kind === "stateful";
                  const color = isStateful ? "rgba(251,191,36,0.8)" : "rgba(96,165,250,0.8)";
                  const bg = isStateful ? "rgba(var(--c-amber-rgb),0.04)" : "rgba(var(--c-blue-rgb),0.04)";
                  const border = isStateful ? "rgba(var(--c-amber-rgb),0.10)" : "rgba(var(--c-blue-rgb),0.10)";
                  const raw = simHistory[p.name] ?? [];
                  if (!raw.length) return null;
                  const nums = raw.map((v) => Array.isArray(v) ? (v as number[]).reduce((a: number, b: number) => a + b, 0) / (v as number[]).length : Number(v));
                  const last = nums[nums.length - 1];
                  return (
                    <div key={p.name} className="rounded-xl px-3 pt-2 pb-2.5" style={{ background: bg, border: `1px solid ${border}` }}>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[9px] font-mono text-white/40 truncate">{p.name}</span>
                        <span className="text-[9px] font-mono tabular-nums shrink-0 ml-1" style={{ color }}>{formatNumber(last)}</span>
                      </div>
                      <Sparkline name={p.name} values={nums} color={color} />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* References */}
          {referencedParameters.length > 0 && (
            <div>
              <p className="text-[9px] font-bold uppercase tracking-widest text-white/45 mb-2">References</p>
              <div className="rounded-xl border border-white/[0.06]">
                {referencedParameters.map((p, index) => {
                  const isStateful = p.kind === "stateful";
                  const accentRgb = isStateful ? "var(--c-amber-rgb)" : "var(--c-blue-rgb)";
                  const pValue = Array.isArray(p.value) ? Number(p.value[0] ?? 0) : Number(p.value ?? 0);
                  return (
                    <Link
                      key={p.id}
                      href={`/dashboard/${stateId}/parameters/${p.id}`}
                      className={`flex items-center justify-between px-4 py-2.5 transition-colors group ${index > 0 ? "border-t border-white/[0.04]" : ""} ${index === 0 ? "rounded-t-xl" : ""} ${index === referencedParameters.length - 1 ? "rounded-b-xl" : ""}`}
                      onMouseEnter={e => (e.currentTarget as HTMLAnchorElement).style.background = `rgba(${accentRgb},0.04)`}
                      onMouseLeave={e => (e.currentTarget as HTMLAnchorElement).style.background = ""}
                    >
                      <div className="flex items-center gap-2 min-w-0 shrink">
                        <span className="text-[8px] font-bold uppercase tracking-widest shrink-0" style={{ color: `rgba(${accentRgb},0.6)` }}>{isStateful ? "Stateful" : "Stateless"}</span>
                        <span className="text-[13px] font-medium text-white/65 group-hover:text-white transition-colors truncate">{p.name}</span>
                      </div>
                      {p.operation ? (
                        <div className="relative shrink-0 ml-4 max-w-[45%]">
                          <code
                            className="text-[10px] font-mono transition-colors truncate block cursor-pointer"
                            style={{ color: `rgba(${accentRgb},0.7)` }}
                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpenFormulaId(openFormulaId === p.id ? null : p.id); }}
                          >{p.operation}</code>
                          {openFormulaId === p.id && (
                            <div className="absolute right-0 top-full mt-1.5 z-[100]">
                              <div className="fixed inset-0 z-[-1]" onClick={(e) => { e.stopPropagation(); setOpenFormulaId(null); }} />
                              <div className="px-3 py-2.5 rounded-xl shadow-2xl shadow-black/60 max-w-[280px]" style={{ background: "var(--bg-overlay)", border: `1px solid rgba(${accentRgb},0.25)` }}>
                                <p className="text-[8px] font-bold uppercase tracking-widest mb-1.5" style={{ color: `rgba(${accentRgb},0.7)` }}>Operation</p>
                                <code className="text-[11px] font-mono whitespace-pre-wrap break-all leading-relaxed" style={{ color: `rgba(${accentRgb},0.9)` }}>
                                  {tokenizeOperation(p.operation!, allParameters).map((t: { text: string; color?: string }, i: number) => (
                                    <span key={i} style={t.color ? { color: t.color } : undefined}>{t.text}</span>
                                  ))}
                                </code>
                              </div>
                            </div>
                          )}
                        </div>
                      ) : (
                        <code className="text-[10px] font-mono shrink-0 ml-4" style={{ color: `rgba(${accentRgb},0.65)` }}>{formatNumber(pValue)}</code>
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
        <EditVariableModal
          mode="edit"
          variable={variable}
          stateful_parameters={allParameters.filter(p => p.kind === "stateful")}
          stateless_parameters={allParameters.filter(p => p.kind === "stateless")}
          onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); load(); }}
        />
      )}
      {connectingSource && !isComputed && (
        <ConnectSourceModal
          kind="parameter"
          entityId={variable.id}
          entityName={variable.name}
          stateId={stateId}
          dimensionIndex={connectingSourceDimIndex}
          dimensionLabel={connectingSourceDimIndex !== undefined ? (state.labels ? (Array.isArray(state.labels[0]) ? undefined : (state.labels as string[])[connectingSourceDimIndex]) : undefined) : undefined}
          existingSources={Array.isArray(variable.data_source) ? variable.data_source : undefined}
          currentSource={connectingSourceDimIndex !== undefined
            ? (Array.isArray(variable.data_source) ? (variable.data_source.find(s => s.dimension_index === connectingSourceDimIndex) ?? null) : null)
            : scalarDataSource}
          onSaved={(src, value) => {
            setVariable(prev => prev ? { ...prev, data_source: src, ...(value !== undefined && connectingSourceDimIndex === undefined ? { value: value } : {}) } : prev);
            if (value !== undefined && connectingSourceDimIndex !== undefined) load();
            setConnectingSource(false);
            setConnectingSourceDimIndex(undefined);
          }}
          onClose={() => { setConnectingSource(false); setConnectingSourceDimIndex(undefined); }}
        />
      )}
      <AIChatWidget showChatManager stateId={stateId} sessionId={`state-${stateId}-params`} />
    </Shell>
  );
}
