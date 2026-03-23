"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  getStates,
  createState,
  deleteState,
  type StateRead,
} from "@/lib/api";
import { getAccessToken, logoutSession } from "@/lib/utils";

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

  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [showForm, setShowForm] = useState(false);

  async function loadStates() {
    const accessToken = getAccessToken();
    if (!accessToken) {
      router.replace("/auth");
      return;
    }
    const result = await getStates();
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
    router.push("/auth");
  }

  async function handleCreateState(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setIsCreating(true);
    setError(null);
    const result = await createState({
      body: {
        name: newName.trim(),
        description: newDescription.trim() || null,
      },
    });
    if (result.error) {
      setError("Failed to create state.");
    } else {
      setNewName("");
      setNewDescription("");
      setShowForm(false);
      await loadStates();
    }
    setIsCreating(false);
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
      {/* ── Nav ── */}
      <nav
        className="sticky top-0 z-50 backdrop-blur-xl"
        style={{
          background: "rgba(8, 11, 22, 0.85)",
          borderBottom: "1px solid var(--border-default)",
        }}
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 h-14">
          <Link href="/" className="flex items-center gap-0.5 text-[15px] font-semibold tracking-tight" style={{ color: "white" }}>
            <span style={{ color: "var(--accent)" }}>*</span>dotvector
          </Link>
          <div className="flex items-center gap-5">
            <Link
              href="/"
              className="text-[13px] font-medium transition-opacity duration-200"
              style={{ color: "white", opacity: 0.8 }}
              onMouseEnter={(e) => (e.currentTarget.style.opacity = "1")}
              onMouseLeave={(e) => (e.currentTarget.style.opacity = "0.8")}
            >
              Home
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              disabled={isLoggingOut}
              className="text-[13px] font-medium transition-opacity duration-200 disabled:opacity-40"
              style={{ color: "white", opacity: 0.8 }}
              onMouseEnter={(e) => { if (!isLoggingOut) e.currentTarget.style.opacity = "1"; }}
              onMouseLeave={(e) => (e.currentTarget.style.opacity = "0.8")}
            >
              {isLoggingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </div>
      </nav>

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
              {states.length} state{states.length !== 1 ? "s" : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowForm(!showForm)}
            className="rounded-full px-4 py-1.5 text-[13px] font-semibold transition-all duration-200"
            style={{
              background: showForm ? "var(--bg-surface)" : "var(--accent)",
              color: showForm ? "white" : "var(--bg-base)",
              border: showForm ? "1px solid var(--border-default)" : "1px solid var(--accent)",
            }}
          >
            {showForm ? "Cancel" : "+ New state"}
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

        {/* ── Create form ── */}
        {showForm && (
          <div
            className="mb-6 rounded-2xl p-6"
            style={{
              background: "var(--bg-raised)",
              border: "1px solid var(--border-default)",
            }}
          >
            <form onSubmit={handleCreateState} className="flex items-end gap-4">
              <div className="flex-1">
                <label className="mb-2 block text-[11px] font-semibold uppercase tracking-widest" style={{ color: "white", opacity: 0.7 }}>
                  Name
                </label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Population model"
                  className="w-full rounded-xl px-4 py-3 text-[14px] transition-all duration-200"
                  style={{
                    background: "var(--bg-surface)",
                    border: "1px solid var(--border-default)",
                    color: "white",
                  }}
                  onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(212, 168, 67, 0.4)")}
                  onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                  required
                />
              </div>
              <div className="flex-1">
                <label className="mb-2 block text-[11px] font-semibold uppercase tracking-widest" style={{ color: "white", opacity: 0.7 }}>
                  Description
                </label>
                <input
                  type="text"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-xl px-4 py-3 text-[14px] transition-all duration-200"
                  style={{
                    background: "var(--bg-surface)",
                    border: "1px solid var(--border-default)",
                    color: "white",
                  }}
                  onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(212, 168, 67, 0.4)")}
                  onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                />
              </div>
              <button
                type="submit"
                disabled={isCreating || !newName.trim()}
                className="rounded-xl px-5 py-3 text-[13px] font-semibold transition-all duration-200 disabled:opacity-40 whitespace-nowrap"
                style={{ background: "var(--accent)", color: "var(--bg-base)" }}
              >
                {isCreating ? "Creating…" : "Create state"}
              </button>
            </form>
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
                  {["", "Name", "Description", "Created", ""].map((h, i) => (
                    <th
                      key={i}
                      className={`px-5 py-3 text-left text-[10px] font-semibold uppercase tracking-[0.1em] ${i === 0 ? "w-14" : ""} ${i === 4 ? "w-16" : ""}`}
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
                      <span
                        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[10px] font-mono font-medium"
                        style={{ background: "var(--bg-surface)", color: "white", opacity: 0.7 }}
                      >
                        {state.id}
                      </span>
                    </td>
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
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteState(state.id);
                        }}
                        className="text-[11px] font-medium transition-colors duration-200"
                        style={{ color: "white", opacity: 0.5 }}
                        onMouseEnter={(e) => { e.currentTarget.style.color = "var(--error)"; e.currentTarget.style.opacity = "1"; }}
                        onMouseLeave={(e) => { e.currentTarget.style.color = "white"; e.currentTarget.style.opacity = "0.5"; }}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </main>
  );
}
