"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DelBtn, EditBtn, EditStateModal, Navbar, Shell, AIChatWidget, ConfirmModal, PatternsModal } from "@/lib/components";
import {
  getStates,
  deleteState,
  type ChatRead,
  type StateRead,
} from "@/lib/api";
import { getAccessToken, clearAccessToken } from "@/lib/utils";

function formatCreatedAt(value?: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(parsed);
}

function StateCard({
  state,
  onEdit,
  onDelete,
  onClick,
}: {
  state: StateRead;
  onEdit: () => void;
  onDelete: () => void;
  onClick: () => void;
}) {
  return (
    <div
      className="group relative flex flex-col rounded-2xl p-5 cursor-pointer dv-fade-in"
      style={{
        background: "linear-gradient(180deg, rgba(255,255,255,0.022) 0%, rgba(255,255,255,0.008) 100%), var(--bg-raised)",
        border: "1px solid rgba(255,255,255,0.08)",
        boxShadow: "0 10px 30px rgba(0,0,0,0.22), inset 0 1px 0 rgba(255,255,255,0.02)",
        backdropFilter: "blur(12px)",
        transition: "transform 200ms ease, box-shadow 200ms ease, border-color 200ms ease",
      }}
      onClick={onClick}
      onMouseEnter={(e) => {
        e.currentTarget.style.transform = "translateY(-2px)";
        e.currentTarget.style.boxShadow = "0 16px 40px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.04)";
        e.currentTarget.style.borderColor = "rgba(255,255,255,0.18)";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.transform = "translateY(0)";
        e.currentTarget.style.boxShadow = "0 10px 30px rgba(0,0,0,0.22), inset 0 1px 0 rgba(255,255,255,0.02)";
        e.currentTarget.style.borderColor = "rgba(255,255,255,0.08)";
      }}
    >
      {/* Top row: icon + name + actions */}
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="flex-shrink-0 flex h-8 w-8 items-center justify-center rounded-lg"
            style={{
              background: "rgba(255,255,255,0.04)",
              color: "rgba(255,255,255,0.5)",
              border: "1px solid rgba(255,255,255,0.1)",
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3"/>
              <path d="M12 1v4M12 19v4M4.22 4.22l2.83 2.83M16.95 16.95l2.83 2.83M1 12h4M19 12h4M4.22 19.78l2.83-2.83M16.95 7.05l2.83-2.83"/>
            </svg>
          </div>
          <h3
            className="text-[15px] font-semibold truncate"
            style={{ color: "white", letterSpacing: "-0.01em" }}
          >
            {state.name}
          </h3>
        </div>

        {/* Action buttons — visible on hover */}
        <div
          className="flex items-center gap-1 flex-shrink-0 transition-opacity duration-150 opacity-0 group-hover:opacity-100"
          onClick={(e) => e.stopPropagation()}
        >
          <EditBtn onClick={onEdit} />
          <DelBtn onClick={onDelete} />
        </div>
      </div>

      {/* Description */}
      <p
        className="text-[13px] leading-relaxed line-clamp-2 flex-1"
        style={{ color: "rgba(255,255,255,0.52)" }}
      >
        {state.description || "No description"}
      </p>

      {/* Bottom row: date + arrow */}
      <div className="mt-4 flex items-center justify-between">
        <span
          className="text-[11px] font-mono tabular-nums"
          style={{ color: "rgba(255,255,255,0.38)" }}
        >
          {formatCreatedAt(state.created_at)}
        </span>
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="transition-transform duration-150 group-hover:translate-x-0.5"
          style={{ color: "rgba(255,255,255,0.28)" }}
        >
          <path d="M5 12h14M12 5l7 7-7 7" />
        </svg>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const [states, setStates] = useState<StateRead[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [creatingState, setCreatingState] = useState(false);
  const [editingState, setEditingState] = useState<StateRead | null>(null);
  const [deletingStateId, setDeletingStateId] = useState<number | null>(null);
  const [patternsOpen, setPatternsOpen] = useState(false);
  const [agentContext, setAgentContext] = useState<{ stateId: number; sessionId: string } | null>(null);
  const [selectedChat, setSelectedChat] = useState<ChatRead | null>(null);
  const chatIndicator = selectedChat ? (
    <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-white/5 border border-white/10 animate-in fade-in slide-in-from-right-2">
      <div className="w-1.5 h-1.5 rounded-full bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.4)]" />
      <span className="text-[10px] font-bold text-amber-200/80 uppercase tracking-widest">
        {selectedChat.name}
      </span>
    </div>
  ) : null;


  useEffect(() => {
    const stateId = localStorage.getItem("lastAgentStateId");
    const sessionId = localStorage.getItem("lastAgentSessionId");
    if (stateId && sessionId) setAgentContext({ stateId: Number(stateId), sessionId });
  }, []);

  async function loadStates() {
    if (!getAccessToken()) {
      clearAccessToken();
      router.replace("/");
      return;
    }
    const result = await getStates();
    if (result.response?.status === 401) {
      clearAccessToken();
      router.replace("/");
      return;
    }
    if (result.error) {
      setError("Unable to load states. Please check your session.");
      setStates([]);
    } else {
      setStates(result.data ?? []);
    }
    setIsLoading(false);
  }

  useEffect(() => {
    void loadStates();
    const onFocus = () => void loadStates();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleDeleteState(stateId: number) {
    const result = await deleteState({ path: { state_id: stateId } });
    setDeletingStateId(null);
    if (result.error) {
      setError("Failed to delete state.");
    } else {
      await loadStates();
    }
  }

  return (
    <main className="min-h-screen" style={{ background: "var(--bg-base)" }}>
      <Navbar />

      <div className="mx-auto max-w-6xl px-6 pt-10 pb-20">

        {/* ── Header ── */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-10">
          <div>
            <div className="flex items-center gap-2">
              <h1
                className="text-[26px] font-semibold"
                style={{ color: "white", letterSpacing: "-0.03em" }}
              >
                Models
              </h1>
              {/* Info tooltip */}
              <div className="relative group/info flex-shrink-0 mt-0.5">
                <div
                  className="flex items-center justify-center w-5 h-5 rounded-full cursor-default"
                  style={{
                    background: "rgba(255,255,255,0.06)",
                    border: "1px solid rgba(255,255,255,0.12)",
                    color: "rgba(255,255,255,0.4)",
                  }}
                >
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10"/>
                    <line x1="12" y1="16" x2="12" y2="12"/>
                    <line x1="12" y1="8" x2="12.01" y2="8"/>
                  </svg>
                </div>
                {/* Tooltip panel */}
                <div
                  className="absolute left-7 top-0 z-50 w-72 opacity-0 pointer-events-none group-hover/info:opacity-100 group-hover/info:pointer-events-auto"
                  style={{ transition: "opacity 180ms ease" }}
                >
                  <div
                    className="rounded-2xl p-4"
                    style={{
                      background: "linear-gradient(160deg, rgba(28,28,28,0.99) 0%, rgba(18,18,18,0.99) 100%)",
                      border: "1px solid rgba(255,255,255,0.1)",
                      boxShadow: "0 20px 50px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.04)",
                      backdropFilter: "blur(20px)",
                    }}
                  >
                    <p className="text-[13px] font-semibold mb-2" style={{ color: "rgba(255,255,255,0.9)", letterSpacing: "-0.01em" }}>
                      What is a model?
                    </p>
                    <p className="text-[12.5px] leading-relaxed" style={{ color: "rgba(255,255,255,0.55)" }}>
                      A model is a system-dynamics simulation built from three primitives:
                    </p>
                    <div className="mt-3 flex flex-col gap-2">
                      {[
                        { label: "Stocks", color: "rgba(99,179,237,0.9)", bg: "rgba(99,179,237,0.08)", border: "rgba(99,179,237,0.2)", desc: "Accumulated quantities that change over time (e.g. cash, inventory, customers)." },
                        { label: "Flows", color: "rgba(154,205,140,0.9)", bg: "rgba(154,205,140,0.08)", border: "rgba(154,205,140,0.2)", desc: "Rates that increase or decrease a stock each step." },
                        { label: "Parameters", color: "rgb(212,168,67)", bg: "rgba(212,168,67,0.08)", border: "rgba(212,168,67,0.22)", desc: "Named constants that drive flow equations. Every value in a formula must be a parameter." },
                      ].map(({ label, color, bg, border, desc }) => (
                        <div key={label} className="flex gap-2.5">
                          <span
                            className="mt-0.5 flex-shrink-0 text-[10.5px] font-semibold px-1.5 py-0.5 rounded-md"
                            style={{ color, background: bg, border: `1px solid ${border}` }}
                          >
                            {label}
                          </span>
                          <p className="text-[12px] leading-relaxed" style={{ color: "rgba(255,255,255,0.45)" }}>
                            {desc}
                          </p>
                        </div>
                      ))}
                    </div>
                    <div className="mt-3 pt-3" style={{ borderTop: "1px solid rgba(255,255,255,0.07)" }}>
                      <p className="text-[12px] leading-relaxed" style={{ color: "rgba(255,255,255,0.35)" }}>
                        Enable Monte Carlo mode to run probabilistic simulations across multiple realizations simultaneously.
                      </p>
                    </div>
                  </div>
                  {/* Arrow */}
                  <div
                    className="absolute top-3 -left-[5px]"
                    style={{
                      width: 10,
                      height: 10,
                      background: "rgba(28,28,28,0.99)",
                      border: "1px solid rgba(255,255,255,0.1)",
                      borderRight: "none",
                      borderTop: "none",
                      transform: "rotate(45deg)",
                    }}
                  />
                </div>
              </div>
            </div>
            {!isLoading && (
              <p className="mt-0.5 text-[13px]" style={{ color: "rgba(255,255,255,0.45)" }}>
                {states.length === 0
                  ? "No models yet"
                  : `${states.length} model${states.length !== 1 ? "s" : ""}`}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setPatternsOpen(true)}
              className="flex items-center gap-2 rounded-xl px-4 py-2 text-[13px] font-semibold transition-all duration-150"
              style={{
                background: "rgba(255,255,255,0.05)",
                color: "rgba(255,255,255,0.7)",
                border: "1px solid rgba(255,255,255,0.1)",
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(255,255,255,0.09)"; e.currentTarget.style.transform = "translateY(-1px)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = "rgba(255,255,255,0.05)"; e.currentTarget.style.transform = "translateY(0)"; }}
            >
              <span style={{ color: "rgb(212,168,67)" }}>◈</span>
              Models from data
            </button>
            <button
              type="button"
              onClick={() => setCreatingState(true)}
              className="flex items-center gap-2 rounded-xl px-4 py-2 text-[13px] font-semibold transition-all duration-150"
              style={{
                background: "var(--accent)",
                color: "var(--bg-base)",
                boxShadow: "0 6px 16px rgba(212, 168, 67, 0.22)",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.filter = "brightness(1.08)";
                e.currentTarget.style.transform = "translateY(-1px)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.filter = "none";
                e.currentTarget.style.transform = "translateY(0)";
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              New model
            </button>
          </div>
        </div>

        {/* ── Error ── */}
        {error && (
          <div
            className="mb-6 flex items-center justify-between rounded-xl px-4 py-3 dv-slide-up"
            style={{
              background: "rgba(248,113,113,0.07)",
              border: "1px solid rgba(248,113,113,0.18)",
            }}
          >
            <p className="text-[13px]" style={{ color: "var(--error)" }}>{error}</p>
            <button
              onClick={() => setError(null)}
              className="text-[11px] font-medium transition-opacity hover:opacity-100"
              style={{ color: "var(--error)", opacity: 0.7 }}
            >
              dismiss
            </button>
          </div>
        )}

        {/* ── Content ── */}
        {isLoading ? (
          <div className="flex items-center justify-center gap-2.5 py-24 dv-fade-in" style={{ color: "rgba(255,255,255,0.38)" }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" style={{ animation: "spin 0.75s linear infinite" }}>
              <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
              <path d="M12 2a10 10 0 1 0 10 10" />
            </svg>
            <span className="text-[13px]">Loading models…</span>
          </div>

        ) : states.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-24 dv-fade-in">
            <div
              className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl"
              style={{
                background: "rgba(255,255,255,0.04)",
                color: "rgba(255,255,255,0.35)",
                border: "1px solid rgba(255,255,255,0.1)",
              }}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="3"/>
                <path d="M12 1v4M12 19v4M4.22 4.22l2.83 2.83M16.95 16.95l2.83 2.83M1 12h4M19 12h4M4.22 19.78l2.83-2.83M16.95 7.05l2.83-2.83"/>
              </svg>
            </div>
            <p className="text-[15px] font-semibold" style={{ color: "white" }}>
              No models yet
            </p>
            <p className="mt-1.5 text-[13px]" style={{ color: "rgba(255,255,255,0.45)" }}>
              Create your first model to start simulating.
            </p>
            <button
              type="button"
              onClick={() => setCreatingState(true)}
              className="mt-6 flex items-center gap-2 rounded-xl px-4 py-2 text-[13px] font-semibold transition-all duration-150"
              style={{
                background: "var(--accent)",
                color: "var(--bg-base)",
                boxShadow: "0 6px 16px rgba(212, 168, 67, 0.22)",
              }}
              onMouseEnter={(e) => { e.currentTarget.style.filter = "brightness(1.08)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.filter = "none"; }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              New model
            </button>
          </div>

        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {states.map((state) => (
              <StateCard
                key={state.id}
                state={state}
                onClick={() => router.push(`/dashboard/${state.id}`)}
                onEdit={() => setEditingState(state)}
                onDelete={() => setDeletingStateId(state.id)}
              />
            ))}
          </div>
        )}
      </div>

      {/* ── Modals ── */}
      <ConfirmModal
        open={deletingStateId !== null}
        title="Delete this model?"
        description="All stocks, parameters, flows and simulations will be permanently removed."
        confirmLabel="Delete"
        onConfirm={() => deletingStateId !== null && handleDeleteState(deletingStateId)}
        onCancel={() => setDeletingStateId(null)}
      />
      {creatingState && (
        <EditStateModal
          mode="create"
          onClose={() => setCreatingState(false)}
          onSaved={() => { setCreatingState(false); void loadStates(); }}
        />
      )}
      {editingState && (
        <EditStateModal
          mode="edit"
          state={editingState}
          onClose={() => setEditingState(null)}
          onSaved={() => { setEditingState(null); void loadStates(); }}
        />
      )}

      <PatternsModal
        open={patternsOpen}
        onClose={() => setPatternsOpen(false)}
        onApplied={(newStateId) => {
          setPatternsOpen(false);
          router.refresh(); // Invalidate router cache so list is fresh on back-navigation
          router.push(`/dashboard/${newStateId}`);
        }}
      />

      {agentContext && (
        <AIChatWidget showChatManager stateId={agentContext.stateId} sessionId={agentContext.sessionId} />
      )}
    </main>
  );
}
