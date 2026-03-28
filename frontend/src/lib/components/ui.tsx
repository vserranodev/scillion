"use client";

import React, { useState, useEffect, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { clearAccessToken } from "@/lib/utils";

/* ═══════════════════════════════════════════════════
   TYPES
   ═══════════════════════════════════════════════════ */

export type Operand = { kind: "stock" | "aux"; id: number; name: string };

/* ═══════════════════════════════════════════════════
   LAYOUT
   ═══════════════════════════════════════════════════ */

/** Page shell with nav */
export function Navbar({ rightSlot }: { rightSlot?: ReactNode }) {
  const router = useRouter();
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  useEffect(() => {
    const checkAuth = () => {
      const token = typeof window !== "undefined" ? localStorage.getItem("dotvector_access_token") : null;
      setIsAuthenticated(!!(token && token !== "undefined" && token.length > 10));
    };
    checkAuth();
  }, []);

  const handleLogout = () => {
    clearAccessToken();
    setIsAuthenticated(false);
    router.push("/");
    router.refresh();
  };

  return (
    <nav
      className="sticky top-0 z-50 backdrop-blur-xl"
      style={{
        background: "linear-gradient(180deg, rgba(7, 10, 20, 0.92) 0%, rgba(7, 10, 20, 0.82) 100%)",
        borderBottom: "1px solid rgba(255,255,255,0.08)",
      }}
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between px-8 h-[52px]">
        <Link
          href={isAuthenticated ? "/dashboard" : "/"}
          className="flex items-center gap-0.5 text-[14px] font-semibold tracking-tight transition-opacity hover:opacity-80"
          style={{ color: "white" }}
        >
          <span style={{ color: "var(--accent)" }}>*</span>dotvector
        </Link>
        
        <div className="flex items-center gap-6">
          {rightSlot}
          {isAuthenticated && (
            <button
              onClick={handleLogout}
              className="group flex items-center gap-2.5 text-[11px] font-medium transition-all duration-200"
              style={{ color: "rgba(255,255,255,0.45)" }}
              onMouseEnter={(e) => (e.currentTarget.style.color = "white")}
              onMouseLeave={(e) => (e.currentTarget.style.color = "rgba(255,255,255,0.45)")}
            >              
              <div className="flex h-6 w-6 items-center justify-center rounded-md border border-white/5 bg-white/5 transition-all duration-200 group-hover:bg-white/10 group-hover:border-white/10">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <line x1="21" y1="12" x2="9" y2="12" />
                </svg>
              </div>
            </button>
          )}
        </div>
      </div>
    </nav>
  );
}

/** Page shell */
export function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-screen" style={{ background: "var(--bg-base)" }}>
      <Navbar />
      <div className="animate-in fade-in duration-700">
        {children}
      </div>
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
      className={`rounded-2xl p-5 transition-all duration-200 ${className ?? ""}`}
      style={{
        background: "linear-gradient(180deg, rgba(255,255,255,0.022) 0%, rgba(255,255,255,0.008) 100%), var(--bg-raised)",
        border: `1px solid ${borderColor}`,
        boxShadow: "0 10px 30px rgba(0,0,0,0.22), inset 0 1px 0 rgba(255,255,255,0.02)",
      }}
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
  icon?: React.ReactNode;
  iconColor?: string;
}) {
  return (
    <div className="flex items-center gap-2.5 mb-3.5">
      {icon && (
        <span className="flex items-center text-[12px]" style={{ color: iconColor ?? "var(--accent)" }}>
          {icon}
        </span>
      )}
      <h2 className="text-[10px] font-semibold uppercase tracking-[0.14em]" style={{ color: "white", opacity: 0.82 }}>
        {label}
      </h2>
      {count !== undefined && (
        <span className="rounded-full px-2 py-[1px] text-[10px] font-semibold tabular-nums" style={{ background: "rgba(255,255,255,0.06)", color: "white", opacity: 0.88, border: "1px solid rgba(255,255,255,0.12)" }}>
          {count}
        </span>
      )}
    </div>
  );
}

