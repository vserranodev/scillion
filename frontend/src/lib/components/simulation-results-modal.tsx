"use client";

import { useEffect, useMemo, useState } from "react";
import type { SimulationRead } from "@/lib/api";
import { LineChart, type Series } from "./line-chart";
import { formatNumber } from "@/lib/utils";

type SimulationResultsModalProps = {
  simulation: SimulationRead;
  onClose: () => void;
  stocks?: Array<{ id: number; name: string }>;
  parameters?: Array<{ id: number; name: string }>;
  flows?: Array<{ id: number; name: string }>;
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

export function SimulationResultsModal({ simulation, onClose, stocks = [], parameters = [], flows = [] }: SimulationResultsModalProps) {
  const [chartSeries, setChartSeries] = useState<Series[]>([]);
  const [stats, setStats] = useState<StatEntry[]>([]);
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({ stock: true, flow: true, parameter: true });
  const toggleSection = (type: string) => setOpenSections(prev => ({ ...prev, [type]: !prev[type] }));
  const [showChartInfo, setShowChartInfo] = useState(false);
  const [currentComponent, setCurrentComponent] = useState(0);
  const [totalComponents, setTotalComponents] = useState(1);

  const toggleExpandedCard = (name: string) => {
    setExpandedCards(prev => ({ ...prev, [name]: !prev[name] }));
  };

  const { withPct, maxAbsPct } = useMemo(() => {
    const history = (simulation.results as any)?.history as Record<string, number[]> | undefined;
    if (!history || stats.length === 0) return { withPct: [], maxAbsPct: 1 };
    const withPct = stats.map(s => {
      const vals = history[s.name] ?? [];
      const initial = vals[0] ?? 0;
      const final = vals[vals.length - 1] ?? 0;
      const pct = initial !== 0 ? ((final - initial) / Math.abs(initial)) * 100 : 0;
      return { ...s, pct };
    });
    const maxAbsPct = Math.max(...withPct.map(s => Math.abs(s.pct)), 0.01);
    return { withPct, maxAbsPct };
  }, [stats, simulation.results]);

  useEffect(() => {
    setChartSeries([]);
    setStats([]);

    if (simulation.results && typeof simulation.results === "object") {
      const results = simulation.results as { history?: SimulationHistory };
      const history = results.history;

      if (history) {
        const firstKey = Object.keys(history)[0];
        const isVectorized = firstKey && Array.isArray(history[firstKey][0]);

        const isStock = (name: string) => {
          const isFlow = (flows || []).some(f => f.name === name);
          const isParam = (parameters || []).some(p => p.name === name);
          return !isFlow && !isParam;
        };

        const typeOrder: Record<StatEntry['type'], number> = {
          stock: 0,
          flow: 1,
          parameter: 2,
        };

        if (isVectorized) {
          const firstVectorEntry = history[firstKey] as number[][];
          const numComponents = firstVectorEntry[0].length;
          setTotalComponents(numComponents + 1);

          if (currentComponent === 0) {
            // --- PAGE 0: MONTE CARLO / DISTRIBUTION VIEW ---
            const series: Series[] = [];
            Object.entries(history)
              .filter(([name]) => isStock(name))
              .forEach(([name, vals]) => {
                const stockVals = vals as number[][];
                const numDims = stockVals[0].length;
                
                // For Page 0 in Vectorized mode, we map EVERY dimension as a line
                for (let d = 0; d < numDims; d++) {
                  series.push({
                    name: `${name} (D${d + 1})`,
                    values: stockVals.map(v => v[d]),
                  });
                }
              });
            setChartSeries(series);
            setStats([]); 
          } else {
            // PAGES 1-N: INDIVIDUAL DIMENSION
            const dimIndex = currentComponent - 1;
            const series: Series[] = Object.entries(history)
              .filter(([name]) => isStock(name))
              .map(([name, vals]) => ({
                name,
                values: (vals as number[][]).map(v => v[dimIndex])
              }));
            setChartSeries(series);

            const statsData: StatEntry[] = Object.entries(history).map(([name, vals]) => {
              const componentVals = (vals as number[][]).map(v => v[dimIndex]);
              const initial = componentVals[0] ?? 0;
              const final = componentVals[componentVals.length - 1] ?? 0;
              
              let type: StatEntry['type'] = 'stock';
              if ((flows || []).some(f => f.name === name)) type = 'flow';
              else if ((parameters || []).some(p => p.name === name)) type = 'parameter';

              return {
                name,
                initial,
                final,
                change: final - initial,
                changePercent: initial !== 0 ? (((final - initial) / Math.abs(initial)) * 100).toFixed(1) : "0.0",
                minValue: Math.min(...componentVals),
                maxValue: Math.max(...componentVals),
                type
              };
            });
            setStats([...statsData].sort((a, b) => typeOrder[a.type] - typeOrder[b.type]));
          }
        } else {
          // SCALAR CASE
          setTotalComponents(1);
          const series: Series[] = Object.entries(history)
            .filter(([name]) => isStock(name))
            .map(([name, vals]) => ({
              name,
              values: vals as number[]
            }));
          setChartSeries(series);

          const statsData: StatEntry[] = Object.entries(history).map(([name, vals]) => {
            const values = vals as number[];
            const initial = values[0] ?? 0;
            const final = values[values.length - 1] ?? 0;

            let type: StatEntry['type'] = 'stock';
            if ((flows || []).some(f => f.name === name)) type = 'flow';
            else if ((parameters || []).some(p => p.name === name)) type = 'parameter';

            return {
              name,
              initial,
              final,
              change: final - initial,
              changePercent: initial !== 0 ? (((final - initial) / Math.abs(initial)) * 100).toFixed(1) : "0.0",
              minValue: Math.min(...values),
              maxValue: Math.max(...values),
              type
            };
          });
          setStats([...statsData].sort((a, b) => typeOrder[a.type] - typeOrder[b.type]));
        }
      }
    }
  }, [simulation.id, currentComponent, flows, parameters, simulation.results]);

  const createdDate = simulation.created_at
    ? new Date(simulation.created_at).toLocaleString('en-US', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : "Unknown";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center dv-overlay-in p-4" onClick={onClose}>
      <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }} />
      <div
        className="relative w-full max-w-5xl max-h-[90vh] rounded-2xl overflow-auto dv-scale-in flex flex-col"
        style={{ background: "var(--bg-raised)", border: "1px solid var(--border-subtle)" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex-shrink-0 sticky top-0 border-b border-white/10 p-4 flex items-center justify-between" style={{ background: "rgba(0,0,0,0.4)", zIndex: 10, backdropFilter: "blur(10px)" }}>
          <div className="flex-1">
            <div className="flex items-center gap-3">
              <h2 className="text-[14px] font-semibold" style={{ color: "white" }}>
                Simulation results
              </h2>
              {totalComponents > 1 && (
                <div className="flex items-center gap-2 ml-4 px-3 py-1 rounded-lg" style={{ background: "rgba(212,168,67,0.1)", border: "1px solid rgba(212,168,67,0.2)" }}>
                  <button
                    onClick={() => setCurrentComponent(Math.max(0, currentComponent - 1))}
                    disabled={currentComponent === 0}
                    className="px-2 py-1 text-[11px] font-semibold rounded transition-opacity"
                    style={{ color: currentComponent === 0 ? "rgba(255,255,255,0.3)" : "#d4a843", cursor: currentComponent === 0 ? "not-allowed" : "pointer" }}
                  >
                    ←
                  </button>
                  <span className="text-[12px] font-mono font-semibold" style={{ color: "#d4a843" }}>
                    {currentComponent === 0 ? "Montecarlo view" : `Dimension ${currentComponent} / ${totalComponents - 1}`}
                  </span>
                  <button
                    onClick={() => setCurrentComponent(Math.min(totalComponents - 1, currentComponent + 1))}
                    disabled={currentComponent === totalComponents - 1}
                    className="px-2 py-1 text-[11px] font-semibold rounded transition-opacity"
                    style={{ color: currentComponent === totalComponents - 1 ? "rgba(255,255,255,0.3)" : "#d4a843", cursor: currentComponent === totalComponents - 1 ? "not-allowed" : "pointer" }}
                  >
                    →
                  </button>
                </div>
              )}
            </div>
          </div>
          <button onClick={onClose} className="text-[18px] leading-none opacity-40 hover:opacity-100 transition-opacity text-white">×</button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-auto p-4 space-y-6">
          {chartSeries.length > 0 ? (
            <>
              {/* Main Chart */}
              <div className="rounded-lg p-4 space-y-3" style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.08)" }}>
                {/* Chart header */}
                {(() => {
                  const isMonteCarlo = totalComponents > 1 && currentComponent === 0;
                  const isDimension = totalComponents > 1 && currentComponent > 0;
                  const title = isMonteCarlo
                    ? "Distribution across all dimensions"
                    : isDimension
                    ? `Dimension ${currentComponent} trajectory`
                    : "Stock dynamics over time";
                  const description = isMonteCarlo
                    ? "All Monte Carlo paths overlaid — assess the spread and variance of outcomes."
                    : isDimension
                    ? `Single-path evolution of all stocks in dimension ${currentComponent} of ${totalComponents - 1}.`
                    : `Value evolution of all stocks across ${chartSeries[0]?.values.length ?? 0} simulation steps.`;
                  const info = isMonteCarlo
                    ? "Each line represents one stock across one dimension. The x-axis is the simulation step, the y-axis is the stock value. Lines of the same color family belong to the same stock — each shade is a different dimension."
                    : isDimension
                    ? "Each line represents one stock over time for this dimension. The x-axis is the simulation step, the y-axis is the stock value. Use the arrows in the header to switch between dimensions."
                    : "Each line represents one stock over time. The x-axis is the simulation step, the y-axis is the stock value. Only stocks are plotted — flows and parameters appear in the table below.";
                  return (
                    <div className="flex items-start justify-between gap-4 pb-2 border-b border-white/5">
                      <div>
                        <p className="text-[12px] font-semibold" style={{ color: "rgba(255,255,255,0.85)" }}>{title}</p>
                        <p className="text-[10px] mt-0.5" style={{ color: "rgba(255,255,255,0.35)" }}>{description}</p>
                      </div>
                      <div className="relative flex-shrink-0">
                        <button
                          onClick={() => setShowChartInfo(v => !v)}
                          className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold transition-all"
                          style={{ background: showChartInfo ? "rgba(212,168,67,0.2)" : "rgba(255,255,255,0.06)", color: showChartInfo ? "#d4a843" : "rgba(255,255,255,0.4)", border: `1px solid ${showChartInfo ? "rgba(212,168,67,0.3)" : "rgba(255,255,255,0.1)"}` }}
                        >i</button>
                        {showChartInfo && (
                          <div className="absolute right-0 top-7 z-20 w-64 rounded-xl p-3 text-[10px] leading-relaxed shadow-xl"
                            style={{ background: "rgba(15,18,28,0.97)", border: "1px solid rgba(212,168,67,0.2)", color: "rgba(255,255,255,0.65)" }}>
                            {info}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}
                <div style={{
                  opacity: currentComponent === 0 && totalComponents > 1 ? 0.6 : 1,
                  transition: "opacity 0.3s ease"
                }}>
                  <LineChart series={chartSeries} height={520} />
                </div>
              </div>

              {/* Page 0: Detailed Data per Dimension */}
              {currentComponent === 0 && totalComponents > 1 && (
                <div className="space-y-4">
                  <div className="flex items-center gap-2 mb-2">
                     <div className="h-px flex-1 bg-white/10" />
                     <span className="text-[10px] font-bold text-white/30 uppercase tracking-widest">Table-view evolution</span>
                     <div className="h-px flex-1 bg-white/10" />
                  </div>
                  {stocks.map((stock) => {
                    const history = (simulation.results as any)?.history;
                    const stockHistory = history?.[stock.name] as number[][] | undefined;
                    if (!stockHistory) return null;

                    return (
                      <div key={stock.name} className="rounded-lg p-4" style={{ background: "rgba(255,255,255,0.01)", border: "1px solid rgba(255,255,255,0.05)" }}>
                        <h3 className="text-[11px] font-bold mb-3 tracking-wide" style={{ color: "#d4a843cc" }}>{stock.name}</h3>
                        <div className="overflow-x-auto">
                          <table className="w-full text-[10px] border-collapse">
                            <thead>
                              <tr className="text-white/30 border-b border-white/10">
                                <th className="text-left py-2 px-2">Dim</th>
                                {stockHistory.map((_, i) => (
                                  <th key={i} className="text-right py-2 px-2 font-mono" style={{ color: i === stockHistory.length - 1 ? "rgba(255,255,255,0.6)" : undefined }}>step {i}</th>
                                ))}
                                <th className="text-right py-2 px-2 font-mono border-l border-white/10 text-white/40">Δ total</th>
                                <th className="text-right py-2 px-2 font-mono text-white/40">% total</th>
                              </tr>
                            </thead>
                            <tbody>
                              {Array.from({ length: stockHistory[0].length }).map((_, dimIdx) => {
                                const dimVals = stockHistory.map(step => step[dimIdx]);
                                const initial = dimVals[0] ?? 0;
                                const final = dimVals[dimVals.length - 1] ?? 0;
                                const delta = final - initial;
                                const pct = initial !== 0 ? (delta / Math.abs(initial)) * 100 : 0;
                                const dc = delta > 0 ? "rgba(52,211,153,0.9)" : delta < 0 ? "rgba(248,113,113,0.9)" : "rgba(255,255,255,0.4)";
                                return (
                                  <tr key={dimIdx} className="border-b border-white/5 hover:bg-white/5 transition-colors group">
                                    <td className="py-2 px-2 font-bold text-white/50 group-hover:text-[#d4a843]">D{dimIdx + 1}</td>
                                    {stockHistory.map((step, stepIdx) => (
                                      <td key={stepIdx} className="text-right py-2 px-2 font-mono" style={{ color: stepIdx === stockHistory.length - 1 ? "rgba(255,255,255,0.9)" : "rgba(255,255,255,0.5)", fontWeight: stepIdx === stockHistory.length - 1 ? 700 : 400 }}>
                                        {formatNumber(step[dimIdx])}
                                      </td>
                                    ))}
                                    <td className="text-right py-2 px-2 font-mono font-bold border-l border-white/10" style={{ color: dc }}>{delta >= 0 ? "+" : ""}{formatNumber(delta)}</td>
                                    <td className="text-right py-2 px-2 font-mono font-bold" style={{ color: dc }}>{pct >= 0 ? "+" : ""}{pct.toFixed(1)}%</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* 1D scalar: change overview bar chart */}
              {totalComponents === 1 && stats.length > 0 && (() => {
                const typeColor = (t: StatEntry['type']) => t === 'stock' ? '#d4a843' : t === 'flow' ? '#10b981' : '#818cf8';
                const typeLabel = (t: StatEntry['type']) => t === 'stock' ? 'Stocks' : t === 'flow' ? 'Flows' : 'Parameters';
                return (
                  <div>
                    <div className="flex items-center gap-2 mb-3">
                      <div className="h-px flex-1 bg-white/10" />
                      <span className="text-[10px] font-bold text-white/30 uppercase tracking-widest">Total change overview</span>
                      <div className="h-px flex-1 bg-white/10" />
                    </div>
                    <div className="rounded-xl p-4 space-y-4" style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.06)" }}>
                      {/* Legend */}
                      <div className="flex items-center gap-4 pb-2 border-b border-white/5">
                        {(['stock', 'flow', 'parameter'] as const).filter(t => withPct.some(s => s.type === t)).map(t => (
                          <div key={t} className="flex items-center gap-1.5">
                            <div className="w-2 h-2 rounded-full" style={{ background: typeColor(t) }} />
                            <span className="text-[9px] font-bold uppercase tracking-widest" style={{ color: "rgba(255,255,255,0.35)" }}>{typeLabel(t)}</span>
                          </div>
                        ))}
                        <div className="ml-auto flex items-center gap-3">
                          <div className="flex items-center gap-1.5">
                            <div className="w-6 h-1.5 rounded-full" style={{ background: "rgba(52,211,153,0.6)" }} />
                            <span className="text-[9px] text-white/30">growth</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <div className="w-6 h-1.5 rounded-full" style={{ background: "rgba(248,113,113,0.6)" }} />
                            <span className="text-[9px] text-white/30">decline</span>
                          </div>
                        </div>
                      </div>
                      {/* Diverging bars — log scale so outliers don't crush the rest */}
                      <div className="space-y-2">
                        {(() => {
                          const logMax = Math.log10(maxAbsPct + 1);
                          return withPct.map(s => {
                          const logVal = Math.log10(Math.abs(s.pct) + 1);
                          const halfPct = logMax > 0 ? (logVal / logMax) * 50 : 0;
                          const intensity = logMax > 0 ? 0.35 + (logVal / logMax) * 0.65 : 0.35;
                          const positive = s.pct >= 0;
                          const barColor = positive ? `rgba(22,163,74,${0.55 + intensity * 0.45})` : `rgba(220,38,38,${0.55 + intensity * 0.45})`;
                          const glowColor = positive ? "rgba(22,163,74,0.25)" : "rgba(220,38,38,0.25)";
                          return (
                            <div key={s.name} className="flex items-center gap-3 group">
                              <div className="w-28 flex-shrink-0 text-right">
                                <span className="text-[10px] font-semibold truncate block" style={{ color: typeColor(s.type) }} title={s.name}>{s.name}</span>
                              </div>
                              <div className="flex-1 relative h-5 flex items-center">
                                <div className="absolute inset-0 rounded" style={{ background: "rgba(255,255,255,0.02)" }} />
                                <div
                                  className="relative h-3 rounded transition-all duration-500"
                                  style={{
                                    width: `${halfPct * 2}%`,
                                    background: barColor,
                                    boxShadow: `0 0 10px ${glowColor}`,
                                    minWidth: halfPct > 0 ? "2px" : 0,
                                  }}
                                />
                              </div>
                              <div className="w-16 flex-shrink-0 text-right">
                                <span className="text-[10px] font-mono font-bold" style={{ color: positive ? "rgba(34,197,94,1)" : "rgba(239,68,68,1)" }}>
                                  {positive ? "+" : ""}{s.pct.toFixed(1)}%
                                </span>
                              </div>
                            </div>
                          );
                        });
                        })()}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* 1D scalar: step-by-step values table */}
              {totalComponents === 1 && stats.length > 0 && (
                <div>
                  <div className="flex items-center gap-2 mb-3">
                    <div className="h-px flex-1 bg-white/10" />
                    <span className="text-[10px] font-bold text-white/30 uppercase tracking-widest">Values over time</span>
                    <div className="h-px flex-1 bg-white/10" />
                  </div>
                  <div className="rounded-lg overflow-hidden" style={{ border: "1px solid rgba(255,255,255,0.07)" }}>
                    <div className="overflow-x-auto">
                      {(() => {
                        const history = (simulation.results as any)?.history as Record<string, number[]> | undefined;
                        if (!history) return null;
                        const steps = history[stats[0]?.name]?.length ?? 0;
                        return (
                          <table className="text-[10px] border-collapse" style={{ minWidth: "100%" }}>
                            <thead>
                              <tr style={{ background: "rgba(255,255,255,0.03)", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                                <th className="text-left py-2 px-3 whitespace-nowrap"></th>
                                {Array.from({ length: steps }).map((_, i) => (
                                  <th key={i} className="text-right py-2 px-3 font-mono font-bold whitespace-nowrap" style={{ color: i === steps - 1 ? "rgba(255,255,255,0.6)" : "rgba(255,255,255,0.25)" }}>step {i}</th>
                                ))}
                                <th className="text-right py-2 px-3 font-mono font-bold text-white/40 whitespace-nowrap border-l border-white/10">Δ total</th>
                                <th className="text-right py-2 px-3 font-mono font-bold text-white/40 whitespace-nowrap">% total</th>
                              </tr>
                            </thead>
                            <tbody>
                              {(['stock', 'flow', 'parameter'] as const).map((type) => {
                                const group = stats.filter(s => s.type === type);
                                if (group.length === 0) return null;
                                const groupColor = type === 'stock' ? 'rgba(212,168,67,0.5)' : type === 'flow' ? 'rgba(16,185,129,0.5)' : 'rgba(129,140,248,0.5)';
                                const groupLabel = type === 'stock' ? 'Stocks' : type === 'flow' ? 'Flows' : 'Parameters';
                                const isOpen = openSections[type] ?? true;
                                return [
                                  <tr key={`header-${type}`} className="cursor-pointer select-none hover:bg-white/[0.02] transition-colors" onClick={() => toggleSection(type)}>
                                    <td colSpan={steps + 3} className="py-2 px-3">
                                      <span className="text-[9px] font-bold uppercase tracking-widest flex items-center gap-1.5" style={{ color: groupColor }}>
                                        <span style={{ opacity: 0.7 }}>{isOpen ? "▾" : "▸"}</span>
                                        {groupLabel}
                                      </span>
                                    </td>
                                  </tr>,
                                  ...(isOpen ? group.map((s) => (
                                    <tr key={s.name} className="border-b border-white/[0.03] hover:bg-white/[0.02] transition-colors">
                                      <td className="py-1.5 px-3 font-bold whitespace-nowrap" style={{ color: type === 'stock' ? 'rgba(212,168,67,0.8)' : type === 'flow' ? 'rgba(16,185,129,0.8)' : 'rgba(129,140,248,0.8)' }} title={s.name.length > 20 ? s.name : undefined}>
                                        {s.name.length > 20 ? s.name.slice(0, 18) + "…" : s.name}
                                      </td>
                                      {Array.from({ length: steps }).map((_, i) => {
                                        const val = history[s.name]?.[i];
                                        const isLast = i === steps - 1;
                                        return (
                                          <td key={i} className="text-right py-1.5 px-3 font-mono whitespace-nowrap" style={{ color: isLast ? "rgba(255,255,255,0.9)" : "rgba(255,255,255,0.5)", fontWeight: isLast ? 700 : 400 }}>
                                            {val !== undefined ? formatNumber(val) : "—"}
                                          </td>
                                        );
                                      })}
                                      {(() => {
                                        const vals = history[s.name] ?? [];
                                        const final = vals[vals.length - 1] ?? 0;
                                        const prev = vals[vals.length - 2] ?? final;
                                        const initial = vals[0] ?? 0;
                                        const deltaLast = final - prev;
                                        const pctTotal = initial !== 0 ? ((final - initial) / Math.abs(initial)) * 100 : 0;
                                        const deltaColor = (v: number) => v > 0 ? "rgba(52,211,153,0.9)" : v < 0 ? "rgba(248,113,113,0.9)" : "rgba(255,255,255,0.4)";
                                        return <>
                                          <td className="text-right py-1.5 px-3 font-mono font-bold whitespace-nowrap border-l border-white/10" style={{ color: deltaColor(deltaLast) }}>
                                            {deltaLast >= 0 ? "+" : ""}{formatNumber(deltaLast)}
                                          </td>
                                          <td className="text-right py-1.5 px-3 font-mono font-bold whitespace-nowrap" style={{ color: deltaColor(pctTotal), opacity: Math.min(0.4 + (Math.abs(pctTotal) / maxAbsPct) * 0.6, 1) }}>
                                            {pctTotal >= 0 ? "+" : ""}{pctTotal.toFixed(1)}%
                                          </td>
                                        </>;
                                      })()}
                                    </tr>
                                  )) : [])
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

              {/* Pages 1-N: Individual Stats Grid */}
              {currentComponent !== 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  {stats.map((stat) => (
                    <div
                      key={stat.name}
                      className="rounded-lg p-4 flex flex-col"
                      style={{
                        background: stat.type === 'stock' ? 'rgba(212,168,67,0.08)' : stat.type === 'flow' ? 'rgba(16,185,129,0.08)' : 'rgba(129,140,248,0.08)',
                        border: `1px solid ${stat.type === 'stock' ? 'rgba(212,168,67,0.2)' : stat.type === 'flow' ? 'rgba(16,185,129,0.2)' : 'rgba(129,140,248,0.2)'}`,
                      }}
                    >
                      <div className="flex justify-between items-start mb-4">
                        <span className="text-[11px] font-bold tracking-wide" style={{ color: stat.type === 'stock' ? '#d4a843' : stat.type === 'flow' ? '#10b981' : '#818cf8' }}>
                          {stat.name}
                        </span>
                        <span className="text-[12px] font-mono font-bold text-white/90">
                          {formatNumber(stat.final)}
                        </span>
                      </div>
                      
                      <div className="h-[180px] mb-4">
                        <LineChart
                          series={[{
                            name: stat.name,
                            values: (() => {
                              const h = (simulation.results as any)?.history;
                              if (!h?.[stat.name]) return [];
                              const raw = h[stat.name];
                              const dimIndex = currentComponent - 1;
                              return Array.isArray(raw[0]) ? (raw as number[][]).map((v: number[]) => v[dimIndex]) : raw as number[];
                            })()
                          }]}
                          height={180}
                          yMin={stat.minValue}
                          yMax={stat.maxValue}
                          color={stat.type === 'stock' ? '#d4a843' : stat.type === 'flow' ? '#10b981' : '#818cf8'}
                        />
                      </div>

                      <div className="mt-auto pt-3 border-t border-white/5 flex justify-between items-center text-[10px]">
                        <div className="flex flex-col">
                          <span className="text-white/40 uppercase text-[8px]">Growth</span>
                          <span className="font-mono font-bold" style={{ color: stat.change >= 0 ? "#4ade80" : "#ff6464" }}>
                            {stat.change >= 0 ? "+" : ""}{stat.changePercent}%
                          </span>
                        </div>
                        <button
                          onClick={() => toggleExpandedCard(stat.name)}
                          className="px-3 py-1.5 rounded bg-white/5 border border-white/10 hover:bg-white/10 transition-colors text-[9px] text-white/60 uppercase"
                        >
                          {expandedCards[stat.name] ? "Hide" : "Details"}
                        </button>
                      </div>

                      {expandedCards[stat.name] && (
                        <div className="mt-4 pt-4 border-t border-white/10 max-h-[150px] overflow-auto custom-scrollbar">
                          <div className="flex justify-between px-2 py-1.5 text-[9px] font-bold uppercase tracking-widest border-b border-white/10" style={{ color: "rgba(255,255,255,0.3)" }}>
                            <span>Step</span>
                            <span>Value</span>
                          </div>
                          {(() => {
                            const h = (simulation.results as any)?.history;
                            if (!h?.[stat.name]) return [];
                            const raw = h[stat.name];
                            const dimIndex = currentComponent - 1;
                            return (Array.isArray(raw[0]) ? (raw as number[][]).map((v: number[]) => v[dimIndex]) : raw as number[]);
                          })().map((val, idx) => (
                            <div key={idx} className="flex justify-between px-2 py-1 text-[9px] font-mono text-white/50 hover:bg-white/5">
                              <span>Step {idx}</span>
                              <span>{formatNumber(val)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="flex items-center justify-center py-20"><p className="text-[12px] text-white/40 italic">Calculating projection vectors...</p></div>
          )}
        </div>
      </div>
    </div>
  );
}