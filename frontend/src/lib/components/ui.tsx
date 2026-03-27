"use client";

import { ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { clearAccessToken } from "@/lib/utils";
import { useEffect, useState } from "react";

/* ═══════════════════════════════════════════════════
   TYPES
   ═══════════════════════════════════════════════════ */

export type Operand = { kind: "stock" | "aux"; id: number; name: string };

/* ═══════════════════════════════════════════════════
   LAYOUT
   ═══════════════════════════════════════════════════ */
export function Navbar({ rightSlot }: { rightSlot?: ReactNode }) {
  const router = useRouter();
  // Empezamos en false siempre
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  useEffect(() => {
    // Función para verificar el token de forma segura
    const checkAuth = () => {
      const token = localStorage.getItem("dotvector_access_token");
      // Verificamos que exista y que no sea una cadena de texto "null" o "undefined"
      if (token && token !== "undefined" && token !== "null" && token.length > 10) {
        setIsAuthenticated(true);
      } else {
        setIsAuthenticated(false);
      }
    };

    checkAuth();
    
    // Opcional: Escuchar cambios en el storage por si abres otra pestaña
    window.addEventListener('storage', checkAuth);
    return () => window.removeEventListener('storage', checkAuth);
  }, []);

  const handleLogout = () => {
    clearAccessToken();
    setIsAuthenticated(false);
    router.push("/");
    // El refresh es clave para que el middleware actúe
    setTimeout(() => {
        router.refresh();
    }, 100);
  };

  return (
    <nav
      className="sticky top-0 z-50 backdrop-blur-xl"
      style={{
        background: "linear-gradient(180deg, rgba(7, 10, 20, 0.92) 0%, rgba(7, 10, 20, 0.82) 100%)",
        borderBottom: "1px solid rgba(255,255,255,0.08)",
      }}
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6 h-[52px]">
        <Link
          href={isAuthenticated ? "/dashboard" : "/"}
          className="flex items-center gap-0.5 text-[14px] font-semibold tracking-tight transition-opacity hover:opacity-80"
          style={{ color: "white" }}
        >
          <span style={{ color: "var(--accent)" }}>*</span>dotvector
        </Link>
        
        <div className="flex items-center gap-6">
          {rightSlot}
          
          {/* Solo renderiza el botón si el estado es explícitamente true */}
          {isAuthenticated === true && (
            <button
              onClick={handleLogout}
              className="group flex items-center gap-2.5 text-[11px] font-medium transition-all duration-200"
              style={{ color: "rgba(255,255,255,0.45)" }}
              onMouseEnter={(e) => (e.currentTarget.style.color = "white")}
              onMouseLeave={(e) => (e.currentTarget.style.color = "rgba(255,255,255,0.45)")}
            >
              <div 
                className="flex h-6 w-6 items-center justify-center rounded-md border border-white/5 bg-white/5 transition-all duration-200 group-hover:bg-white/10 group-hover:border-white/10"
              >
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

/** Page shell with nav */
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
  icon?: string;
  iconColor?: string;
}) {
  return (
    <div className="flex items-center gap-2.5 mb-3.5">
      {icon && (
        <span className="text-[12px]" style={{ color: iconColor ?? "var(--accent)" }}>
          {icon}
        </span>
      )}
      <h2
        className="text-[10px] font-semibold uppercase tracking-[0.14em]"
        style={{ color: "white", opacity: 0.82 }}
      >
        {label}
      </h2>
      {count !== undefined && (
        <span
          className="rounded-full px-2 py-[1px] text-[10px] font-semibold tabular-nums"
          style={{ background: "rgba(255,255,255,0.06)", color: "white", opacity: 0.88, border: "1px solid rgba(255,255,255,0.12)" }}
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
      className="flex items-center gap-3 px-1.5 py-2 rounded-md transition-colors duration-150"
      style={{
        borderBottom: last ? "none" : "1px solid var(--border-subtle)",
      }}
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
      style={{ background: "rgba(255,255,255,0.06)", color: "white", opacity: 0.85, border: "1px solid rgba(255,255,255,0.1)" }}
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
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-[12px] leading-none transition-all duration-200"
      style={{
        color: "white",
        background: "transparent",
        opacity: 0.62,
        border: "1px solid transparent",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.color = "var(--accent)";
        e.currentTarget.style.opacity = "1";
        e.currentTarget.style.borderColor = "rgba(212, 168, 67, 0.35)";
        e.currentTarget.style.background = "rgba(212, 168, 67, 0.08)";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.color = "white";
        e.currentTarget.style.opacity = "0.58";
        e.currentTarget.style.borderColor = "transparent";
        e.currentTarget.style.background = "transparent";
      }}
    >
      <span style={{ display: "inline-block", transform: "scaleX(-1)" }}>✎</span>
    </button>
  );
}

/** Delete button (×) */
export function DelBtn({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-[14px] leading-none transition-all duration-200"
      style={{ color: "white", opacity: 0.62, border: "1px solid transparent" }}
      onMouseEnter={(e) => {
        e.currentTarget.style.color = "var(--error)";
        e.currentTarget.style.opacity = "1";
        e.currentTarget.style.borderColor = "rgba(248, 113, 113, 0.35)";
        e.currentTarget.style.background = "rgba(248, 113, 113, 0.09)";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.color = "white";
        e.currentTarget.style.opacity = "0.5";
        e.currentTarget.style.borderColor = "transparent";
        e.currentTarget.style.background = "transparent";
      }}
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
        className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.14em]"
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
        className={`${w ?? "w-full"} h-[36px] rounded-lg px-3 text-[12px] transition-all duration-200`}
        style={{
          background: "rgba(255,255,255,0.018)",
          border: "1px solid rgba(255,255,255,0.12)",
          color: "white",
        }}
        onFocus={(e) => {
          e.currentTarget.style.borderColor = "rgba(212, 168, 67, 0.45)";
          e.currentTarget.style.boxShadow = "0 0 0 3px rgba(212, 168, 67, 0.12)";
        }}
        onBlur={(e) => {
          e.currentTarget.style.borderColor = "var(--border-default)";
          e.currentTarget.style.boxShadow = "none";
        }}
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
      className="h-[36px] rounded-lg px-4 text-[11px] font-semibold whitespace-nowrap transition-all duration-200 disabled:opacity-40"
      style={{
        background: "var(--accent)",
        color: "var(--bg-base)",
        border: "1px solid rgba(212,168,67,0.5)",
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
      className="mt-4 rounded-xl p-3.5 space-y-2"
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
      <span className="text-[11px] truncate" style={{ color: "white", opacity: accent ? 1 : 0.85 }}>
        {label}
      </span>
      <span
        className="text-[11px] font-mono tabular-nums text-right flex-shrink-0"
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