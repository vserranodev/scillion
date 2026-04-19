"use client";

import { useEffect, useState } from "react";
import type { SimulationRead, SimulationSummary } from "@/lib/api";
import { getSimulations, getSimulation } from "@/lib/api";

type SimulationHistoryPanelProps = {
  stateId: number;
  onSelectSimulation: (sim: SimulationRead) => void;
};

export function SimulationHistoryPanel({ stateId, onSelectSimulation }: SimulationHistoryPanelProps) {
  const [simulations, setSimulations] = useState<SimulationSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingId, setLoadingId] = useState<number | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  useEffect(() => {
    loadSimulations();
  }, [stateId]);

  async function loadSimulations() {
    setLoading(true);
    try {
      const res = await getSimulations({ query: { state_id: stateId } });
      if (res.data) {
        setSimulations(res.data.sort((a, b) => {
          const timeA = new Date(a.created_at || 0).getTime();
          const timeB = new Date(b.created_at || 0).getTime();
          return timeB - timeA;
        }));
      }
    } catch (err) {
      console.error("Failed to load simulations:", err);
    } finally {
      setLoading(false);
    }
  }

  async function handleSelect(sim: SimulationSummary) {
    setLoadingId(sim.id);
    try {
      const res = await getSimulation({ path: { simulation_id: sim.id } });
      if (res.data) onSelectSimulation(res.data);
    } catch (err) {
      console.error("Failed to load simulation details:", err);
    } finally {
      setLoadingId(null);
    }
  }

  if (!simulations.length) {
    return (
      <div className="rounded-lg p-4" style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.05)" }}>
        <p className="text-[12px]" style={{ color: "rgba(255,255,255,0.4)" }}>
          No simulation results yet. Run a simulation to see history.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2 max-h-64 overflow-y-auto">
      {simulations.map((sim) => {
        const isExpanded = expandedId === sim.id;
        const createdDate = sim.created_at
          ? new Date(sim.created_at).toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' }) + ' ' + new Date(sim.created_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
          : "Unknown";
        const statusColor =
          sim.status === "completed"
            ? "rgba(74, 222, 128, 0.7)"
            : sim.status === "failed"
              ? "rgba(255, 100, 100, 0.7)"
              : "rgba(212, 168, 67, 0.7)";

        return (
          <div key={sim.id}>
            <button
              onClick={() => handleSelect(sim)}
              disabled={loadingId === sim.id}
              onMouseEnter={() => setExpandedId(sim.id)}
              onMouseLeave={() => setExpandedId(null)}
              className="w-full text-left rounded-lg p-3 transition-all duration-150"
              style={{
                background: isExpanded ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.03)",
                border: `1px solid ${isExpanded ? "rgba(255,255,255,0.15)" : "rgba(255,255,255,0.05)"}`,
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-medium" style={{ color: "rgba(255,255,255,0.85)" }}>
                  Simulation results — {createdDate}
                </p>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  {loadingId === sim.id ? (
                    <svg className="animate-spin h-3.5 w-3.5 text-white/40" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                  ) : (
                    <span
                      className="text-[8px] uppercase tracking-widest font-bold px-2 py-1 rounded"
                      style={{ background: statusColor, color: "var(--bg-base)" }}
                    >
                      {sim.status}
                    </span>
                  )}
                </div>
              </div>
            </button>
          </div>
        );
      })}
    </div>
  );
}
