"use client";

import { useEffect, useState } from "react";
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

interface ChartSeries {
  name: string;
  values: number[];
}

export function SimulationResultsModal({ simulation, onClose, stocks = [], parameters = [], flows = [] }: SimulationResultsModalProps) {
  const [chartSeries, setChartSeries] = useState<Series[]>([]);
  const [stats, setStats] = useState<StatEntry[]>([]);
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [currentComponent, setCurrentComponent] = useState(0);
  const [totalComponents, setTotalComponents] = useState(1);

  const toggleExpandedCard = (name: string) => {
    setExpandedCards(prev => ({ ...prev, [name]: !prev[name] }));
  };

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
            // PAGE 0: MEAN AGGREGATE (Stocks Only)
            const series: Series[] = Object.entries(history)
              .filter(([name]) => isStock(name))
              .map(([name, vals]) => {
                const aggregatedValues = (vals as number[][]).map(v => 
                  v.reduce((a, b) => a + b, 0) / v.length
                );
                return { name, values: aggregatedValues };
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
  }, [simulation.id, currentComponent, flows, parameters]);

  const createdDate = simulation.created_at
    ? new Date(simulation.created_at).toLocaleString('en-US', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : "Unknown";
  const duration =
    simulation.finished_at && simulation.created_at
      ? `${((new Date(simulation.finished_at).getTime() - new Date(simulation.created_at).getTime()) / 1000).toFixed(1)}s`
      : "N/A";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center dv-overlay-in p-4" onClick={onClose}>
      <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }} />
      <div
        className="relative w-full max-w-4xl max-h-[90vh] rounded-2xl overflow-auto dv-scale-in flex flex-col"
        style={{ background: "var(--bg-raised)", border: "1px solid var(--border-subtle)" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex-shrink-0 sticky top-0 border-b border-white/10 p-4 flex items-center justify-between" style={{ background: "rgba(0,0,0,0.2)", zIndex: 10 }}>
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
                    {currentComponent === 0 ? "All dimensiones (avg)" : `Dimension ${currentComponent} / ${totalComponents - 1}`}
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
            <p className="text-[10px] mt-1" style={{ color: "rgba(255,255,255,0.6)" }}>{createdDate}</p>
          </div>
          <button onClick={onClose} className="text-[18px] leading-none opacity-40 hover:opacity-100 transition-opacity text-white">×</button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-auto p-4 space-y-6">
          {chartSeries.length > 0 ? (
            <>
              {/* Main Stock Chart */}
              <div className="rounded-lg p-4" style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.08)" }}>
                <div style={{ height: "320px" }}>
                  <LineChart series={chartSeries} />
                </div>
              </div>

              {/* Page 0: Mean Aggregation Logic - Data Table Per Stock */}
              {currentComponent === 0 && (
                <div className="space-y-4">
                  {stocks.map((stock) => {
                    const history = (simulation.results as any)?.history;
                    const stockHistory = history?.[stock.name] as number[][] | undefined;
                    if (!stockHistory) return null;

                    const timeSteps = stockHistory.length;
                    const numDims = stockHistory[0]?.length || 0;

                    return (
                      <div key={stock.name} className="rounded-lg p-4" style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.08)" }}>
                        <h3 className="text-[12px] font-semibold mb-3" style={{ color: "#d4a843" }}>{stock.name} - Dimensional Values</h3>
                        <div className="overflow-x-auto">
                          <table className="w-full text-[10px]">
                            <thead>
                              <tr style={{ borderBottom: "1px solid rgba(255,255,255,0.1)" }}>
                                <th className="text-left px-2 py-2 text-white/40">Dim</th>
                                {Array.from({ length: timeSteps }).map((_, i) => (
                                  <th key={i} className="text-right px-2 py-2 font-mono text-white/40">t={i}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {Array.from({ length: numDims }).map((_, dimIdx) => (
                                <tr key={dimIdx} className="border-b border-white/5 hover:bg-white/5">
                                  <td className="px-2 py-1.5 font-semibold text-white/70">D{dimIdx + 1}</td>
                                  {Array.from({ length: timeSteps }).map((_, stepIdx) => (
                                    <td key={stepIdx} className="text-right px-2 py-1.5 font-mono text-white/60">
                                      {formatNumber(stockHistory[stepIdx][dimIdx])}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Pages 1-N: Individual Stats Grid */}
              {currentComponent !== 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {stats.map((stat) => (
                    <div
                      key={stat.name}
                      className="rounded-lg p-4"
                      style={{
                        background: stat.type === 'stock' ? '#d4a84315' : stat.type === 'flow' ? '#10b98115' : '#818cf815',
                        border: `1px solid ${stat.type === 'stock' ? '#d4a84330' : stat.type === 'flow' ? '#10b98130' : '#818cf830'}`,
                      }}
                    >
                      <p className="text-[12px] font-bold mb-3" style={{ color: stat.type === 'stock' ? '#d4a843' : stat.type === 'flow' ? '#10b981' : '#818cf8' }}>
                        {stat.name}
                      </p>
                      
                      <div className="space-y-2">
                        <div className="flex justify-between items-center text-[10px]">
                          <span className="text-white/50">Final Value</span>
                          <span className="font-mono text-white/80">{formatNumber(stat.final)}</span>
                        </div>

                        {/* Mini Trajectory Graph */}
                        <div className="mt-3 pt-3 border-t border-white/10 h-[160px]">
                          <LineChart
                            series={[{
                              name: stat.name,
                              values: chartSeries.find(s => s.name === stat.name)?.values || []
                            }]}
                            height={160}
                            yMin={stat.minValue}
                            yMax={stat.maxValue}
                            color={stat.type === 'stock' ? '#d4a843' : stat.type === 'flow' ? '#10b981' : '#818cf8'}
                          />
                        </div>

                        {/* Change Stats */}
                        <div className="flex justify-between items-center pt-2 border-t border-white/10 text-[10px]">
                          <span className="text-white/50">Total Δ</span>
                          <div className="text-right">
                            <span className="font-mono font-bold" style={{ color: stat.change >= 0 ? "#4ade80" : "#ff6464" }}>
                              {stat.change >= 0 ? "+" : ""}{formatNumber(stat.change)}
                            </span>
                            <span className="block text-[9px] opacity-70">({stat.changePercent}%)</span>
                          </div>
                        </div>

                        <button
                          onClick={() => toggleExpandedCard(stat.name)}
                          className="w-full mt-3 px-2 py-2 rounded-md text-[10px] text-white/70 border bg-white/5 border-white/10 hover:bg-white/10"
                        >
                          {expandedCards[stat.name] ? "▼ Hide Details" : "▶ Show Details"}
                        </button>

                        {expandedCards[stat.name] && (
                          <div className="mt-3 pt-3 border-t border-white/10 space-y-1">
                             <div className="grid grid-cols-4 gap-2 px-2 pb-2 text-[9px] text-white/40 font-bold uppercase">
                                <span>Step</span><span className="text-right">Val</span><span className="text-right">Δ</span><span className="text-right">%</span>
                             </div>
                             {chartSeries.find(s => s.name === stat.name)?.values.map((val, idx) => {
                               const prev = idx > 0 ? chartSeries.find(s => s.name === stat.name)!.values[idx - 1] : val;
                               const stepDelta = val - prev;
                               const stepPct = prev !== 0 ? ((stepDelta / Math.abs(prev)) * 100).toFixed(1) : "0.0";
                               return (
                                 <div key={idx} className="grid grid-cols-4 gap-2 px-2 py-1 text-[9px] text-white/60 font-mono hover:bg-white/5">
                                   <span>{idx}</span>
                                   <span className="text-right">{formatNumber(val)}</span>
                                   <span className="text-right" style={{ color: stepDelta >= 0 ? "#4ade80cc" : "#ff6464cc" }}>{stepDelta >= 0 ? "+" : ""}{formatNumber(stepDelta)}</span>
                                   <span className="text-right opacity-60">{stepPct}%</span>
                                 </div>
                               );
                             })}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="flex items-center justify-center py-12"><p className="text-[12px] text-white/40">No results available</p></div>
          )}
        </div>
      </div>
    </div>
  );
}