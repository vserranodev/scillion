"use client";

import { useState } from "react";
import { getSimulations, trainPredictiveModel, deleteSimulation, type SimulationSummary, type PlaygroundModelRead } from "@/lib/api";
import { ConfirmModal } from "@/lib/components/ui";
import { useOnboarding } from "@/lib/components/onboarding";

interface TrainModelButtonProps {
  stateId: number;
  onTrained: (models: PlaygroundModelRead[]) => void;
}

function fmtDate(sim: SimulationSummary): string {
  if (!sim.created_at) return "—";
  const d = new Date(sim.created_at);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    + " · "
    + d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
}

export function TrainModelCard({ stateId, onTrained }: TrainModelButtonProps) {
  const onboarding = useOnboarding();
  const [open, setOpen]               = useState(false);
  const [sims, setSims]               = useState<SimulationSummary[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [name, setName]               = useState("");
  const [busy, setBusy]               = useState(false);
  const [loadingBusy, setLoadingBusy] = useState(false);
  const [deletingId, setDeletingId]       = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [error, setError]             = useState<string | null>(null);

  function openModal() {
    setError(null);
    setOpen(true);
    setLoadingBusy(true);
    getSimulations({ query: { state_id: stateId } }).then((res) => {
      if (res.data && Array.isArray(res.data)) {
        const completed = res.data.filter((s) => s.status === "completed");
        setSims(completed);
        if (onboarding?.active) {
          // Pre-select the last two runs and signal the onboarding to advance
          const lastTwo = new Set(completed.slice(-2).map((s) => s.id));
          setSelectedIds(lastTwo);
          window.dispatchEvent(new CustomEvent("ob:train-modal-opened"));
        } else {
          setSelectedIds(new Set());
        }
      }
      setLoadingBusy(false);
    });
  }

  function closeModal() {
    if (busy) return;
    setOpen(false);
    setName("");
    setError(null);
  }

  function toggle(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelectedIds((prev) =>
      prev.size === sims.length ? new Set() : new Set(sims.map((s) => s.id))
    );
  }

  async function handleDelete(id: number) {
    setConfirmDeleteId(null);
    setDeletingId(id);
    const res = await deleteSimulation({ path: { simulation_id: id } });
    if (!res.error) {
      setSims((prev) => prev.filter((s) => s.id !== id));
      setSelectedIds((prev) => { const next = new Set(prev); next.delete(id); return next; });
    }
    setDeletingId(null);
  }

  async function handleTrain() {
    if (!name.trim()) { setError("Give the model a name"); return; }
    if (selectedIds.size === 0) { setError("Select at least one simulation"); return; }
    setBusy(true);
    setError(null);

    const res = await trainPredictiveModel({
      body: {
        state_id: stateId,
        name: name.trim(),
        simulation_ids: Array.from(selectedIds),
      },
    });

    if (res.error) {
      const detail = (res.error as any)?.detail;
      setError(
        typeof detail === "string"
          ? detail
          : Array.isArray(detail)
          ? detail.map((e: any) => e.msg).join(", ")
          : "Training failed"
      );
      setBusy(false);
    } else {
      setBusy(false);
      setOpen(false);
      setName("");
      window.dispatchEvent(new CustomEvent("ob:train-done"));
      onTrained(Array.isArray(res.data) ? res.data : []);
    }
  }

  return (
    <>
      {/* Trigger button */}
      <button
        type="button"
        data-onboarding="ob-train-btn"
        onClick={openModal}
        className="flex items-center gap-2 px-4 h-9 rounded-xl text-[12px] font-medium transition-all hover:brightness-110"
        style={{
          background: "rgba(45,212,191,0.12)",
          border: "1px solid rgba(45,212,191,0.25)",
          color: "rgba(45,212,191,0.9)",
        }}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 2L2 7l10 5 10-5-10-5z" />
          <path d="M2 17l10 5 10-5" />
          <path d="M2 12l10 5 10-5" />
        </svg>
        <span>Train a predictive model</span>
      </button>

      {/* Modal */}
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.72)", backdropFilter: "blur(6px)" }}
          onClick={closeModal}
        >
          <div
            className="relative w-full max-w-md rounded-2xl flex flex-col gap-5 p-6 overflow-hidden"
            style={{
              background: "linear-gradient(145deg, rgba(10,18,30,0.99) 0%, rgba(8,20,24,0.99) 100%)",
              border: "1px solid rgba(45,212,191,0.18)",
              boxShadow: "0 24px 64px rgba(0,0,0,0.7), 0 0 40px rgba(45,212,191,0.06) inset",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Top accent line */}
            <div
              className="absolute top-0 left-0 right-0 h-px"
              style={{ background: "linear-gradient(90deg, transparent, rgba(45,212,191,0.5), rgba(99,102,241,0.4), transparent)" }}
            />

            {/* Header */}
            <div className="flex items-center justify-between">
              <div className="flex flex-col gap-0.5">
                <h2 className="text-[15px] font-semibold" style={{ color: "rgba(220,255,250,0.92)" }}>
                  Train Serrana
                </h2>
                <div className="flex items-center gap-1.5">
                  <p className="text-[11px]" style={{ color: "rgba(45,212,191,0.5)" }}>
                    Select simulation runs as training data
                  </p>
                  <div className="relative group">
                    <button
                      type="button"
                      className="flex items-center justify-center w-4 h-4 rounded-full text-[9px] font-bold leading-none transition-colors"
                      style={{ background: "rgba(45,212,191,0.1)", color: "rgba(45,212,191,0.5)", border: "1px solid rgba(45,212,191,0.2)" }}
                    >
                      ?
                    </button>
                    <div
                      className="pointer-events-none absolute left-1/2 -translate-x-1/2 top-full mt-2 z-50 w-64 rounded-xl p-3.5 flex flex-col gap-2 opacity-0 group-hover:opacity-100 transition-opacity duration-150"
                      style={{
                        background: "rgba(6,14,22,0.98)",
                        border: "1px solid rgba(45,212,191,0.2)",
                        boxShadow: "0 8px 32px rgba(0,0,0,0.6)",
                      }}
                    >
                      <p className="text-[11px] font-semibold" style={{ color: "rgba(45,212,191,0.9)" }}>
                        How training works
                      </p>
                      <p className="text-[10.5px] leading-relaxed" style={{ color: "rgba(255,255,255,0.55)" }}>
                        Serrana fits a transition model from your simulation history using linear algebra — not gradient descent. There are no epochs, no learning rate, no training time to speak of.
                      </p>
                      <p className="text-[10.5px] leading-relaxed" style={{ color: "rgba(255,255,255,0.55)" }}>
                        Each simulation run you select adds more coverage of how your system behaves under different conditions. Training on more simulation runs = more variety of data points covered, better generalization.
                      </p>
                      <p className="text-[10px]" style={{ color: "rgba(45,212,191,0.4)" }}>
                        Typical training time: &lt;1 second
                      </p>
                    </div>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="w-7 h-7 flex items-center justify-center rounded-full transition-all text-lg leading-none"
                style={{ color: "rgba(255,255,255,0.3)", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.07)" }}
              >
                ×
              </button>
            </div>

            {/* Model name */}
            <div className="flex flex-col gap-2">
              <label className="text-[10px] font-bold uppercase tracking-widest" style={{ color: "rgba(45,212,191,0.55)" }}>
                Model name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Baseline Q1"
                autoFocus
                className="h-10 w-full rounded-lg px-3 text-sm outline-none transition-colors placeholder-white/20"
                style={{
                  background: "rgba(45,212,191,0.05)",
                  border: "1px solid rgba(45,212,191,0.15)",
                  color: "rgba(220,255,250,0.9)",
                }}
                onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(45,212,191,0.45)")}
                onBlur={(e) => (e.currentTarget.style.borderColor = "rgba(45,212,191,0.15)")}
              />
            </div>

            {/* Simulation selector */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <label className="text-[10px] font-bold uppercase tracking-widest" style={{ color: "rgba(45,212,191,0.55)" }}>
                  Training simulations
                </label>
                {sims.length > 1 && (
                  <button
                    type="button"
                    onClick={toggleAll}
                    className="text-[10px] transition-colors"
                    style={{ color: "rgba(45,212,191,0.5)" }}
                    onMouseEnter={(e) => (e.currentTarget.style.color = "rgba(45,212,191,0.9)")}
                    onMouseLeave={(e) => (e.currentTarget.style.color = "rgba(45,212,191,0.5)")}
                  >
                    {selectedIds.size === sims.length ? "Deselect all" : "Select all"}
                  </button>
                )}
              </div>

              {loadingBusy ? (
                <div className="flex items-center gap-2 py-5 text-[12px]" style={{ color: "rgba(45,212,191,0.4)" }}>
                  <svg className="animate-spin h-4 w-4 flex-shrink-0" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                  Loading simulations…
                </div>
              ) : sims.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-6 text-center">
                  <p className="text-[12px] max-w-[220px]" style={{ color: "rgba(255,255,255,0.25)" }}>
                    No completed simulations yet. Run the simulation engine first.
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5 max-h-[220px] overflow-y-auto pr-1">
                  {sims.map((sim) => {
                    const checked    = selectedIds.has(sim.id);
                    const isDeleting = deletingId === sim.id;
                    return (
                      <div
                        key={sim.id}
                        className="flex items-center gap-2 px-3 py-2.5 rounded-lg transition-all"
                        style={{
                          background: checked ? "rgba(45,212,191,0.07)" : "rgba(255,255,255,0.025)",
                          border: `1px solid ${checked ? "rgba(45,212,191,0.25)" : "rgba(255,255,255,0.06)"}`,
                          opacity: isDeleting ? 0.4 : 1,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggle(sim.id)}
                          className="mt-0.5 accent-teal-400 flex-shrink-0 cursor-pointer"
                        />
                        <div
                          className="flex flex-col gap-0.5 min-w-0 flex-1 cursor-pointer"
                          onClick={() => toggle(sim.id)}
                        >
                          <span className="text-[12px]" style={{ color: checked ? "rgba(220,255,250,0.8)" : "rgba(255,255,255,0.55)" }}>
                            {fmtDate(sim)}
                          </span>
                          <span className="text-[10px] font-mono" style={{ color: "rgba(255,255,255,0.28)" }}>
                            {sim.steps} steps · Δt {sim.dt}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(sim.id); }}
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
              )}

              {sims.length > 0 && (
                <p className="text-[10px]" style={{ color: "rgba(255,255,255,0.2)" }}>
                  {selectedIds.size} / {sims.length} simulation{sims.length !== 1 ? "s" : ""} selected
                </p>
              )}
            </div>

            {error && (
              <p className="text-[11px] -mt-1" style={{ color: "rgba(248,113,113,0.85)" }}>
                {error}
              </p>
            )}

            {/* Footer */}
            <div className="flex items-center justify-end gap-3 pt-1" style={{ borderTop: "1px solid rgba(45,212,191,0.08)" }}>
              <button
                type="button"
                onClick={closeModal}
                className="px-4 py-2 rounded-lg text-[12px] transition-colors"
                style={{ color: "rgba(255,255,255,0.35)" }}
                onMouseEnter={(e) => (e.currentTarget.style.color = "rgba(255,255,255,0.6)")}
                onMouseLeave={(e) => (e.currentTarget.style.color = "rgba(255,255,255,0.35)")}
              >
                Cancel
              </button>
              <button
                type="button"
                data-onboarding="ob-train-submit"
                onClick={handleTrain}
                disabled={busy || sims.length === 0}
                className="flex items-center gap-2 px-5 py-2 rounded-lg text-[12px] font-semibold transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                style={{
                  background: "linear-gradient(135deg, rgba(45,212,191,0.9), rgba(20,184,166,0.85))",
                  color: "rgb(5,46,42)",
                  boxShadow: busy ? "none" : "0 0 24px rgba(45,212,191,0.3), 0 2px 8px rgba(0,0,0,0.3)",
                }}
              >
                {busy ? (
                  <>
                    <svg className="animate-spin h-3.5 w-3.5" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                    Training…
                  </>
                ) : (
                  "Train model"
                )}
              </button>
            </div>
          </div>
        </div>
      )}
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