/** Single data row */
export function Row({ 
  children, 
  last, 
  className 
}: { 
  children: ReactNode; 
  last?: boolean; 
  className?: string; 
}) {
  return (
    <div
      className={`flex items-center gap-3 px-1.5 py-2 rounded-md transition-colors duration-150 ${className ?? ""}`}
      style={{ borderBottom: last ? "none" : "1px solid rgba(255,255,255,0.05)" }}
    >
      {children}
    </div>
  );
}

/** ID badge */
export function IdBadge({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-[9px] font-mono font-semibold" style={{ background: "rgba(255,255,255,0.06)", color: "white", opacity: 0.85, border: "1px solid rgba(255,255,255,0.1)" }}>
      {children}
    </span>
  );
}

/** Edit button */
export function EditBtn({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-[12px] leading-none transition-all duration-200"
      style={{ color: "white", background: "transparent", opacity: 0.62 }}
      onMouseEnter={(e) => { e.currentTarget.style.color = "var(--accent)"; e.currentTarget.style.opacity = "1"; }}
      onMouseLeave={(e) => { e.currentTarget.style.color = "white"; e.currentTarget.style.opacity = "0.58"; }}
    >
      <span style={{ display: "inline-block", transform: "scaleX(-1)" }}>✎</span>
    </button>
  );
}

/** Delete button */
export function DelBtn({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-[14px] leading-none transition-all duration-200"
      style={{ color: "white", opacity: 0.62 }}
      onMouseEnter={(e) => { e.currentTarget.style.color = "var(--error)"; e.currentTarget.style.opacity = "1"; }}
      onMouseLeave={(e) => { e.currentTarget.style.color = "white"; e.currentTarget.style.opacity = "0.5"; }}
    >
      🗑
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
  label: string | React.ReactNode;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  required?: boolean;
  w?: string;
  grow?: boolean;
}) {
  return (
    <div className={grow ? "flex-1 min-w-0" : ""}>
      <label className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.14em]" style={{ color: "white", opacity: 0.7 }}>
        {label}
      </label>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        required={required}
        className={`${w ?? "w-full"} h-[36px] rounded-lg px-3 text-[12px] transition-all duration-200`}
        style={{ background: "rgba(255,255,255,0.018)", border: "1px solid rgba(255,255,255,0.12)", color: "white" }}
      />
    </div>
  );
}

/** Gold button */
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
      className="h-[36px] rounded-lg px-4 text-[11px] font-semibold transition-all duration-200 disabled:opacity-40"
      style={{ background: "var(--accent)", color: "var(--bg-base)", boxShadow: "0 6px 16px rgba(212, 168, 67, 0.22)" }}
    >
      {children}
    </button>
  );
}

/* ── Result display primitives ── */

export function ResultPanel({ 
  children, 
  className 
}: { 
  children: ReactNode; 
  className?: string; 
}) {
  return (
    <div
      className={`mt-4 rounded-xl p-3.5 space-y-2 ${className ?? ""}`}
      style={{
        background: "rgba(255,255,255,0.02)",
        border: "1px solid rgba(255,255,255,0.1)",
        boxShadow: "inset 0 1px 0 rgba(255,255,255,0.03)",
      }}
    >
      {children}
    </div>
  );
}

export function ResultKV({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span className="text-[11px] truncate" style={{ color: "white", opacity: accent ? 1 : 0.85 }}>{label}</span>
      <span className="text-[11px] font-mono tabular-nums text-right flex-shrink-0" style={{ color: accent ? "var(--accent)" : "white" }}>{value}</span>
    </div>
  );
}

export function ResultGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[10px] font-semibold uppercase tracking-[0.1em]" style={{ color: "white", opacity: 0.7 }}>{label}</p>
      {children}
    </div>
  );
}

export function ResultDivider() {
  return <div style={{ height: "1px", background: "rgba(255,255,255,0.05)" }} />;
}

/** Hint text */
export function Hint({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-2 text-[11px] leading-relaxed" style={{ color: "rgba(255,255,255,0.45)" }}>
      {children}
    </p>
  );
}

/** Monospace inline snippet */
export function M({ children }: { children: React.ReactNode }) {
  return (
    <code
      className="rounded px-1 py-0.5 text-[10px] font-mono font-bold"
      style={{ background: "rgba(255,255,255,0.05)", color: "var(--accent)" }}
    >
      {children}
    </code>
  );
}

