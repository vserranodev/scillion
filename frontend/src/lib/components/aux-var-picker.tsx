"use client";

import { useState } from "react";
import type { AuxiliaryVariableRead } from "@/lib/api";

/** Multi-select picker for auxiliary variables (used in optimization params) */
export function AuxVarPicker({
  label,
  selectedIds,
  onChange,
  auxVars,
}: {
  label: string;
  selectedIds: number[];
  onChange: (ids: number[]) => void;
  auxVars: AuxiliaryVariableRead[];
}) {
  const [selected, setSelected] = useState("");

  function handleAdd() {
    if (!selected) return;
    const id = parseInt(selected, 10);
    if (!selectedIds.includes(id)) {
      onChange([...selectedIds, id]);
    }
    setSelected("");
  }

  function handleRemove(id: number) {
    onChange(selectedIds.filter((i) => i !== id));
  }

  return (
    <div>
      <label
        className="mb-1.5 block text-[11px] font-semibold uppercase tracking-widest"
        style={{ color: "var(--fg)", opacity: 0.5 }}
      >
        {label}
      </label>

      {selectedIds.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-2">
          {selectedIds.map((id) => {
            const av = auxVars.find((a) => a.id === id);
            return (
              <span
                key={id}
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-mono"
                style={{
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border-subtle)",
                  color: "var(--fg)",
                }}
              >
                <span>{av?.name ?? `aux ${id}`}</span>
                <button
                  type="button"
                  onClick={() => handleRemove(id)}
                  className="ml-0.5 text-[12px] leading-none transition-colors duration-150"
                  style={{ color: "var(--fg)", opacity: 0.3 }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.color = "var(--error)";
                    e.currentTarget.style.opacity = "1";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.color = "var(--fg)";
                    e.currentTarget.style.opacity = "0.3";
                  }}
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
      )}

      <div className="flex items-center gap-2">
        <select
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
          className="flex-1 h-[34px] rounded-lg px-3 text-[12px] transition-all duration-200"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
            color: "var(--fg)",
          }}
          onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(129, 140, 248, 0.4)")}
          onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-subtle)")}
        >
          <option value="">Select parameter…</option>
          {auxVars
            .filter((a) => !selectedIds.includes(a.id))
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
        </select>
        <button
          type="button"
          onClick={handleAdd}
          disabled={!selected}
          className="h-[34px] rounded-lg px-3 text-[11px] font-semibold transition-all duration-200 disabled:opacity-30"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
            color: "var(--fg)",
          }}
          onMouseEnter={(e) => {
            if (selected) e.currentTarget.style.borderColor = "rgba(129, 140, 248, 0.4)";
          }}
          onMouseLeave={(e) => (e.currentTarget.style.borderColor = "var(--border-subtle)")}
        >
          + Add
        </button>
      </div>
    </div>
  );
}
