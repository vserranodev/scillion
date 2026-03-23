"use client";

import type { ReactNode } from "react";
import Link from "next/link";

/* ═══════════════════════════════════════════════════
   TYPES
   ═══════════════════════════════════════════════════ */

export type Operand = { kind: "stock" | "aux"; id: number; name: string };

/* ═══════════════════════════════════════════════════
   LAYOUT
   ═══════════════════════════════════════════════════ */

/** Page shell with nav */
export function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-screen" style={{ background: "var(--bg-base)" }}>
      <nav
        className="sticky top-0 z-50 backdrop-blur-xl"
        style={{ background: "rgba(8, 11, 22, 0.85)", borderBottom: "1px solid var(--border-default)" }}
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 h-14">
          <Link
            href="/"
            className="flex items-center gap-0.5 text-[15px] font-semibold tracking-tight"
            style={{ color: "white" }}
          >
            <span style={{ color: "var(--accent)" }}>*</span>dotvector
          </Link>
          <Link
            href="/dashboard"
            className="text-[13px] font-medium transition-opacity duration-200"
            style={{ color: "white", opacity: 0.8 }}
            onMouseEnter={(e) => (e.currentTarget.style.opacity = "1")}
            onMouseLeave={(e) => (e.currentTarget.style.opacity = "0.8")}
          >
            ← Dashboard
          </Link>
        </div>
      </nav>
      {children}
    </main>
  );
}

/* ═══════════════════════════════════════════════════
   DESIGN SYSTEM — PRIMITIVES
   ═══════════════════════════════════════════════════ */

/** Section card */
export function Card({
  children,
  className,
  accentBorder,
}: {
  children: ReactNode;
  className?: string;
  accentBorder?: "emerald" | "violet";
}) {
  const borderColor =
    accentBorder === "emerald"
      ? "rgba(52, 211, 153, 0.18)"
      : accentBorder === "violet"
        ? "rgba(129, 140, 248, 0.18)"
        : "var(--border-default)";
  return (
    <div
      className={`rounded-2xl p-5 ${className ?? ""}`}
      style={{ background: "var(--bg-raised)", border: `1px solid ${borderColor}` }}
    >
      {children}
    </div>
  );
}

/** Section header */
export function CardHeader({
  label,
  count,
  icon,
  iconColor,
}: {
  label: string;
  count?: number;
  icon?: string;
  iconColor?: string;
}) {
  return (
    <div className="flex items-center gap-2.5 mb-4">
      {icon && (
        <span className="text-[12px]" style={{ color: iconColor ?? "var(--accent)" }}>
          {icon}
        </span>
      )}
      <h2
        className="text-[11px] font-semibold uppercase tracking-[0.12em]"
        style={{ color: "white", opacity: 0.85 }}
      >
        {label}
      </h2>
      {count !== undefined && (
        <span
          className="rounded-full px-2 py-[1px] text-[10px] font-semibold tabular-nums"
          style={{ background: "var(--bg-surface)", color: "white", opacity: 0.7 }}
        >
          {count}
        </span>
      )}
    </div>
  );
}

/** Single data row */
export function Row({ children, last }: { children: ReactNode; last?: boolean }) {
  return (
    <div
      className="flex items-center gap-3 px-1 py-2.5"
      style={{ borderBottom: last ? "none" : "1px solid var(--border-subtle)" }}
    >
      {children}
    </div>
  );
}

/** ID badge */
export function IdBadge({ children }: { children: ReactNode }) {
  return (
    <span
      className="inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-[9px] font-mono font-semibold"
      style={{ background: "var(--bg-surface)", color: "white", opacity: 0.7 }}
    >
      {children}
    </span>
  );
}

/** Edit button (pencil) */
export function EditBtn({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex-shrink-0 text-[12px] leading-none transition-colors duration-200"
      style={{ color: "white", opacity: 0.4 }}
      onMouseEnter={(e) => {
        e.currentTarget.style.color = "var(--accent)";
        e.currentTarget.style.opacity = "1";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.color = "white";
        e.currentTarget.style.opacity = "0.4";
      }}
    >
      ✎
    </button>
  );
}

/** Delete button (×) */
export function DelBtn({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex-shrink-0 text-[14px] leading-none transition-colors duration-200"
      style={{ color: "white", opacity: 0.4 }}
      onMouseEnter={(e) => {
        e.currentTarget.style.color = "var(--error)";
        e.currentTarget.style.opacity = "1";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.color = "white";
        e.currentTarget.style.opacity = "0.4";
      }}
    >
      ×
    </button>
  );
}

/** Text input */
export function Input({
  label,
  value,
  onChange,
  placeholder,
  required,
  w,
  grow,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  required?: boolean;
  w?: string;
  grow?: boolean;
}) {
  return (
    <div className={grow ? "flex-1 min-w-0" : ""}>
      <label
        className="mb-1.5 block text-[11px] font-semibold uppercase tracking-widest"
        style={{ color: "white", opacity: 0.7 }}
      >
        {label}
      </label>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        required={required}
        className={`${w ?? "w-full"} h-[38px] rounded-lg px-3 text-[13px] transition-all duration-200`}
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border-default)",
          color: "white",
        }}
        onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(212, 168, 67, 0.4)")}
        onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
      />
    </div>
  );
}

/** Gold submit button */
export function GoldBtn({
  children,
  type,
  onClick,
  disabled,
}: {
  children: ReactNode;
  type?: "submit" | "button";
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type={type ?? "button"}
      onClick={onClick}
      disabled={disabled}
      className="h-[38px] rounded-lg px-4 text-[12px] font-semibold whitespace-nowrap transition-all duration-200 disabled:opacity-40"
      style={{ background: "var(--accent)", color: "var(--bg-base)" }}
      onMouseEnter={(e) => (e.currentTarget.style.filter = "brightness(1.1)")}
      onMouseLeave={(e) => (e.currentTarget.style.filter = "none")}
    >
      {children}
    </button>
  );
}

/** Hint text */
export function Hint({ children }: { children: ReactNode }) {
  return (
    <p className="text-[11px] leading-relaxed" style={{ color: "white", opacity: 0.55 }}>
      {children}
    </p>
  );
}

/** Monospace inline snippet */
export function M({ children }: { children: ReactNode }) {
  return (
    <code
      className="rounded px-1 py-0.5 text-[10px] font-mono font-semibold"
      style={{ background: "var(--bg-surface)", color: "var(--accent)" }}
    >
      {children}
    </code>
  );
}

/* ── Result display primitives ── */

export function ResultPanel({ children }: { children: ReactNode }) {
  return (
    <div
      className="mt-4 rounded-xl p-4 space-y-2.5"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border-default)" }}
    >
      {children}
    </div>
  );
}

export function ResultKV({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span className="text-[12px] truncate" style={{ color: "white", opacity: accent ? 1 : 0.85 }}>
        {label}
      </span>
      <span
        className="text-[12px] font-mono tabular-nums text-right flex-shrink-0"
        style={{ color: accent ? "var(--accent)" : "white" }}
      >
        {value}
      </span>
    </div>
  );
}

export function ResultGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p
        className="text-[10px] font-semibold uppercase tracking-[0.1em]"
        style={{ color: "white", opacity: 0.7 }}
      >
        {label}
      </p>
      {children}
    </div>
  );
}

export function ResultDivider() {
  return <div style={{ height: "1px", background: "var(--border-default)" }} />;
}
