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
                Simulation Results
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
                    {currentComponent === 0 ? "Vector Distribution (All)" : `Dimension ${currentComponent} / ${totalComponents - 1}`}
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
              <div className="rounded-lg p-4" style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.08)" }}>
                {/* 
                  Applying opacity to the wrapper div instead of the LineChart component 
                  to fix the TypeScript error but still get the Monte Carlo visual effect 
                */}
                <div style={{ 
                  height: "380px", 
                  opacity: currentComponent === 0 && totalComponents > 1 ? 0.6 : 1,
                  transition: "opacity 0.3s ease" 
                }}>
                  <LineChart series={chartSeries} />
                </div>
              </div>

              {/* Page 0: Detailed Data per Dimension */}
              {currentComponent === 0 && totalComponents > 1 && (
                <div className="space-y-4">
                  <div className="flex items-center gap-2 mb-2">
                     <div className="h-px flex-1 bg-white/10" />
                     <span className="text-[10px] font-bold text-white/30 uppercase tracking-widest">Detailed Data per Dimension</span>
                     <div className="h-px flex-1 bg-white/10" />
                  </div>
                  {stocks.map((stock) => {
                    const history = (simulation.results as any)?.history;
                    const stockHistory = history?.[stock.name] as number[][] | undefined;
                    if (!stockHistory) return null;

                    return (
                      <div key={stock.name} className="rounded-lg p-4" style={{ background: "rgba(255,255,255,0.01)", border: "1px solid rgba(255,255,255,0.05)" }}>
                        <h3 className="text-[11px] font-bold mb-3 uppercase tracking-wider" style={{ color: "#d4a843cc" }}>{stock.name}</h3>
                        <div className="overflow-x-auto">
                          <table className="w-full text-[10px] border-collapse">
                            <thead>
                              <tr className="text-white/30 border-b border-white/10">
                                <th className="text-left py-2 px-2">Dim</th>
                                {stockHistory.map((_, i) => (
                                  <th key={i} className="text-right py-2 px-2 font-mono">t{i}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {Array.from({ length: stockHistory[0].length }).map((_, dimIdx) => (
                                <tr key={dimIdx} className="border-b border-white/5 hover:bg-white/5 transition-colors group">
                                  <td className="py-2 px-2 font-bold text-white/50 group-hover:text-[#d4a843]">D{dimIdx + 1}</td>
                                  {stockHistory.map((step, stepIdx) => (
                                    <td key={stepIdx} className="text-right py-2 px-2 font-mono text-white/60">
                                      {formatNumber(step[dimIdx])}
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
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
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
                        <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: stat.type === 'stock' ? '#d4a843' : stat.type === 'flow' ? '#10b981' : '#818cf8' }}>
                          {stat.name}
                        </span>
                        <span className="text-[12px] font-mono font-bold text-white/90">
                          {formatNumber(stat.final)}
                        </span>
                      </div>
                      
                      <div className="h-[120px] mb-4">
                        <LineChart
                          series={[{
                            name: stat.name,
                            values: chartSeries.find(s => s.name === stat.name)?.values || []
                          }]}
                          height={120}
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
                        <div className="mt-4 pt-4 border-t border-white/10 space-y-1 max-h-[150px] overflow-auto custom-scrollbar">
                           {chartSeries.find(s => s.name === stat.name)?.values.map((val, idx) => (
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