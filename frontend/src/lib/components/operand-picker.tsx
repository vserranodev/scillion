"use client";

import { useState } from "react";
import type { StockRead, AuxiliaryVariableRead } from "@/lib/api";
import type { Operand } from "./ui";

/** Dropdown-based operand selector for flows & aux variables */
export function OperandPicker({
  operands,
  onChange,
  stocks,
  auxVars,
}: {
  operands: Operand[];
  onChange: (ops: Operand[]) => void;
  stocks: StockRead[];
  auxVars: AuxiliaryVariableRead[];
}) {
  const [selected, setSelected] = useState("");

  function handleAdd() {
    if (!selected) return;
    const [kind, idStr] = selected.split(":");
    const id = parseInt(idStr, 10);
    const name =
      kind === "stock"
        ? stocks.find((s) => s.id === id)?.name ?? `stock ${id}`
        : auxVars.find((a) => a.id === id)?.name ?? `aux ${id}`;
    onChange([...operands, { kind: kind as "stock" | "aux", id, name }]);
    setSelected("");
  }

  function handleRemove(idx: number) {
    onChange(operands.filter((_, i) => i !== idx));
  }

  return (
    <div>
      <label
        className="mb-1.5 block text-[11px] font-semibold uppercase tracking-widest"
        style={{ color: "white", opacity: 0.5 }}
      >
        Operands
      </label>

      {/* Chips for selected operands */}
      {operands.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-2">
          {operands.map((op, i) => (
            <span
              key={`${op.kind}-${op.id}-${i}`}
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-mono"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
                color: "white",
              }}
            >
              <span style={{ color: "var(--accent)", opacity: 0.7 }}>x{i}</span>
              <span style={{ opacity: 0.4 }}>→</span>
              <span
                className="flex items-center justify-center text-[10px] rounded px-1 py-[2px]"
                style={{
                  background:
                    op.kind === "stock"
                      ? "rgba(52, 211, 153, 0.1)"
                      : "rgba(129, 140, 248, 0.1)",
                  color: op.kind === "stock" ? "var(--success)" : "var(--info)",
                  width: "18px",
                  height: "18px",
                }}
              >
                {op.kind === "stock" ? (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                  </svg>
                ) : (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9"></circle>
                    <line x1="12" y1="7" x2="12" y2="17"></line>
                    <line x1="7" y1="12" x2="17" y2="12"></line>
                  </svg>
                )}
              </span>
              <span>{op.name}</span>
              <button
                type="button"
                onClick={() => handleRemove(i)}
                className="ml-0.5 text-[12px] leading-none transition-colors duration-150"
                style={{ color: "white", opacity: 0.3 }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.color = "var(--error)";
                  e.currentTarget.style.opacity = "1";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.color = "white";
                  e.currentTarget.style.opacity = "0.3";
                }}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Dropdown + add button */}
      <div className="flex items-center gap-2">
        <select
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
          className="flex-1 h-[34px] rounded-lg px-3 text-[12px] transition-all duration-200"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
            color: "white",
          }}
          onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(212, 168, 67, 0.35)")}
          onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-subtle)")}
        >
          <option value="">Select stock or aux var…</option>
          {stocks.length > 0 && (
            <optgroup label="Stocks">
              {stocks.map((s) => (
                <option key={`s-${s.id}`} value={`stock:${s.id}`}>
                  {s.name} (stock)
                </option>
              ))}
            </optgroup>
          )}
          {auxVars.length > 0 && (
            <optgroup label="Auxiliary Variables">
              {auxVars.map((a) => (
                <option key={`a-${a.id}`} value={`aux:${a.id}`}>
                  {a.name} (aux)
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <button
          type="button"
          onClick={handleAdd}
          disabled={!selected}
          className="h-[34px] rounded-lg px-3 text-[11px] font-semibold transition-all duration-200 disabled:opacity-30"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
            color: "white",
          }}
          onMouseEnter={(e) => {
            if (selected) e.currentTarget.style.borderColor = "rgba(212, 168, 67, 0.35)";
          }}
          onMouseLeave={(e) => (e.currentTarget.style.borderColor = "var(--border-subtle)")}
        >
          + Add
        </button>
      </div>
    </div>
  );
}
