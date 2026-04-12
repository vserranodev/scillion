"use client";

import React, { useState, useEffect, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { clearAccessToken } from "@/lib/utils";
import { BlueprintPickerModal } from "./blueprint-picker-modal";
import { NoticeToast } from "./notice-toast";

/* ═══════════════════════════════════════════════════
   TYPES
   ═══════════════════════════════════════════════════ */

export type Operand = { kind: "stock" | "aux"; id: number; name: string };

/** Extract identifier names from a formula string. Supports names with spaces. */
export function extractOperandNamesFromFormula(formula: string): string[] {
  const matches = formula.match(/[a-zA-Z_][a-zA-Z0-9_ ]*/g);
  const result = matches ? [...new Set(matches)].map(m => m.trim()).filter(m => m.length > 0) : [];
  console.log("extractOperandNamesFromFormula:", { formula, matches, result });
  return result;
}

/* ═══════════════════════════════════════════════════
   LAYOUT
   ═══════════════════════════════════════════════════ */

/** Page shell with nav */
export function Navbar({ rightSlot }: { rightSlot?: ReactNode }) {
  const router = useRouter();
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [showBlueprints, setShowBlueprints] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [blueprintState, setBlueprintState] = useState<{ stateId: number; stateName: string } | null>(null);

  useEffect(() => {
    const checkAuth = () => {
      const token = typeof window !== "undefined" ? localStorage.getItem("scillion_access_token") : null;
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

  const handleBlueprintApplied = (stateId: number, stateName: string) => {
    setShowBlueprints(false);
    setBlueprintState({ stateId, stateName });
    setToastMessage(`Blueprint "${stateName}" applied successfully`);
  };

  const handleNavigateToDashboard = () => {
    if (blueprintState) {
      router.push(`/dashboard/${blueprintState.stateId}`);
    }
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
          <span style={{ color: "var(--accent)" }}>*</span>scillion
        </Link>
        
        <div className="flex items-center gap-6">
          {rightSlot}
          {isAuthenticated && (
            <button
              onClick={() => setShowBlueprints(true)}
              className="text-[11px] font-medium transition-all duration-200"
              style={{ color: "rgba(255,255,255,0.45)" }}
              onMouseEnter={(e) => (e.currentTarget.style.color = "white")}
              onMouseLeave={(e) => (e.currentTarget.style.color = "rgba(255,255,255,0.45)")}
            >
              Blueprints
            </button>
          )}
          <Link
            href="/usage"
            className="text-[11px] font-medium transition-all duration-200"
            style={{ color: "rgba(255,255,255,0.45)" }}
            onMouseEnter={(e) => (e.currentTarget.style.color = "white")}
            onMouseLeave={(e) => (e.currentTarget.style.color = "rgba(255,255,255,0.45)")}
          >
            Guide
          </Link>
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
      {showBlueprints && (
        <BlueprintPickerModal
          onClose={() => setShowBlueprints(false)}
          onSuccess={handleBlueprintApplied}
        />
      )}
      <NoticeToast
        message={toastMessage}
        onClose={() => setToastMessage(null)}
        tone="success"
        action={blueprintState ? { label: "Go to dashboard", onClick: handleNavigateToDashboard } : undefined}
      />
    </nav>
  );
}

/** Page shell */
export function Shell({ children }: { children: ReactNode }) {
  return (
    <main 
      className="h-screen flex flex-col overflow-hidden" 
      style={{ background: "var(--bg-base)" }}
    >
      <Navbar />
      {/* Using flex-1 and overflow-hidden here is key. 
         It ensures the ChatInterface takes up the rest of the screen 
         without pushing the Navbar off the top.
      */}
      <div className="flex-1 overflow-y-auto animate-in fade-in duration-700">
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
  tooltip,
}: {
  label: string;
  count?: number;
  icon?: React.ReactNode;
  iconColor?: string;
  tooltip?: string;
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
      {tooltip && (
        <span className="group/cardinfo relative ml-auto flex items-center cursor-default">
          <span className="flex h-4 w-4 items-center justify-center rounded-full" style={{ color: "rgba(255,255,255,0.25)", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)" }}>
            <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
          </span>
          <div className="pointer-events-none absolute right-0 top-full mt-2 w-64 rounded-xl px-3.5 py-3 opacity-0 group-hover/cardinfo:opacity-100 transition-opacity duration-150 z-50"
            style={{ background: "rgba(12,14,22,0.98)", border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 8px 32px rgba(0,0,0,0.5)" }}>
            <p className="text-[11px] leading-relaxed" style={{ color: "rgba(255,255,255,0.65)" }}>{tooltip}</p>
          </div>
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
  maxLength,
}: {
  label: string | React.ReactNode;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  required?: boolean;
  w?: string;
  grow?: boolean;
  maxLength?: number;
}) {
  return (
    <div className={grow ? "flex-1 min-w-0" : ""}>
      <label className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-[0.14em]" style={{ color: "white", opacity: 0.7 }}>
        <span>{label}</span>
        {maxLength && (
          <span className="font-mono normal-case tracking-normal" style={{ opacity: value.length >= maxLength ? 1 : 0.4, color: value.length >= maxLength ? "rgba(248,113,113,0.9)" : "inherit" }}>
            {value.length}/{maxLength}
          </span>
        )}
      </label>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        required={required}
        maxLength={maxLength}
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
  className,
  size = "default",
}: {
  children: ReactNode;
  type?: "submit" | "button";
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
  size?: "small" | "default";
}) {
  const sizeClasses = {
    small: "h-6 px-2 py-1 text-xs",
    default: "h-[36px] px-4 text-[11px]",
  };

  return (
    <button
      type={type ?? "button"}
      onClick={onClick}
      disabled={disabled}
      className={`${sizeClasses[size]} rounded-lg font-semibold transition-all duration-200 disabled:opacity-40 ${className || ""}`}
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

/** Confirmation modal — replaces browser confirm() */
export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = "Delete",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60" onClick={onCancel} />
      <div
        className="relative w-full max-w-sm rounded-2xl p-6 flex flex-col gap-5 animate-fadeIn"
        style={{
          background: "rgba(15, 23, 42, 0.97)",
          border: "1px solid rgba(255,255,255,0.08)",
          backdropFilter: "blur(16px)",
          boxShadow: "0 20px 60px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.05)",
        }}
      >
        <div className="flex flex-col gap-1.5">
          <p className="text-[15px] font-semibold" style={{ color: "rgba(255,255,255,0.95)" }}>{title}</p>
          {description && (
            <p className="text-[12px] leading-relaxed" style={{ color: "rgba(255,255,255,0.45)" }}>{description}</p>
          )}
        </div>
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-8 px-4 rounded-lg text-[12px] font-medium transition-all duration-150"
            style={{
              background: "rgba(255,255,255,0.06)",
              border: "1px solid rgba(255,255,255,0.1)",
              color: "rgba(255,255,255,0.7)",
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(255,255,255,0.1)"; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = "rgba(255,255,255,0.06)"; }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="h-8 px-4 rounded-lg text-[12px] font-semibold transition-all duration-150"
            style={{
              background: "rgba(239,68,68,0.18)",
              border: "1px solid rgba(239,68,68,0.35)",
              color: "rgb(252,165,165)",
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(239,68,68,0.28)"; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = "rgba(239,68,68,0.18)"; }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

