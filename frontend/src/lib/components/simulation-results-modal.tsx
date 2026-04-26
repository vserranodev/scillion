"use client";

import { useEffect, useMemo, useState } from "react";
import type { SimulationRead, StockRead, AuxiliaryVariableRead, FlowRead } from "@/lib/api";
import { LineChart, type Series } from "./line-chart";
import { formatNumber } from "@/lib/utils";
import { ModelInfluenceGraph } from "./simulation-influence-graph";

type SimulationResultsModalProps = {
  simulation: SimulationRead;
  onClose: () => void;
  stocks?: StockRead[];
  parameters?: AuxiliaryVariableRead[];
  flows?: FlowRead[];
};

interface SimulationHistory {
  [key: string]: number[] | number[][];
}

interface StatEntry {
  name: string;
  initial: number;
  final: number;
  change: number;
  changePercent: string;
  minValue: number;
  maxValue: number;
  type: 'stock' | 'flow' | 'parameter';
}

export function downloadSimulationCSV(history: SimulationHistory, label?: string) {
  const varNames = Object.keys(history);
  if (varNames.length === 0) return;
  const numSteps = history[varNames[0]].length;

  const headers: string[] = ["step"];
  for (const name of varNames) {
    const vals = history[name];
    const varIsVec = vals.length > 0 && Array.isArray(vals[0]);
    if (varIsVec) {
      const numDims = (vals[0] as number[]).length ?? 0;
      for (let d = 0; d < numDims; d++) headers.push(`${name}[R${d + 1}]`);
    } else {
      headers.push(name);
    }
  }

  const rows: string[] = [headers.join(",")];
  for (let s = 0; s < numSteps; s++) {
    const row: (string | number)[] = [s];
    for (const name of varNames) {
      const vals = history[name];
      const varIsVec = vals.length > 0 && Array.isArray(vals[0]);
      if (varIsVec) {
        ((vals[s] as number[]) ?? []).forEach(v => row.push(v));
      } else {
        row.push((vals[s] as number) ?? "");
      }
    }
    rows.push(row.join(","));
  }

  const blob = new Blob([rows.join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `simulation_${label ?? "results"}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function SimulationResultsModal({ simulation, onClose, stocks = [], parameters = [], flows = [] }: SimulationResultsModalProps) {
  const [showChartInfo, setShowChartInfo] = useState(false);
  const [selectedVarIdx, setSelectedVarIdx] = useState(0);
  const [scalar1DPage, setScalar1DPage] = useState<number>(-1); // -1 = all vars, 0..n-1 = per variable
  const [showLegend, setShowLegend] = useState<boolean | null>(null); // null = auto
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({ stock: true, flow: true, parameter: true });
  const toggleSection = (type: string) => setOpenSections(prev => ({ ...prev, [type]: !prev[type] }));
  const [view, setView] = useState<'chart' | 'graph'>('chart');

  const history = useMemo(() => {
    const results = simulation.results as { history?: SimulationHistory } | null;
    return results?.history ?? null;
  }, [simulation.results]);

  const gradientMatrix = useMemo(() => {
    const results = simulation.results as { gradient_matrix?: Record<string, Record<string, number>> } | null;
    return results?.gradient_matrix ?? null;
  }, [simulation.results]);

  const isVectorized = useMemo(() => {
    if (!history) return false;
    const firstKey = Object.keys(history)[0];
    return firstKey ? Array.isArray(history[firstKey][0]) : false;
  }, [history]);

  const varNames = useMemo(() => {
    if (!history) return [];
    return Object.keys(history);
  }, [history]);

  const typeOf = (name: string): StatEntry['type'] => {
    if (flows.some(f => f.name === name)) return 'flow';
    if (parameters.some(p => p.name === name)) return 'parameter';
    return 'stock';
  };

  const typeColor = (t: StatEntry['type']) =>
    t === 'stock' ? '#d4a843' : t === 'flow' ? '#10b981' : '#818cf8';

  const descriptionOf = (name: string): string | null | undefined => {
    return (
      stocks.find(s => s.name === name)?.description ??
      flows.find(f => f.name === name)?.description ??
      parameters.find(p => p.name === name)?.description
    );
  };

  // ── Reset variable selection when simulation changes ─────────────────────
  useEffect(() => { setSelectedVarIdx(0); setScalar1DPage(-1); }, [simulation.id]);

  // ── Clamp index if var list shrinks ──────────────────────────────────────
  const safeIdx = Math.min(selectedVarIdx, Math.max(0, varNames.length - 1));

  // ── Chart series for current view ─────────────────────────────────────────
  const chartSeries = useMemo((): Series[] => {
    if (!history || varNames.length === 0) return [];
    const name = varNames[safeIdx];
    const raw = history[name];
    if (!raw || raw.length === 0) return [];

    if (isVectorized) {
      const vals = raw as number[][];
      const numDims = vals[0]?.length ?? 0;
      return Array.from({ length: numDims }, (_, d) => ({
        name: `R${d + 1}`,
        values: vals.map(step => step[d]),
      }));
    }
    // 1D: all vars on overview page, single var on per-variable pages
    if (scalar1DPage === -1) {
      return varNames.map(n => ({ name: n, values: (history[n] ?? []) as number[] }));
    }
    const selName = varNames[scalar1DPage] ?? varNames[0];
    return [{ name: selName, values: (history[selName] ?? []) as number[] }];
  }, [history, varNames, safeIdx, isVectorized, scalar1DPage]);

  // ── Scalar stats (all variables, 1D case) ────────────────────────────────
  const scalarStats = useMemo((): StatEntry[] => {
    if (!history || isVectorized) return [];
    const typeOrder: Record<StatEntry['type'], number> = { stock: 0, flow: 1, parameter: 2 };
    return Object.entries(history)
      .map(([name, raw]) => {
        const values = raw as number[];
        const initial = values[0] ?? 0;
        const final = values[values.length - 1] ?? 0;
        return {
          name,
          initial,
          final,
          change: final - initial,
          changePercent: initial !== 0 ? (((final - initial) / Math.abs(initial)) * 100).toFixed(1) : "0.0",
          minValue: Math.min(...values),
          maxValue: Math.max(...values),
          type: typeOf(name),
        };
      })
      .sort((a, b) => typeOrder[a.type] - typeOrder[b.type]);
  }, [history, isVectorized]);

  const { withPct, maxAbsPct } = useMemo(() => {
    if (!history || scalarStats.length === 0) return { withPct: [], maxAbsPct: 1 };
    const withPct = scalarStats.map(s => {
      const vals = (history[s.name] ?? []) as number[];
      const initial = vals[0] ?? 0;
      const final = vals[vals.length - 1] ?? 0;
      const pct = initial !== 0 ? ((final - initial) / Math.abs(initial)) * 100 : 0;
      return { ...s, pct };
    });
    return { withPct, maxAbsPct: Math.max(...withPct.map(s => Math.abs(s.pct)), 0.01) };
  }, [scalarStats, history]);

  // ── Chart min/max reference lines (per-variable views only) ─────────────
  const chartRefLines = useMemo((): { min?: number; max?: number } => {
    const isPerVar = isVectorized || (!isVectorized && scalar1DPage >= 0);
    if (!isPerVar || chartSeries.length === 0) return {};
    const allVals = chartSeries.flatMap(s => s.values).filter(v => isFinite(v));
    if (allVals.length === 0) return {};
    const minV = Math.min(...allVals);
    const maxV = Math.max(...allVals);
    if (minV === maxV) return {};
    return { min: minV, max: maxV };
  }, [chartSeries, isVectorized, scalar1DPage]);

  const createdDate = simulation.created_at
    ? new Date(simulation.created_at).toLocaleString('en-US', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : "Unknown";

  const selectedVarName = varNames[safeIdx] ?? "";
  const selectedVarType = typeOf(selectedVarName);

  return (
    <div className="fixed inset-x-0 bottom-0 top-[60px] z-50 flex items-center justify-center dv-overlay-in p-4" onClick={onClose}>
      <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }} />
      <div
        className="relative w-full max-w-5xl max-h-[90vh] rounded-2xl overflow-auto dv-scale-in flex flex-col"
        style={{ background: "var(--bg-raised)", border: "1px solid var(--border-subtle)" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── Header ── */}
        <div className="flex-shrink-0 sticky top-0 border-b flex flex-col gap-2 px-4 pt-3 pb-3" style={{ background: "var(--bg-raised)", zIndex: 10, borderColor: "rgba(var(--fg-rgb),0.1)" }}>

          {/* Row 1: title + close */}
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold" style={{ color: "var(--fg)" }}>Simulation results</h2>
            <button onClick={onClose} className="flex-shrink-0 text-[18px] leading-none opacity-40 hover:opacity-100 transition-opacity" style={{ color: "var(--fg)" }}>×</button>
          </div>

          {/* Row 2: controls */}
          <div className="flex items-center gap-2 flex-wrap">

            {/* View toggle: Charts | Graph */}
            <div className="flex items-center rounded-lg overflow-hidden flex-shrink-0" style={{ border: "1px solid rgba(var(--fg-rgb),0.1)", background: "rgba(var(--fg-rgb),0.04)" }}>
              {(['chart', 'graph'] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  className="px-3 py-1 text-[10px] font-bold uppercase tracking-widest transition-all"
                  style={{
                    background: view === v ? "rgba(var(--fg-rgb),0.1)" : "transparent",
                    color: view === v ? "rgba(var(--fg-rgb),0.85)" : "rgba(var(--fg-rgb),0.38)",
                    borderRight: v === 'chart' ? "1px solid rgba(var(--fg-rgb),0.1)" : undefined,
                  }}
                >
                  {v === 'chart' ? 'Charts' : 'Graph'}
                </button>
              ))}
            </div>

            {/* Variable picker — vectorized mode */}
            {view === 'chart' && isVectorized && varNames.length > 1 && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg min-w-0" style={{ background: "rgba(var(--fg-rgb),0.05)", border: "1px solid rgba(var(--fg-rgb),0.1)" }}>
                <button onClick={() => setSelectedVarIdx(i => Math.max(0, i - 1))} disabled={safeIdx === 0}
                  className="px-1.5 py-0.5 text-[12px] font-bold rounded transition-opacity flex-shrink-0"
                  style={{ color: safeIdx === 0 ? "rgba(var(--fg-rgb),0.3)" : "rgba(var(--fg-rgb),0.7)", cursor: safeIdx === 0 ? "not-allowed" : "pointer" }}>←</button>
                <span className="text-[11px] font-semibold px-1 truncate" style={{ color: typeColor(selectedVarType), maxWidth: "clamp(60px,30vw,140px)" }} title={selectedVarName}>{selectedVarName}</span>
                <button onClick={() => setSelectedVarIdx(i => Math.min(varNames.length - 1, i + 1))} disabled={safeIdx === varNames.length - 1}
                  className="px-1.5 py-0.5 text-[12px] font-bold rounded transition-opacity flex-shrink-0"
                  style={{ color: safeIdx === varNames.length - 1 ? "rgba(var(--fg-rgb),0.3)" : "rgba(var(--fg-rgb),0.7)", cursor: safeIdx === varNames.length - 1 ? "not-allowed" : "pointer" }}>→</button>
                <span className="text-[9px] font-mono ml-1 flex-shrink-0" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>{safeIdx + 1}/{varNames.length}</span>
              </div>
            )}

            {/* Page picker — 1D mode */}
            {view === 'chart' && !isVectorized && varNames.length > 1 && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg min-w-0" style={{ background: "rgba(var(--fg-rgb),0.05)", border: "1px solid rgba(var(--fg-rgb),0.1)" }}>
                <button onClick={() => setScalar1DPage(p => p <= 0 ? -1 : p - 1)} disabled={scalar1DPage === -1}
                  className="px-1.5 py-0.5 text-[12px] font-bold rounded transition-opacity flex-shrink-0"
                  style={{ color: scalar1DPage === -1 ? "rgba(var(--fg-rgb),0.3)" : "rgba(var(--fg-rgb),0.7)", cursor: scalar1DPage === -1 ? "not-allowed" : "pointer" }}>←</button>
                <span className="text-[11px] font-semibold px-1 truncate"
                  style={{ color: scalar1DPage === -1 ? "rgba(var(--fg-rgb),0.6)" : typeColor(typeOf(varNames[scalar1DPage])), maxWidth: "clamp(60px,30vw,140px)" }}
                  title={scalar1DPage === -1 ? "All variables" : varNames[scalar1DPage]}>
                  {scalar1DPage === -1 ? "All variables" : varNames[scalar1DPage]}
                </span>
                <button onClick={() => setScalar1DPage(p => Math.min(varNames.length - 1, p + 1))} disabled={scalar1DPage === varNames.length - 1}
                  className="px-1.5 py-0.5 text-[12px] font-bold rounded transition-opacity flex-shrink-0"
                  style={{ color: scalar1DPage === varNames.length - 1 ? "rgba(var(--fg-rgb),0.3)" : "rgba(var(--fg-rgb),0.7)", cursor: scalar1DPage === varNames.length - 1 ? "not-allowed" : "pointer" }}>→</button>
                <span className="text-[9px] font-mono ml-1 flex-shrink-0" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>
                  {scalar1DPage === -1 ? "ALL" : `${scalar1DPage + 1}/${varNames.length}`}
                </span>
              </div>
            )}

            {/* Variable type pills — quick jump (hidden on mobile) */}
            <div className={`hidden sm:flex items-center gap-1 flex-wrap ml-auto ${view === 'graph' ? 'invisible' : ''}`}>
              {isVectorized && (['stock', 'flow', 'parameter'] as const).map(t => {
                const group = varNames.filter(n => typeOf(n) === t);
                if (group.length === 0) return null;
                return (
                  <button key={t} onClick={() => setSelectedVarIdx(varNames.indexOf(group[0]))}
                    className="px-2 py-0.5 rounded text-[9px] font-bold uppercase tracking-widest transition-opacity"
                    style={{ background: `${typeColor(t)}18`, color: typeColor(t), border: `1px solid ${typeColor(t)}30`, opacity: selectedVarType === t ? 1 : 0.45 }}>
                    {t}s ({group.length})
                  </button>
                );
              })}
              {!isVectorized && varNames.length > 1 && (
                <>
                  <button onClick={() => setScalar1DPage(-1)}
                    className="px-2 py-0.5 rounded text-[9px] font-bold uppercase tracking-widest transition-opacity"
                    style={{ background: "rgba(var(--fg-rgb),0.05)", color: "rgba(var(--fg-rgb),0.5)", border: "1px solid rgba(var(--fg-rgb),0.1)", opacity: scalar1DPage === -1 ? 1 : 0.45 }}>
                    all
                  </button>
                  {(['stock', 'flow', 'parameter'] as const).map(t => {
                    const group = varNames.filter(n => typeOf(n) === t);
                    if (group.length === 0) return null;
                    const activeType = scalar1DPage >= 0 ? typeOf(varNames[scalar1DPage]) : null;
                    return (
                      <button key={t} onClick={() => setScalar1DPage(varNames.indexOf(group[0]))}
                        className="px-2 py-0.5 rounded text-[9px] font-bold uppercase tracking-widest transition-opacity"
                        style={{ background: `${typeColor(t)}18`, color: typeColor(t), border: `1px solid ${typeColor(t)}30`, opacity: activeType === t ? 1 : 0.45 }}>
                        {t}s ({group.length})
                      </button>
                    );
                  })}
                </>
              )}
            </div>

          </div>
        </div>

        {/* ── Body ── */}
        <div className="flex-1 overflow-auto p-4 space-y-6">
          {view === 'graph' && (
            <div className="rounded-lg p-4" style={{ background: "rgba(var(--fg-rgb),0.02)", border: "1px solid rgba(var(--fg-rgb),0.08)" }}>
              <ModelInfluenceGraph
                history={history ?? {}}
                stocks={stocks}
                parameters={parameters}
                flows={flows}
                gradientMatrix={gradientMatrix ?? undefined}
                title={simulation.name ?? `Simulation # · ${simulation.steps} steps`}
              />
            </div>
          )}
          {view === 'chart' && chartSeries.length > 0 ? (
            <>
              {/* ── Main chart ── */}
              <div className="rounded-lg p-4 space-y-3" style={{ background: "rgba(var(--fg-rgb),0.02)", border: "1px solid rgba(var(--fg-rgb),0.08)" }}>
                <div className="flex items-start justify-between gap-4 pb-2 border-b border-white/5">
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-semibold" style={{ color: "rgba(var(--fg-rgb),0.85)" }}>
                      {isVectorized ? selectedVarName : scalar1DPage === -1 ? "Variable dynamics over time" : varNames[scalar1DPage]}
                    </p>
                    {/* Description for the currently-focused variable */}
                    {(() => {
                      const focusedName = isVectorized ? selectedVarName : scalar1DPage >= 0 ? varNames[scalar1DPage] : null;
                      const desc = focusedName ? descriptionOf(focusedName) : null;
                      if (desc) return <p className="text-[10px] mt-1 leading-relaxed max-w-xl" style={{ color: "rgba(var(--fg-rgb),0.68)" }}>{desc}</p>;
                      return null;
                    })()}
                    <p className="text-[10px] mt-0.5" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>
                      {isVectorized
                        ? `Each line is one Monte Carlo path (realization/observation). X = step, Y = value.`
                        : scalar1DPage === -1
                          ? `Each line is one variable. X = simulation step, Y = value. ${chartSeries[0]?.values.length ?? 0} steps.`
                          : `${varNames[scalar1DPage]} · 1 realization. X = time step, Y = value. ${chartSeries[0]?.values.length ?? 0} steps.`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {/* Legend toggle */}
                    {(() => {
                      const autoOn = chartSeries.length <= 10;
                      const isOn = showLegend !== null ? showLegend : autoOn;
                      return (
                        <button
                          onClick={() => setShowLegend(prev => prev === null ? !autoOn : !prev)}
                          className="flex items-center gap-1.5 px-2 py-1 rounded text-[9px] font-bold uppercase tracking-widest transition-all"
                          style={{ background: isOn ? "rgba(var(--fg-rgb),0.08)" : "rgba(var(--fg-rgb),0.03)", color: isOn ? "rgba(var(--fg-rgb),0.6)" : "rgba(var(--fg-rgb),0.55)", border: "1px solid rgba(var(--fg-rgb),0.08)" }}
                        >
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
                          legend
                        </button>
                      );
                    })()}
                    <div className="relative">
                      <button
                        onClick={() => setShowChartInfo(v => !v)}
                        className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold transition-all"
                        style={{ background: showChartInfo ? "rgba(var(--accent-rgb),0.2)" : "rgba(var(--fg-rgb),0.06)", color: showChartInfo ? "var(--accent)" : "rgba(var(--fg-rgb),0.65)", border: `1px solid ${showChartInfo ? "rgba(var(--accent-rgb),0.3)" : "rgba(var(--fg-rgb),0.1)"}` }}
                      >i</button>
                      {showChartInfo && (
                        <div className="absolute right-0 top-7 z-20 w-64 rounded-xl p-3 text-[10px] leading-relaxed shadow-xl"
                          style={{ background: "var(--bg-overlay)", border: "1px solid rgba(var(--accent-rgb),0.2)", color: "rgba(var(--fg-rgb),0.65)" }}>
                          {isVectorized
                            ? `Showing all ${chartSeries.length} Monte Carlo paths for "${selectedVarName}". Each line = one observation, pathway. Use ← → in the header to switch variable.`
                            : scalar1DPage === -1
                              ? `Showing all ${varNames.length} variables as separate lines. Use ← → in the header to focus on a single variable.`
                              : `Showing ${varNames[scalar1DPage]} over ${chartSeries[0]?.values.length ?? 0} steps.`}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                <LineChart series={chartSeries} height={480} showLegend={showLegend !== null ? showLegend : chartSeries.length <= 10} minRef={chartRefLines.min} maxRef={chartRefLines.max} />
              </div>

              {/* ── Vectorized: per-path table for selected variable ── */}
              {isVectorized && (() => {
                const raw = history?.[selectedVarName] as number[][] | undefined;
                if (!raw || raw.length === 0) return null;
                const numDims = raw[0]?.length ?? 0;
                const numSteps = raw.length;
                const stepIndices = Array.from({ length: numSteps }, (_, i) => i);

                return (
                  <div>
                    <div className="flex items-center gap-2 mb-3">
                      <div className="h-px flex-1 bg-white/10" />
                      <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color: typeColor(selectedVarType), opacity: 0.6 }}>
                        {selectedVarName} · {numDims} realizations/paths
                      </span>
                      <div className="h-px flex-1 bg-white/10" />
                    </div>
                    <div className="rounded-lg overflow-hidden" style={{ border: "1px solid rgba(var(--fg-rgb),0.07)" }}>
                      <div className="overflow-x-auto">
                        <table className="text-[10px] border-collapse w-full">
                          <thead>
                            <tr style={{ background: "rgba(var(--fg-rgb),0.03)", borderBottom: "1px solid rgba(var(--fg-rgb),0.08)" }}>
                              <th className="text-left py-2 px-3 whitespace-nowrap font-bold" style={{ color: "rgba(var(--fg-rgb),0.58)" }}>Realization</th>
                              {stepIndices.map((si) => {
                                const isFirst = si === 0;
                                const isLast = si === numSteps - 1;
                                return (
                                  <th key={si} className="text-right py-2 px-3 font-mono whitespace-nowrap"
                                    style={{ color: isLast ? "rgba(var(--fg-rgb),0.7)" : isFirst ? "rgba(var(--fg-rgb),0.5)" : "rgba(var(--fg-rgb),0.55)", fontWeight: isLast ? 700 : 400 }}>
                                    step {si}
                                  </th>
                                );
                              })}
                              <th className="text-right py-2 px-3 font-mono font-bold text-white/40 whitespace-nowrap border-l border-white/10">Δ total</th>
                              <th className="text-right py-2 px-3 font-mono font-bold text-white/40 whitespace-nowrap">% total</th>
                              <th className="text-right py-2 px-3 font-mono font-bold whitespace-nowrap border-l border-white/10" style={{ color: "rgba(var(--c-neg-rgb),0.5)" }}>min</th>
                              <th className="text-right py-2 px-3 font-mono font-bold whitespace-nowrap" style={{ color: "rgba(var(--c-pos-rgb),0.5)" }}>max</th>
                            </tr>
                          </thead>
                          <tbody>
                            {Array.from({ length: numDims }, (_, d) => {
                              const dimVals = raw.map(step => step[d]);
                              const initial = dimVals[0] ?? 0;
                              const final = dimVals[dimVals.length - 1] ?? 0;
                              const delta = final - initial;
                              const pct = initial !== 0 ? (delta / Math.abs(initial)) * 100 : 0;
                              const dc = delta > 0 ? "rgba(var(--c-pos-rgb),0.9)" : delta < 0 ? "rgba(var(--c-neg-rgb),0.9)" : "rgba(var(--fg-rgb),0.65)";
                              const minVal = Math.min(...dimVals);
                              const maxVal = Math.max(...dimVals);
                              return (
                                <tr key={d} className="border-b border-white/[0.03] hover:bg-white/[0.02] transition-colors group">
                                  <td className="py-1.5 px-3 font-bold whitespace-nowrap group-hover:opacity-100 transition-opacity" style={{ color: typeColor(selectedVarType), opacity: 0.6 }}>R{d + 1}</td>
                                  {stepIndices.map((si) => {
                                    const isLast = si === numSteps - 1;
                                    return (
                                      <td key={si} className="text-right py-1.5 px-3 font-mono whitespace-nowrap"
                                        style={{ color: isLast ? "rgba(var(--fg-rgb),0.9)" : "rgba(var(--fg-rgb),0.5)", fontWeight: isLast ? 700 : 400 }}>
                                        {formatNumber(dimVals[si])}
                                      </td>
                                    );
                                  })}
                                  <td className="text-right py-1.5 px-3 font-mono font-bold whitespace-nowrap border-l border-white/10" style={{ color: dc }}>{delta >= 0 ? "+" : ""}{formatNumber(delta)}</td>
                                  <td className="text-right py-1.5 px-3 font-mono font-bold whitespace-nowrap" style={{ color: dc }}>{pct >= 0 ? "+" : ""}{pct.toFixed(1)}%</td>
                                  <td className="text-right py-1.5 px-3 font-mono whitespace-nowrap border-l border-white/10" style={{ color: "rgba(var(--c-neg-rgb),0.7)" }}>{formatNumber(minVal)}</td>
                                  <td className="text-right py-1.5 px-3 font-mono whitespace-nowrap" style={{ color: "rgba(var(--c-pos-rgb),0.7)" }}>{formatNumber(maxVal)}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* ── Scalar: total change overview bar chart (overview page only) ── */}
              {!isVectorized && scalar1DPage === -1 && scalarStats.length > 0 && (() => {
                return (
                  <div>
                    <div className="flex items-center gap-2 mb-3">
                      <div className="h-px flex-1 bg-white/10" />
                      <span className="text-[10px] font-bold text-white/30 uppercase tracking-widest">Total change overview</span>
                      <div className="h-px flex-1 bg-white/10" />
                    </div>
                    <div className="rounded-xl p-4 space-y-4" style={{ background: "rgba(var(--fg-rgb),0.02)", border: "1px solid rgba(var(--fg-rgb),0.06)" }}>
                      <div className="flex items-center gap-4 pb-2 border-b border-white/5">
                        {(['stock', 'flow', 'parameter'] as const).filter(t => withPct.some(s => s.type === t)).map(t => (
                          <div key={t} className="flex items-center gap-1.5">
                            <div className="w-2 h-2 rounded-full" style={{ background: typeColor(t) }} />
                            <span className="text-[9px] font-bold uppercase tracking-widest" style={{ color: "rgba(var(--fg-rgb),0.60)" }}>{t}s</span>
                          </div>
                        ))}
                        <div className="ml-auto flex items-center gap-3">
                          <div className="flex items-center gap-1.5"><div className="w-6 h-1.5 rounded-full" style={{ background: "rgba(var(--c-pos-rgb),0.6)" }} /><span className="text-[9px] text-white/30">growth</span></div>
                          <div className="flex items-center gap-1.5"><div className="w-6 h-1.5 rounded-full" style={{ background: "rgba(var(--c-neg-rgb),0.6)" }} /><span className="text-[9px] text-white/30">decline</span></div>
                        </div>
                      </div>
                      <div className="space-y-2">
                        {withPct.map(s => {
                          const logMax = Math.log10(maxAbsPct + 1);
                          const logVal = Math.log10(Math.abs(s.pct) + 1);
                          const halfPct = logMax > 0 ? (logVal / logMax) * 50 : 0;
                          const intensity = logMax > 0 ? 0.35 + (logVal / logMax) * 0.65 : 0.35;
                          const positive = s.pct >= 0;
                          const barColor = positive ? `rgba(22,163,74,${0.55 + intensity * 0.45})` : `rgba(220,38,38,${0.55 + intensity * 0.45})`;
                          const desc = descriptionOf(s.name);
                          return (
                            <div key={s.name} className="flex items-center gap-3">
                              <div className="w-28 flex-shrink-0 text-right relative group/desc">
                                <span className="text-[10px] font-semibold truncate block cursor-default" style={{ color: typeColor(s.type) }} title={s.name}>{s.name}</span>
                                {desc && (
                                  <div className="absolute right-full top-1/2 -translate-y-1/2 mr-2 z-30 w-64 rounded-lg p-2.5 text-[10px] leading-relaxed shadow-xl pointer-events-none opacity-0 group-hover/desc:opacity-100 transition-opacity duration-150"
                                    style={{ background: "var(--bg-overlay)", border: "1px solid rgba(var(--fg-rgb),0.12)", color: "rgba(var(--fg-rgb),0.7)" }}>
                                    <span className="font-semibold block mb-1" style={{ color: typeColor(s.type) }}>{s.name}</span>
                                    {desc}
                                  </div>
                                )}
                              </div>
                              <div className="flex-1 relative h-5 flex items-center">
                                <div className="absolute inset-0 rounded" style={{ background: "rgba(var(--fg-rgb),0.02)" }} />
                                <div className="relative h-3 rounded transition-all duration-500" style={{ width: `${halfPct * 2}%`, background: barColor, boxShadow: `0 0 10px ${barColor}55`, minWidth: halfPct > 0 ? "2px" : 0 }} />
                              </div>
                              <div className="w-16 flex-shrink-0 text-right">
                                <span className="text-[10px] font-mono font-bold" style={{ color: positive ? "rgba(var(--c-pos-rgb),1)" : "rgba(var(--c-neg-rgb),1)" }}>
                                  {positive ? "+" : ""}{s.pct.toFixed(1)}%
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* ── Scalar: step-by-step values table (overview = all vars, per-page = single var) ── */}
              {!isVectorized && scalarStats.length > 0 && (
                <div>
                  <div className="flex items-center gap-2 mb-3">
                    <div className="h-px flex-1 bg-white/10" />
                    <span className="text-[10px] font-bold text-white/30 uppercase tracking-widest">Values over time</span>
                    <div className="h-px flex-1 bg-white/10" />
                  </div>
                  <div className="rounded-lg overflow-hidden" style={{ border: "1px solid rgba(var(--fg-rgb),0.07)" }}>
                    <div className="overflow-x-auto">
                      {(() => {
                        const steps = (history?.[scalarStats[0]?.name] as number[] | undefined)?.length ?? 0;
                        return (
                          <table className="text-[10px] border-collapse" style={{ minWidth: "100%" }}>
                            <thead>
                              <tr style={{ background: "rgba(var(--fg-rgb),0.03)", borderBottom: "1px solid rgba(var(--fg-rgb),0.08)" }}>
                                <th className="text-left py-2 px-3 whitespace-nowrap" />
                                {Array.from({ length: steps }, (_, i) => (
                                  <th key={i} className="text-right py-2 px-3 font-mono font-bold whitespace-nowrap" style={{ color: i === steps - 1 ? "rgba(var(--fg-rgb),0.6)" : "rgba(var(--fg-rgb),0.55)" }}>step {i}</th>
                                ))}
                                <th className="text-right py-2 px-3 font-mono font-bold text-white/40 whitespace-nowrap border-l border-white/10">Δ total</th>
                                <th className="text-right py-2 px-3 font-mono font-bold text-white/40 whitespace-nowrap">% total</th>
                                <th className="text-right py-2 px-3 font-mono font-bold whitespace-nowrap border-l border-white/10" style={{ color: "rgba(var(--c-neg-rgb),0.5)" }}>min</th>
                                <th className="text-right py-2 px-3 font-mono font-bold whitespace-nowrap" style={{ color: "rgba(var(--c-pos-rgb),0.5)" }}>max</th>
                              </tr>
                            </thead>
                            <tbody>
                              {(['stock', 'flow', 'parameter'] as const).map((type) => {
                                const allOfType = scalarStats.filter(s => s.type === type);
                                const group = scalar1DPage >= 0
                                  ? allOfType.filter(s => s.name === varNames[scalar1DPage])
                                  : allOfType;
                                if (group.length === 0) return null;
                                const isOpen = openSections[type] ?? true;
                                return [
                                  <tr key={`header-${type}`} className="cursor-pointer select-none hover:bg-white/[0.02] transition-colors" onClick={() => toggleSection(type)}>
                                    <td colSpan={steps + 5} className="py-2 px-3">
                                      <span className="text-[9px] font-bold uppercase tracking-widest flex items-center gap-1.5" style={{ color: `${typeColor(type)}80` }}>
                                        <span style={{ opacity: 0.7 }}>{isOpen ? "▾" : "▸"}</span>
                                        {type}s
                                      </span>
                                    </td>
                                  </tr>,
                                  ...(isOpen ? group.map((s) => {
                                    const vals = (history?.[s.name] ?? []) as number[];
                                    const final = vals[vals.length - 1] ?? 0;
                                    const prev = vals[vals.length - 2] ?? final;
                                    const initial = vals[0] ?? 0;
                                    const deltaLast = final - prev;
                                    const pctTotal = initial !== 0 ? ((final - initial) / Math.abs(initial)) * 100 : 0;
                                    const dc = (v: number) => v > 0 ? "rgba(var(--c-pos-rgb),0.9)" : v < 0 ? "rgba(var(--c-neg-rgb),0.9)" : "rgba(var(--fg-rgb),0.65)";
                                    const desc = descriptionOf(s.name);
                                    return (
                                      <tr key={s.name} className="border-b border-white/[0.03] hover:bg-white/[0.02] transition-colors">
                                        <td className="py-1.5 px-3 font-bold whitespace-nowrap relative group/desc" style={{ color: typeColor(type) }}>
                                          <span className="cursor-default">{s.name.length > 20 ? s.name.slice(0, 18) + "…" : s.name}</span>
                                          {desc && (
                                            <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2 z-30 w-72 rounded-lg p-3 text-[10px] leading-relaxed shadow-xl pointer-events-none opacity-0 group-hover/desc:opacity-100 transition-opacity duration-150"
                                              style={{ background: "var(--bg-overlay)", border: "1px solid rgba(var(--fg-rgb),0.12)", color: "rgba(var(--fg-rgb),0.7)" }}>
                                              <span className="font-semibold block mb-1" style={{ color: typeColor(type) }}>{s.name}</span>
                                              {desc}
                                            </div>
                                          )}
                                        </td>
                                        {Array.from({ length: steps }, (_, i) => {
                                          const isLast = i === steps - 1;
                                          return (
                                            <td key={i} className="text-right py-1.5 px-3 font-mono whitespace-nowrap" style={{ color: isLast ? "rgba(var(--fg-rgb),0.9)" : "rgba(var(--fg-rgb),0.5)", fontWeight: isLast ? 700 : 400 }}>
                                              {vals[i] !== undefined ? formatNumber(vals[i]) : "—"}
                                            </td>
                                          );
                                        })}
                                        <td className="text-right py-1.5 px-3 font-mono font-bold whitespace-nowrap border-l border-white/10" style={{ color: dc(deltaLast) }}>
                                          {deltaLast >= 0 ? "+" : ""}{formatNumber(deltaLast)}
                                        </td>
                                        <td className="text-right py-1.5 px-3 font-mono font-bold whitespace-nowrap" style={{ color: dc(pctTotal), opacity: Math.min(0.4 + (Math.abs(pctTotal) / maxAbsPct) * 0.6, 1) }}>
                                          {pctTotal >= 0 ? "+" : ""}{pctTotal.toFixed(1)}%
                                        </td>
                                        <td className="text-right py-1.5 px-3 font-mono whitespace-nowrap border-l border-white/10" style={{ color: "rgba(var(--c-neg-rgb),0.7)" }}>{formatNumber(s.minValue)}</td>
                                        <td className="text-right py-1.5 px-3 font-mono whitespace-nowrap" style={{ color: "rgba(var(--c-pos-rgb),0.7)" }}>{formatNumber(s.maxValue)}</td>
                                      </tr>
                                    );
                                  }) : [])
                                ];
                              })}
                            </tbody>
                          </table>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : view === 'chart' ? (
            <div className="flex items-center justify-center py-20">
              <p className="text-[12px] text-white/40 italic">Calculating projection vectors...</p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
