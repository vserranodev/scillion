"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DelBtn, EditBtn, EditStateModal, Navbar, AIChatWidget } from "@/lib/components";
import {
  getStates,
  deleteState,
  type StateRead,
} from "@/lib/api";
import { getAccessToken, clearAccessToken, logoutSession } from "@/lib/utils";

function formatCreatedAt(value?: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("es-ES", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parsed);
}

export default function DashboardPage() {
  const router = useRouter();
  const [states, setStates] = useState<StateRead[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const [creatingState, setCreatingState] = useState(false);
  const [editingState, setEditingState] = useState<StateRead | null>(null);
  const [agentContext, setAgentContext] = useState<{ stateId: number; sessionId: string } | null>(null);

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleLogout() {
    setIsLoggingOut(true);
    await logoutSession();
    router.push("/");
  }

  async function handleDeleteState(stateId: number) {
    if (!confirm("Delete this state?")) return;
    const result = await deleteState({ path: { state_id: stateId } });
    if (result.error) {
      setError("Failed to delete state.");
    } else {
      await loadStates();
    }
  }

  return (
    <main className="min-h-screen" style={{ background: "var(--bg-base)" }}>
      <Navbar
        rightSlot={(
          <>
          </>
        )}
      />

      <div className="mx-auto max-w-6xl px-6 pt-10 pb-16">
        {/* ── Header ── */}
        <div className="flex items-end justify-between mb-8">
          <div>
            <h1
              className="text-[28px] font-semibold tracking-[-0.03em]"
              style={{ color: "white" }}
            >
              Dashboard
            </h1>
            <p className="mt-0.5 text-[13px]" style={{ color: "white", opacity: 0.75 }}>
              {states.length} model{states.length !== 1 ? "s" : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCreatingState(true)}
            className="rounded-full px-4 py-1.5 text-[13px] font-semibold transition-all duration-200"
            style={{ background: "var(--accent)", color: "var(--bg-base)", border: "1px solid var(--accent)" }}
          >
            + New state
          </button>
        </div>

        {/* ── Error ── */}
        {error && (
          <div
            className="mb-6 flex items-center justify-between rounded-xl px-4 py-3"
            style={{
              background: "rgba(248, 113, 113, 0.08)",
              border: "1px solid rgba(248, 113, 113, 0.15)",
            }}
          >
            <p className="text-[13px]" style={{ color: "var(--error)" }}>{error}</p>
            <button
              onClick={() => setError(null)}
              className="text-[12px] font-medium underline transition-colors"
              style={{ color: "var(--error)", opacity: 0.8 }}
            >
              dismiss
            </button>
          </div>
        )}

        {/* ── Table ── */}
        <div
          className="rounded-2xl overflow-hidden"
          style={{
            background: "var(--bg-raised)",
            border: "1px solid var(--border-default)",
          }}
        >
          {isLoading ? (
            <div className="flex items-center justify-center py-16">
              <p className="text-[13px]" style={{ color: "white", opacity: 0.7 }}>Loading…</p>
            </div>
          ) : states.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16">
              <div
                className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl text-base"
                style={{ background: "var(--accent-subtle)", color: "var(--accent)" }}
              >
                ◈
              </div>
              <p className="text-[14px] font-medium" style={{ color: "white" }}>No states yet</p>
              <p className="mt-0.5 text-[12px]" style={{ color: "white", opacity: 0.7 }}>
                Create your first model to get started.
              </p>
            </div>
          ) : (
            <table className="min-w-full">
              <thead>
                <tr style={{ borderBottom: "1px solid var(--border-default)" }}>
                  {["Name", "Description", "Created", ""].map((h, i) => (
                    <th
                      key={i}
                      className={`px-5 py-3 text-left text-[10px] font-semibold uppercase tracking-[0.1em] ${i === 3 ? "w-16" : ""}`}
                      style={{ color: "white", opacity: 0.7 }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {states.map((state, idx) => (
                  <tr
                    key={state.id}
                    className="cursor-pointer transition-colors duration-150"
                    style={{
                      borderBottom: idx < states.length - 1 ? "1px solid var(--border-subtle)" : "none",
                    }}
                    onClick={() => router.push(`/dashboard/${state.id}`)}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                  >
                    <td className="px-5 py-4">
                      <span className="text-[14px] font-medium" style={{ color: "white" }}>
                        {state.name}
                      </span>
                    </td>
                    <td className="px-5 py-4">
                      <span className="text-[13px]" style={{ color: "white", opacity: 0.8 }}>
                        {state.description || "—"}
                      </span>
                    </td>
                    <td className="px-5 py-4">
                      <span className="text-[12px] font-mono tabular-nums whitespace-nowrap" style={{ color: "white", opacity: 0.75 }}>
                        {formatCreatedAt(state.created_at)}
                      </span>
                    </td>
                    <td className="px-5 py-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <EditBtn onClick={() => setEditingState(state)} />
                        <DelBtn
                          onClick={() => {
                            handleDeleteState(state.id);
                          }}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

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
      </div>
      {agentContext && (
        <AIChatWidget stateId={agentContext.stateId} sessionId={agentContext.sessionId} />
      )}
    </main>
  );
}
