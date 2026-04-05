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

export function SimulationResultsModal({ simulation, onClose, stocks = [], parameters = [], flows = [] }: SimulationResultsModalProps) {
  const [chartSeries, setChartSeries] = useState<Series[]>([]);
  const [stats, setStats] = useState<Array<{ name: string; initial: number; final: number; change: number; changePercent: string; minValue: number; maxValue: number; type: 'stock' | 'parameter' | 'flow' }>>([]);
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
      const results = simulation.results as Record<string, any>;
      console.log("DEBUG: target_value type:", typeof results.target_value, "value:", results.target_value, "isArray:", Array.isArray(results.target_value));
      const history = results.history as Record<string, (number | number[])[]> | undefined;

      if (history) {
        // Detect if vectorized: check if any value is an array
        const isVectorized = Object.values(history).some(vals => Array.isArray(vals[0]));

        if (isVectorized) {
          // Vectorized case: extract component count
          const firstVectorEntry = Object.values(history).find(vals => Array.isArray(vals[0])) as number[][] | undefined;
          const numComponents = firstVectorEntry ? (firstVectorEntry[0] as number[]).length : 1;
          setTotalComponents(numComponents);

          // Build series for current component only
          const series: Series[] = [];
          for (const [name, vals] of Object.entries(history)) {
            const componentVals = (vals as number[][]).map(v => v[currentComponent]);
            series.push({ name, values: componentVals });
          }
          setChartSeries(series);

          // Build stats for current component
          const statsData: Array<{ name: string; initial: number; final: number; change: number; changePercent: string; minValue: number; maxValue: number; type: 'stock' | 'parameter' | 'flow' }> = [];
          for (const [name, vals] of Object.entries(history)) {
            const componentVals = (vals as number[][]).map(v => v[currentComponent]);
            const initialValue = componentVals[0] ?? 0;
            const finalValue = componentVals[componentVals.length - 1] ?? 0;
            const change = finalValue - initialValue;
            const changePercent = initialValue !== 0 ? ((change / initialValue) * 100).toFixed(1) : "N/A";
            const minValue = Math.min(...componentVals);
            const maxValue = Math.max(...componentVals);

            let type: 'stock' | 'parameter' | 'flow' = 'stock';
            if (flows.some(f => f.name === name)) type = 'flow';
            else if (parameters.some(p => p.name === name)) type = 'parameter';

            statsData.push({ name, initial: initialValue, final: finalValue, change, changePercent, minValue, maxValue, type });
          }

          const typeOrder = { stock: 0, flow: 1, parameter: 2 };
          statsData.sort((a, b) => typeOrder[a.type] - typeOrder[b.type]);
          setStats(statsData);
        } else {
          // Scalar case: original logic
          const stockNames = Object.keys(history).sort();
          const series: Series[] = stockNames.map((name) => ({
            name,
            values: history[name] as number[] || [],
          }));
          setChartSeries(series);

          const statsData = stockNames.map((name) => {
            const values = history[name] as number[] || [];
            const initialValue = values[0] ?? 0;
            const finalValue = values[values.length - 1] ?? 0;
            const change = finalValue - initialValue;
            const changePercent = initialValue !== 0 ? ((change / initialValue) * 100).toFixed(1) : "N/A";
            const minValue = Math.min(...values);
            const maxValue = Math.max(...values);

            let type: 'stock' | 'parameter' | 'flow' = 'stock';
            if (flows.some(f => f.name === name)) type = 'flow';
            else if (parameters.some(p => p.name === name)) type = 'parameter';

            return { name, initial: initialValue, final: finalValue, change, changePercent, minValue, maxValue, type };
          });

          const typeOrder = { stock: 0, flow: 1, parameter: 2 };
          statsData.sort((a, b) => typeOrder[a.type] - typeOrder[b.type]);
          setStats(statsData);
        }
      }
    }
  }, [simulation.id, currentComponent]);

  const createdDate = simulation.created_at
    ? new Date(simulation.created_at).toLocaleString('en-US', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : "Unknown";
  const duration =
    simulation.finished_at && simulation.created_at
      ? `${((new Date(simulation.finished_at).getTime() - new Date(simulation.created_at).getTime()) / 1000).toFixed(1)}s`
      : "N/A";

  const colors = ["#34d399", "#818cf8", "#d4a843", "#f87171", "#38bdf8", "#a78bfa"];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center dv-overlay-in p-4" onClick={onClose}>
      <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }} />
      <div
        className="relative w-full max-w-4xl max-h-[90vh] rounded-2xl overflow-auto dv-scale-in flex flex-col"
        style={{ background: "var(--bg-raised)", border: "1px solid var(--border-subtle)" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex-shrink-0 sticky top-0 border-b border-white/10 p-4 flex items-center justify-between" style={{ background: "rgba(0,0,0,0.2)" }}>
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
                    style={{ color: currentComponent === 0 ? "rgba(255,255,255,0.3)" : "#d4a843", opacity: currentComponent === 0 ? 0.3 : 1, cursor: currentComponent === 0 ? "not-allowed" : "pointer" }}
                  >
                    ←
                  </button>
                  <span className="text-[12px] font-mono font-semibold" style={{ color: "#d4a843" }}>
                    Dimension {currentComponent + 1} / {totalComponents}
                  </span>
                  <button
                    onClick={() => setCurrentComponent(Math.min(totalComponents - 1, currentComponent + 1))}
                    disabled={currentComponent === totalComponents - 1}
                    className="px-2 py-1 text-[11px] font-semibold rounded transition-opacity"
                    style={{ color: currentComponent === totalComponents - 1 ? "rgba(255,255,255,0.3)" : "#d4a843", opacity: currentComponent === totalComponents - 1 ? 0.3 : 1, cursor: currentComponent === totalComponents - 1 ? "not-allowed" : "pointer" }}
                  >
                    →
                  </button>
                </div>
              )}
            </div>
            <p className="text-[10px] mt-1" style={{ color: "rgba(255,255,255,0.6)" }}>
              {createdDate}
            </p>
            <p className="text-[10px] mt-2 space-y-1" style={{ color: "rgba(255,255,255,0.5)" }}>
              <span className="inline-block mr-4">Total Steps: <span className="font-mono font-semibold" style={{ color: "rgba(255,255,255,0.8)" }}>{simulation.steps}</span></span>
              <span className="inline-block mr-4">Time Step (Δt): <span className="font-mono font-semibold" style={{ color: "rgba(255,255,255,0.8)" }}>{simulation.dt}</span></span>
              <span className="inline-block">Duration: <span className="font-mono font-semibold" style={{ color: "rgba(255,255,255,0.8)" }}>{duration}</span></span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[18px] leading-none transition-opacity duration-150"
            style={{ color: "white", opacity: 0.4 }}
            onMouseEnter={(e) => (e.currentTarget.style.opacity = "1")}
            onMouseLeave={(e) => (e.currentTarget.style.opacity = "0.4")}
          >
            ×
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-auto p-4 space-y-6">
          {chartSeries.length > 0 ? (
            <>
              {/* Line Chart */}
              <div className="rounded-lg p-4" style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.08)" }}>
                <div style={{ height: "320px" }}>
                  <LineChart series={chartSeries} />
                </div>
                {simulation.results && typeof simulation.results === "object" && (
                  <p className="text-[12px] mt-4" style={{ color: "rgba(255,255,255,0.7)" }}>
                    Final value: <span className="font-mono font-semibold" style={{ color: "#d4a843" }}>
                      {formatNumber(
                        Array.isArray((simulation.results as Record<string, any>).target_value)
                          ? (simulation.results as Record<string, any>).target_value[currentComponent] ?? 0
                          : (simulation.results as Record<string, any>).target_value ?? 0
                      )}
                    </span> resources of {(simulation.results as Record<string, any>).target_stock_name}
                  </p>
                )}
              </div>

              {/* Summary Stats Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {stats.map((stat, idx) => (
                  <div
                    key={stat.name}
                    className="rounded-lg p-4"
                    style={{
                      background: `${
                        stat.type === 'stock' ? '#d4a84315' :
                        stat.type === 'flow' ? '#10b98115' :
                        '#818cf815'
                      }`,
                      border: `1px solid ${
                        stat.type === 'stock' ? '#d4a84330' :
                        stat.type === 'flow' ? '#10b98130' :
                        '#818cf830'
                      }`,
                    }}
                  >
                    <p className="text-[12px] font-bold mb-3" style={{
                      color:
                        stat.type === 'stock' ? '#d4a843' :
                        stat.type === 'flow' ? '#10b981' :
                        '#818cf8'
                    }}>
                      {stat.name}
                    </p>
                    <div className="space-y-2">
                      <div className="flex justify-between items-center">
                        <span className="text-[10px] font-medium" style={{ color: "rgba(255,255,255,0.5)" }}>
                          Starting value
                        </span>
                        <span className="text-[10px] font-mono" style={{ color: "rgba(255,255,255,0.8)" }}>
                          {formatNumber(stat.initial)}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-[10px] font-medium" style={{ color: "rgba(255,255,255,0.5)" }}>
                          Final value
                        </span>
                        <span className="text-[10px] font-mono" style={{ color: "rgba(255,255,255,0.8)" }}>
                          {formatNumber(stat.final)}
                        </span>
                      </div>

                      {/* Mini trajectory graph */}
                      <div className="mt-3 pt-3 border-t border-white/10">
                        <div className="flex items-center gap-2 mb-3">
                          <span
                            className="text-[8px] font-bold px-1.5 py-0.5 rounded"
                            style={{
                              background:
                                stat.type === 'stock' ? 'rgba(212, 168, 67, 0.15)' :
                                stat.type === 'flow' ? 'rgba(16, 185, 129, 0.15)' :
                                'rgba(129, 140, 248, 0.15)',
                              color:
                                stat.type === 'stock' ? '#d4a843' :
                                stat.type === 'flow' ? '#10b981' :
                                '#818cf8',
                            }}
                          >
                            {stat.type === 'stock' ? 'Stock' : stat.type === 'flow' ? 'Flow' : 'Parameter'}
                          </span>
                        </div>
                        <div style={{ height: "160px" }}>
                          <LineChart
                            series={[{
                              name: stat.name,
                              values: chartSeries.find(s => s.name === stat.name)?.values || []
                            }]}
                            height={160}
                            yMin={stat.minValue}
                            yMax={stat.maxValue}
                            color={
                              stat.type === 'stock' ? '#d4a843' :
                              stat.type === 'flow' ? '#10b981' :
                              '#818cf8'
                            }
                          />
                        </div>
                      </div>

                      <div className="flex justify-between items-center pt-2 border-t border-white/10">
                        <span className="text-[10px] font-medium" style={{ color: "rgba(255,255,255,0.5)" }}>
                          Total change
                        </span>
                        <div className="flex flex-col items-end">
                          <span
                            className="text-[10px] font-mono font-bold"
                            style={{
                              color: stat.change >= 0 ? "rgba(74,222,128,0.9)" : "rgba(255,100,100,0.9)",
                            }}
                          >
                            {stat.change >= 0 ? "+" : ""}{formatNumber(stat.change)}
                          </span>
                          <span
                            className="text-[9px] font-mono font-semibold mt-0.5"
                            style={{
                              color: stat.change >= 0 ? "rgba(74,222,128,0.7)" : "rgba(255,100,100,0.7)",
                            }}
                          >
                            ({stat.change >= 0 ? "+" : ""}{stat.changePercent}%)
                          </span>
                        </div>
                      </div>

                      {/* Toggle button for step-by-step details */}
                      <button
                        onClick={() => toggleExpandedCard(stat.name)}
                        className="w-full mt-3 px-2 py-2 rounded-md text-[10px] text-white/70 transition-all border"
                        style={{
                          background: expandedCards[stat.name] ? "rgba(212,168,67,0.1)" : "rgba(255,255,255,0.04)",
                          borderColor: expandedCards[stat.name] ? "rgba(212,168,67,0.25)" : "rgba(255,255,255,0.1)"
                        }}
                      >
                        {expandedCards[stat.name] ? "▼ Hide table" : "▶ Show table"}
                      </button>

                      {/* Step-by-step breakdown table */}
                      {expandedCards[stat.name] && (
                        <div className="mt-3 pt-3 border-t border-white/10">
                          {/* Table header */}
                          <div className="grid grid-cols-4 gap-2 mb-2 px-2 pb-2 border-b border-white/10">
                            <span className="text-[9px] font-semibold text-white/40 uppercase">Step</span>
                            <span className="text-[9px] font-semibold text-white/40 uppercase text-right">Value</span>
                            <span className="text-[9px] font-semibold text-white/40 uppercase text-right">Change</span>
                            <span className="text-[9px] font-semibold text-white/40 uppercase text-right">% Δ</span>
                          </div>
                          {/* Table rows */}
                          <div className="space-y-1">
                            {chartSeries.find(s => s.name === stat.name)?.values.map((val, idx) => {
                              const prev = idx > 0 ? chartSeries.find(s => s.name === stat.name)!.values[idx - 1] : val;
                              const stepDelta = val - prev;
                              const stepPct = prev !== 0 ? ((stepDelta / Math.abs(prev)) * 100).toFixed(1) : "0.0";
                              return (
                                <div key={idx} className="grid grid-cols-4 gap-2 px-2 py-1 text-[9px] text-white/60 hover:bg-white/5 rounded">
                                  <span className="text-white/50">{idx}</span>
                                  <span className="font-mono text-right text-white/70">{formatNumber(val)}</span>
                                  <span
                                    className="font-mono text-right"
                                    style={{ color: stepDelta >= 0 ? "rgba(74,222,128,0.8)" : "rgba(255,100,100,0.8)" }}
                                  >
                                    {stepDelta >= 0 ? "+" : ""}{formatNumber(stepDelta)}
                                  </span>
                                  <span
                                    className="font-mono text-right"
                                    style={{ color: stepDelta >= 0 ? "rgba(74,222,128,0.7)" : "rgba(255,100,100,0.7)" }}
                                  >
                                    {stepDelta >= 0 ? "+" : ""}{stepPct}%
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="flex items-center justify-center py-12">
              <p className="text-[12px]" style={{ color: "rgba(255,255,255,0.4)" }}>
                No results data available
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
