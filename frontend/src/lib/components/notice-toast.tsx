"use client";

import { useEffect } from "react";

export function NoticeToast({
  message,
  onClose,
  tone = "warning",
  autoCloseMs = 4200,
}: {
  message: string | null;
  onClose: () => void;
  tone?: "warning" | "error" | "info";
  autoCloseMs?: number;
}) {
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(onClose, autoCloseMs);
    return () => window.clearTimeout(timer);
  }, [message, onClose, autoCloseMs]);

  if (!message) return null;

  const palette =
    tone === "error"
      ? { border: "rgba(248,113,113,0.45)", bg: "rgba(248,113,113,0.14)", icon: "⚠", title: "Error" }
      : tone === "info"
        ? { border: "rgba(96,165,250,0.45)", bg: "rgba(96,165,250,0.14)", icon: "ℹ", title: "Notice" }
        : { border: "rgba(245,158,11,0.45)", bg: "rgba(245,158,11,0.14)", icon: "⚠", title: "Warning" };

  return (
    <div className="fixed right-5 top-5 z-[140] w-[min(420px,calc(100vw-2rem))] dv-slide-right">
      <div
        className="rounded-xl px-3.5 py-3 shadow-xl"
        style={{
          border: `1px solid ${palette.border}`,
          background: palette.bg,
          backdropFilter: "blur(8px)",
        }}
      >
        <div className="flex items-start gap-2.5">
          <span className="text-[13px]" style={{ color: "white", opacity: 0.9 }}>{palette.icon}</span>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em]" style={{ color: "white", opacity: 0.9 }}>
              {palette.title}
            </p>
            <p className="mt-0.5 text-[12px] leading-relaxed" style={{ color: "white" }}>
              {message}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[12px] leading-none"
            style={{ color: "white", opacity: 0.72 }}
            aria-label="Dismiss notification"
          >
            ✕
          </button>
        </div>
      </div>
    </div>
  );
}
