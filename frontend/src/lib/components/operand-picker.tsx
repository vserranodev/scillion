"use client";

import type { ParameterRead } from "@/lib/api";
import type { Operand } from "./ui";

/** Chip-based operand selector for stateless and stateful parameters.
 *  Clicking a name chip adds it as the next xN operand and optionally
 *  calls onInsert("xN") so the parent can append it to the operation input.
 */
export function OperandPicker({
  operands,
  onChange,
  stateful_parameters,
  stateless_parameters,
  onInsert,
}: {
  operands: Operand[];
  onChange: (ops: Operand[]) => void;
  stateful_parameters: ParameterRead[];
  stateless_parameters: ParameterRead[];
  onInsert?: (token: string) => void;
}) {
  function handleAdd(kind: "stateful" | "stateless", id: number, name: string) {
    onChange([...operands, { kind, id, name }]);
    onInsert?.(name);
  }

  function handleRemove(idx: number) {
    onChange(operands.filter((_, i) => i !== idx));
  }

  const stockColor = "rgba(245,158,11,0.95)";
  const paramColor = "rgba(96,165,250,0.95)";

  return (
    <div className="space-y-2">
      {/* Selected operands */}
      {operands.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {operands.map((op, i) => {
            const color = op.kind === "stateful" ? stockColor : paramColor;
            return (
              <span
                key={`${op.kind}-${op.id}-${i}`}
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-mono"
                style={{
                  background: op.kind === "stateful" ? "rgba(245,158,11,0.08)" : "rgba(96,165,250,0.08)",
                  border: `1px solid ${op.kind === "stateful" ? "rgba(245,158,11,0.25)" : "rgba(96,165,250,0.25)"}`,
                }}
              >
                <span
                  className="flex items-center justify-center rounded"
                  style={{ color, width: 14, height: 14 }}
                >
                  {op.kind === "stateful" ? (
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="2" y="7" width="20" height="14" rx="2" ry="2" /><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" /><line x1="12" y1="12" x2="12" y2="17" /><line x1="9" y1="14.5" x2="15" y2="14.5" />
                    </svg>
                  ) : (
                    <span className="text-[11px] font-serif leading-none">ƒ</span>
                  )}
                </span>
                <span style={{ color }}>{op.name}</span>
                <button
                  type="button"
                  onClick={() => handleRemove(i)}
                  className="ml-0.5 leading-none transition-colors duration-150"
                  style={{ fontSize: 13, color: "var(--fg)", opacity: 0.3 }}
                  onMouseEnter={(e) => { e.currentTarget.style.color = "var(--error)"; e.currentTarget.style.opacity = "1"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.color = "var(--fg)"; e.currentTarget.style.opacity = "0.3"; }}
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
      )}

      {/* Available chips — scrollable, grouped by type */}
      {(stateful_parameters.length > 0 || stateless_parameters.length > 0) && (
        <div className="rounded-lg" style={{ background: "rgba(var(--fg-rgb),0.02)", border: "1px solid var(--border-subtle)" }}>
          <p className="px-2 pt-2 pb-1 text-[9px] font-semibold uppercase tracking-widest" style={{ color: "rgba(var(--fg-rgb),0.58)" }}>
            Click to add to operation
          </p>
          <div className="overflow-y-auto px-2 pb-2 space-y-2" style={{ maxHeight: 96 }}>
            {stateful_parameters.length > 0 && (
              <div>
                <p className="text-[9px] uppercase tracking-widest mb-1" style={{ color: "rgba(245,158,11,0.55)" }}>Stateful</p>
                <div className="flex flex-wrap gap-1">
                  {stateful_parameters.map((s) => (
                    <button
                      key={`s-${s.id}`}
                      type="button"
                      onClick={() => handleAdd("stateful", s.id, s.name)}
                      className="rounded px-2 py-0.5 text-[11px] font-medium"
                      style={{
                        background: "var(--bg-surface)",
                        border: "1px solid var(--border-subtle)",
                        color: stockColor,
                        cursor: "pointer",
                        transition: "border-color 150ms",
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.borderColor = "rgba(245,158,11,0.4)"; }}
                      onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--border-subtle)"; }}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {stateless_parameters.length > 0 && (
              <div>
                <p className="text-[9px] uppercase tracking-widest mb-1" style={{ color: "rgba(96,165,250,0.55)" }}>Stateless</p>
                <div className="flex flex-wrap gap-1">
                  {stateless_parameters.map((a) => (
                    <button
                      key={`a-${a.id}`}
                      type="button"
                      onClick={() => handleAdd("stateless", a.id, a.name)}
                      className="rounded px-2 py-0.5 text-[11px] font-medium"
                      style={{
                        background: "var(--bg-surface)",
                        border: "1px solid var(--border-subtle)",
                        color: paramColor,
                        cursor: "pointer",
                        transition: "border-color 150ms",
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.borderColor = "rgba(96,165,250,0.4)"; }}
                      onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--border-subtle)"; }}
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
