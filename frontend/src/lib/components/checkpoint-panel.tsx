"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getCheckpoints, type CheckpointItem } from "@/lib/api";
import { getAccessToken } from "@/lib/utils";

/* ── helpers ──────────────────────────────────────────── */

const LAST_SEEN_KEY = "scillion_checkpoint_last_seen_id";
const POLL_INTERVAL_MS = 15_000;

function statusColor(status: string): string {
  if (status === "running") return "var(--status-running)";
  if (status === "pending") return "var(--status-pending)";
  if (status === "completed") return "var(--status-completed)";
  if (status === "failed") return "var(--status-failed)";
  return "var(--status-cancelled)";
}

function notifEventColor(event: string): string {
  if (event === "anomaly") return "var(--status-failed)";
  if (event === "operation_completed") return "var(--status-completed)";
  return "var(--status-notification)";
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffH = diffMs / 3600000;
  if (diffH < 1) return `${Math.max(1, Math.round(diffMs / 60000))}m ago`;
  if (diffH < 24) return `${Math.round(diffH)}h ago`;
  if (diffH < 48) return "Yesterday";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function groupByDay(items: CheckpointItem[]): [string, CheckpointItem[]][] {
  const map = new Map<string, CheckpointItem[]>();
  for (const item of items) {
    const key = item.created_at
      ? new Date(item.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
      : "Unknown";
    const arr = map.get(key) ?? [];
    arr.push(item);
    map.set(key, arr);
  }
  return Array.from(map.entries());
}

/* ── icons ────────────────────────────────────────────── */

function KindIcon({ kind }: { kind: string }) {
  if (kind === "operation") {
    return (
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
        <circle cx="12" cy="12" r="3"/>
        <path d="M12 1v4M12 19v4M4.22 4.22l2.83 2.83M16.95 16.95l2.83 2.83M1 12h4M19 12h4M4.22 19.78l2.83-2.83M16.95 7.05l2.83-2.83"/>
      </svg>
    );
  }
  if (kind === "notification") {
    return (
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>
      </svg>
    );
  }
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
    </svg>
  );
}

/* ── Ask-agent button ─────────────────────────────────── */

function AskAgentButton({ stateId, message }: { stateId: number; message: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      title="Ask agent to analyse this"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        router.push(`/dashboard/${stateId}?ask=${encodeURIComponent(message)}`);
      }}
      className="flex items-center gap-1 px-2 py-0.5 rounded-md transition-all"
      style={{
        color: "var(--status-notification)",
        background: "color-mix(in srgb, var(--status-notification) 10%, transparent)",
        border: "1px solid color-mix(in srgb, var(--status-notification) 25%, transparent)",
        fontSize: 9,
        fontWeight: 700,
        letterSpacing: "0.06em",
        textTransform: "uppercase",
      }}
      onMouseEnter={(e) => {
        (e.currentTarget as HTMLElement).style.background = "color-mix(in srgb, var(--status-notification) 20%, transparent)";
      }}
      onMouseLeave={(e) => {
        (e.currentTarget as HTMLElement).style.background = "color-mix(in srgb, var(--status-notification) 10%, transparent)";
      }}
    >
      <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 2a10 10 0 0 1 10 10c0 5.52-4.48 10-10 10S2 17.52 2 12 6.48 2 12 2z"/>
        <path d="M12 8v4l3 3"/>
      </svg>
      Ask agent
    </button>
  );
}

/* ── Notification row ─────────────────────────────────── */

