"use client";

import React, { useEffect } from "react";

export function NoticeToast({
  message,
  onClose,
  tone = "warning",
  autoCloseMs = 150000,
  action,
  contained = false,
}: {
  message: string | React.ReactNode | null;
  onClose: () => void;
  tone?: "warning" | "error" | "info" | "success" | "loading";
  autoCloseMs?: number;
  action?: { label: string; onClick: () => void };
  contained?: boolean;
}) {
  const isLoading = tone === "loading";

  useEffect(() => {
    if (!message || isLoading) return;
    const timer = window.setTimeout(onClose, autoCloseMs);
    return () => window.clearTimeout(timer);
  }, [message, onClose, autoCloseMs, isLoading]);

  if (!message) return null;

  const palette =
    tone === "error"
      ? { border: "rgba(var(--c-neg-rgb),0.6)", bg: "rgba(var(--c-neg-rgb),0.22)", icon: "⚠", title: "Error" }
      : tone === "info"
        ? { border: "rgba(96,165,250,0.6)", bg: "rgba(96,165,250,0.22)", icon: "ℹ", title: "Notice" }
        : tone === "success"
          ? { border: "rgba(var(--c-pos-rgb),0.6)", bg: "rgba(var(--c-pos-rgb),0.22)", icon: "✓", title: "Done" }
          : tone === "loading"
            ? { border: "rgba(99,200,180,0.45)", bg: "rgba(99,200,180,0.12)", icon: null, title: "Simulating" }
            : { border: "rgba(245,158,11,0.6)", bg: "rgba(245,158,11,0.22)", icon: "⚠", title: "Warning" };

  return (
    <div className={contained ? "dv-slide-right w-full" : "fixed right-5 top-[72px] z-[140] w-[min(420px,calc(100vw-2rem))] dv-slide-right"}>
      <div
        className="rounded-xl px-3.5 py-3 shadow-xl"
        style={{
          border: `1px solid ${palette.border}`,
          background: `linear-gradient(${palette.bg}, ${palette.bg}), var(--bg-raised)`,
          boxShadow: "0 8px 32px rgba(0,0,0,0.3)",
        }}
      >
        <div className="flex items-start gap-2.5">
          {isLoading ? (
            <svg className="mt-0.5 shrink-0 animate-spin" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="rgba(99,200,180,0.9)" strokeWidth="2.5" strokeLinecap="round">
              <path d="M12 2a10 10 0 0 1 10 10" />
            </svg>
          ) : (
            <span className="text-[13px]" style={{ color: "var(--fg)", opacity: 0.9 }}>{palette.icon}</span>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em]" style={{ color: "var(--fg)", opacity: 0.9 }}>
              {palette.title}
            </p>
            <div className="mt-0.5 text-[12px] leading-relaxed" style={{ color: "var(--fg)" }}>
              {message}
            </div>
            {action && !isLoading && (
              <button
                type="button"
                onClick={() => { action.onClick(); onClose(); }}
                className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold tracking-wide transition-all duration-150"
                style={{ color: "var(--fg)", opacity: 0.75, textDecoration: "underline", textUnderlineOffset: "3px", textDecorationColor: palette.border.replace(/,[\s\d.]+\)$/, ",0.5)") }}
                onMouseEnter={(e) => { e.currentTarget.style.opacity = "1"; }}
                onMouseLeave={(e) => { e.currentTarget.style.opacity = "0.75"; }}
              >
                {action.label} →
              </button>
            )}
          </div>
          {!isLoading && (
            <button
              type="button"
              onClick={onClose}
              className="text-[12px] leading-none"
              style={{ color: "var(--fg)", opacity: 0.72 }}
              aria-label="Dismiss notification"
            >
              ✕
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
