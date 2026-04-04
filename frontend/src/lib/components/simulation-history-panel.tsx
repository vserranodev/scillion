"use client";

import { useEffect, useState } from "react";
import type { SimulationRead } from "@/lib/api";
import { getSimulations } from "@/lib/api";

type SimulationHistoryPanelProps = {
  stateId: number;
  onSelectSimulation: (sim: SimulationRead) => void;
};

export function SimulationHistoryPanel({ stateId, onSelectSimulation }: SimulationHistoryPanelProps) {
  const [simulations, setSimulations] = useState<SimulationRead[]>([]);
  const [loading, setLoading] = useState(false);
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
          return timeB - timeA; // Most recent first
        }));
      }
    } catch (err) {
      console.error("Failed to load simulations:", err);
    } finally {
      setLoading(false);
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
              onClick={() => onSelectSimulation(sim)}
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
                  <span
                    className="text-[8px] uppercase tracking-widest font-bold px-2 py-1 rounded"
                    style={{
                      background: statusColor,
                      color: "var(--bg-base)",
                    }}
                  >
                    {sim.status}
                  </span>
                </div>
              </div>
            </button>
          </div>
        );
      })}
    </div>
  );
}