function NotificationRow({ item }: { item: CheckpointItem }) {
  const nd = item.notification_data as Record<string, unknown> | null;
  const event = (nd?.event as string) ?? "notification";
  const message = (nd?.message as string) ?? item.name ?? "Event recorded";
  const color = notifEventColor(event);
  const eventLabel = event === "anomaly" ? "Anomaly" : event === "operation_completed" ? "Completed" : "Notice";

  return (
    <div
      className="flex items-start gap-3 px-4 py-3"
      style={{ borderBottom: "1px solid var(--border-subtle)" }}
    >
      {/* Left accent bar */}
      <div className="flex flex-col items-center flex-shrink-0 mt-0.5 gap-1">
        <div style={{
          width: 7, height: 7, borderRadius: "50%", background: color, flexShrink: 0,
          boxShadow: `0 0 8px ${color}`,
        }} />
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 mb-0.5">
          <span style={{ color, display: "flex" }}>
            <KindIcon kind="notification" />
          </span>
          <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color }}>
            {eventLabel}
          </span>
          {item.state_name && (
            <span className="text-[9px]" style={{ color: "var(--fg-tertiary)" }}>· {item.state_name}</span>
          )}
        </div>
        <p className="text-[11px] font-medium leading-snug mb-1.5" style={{ color: "var(--fg)" }}>
          {message}
        </p>
        <div className="flex items-center justify-between gap-2">
          {item.created_at && (
            <span className="text-[9px]" style={{ color: "var(--fg-tertiary)" }}>{fmtDate(item.created_at)}</span>
          )}
          <AskAgentButton stateId={item.state_id} message={message} />
        </div>
      </div>
    </div>
  );
}

/* ── Standard checkpoint row ──────────────────────────── */

function CheckpointRow({ item }: { item: CheckpointItem }) {
  const href = item.kind === "operation"
    ? `/dashboard/operations/${item.id}`
    : `/dashboard/${item.state_id}`;
  const color = statusColor(item.status);
  const done = item.status === "completed" ? item.steps : (item.current_step ?? 0);
  const autoLabel = (() => {
    const kind = item.kind === "operation" ? "Operation" : "Simulation";
    if (!item.created_at) return kind;
    const d = new Date(item.created_at);
    const date = d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
    return `${kind} · ${date} · ${time}`;
  })();
  const label = item.name ?? autoLabel;

  return (
    <Link
      href={href}
      className="group flex items-start gap-3 px-4 py-3 transition-colors"
      style={{ borderBottom: "1px solid var(--border-subtle)" }}
      onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.background = "var(--bg-hover)"; }}
      onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = "transparent"; }}
    >
      <div className="flex flex-col items-center flex-shrink-0 mt-0.5">
        <div style={{
          width: 7, height: 7, borderRadius: "50%", background: color, flexShrink: 0,
          boxShadow: item.status === "running" ? "0 0 6px var(--status-running)" : undefined,
        }} />
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 mb-0.5">
          <span style={{ color: "var(--chip-fg)", display: "flex" }}>
            <KindIcon kind={item.kind} />
          </span>
          <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color: "var(--chip-fg)" }}>
            {item.kind}
          </span>
          {item.status === "running" && (
            <span className="text-[8px] font-black uppercase tracking-widest" style={{ color: "#22c55e" }}>· live</span>
          )}
        </div>
        <p className="text-[12px] font-semibold truncate leading-tight mb-0.5" style={{ color: "var(--fg)" }}>
          {label}
        </p>
        <div className="flex items-center gap-2">
          <span className="text-[10px] truncate" style={{ color: "var(--fg-secondary)" }}>
            {item.state_name}
          </span>
          {item.steps > 0 && (
            <span className="text-[9px] font-mono flex-shrink-0" style={{ color: "var(--fg-tertiary)" }}>
              {done}/{item.steps}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-col items-end flex-shrink-0 gap-1">
        {item.created_at && (
          <span className="text-[9px]" style={{ color: "var(--fg-tertiary)" }}>
            {fmtDate(item.created_at)}
          </span>
        )}
        <span className="text-[8px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-full"
          style={{
            color,
            background: "color-mix(in srgb, currentColor 14%, transparent)",
            border: "1px solid color-mix(in srgb, currentColor 35%, transparent)",
          }}>
          {item.status}
        </span>
      </div>
    </Link>
  );
}

/* ── Row dispatcher ───────────────────────────────────── */

