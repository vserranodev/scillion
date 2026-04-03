"use client";

import type { StockRead, AuxiliaryVariableRead } from "@/lib/api";
import type { Operand } from "./ui";

/** Chip-based operand selector for flows & aux variables.
 *  Clicking a name chip adds it as the next xN operand and optionally
 *  calls onInsert("xN") so the parent can append it to the formula input.
 */
export function OperandPicker({
  operands,
  onChange,
  stocks,
  auxVars,
  onInsert,
}: {
  operands: Operand[];
  onChange: (ops: Operand[]) => void;
  stocks: StockRead[];
  auxVars: AuxiliaryVariableRead[];
  onInsert?: (token: string) => void;
}) {
  function handleAdd(kind: "stock" | "aux", id: number, name: string) {
    const nextIdx = operands.length;
    onChange([...operands, { kind, id, name }]);
    onInsert?.(`x${nextIdx}`);
  }

  function handleRemove(idx: number) {
    onChange(operands.filter((_, i) => i !== idx));
  }

  const chipBase: React.CSSProperties = {
    background: "var(--bg-surface)",
    border: "1px solid var(--border-subtle)",
    color: "rgba(255,255,255,0.75)",
    cursor: "pointer",
    transition: "border-color 150ms, color 150ms",
  };

  return (
    <div className="space-y-2">
      {/* Selected operands — legend: x0 = name, x1 = name … */}
      {operands.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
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
              <span style={{ color: "var(--accent)", opacity: 0.8 }}>x{i}</span>
              <span style={{ opacity: 0.35 }}>=</span>
              <span
                className="flex items-center justify-center rounded px-1 py-[2px] text-[10px]"
                style={{
                  background: op.kind === "stock" ? "rgba(52,211,153,0.1)" : "rgba(129,140,248,0.1)",
                  color: op.kind === "stock" ? "var(--success)" : "var(--info)",
                  width: 18, height: 18,
                }}
              >
                {op.kind === "stock" ? (
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                  </svg>
                ) : (
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9" /><line x1="12" y1="7" x2="12" y2="17" /><line x1="7" y1="12" x2="17" y2="12" />
                  </svg>
                )}
              </span>
              <span>{op.name}</span>
              <button
                type="button"
                onClick={() => handleRemove(i)}
                className="ml-0.5 leading-none transition-colors duration-150"
                style={{ fontSize: 13, color: "white", opacity: 0.3 }}
                onMouseEnter={(e) => { e.currentTarget.style.color = "var(--error)"; e.currentTarget.style.opacity = "1"; }}
                onMouseLeave={(e) => { e.currentTarget.style.color = "white"; e.currentTarget.style.opacity = "0.3"; }}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Available chips — scrollable, grouped by type */}
      {(stocks.length > 0 || auxVars.length > 0) && (
        <div className="rounded-lg" style={{ background: "rgba(255,255,255,0.02)", border: "1px solid var(--border-subtle)" }}>
          <p className="px-2 pt-2 pb-1 text-[9px] font-semibold uppercase tracking-widest" style={{ color: "rgba(255,255,255,0.3)" }}>
            Click to add to formula
          </p>
          <div className="overflow-y-auto px-2 pb-2 space-y-2" style={{ maxHeight: 96 }}>
            {stocks.length > 0 && (
              <div>
                <p className="text-[9px] uppercase tracking-widest mb-1" style={{ color: "rgba(52,211,153,0.5)" }}>Stocks</p>
                <div className="flex flex-wrap gap-1">
                  {stocks.map((s) => (
                    <button
                      key={`s-${s.id}`}
                      type="button"
                      onClick={() => handleAdd("stock", s.id, s.name)}
                      className="rounded px-2 py-0.5 text-[11px] font-medium"
                      style={chipBase}
                      onMouseEnter={(e) => { e.currentTarget.style.borderColor = "rgba(52,211,153,0.4)"; e.currentTarget.style.color = "var(--success)"; }}
                      onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--border-subtle)"; e.currentTarget.style.color = "rgba(255,255,255,0.75)"; }}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {auxVars.length > 0 && (
              <div>
                <p className="text-[9px] uppercase tracking-widest mb-1" style={{ color: "rgba(129,140,248,0.5)" }}>Variables</p>
                <div className="flex flex-wrap gap-1">
                  {auxVars.map((a) => (
                    <button
                      key={`a-${a.id}`}
                      type="button"
                      onClick={() => handleAdd("aux", a.id, a.name)}
                      className="rounded px-2 py-0.5 text-[11px] font-medium"
                      style={chipBase}
                      onMouseEnter={(e) => { e.currentTarget.style.borderColor = "rgba(129,140,248,0.4)"; e.currentTarget.style.color = "var(--info)"; }}
                      onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--border-subtle)"; e.currentTarget.style.color = "rgba(255,255,255,0.75)"; }}
                    >
                      {a.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
