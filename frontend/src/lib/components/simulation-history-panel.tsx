"use client";

import { useEffect, useState } from "react";
import type { SimulationRead, SimulationSummary } from "@/lib/api";
import { getSimulations, getSimulation, deleteSimulation } from "@/lib/api";
import { ConfirmModal } from "@/lib/components/ui";

type SimulationHistoryPanelProps = {
  stateId: number;
  onSelectSimulation: (sim: SimulationRead) => void;
};

function fmtDate(sim: SimulationSummary): string {
  if (!sim.created_at) return "—";
  const d = new Date(sim.created_at);
  return (
    d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) +
    " · " +
    d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })
  );
}

export function SimulationHistoryPanel({ stateId, onSelectSimulation }: SimulationHistoryPanelProps) {
  const [simulations, setSimulations] = useState<SimulationSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingId, setLoadingId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  useEffect(() => {
    loadSimulations();
  }, [stateId]);

  async function loadSimulations() {
    setLoading(true);
    try {
      const res = await getSimulations({ query: { state_id: stateId } });
      if (res.data) {
        setSimulations(
          res.data.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())
        );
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

  async function handleDelete(id: number) {
    setConfirmDeleteId(null);
    setDeletingId(id);
    const res = await deleteSimulation({ path: { simulation_id: id } });
    if (!res.error) {
      setSimulations((prev) => prev.filter((s) => s.id !== id));
    }
    setDeletingId(null);
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-5 text-[12px]" style={{ color: "rgba(var(--fg-rgb),0.3)" }}>
        <svg className="animate-spin h-4 w-4 flex-shrink-0" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
        </svg>
        Loading…
      </div>
    );
  }

  if (!simulations.length) {
    return (
      <div className="rounded-lg p-4" style={{ background: "rgba(var(--fg-rgb),0.02)", border: "1px solid rgba(var(--fg-rgb),0.05)" }}>
        <p className="text-[12px]" style={{ color: "rgba(var(--fg-rgb),0.4)" }}>
          No simulation results yet. Run a simulation to see history.
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-2 max-h-64 overflow-y-auto">
        {simulations.map((sim) => {
          const isLoading = loadingId === sim.id;
          const isDeleting = deletingId === sim.id;
          const statusColor =
            sim.status === "completed"
              ? "rgba(74,222,128,0.7)"
              : sim.status === "failed"
              ? "rgba(255,100,100,0.7)"
              : "rgba(var(--accent-rgb),0.7)";

          return (
            <div
              key={sim.id}
              className="flex items-center gap-2 rounded-lg px-3 py-2.5 transition-all duration-150"
              style={{
                background: "rgba(var(--fg-rgb),0.03)",
                border: "1px solid rgba(var(--fg-rgb),0.06)",
                opacity: isDeleting ? 0.4 : 1,
              }}
            >
              {/* Clickable info area */}
              <button
                onClick={() => handleSelect(sim)}
                disabled={isLoading || isDeleting}
                className="flex-1 text-left min-w-0"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                    <span className="text-[11px] font-medium truncate" style={{ color: "rgba(var(--fg-rgb),0.85)" }}>
                      {fmtDate(sim)}
                    </span>
                    <span className="text-[10px] font-mono" style={{ color: "rgba(var(--fg-rgb),0.28)" }}>
                      {sim.steps} steps · Δt {sim.dt}
                    </span>
                  </div>
                  <div className="flex-shrink-0">
                    {isLoading ? (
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

              {/* Delete button */}
              <button
                type="button"
                disabled={isDeleting || isLoading}
                onClick={() => setConfirmDeleteId(sim.id)}
                className="flex-shrink-0 h-6 w-6 flex items-center justify-center rounded text-white/25 hover:text-red-400 hover:bg-red-500/[0.08] transition-all disabled:opacity-40"
                title="Delete simulation"
              >
                {isDeleting ? (
                  <svg className="animate-spin h-3 w-3" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                ) : (
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                  </svg>
                )}
              </button>
            </div>
          );
        })}
      </div>

      <ConfirmModal
        open={confirmDeleteId !== null}
        title="Delete this simulation?"
        description="This run will be permanently removed and can no longer be used for training."
        confirmLabel="Delete"
        onConfirm={() => { if (confirmDeleteId !== null) handleDelete(confirmDeleteId); }}
        onCancel={() => setConfirmDeleteId(null)}
      />
    </>
  );
}