function AnyRow({ item }: { item: CheckpointItem }) {
  if (item.kind === "notification") return <NotificationRow item={item} />;
  return <CheckpointRow item={item} />;
}

/* ── Panel ────────────────────────────────────────────── */

interface CheckpointPanelProps {
  open: boolean;
  onClose: () => void;
  onNotifCount?: (count: number) => void;
}

const PAGE_SIZE = 30;

export function CheckpointPanel({ open, onClose, onNotifCount }: CheckpointPanelProps) {
  const [mounted, setMounted] = useState(false);
  const [items, setItems] = useState<CheckpointItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const computeUnread = useCallback((data: CheckpointItem[]) => {
    if (typeof window === "undefined") return 0;
    const lastId = parseInt(localStorage.getItem(LAST_SEEN_KEY) ?? "0", 10);
    return data.filter(it => it.kind === "notification" && it.id > lastId).length;
  }, []);

  const markSeen = useCallback((data: CheckpointItem[]) => {
    if (typeof window === "undefined" || data.length === 0) return;
    const maxId = Math.max(...data.map(it => it.id));
    localStorage.setItem(LAST_SEEN_KEY, String(maxId));
    onNotifCount?.(0);
  }, [onNotifCount]);

  const load = useCallback(async (silent = false) => {
    const token = getAccessToken();
    if (!token) return;
    if (!silent) setLoading(true);
    try {
      const res = await getCheckpoints({
        query: { limit: PAGE_SIZE, offset: 0 },
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.data) {
        setItems(res.data);
        setHasMore(res.data.length === PAGE_SIZE);
        // Report unread count when polling silently (panel closed)
        if (silent && onNotifCount) {
          onNotifCount(computeUnread(res.data));
        }
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [computeUnread, onNotifCount]);

  const loadMore = useCallback(async () => {
    const token = getAccessToken();
    if (!token) return;
    setLoadingMore(true);
    try {
      const res = await getCheckpoints({
        query: { limit: PAGE_SIZE, offset: items.length },
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.data) {
        setItems((prev) => [...prev, ...res.data!]);
        setHasMore(res.data.length === PAGE_SIZE);
      }
    } finally {
      setLoadingMore(false);
    }
  }, [items.length]);

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    if (open) {
      void load();
      // Poll every 15s while open
      pollRef.current = setInterval(() => void load(true), POLL_INTERVAL_MS);
      return () => {
        if (pollRef.current) clearInterval(pollRef.current);
      };
    } else {
      if (pollRef.current) clearInterval(pollRef.current);
    }
  }, [open, load]);

  // Mark all seen when panel opens
  useEffect(() => {
    if (open && items.length > 0) markSeen(items);
  }, [open, items, markSeen]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [open, onClose]);

  if (!mounted) return null;

  const groups = groupByDay(items);
  const notifCount = items.filter(it => it.kind === "notification").length;

  return createPortal(
    <>
      {/* Backdrop */}
      <div
        onClick={onClose}
        style={{
          position: "fixed", inset: 0, zIndex: 490,
          background: open ? "rgba(0,0,0,0.35)" : "transparent",
          backdropFilter: open ? "blur(2px)" : "none",
          pointerEvents: open ? "auto" : "none",
          transition: "background 0.22s, backdrop-filter 0.22s",
        }}
      />

      {/* Drawer */}
      <div
        style={{
          position: "fixed", top: 0, right: 0, bottom: 0, zIndex: 500,
          width: 380,
          background: "var(--bg-overlay)",
          borderLeft: "1px solid var(--border-default)",
          boxShadow: "-24px 0 64px rgba(0,0,0,0.35)",
          display: "flex", flexDirection: "column",
          transform: open ? "translateX(0)" : "translateX(100%)",
          transition: "transform 0.26s cubic-bezier(0.16,1,0.3,1)",
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 flex-shrink-0"
          style={{ borderBottom: "1px solid var(--border-default)" }}>
          <div className="flex items-center gap-2.5">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ color: "var(--fg-secondary)" }}>
              <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
            </svg>
            <span className="text-[13px] font-bold" style={{ color: "var(--fg)" }}>Checkpoints</span>
            {notifCount > 0 && (
              <span
                className="text-[8px] font-black px-1.5 py-0.5 rounded-full"
                style={{
                  color: "var(--status-notification)",
                  background: "color-mix(in srgb, var(--status-notification) 14%, transparent)",
                  border: "1px solid color-mix(in srgb, var(--status-notification) 30%, transparent)",
                  letterSpacing: "0.05em",
                }}
              >
                {notifCount} signal{notifCount !== 1 ? "s" : ""}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex items-center justify-center w-6 h-6 rounded-md transition-colors"
            style={{ color: "var(--fg-secondary)" }}
            onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.color = "var(--fg)"; (e.currentTarget as HTMLElement).style.background = "var(--bg-hover)"; }}
            onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.color = "var(--fg-secondary)"; (e.currentTarget as HTMLElement).style.background = "transparent"; }}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          {loading && items.length === 0 ? (
            <div className="flex items-center justify-center py-16">
              <div className="w-5 h-5 rounded-full border-2 animate-spin"
                style={{ borderColor: "var(--border-default)", borderTopColor: "var(--fg-secondary)" }} />
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="mb-3" style={{ color: "var(--fg-tertiary)" }}>
                <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
              </svg>
              <p className="text-[12px]" style={{ color: "var(--fg-secondary)" }}>No checkpoints yet</p>
              <p className="text-[11px] mt-1" style={{ color: "var(--fg-tertiary)" }}>Run a simulation or schedule an operation to get started</p>
            </div>
          ) : (
            groups.map(([day, dayItems]) => (
              <div key={day}>
                <div className="flex items-center gap-3 px-4 py-2 sticky top-0"
                  style={{ background: "var(--bg-overlay)", borderBottom: "1px solid var(--border-subtle)", zIndex: 1 }}>
                  <span className="text-[9px] font-bold uppercase tracking-widest" style={{ color: "var(--fg-tertiary)" }}>
                    {day}
                  </span>
                  <div className="flex-1 h-px" style={{ background: "var(--border-subtle)" }} />
                  <span className="text-[9px]" style={{ color: "var(--fg-tertiary)" }}>{dayItems.length}</span>
                </div>
                {dayItems.map((item) => (
                  <AnyRow key={item.id} item={item} />
                ))}
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        {items.length > 0 && (
          <div className="flex-shrink-0 px-5 py-3 flex items-center justify-between gap-3"
            style={{ borderTop: "1px solid var(--border-default)" }}>
            <p className="text-[9px]" style={{ color: "var(--fg-tertiary)" }}>
              {items.length} checkpoint{items.length !== 1 ? "s" : ""}
            </p>
            {hasMore && (
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="inline-flex items-center gap-1.5 text-[9px] font-semibold px-2.5 py-1 rounded-md transition-colors"
                style={{
                  color: "var(--fg-secondary)",
                  background: "rgba(var(--fg-rgb),0.05)",
                  border: "1px solid var(--border-default)",
                  cursor: loadingMore ? "not-allowed" : "pointer",
                  opacity: loadingMore ? 0.5 : 1,
                }}
                onMouseEnter={(e) => { if (!loadingMore) (e.currentTarget as HTMLElement).style.background = "var(--bg-hover)"; }}
                onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = "rgba(var(--fg-rgb),0.05)"; }}
              >
                {loadingMore ? (
                  <div className="w-3 h-3 rounded-full border animate-spin"
                    style={{ borderColor: "var(--border-default)", borderTopColor: "var(--fg-secondary)" }} />
                ) : (
                  <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                )}
                {loadingMore ? "Loading…" : "Load more"}
              </button>
            )}
          </div>
        )}
      </div>
    </>,
    document.body
  );
}
