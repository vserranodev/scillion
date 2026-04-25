"use client";

import { useState } from "react";
import type { StockRead } from "@/lib/api";
import { createStock, updateStock } from "@/lib/api";
import { GoldBtn, Input } from "./ui";

function HoverInfo({ text }: { text: string }) {
  return (
    <div className="relative group/info inline-flex ml-1 mb-0.5">
      <button type="button" className="flex h-4 w-4 items-center justify-center rounded-full bg-white/5 border border-white/10 text-white/40 hover:text-white/70 hover:bg-white/10 transition-all">
        <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
      </button>
      <div className="pointer-events-none absolute top-full right-0 mt-2 w-56 opacity-0 group-hover/info:opacity-100 transition-opacity z-50">
        <div className="ml-auto mr-1 w-2 h-2 -mb-1 rotate-45" style={{ background: "var(--bg-overlay)", borderLeft: "1px solid rgba(var(--fg-rgb),0.1)", borderTop: "1px solid rgba(var(--fg-rgb),0.1)" }} />
        <div className="rounded-xl px-3 py-2.5 text-[11px] leading-relaxed text-white/70" style={{ background: "var(--bg-overlay)", border: "1px solid rgba(var(--fg-rgb),0.1)", boxShadow: "0 8px 32px rgba(0,0,0,0.4)" }}>{text}</div>
      </div>
    </div>
  );
}

type Props =
  | { mode: "create"; stateId: number; onClose: () => void; onSaved: () => void; suggestedName?: string; suggestedValue?: string; suggestedDescription?: string }
  | { mode: "edit"; stock: StockRead; onClose: () => void; onSaved: () => void; suggestedName?: string; suggestedValue?: string; suggestedDescription?: string };

export function EditStockModal(props: Props) {
  const { onClose, onSaved } = props;
  const suggestedName = "suggestedName" in props ? props.suggestedName : undefined;
  const suggestedValue = "suggestedValue" in props ? props.suggestedValue : undefined;
  const suggestedDescription = "suggestedDescription" in props ? props.suggestedDescription : undefined;
  const isCreate = props.mode === "create";
  const [name, setName] = useState(isCreate ? (suggestedName ?? "") : (suggestedName ?? props.stock.name));
  const [value, setValue] = useState(isCreate ? (suggestedValue ?? "0") : (suggestedValue ?? String(props.stock.initial_value)));
  const [deviation, setDeviation] = useState(isCreate ? "0" : String((props.stock.deviation ?? 0) * 100));
  const [description, setDescription] = useState(isCreate ? (suggestedDescription ?? "") : (suggestedDescription ?? props.stock.description ?? ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);

    const dev = Math.max(0, Math.min(1, (parseFloat(deviation) || 0) / 100));

    if (props.mode === "edit") {
      const result = await updateStock({
        path: { stock_id: props.stock.id },
        body: { name: name.trim(), initial_value: parseFloat(value) || 0, deviation: dev, description: description.trim() || null },
      });
      if (result.error) { setError("Failed to update stock."); setBusy(false); return; }
    } else {
      const result = await createStock({
        body: { state_id: props.stateId, name: name.trim(), initial_value: parseFloat(value) || 0, deviation: dev, description: description.trim() || null },
      });
      if (result.error) { setError("Failed to create stock."); setBusy(false); return; }
    }

    setBusy(false);
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center dv-overlay-in p-4" onClick={onClose}>
      <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }} />
      <div
        className="relative w-full max-w-md rounded-2xl p-6 space-y-4 dv-scale-in"
        style={{ background: "var(--bg-raised)", border: "1px solid var(--border-subtle)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-[14px] font-semibold" style={{ color: "var(--fg)" }}>
            {props.mode === "edit" ? "Edit stock" : "New stock"}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-[18px] leading-none transition-opacity duration-150"
            style={{ color: "var(--fg)", opacity: 0.4 }}
            onMouseEnter={(e) => (e.currentTarget.style.opacity = "1")}
            onMouseLeave={(e) => (e.currentTarget.style.opacity = "0.4")}
          >
            ×
          </button>
        </div>

        {error && <p className="text-[12px]" style={{ color: "var(--error)" }}>{error}</p>}

        <div className="flex items-end gap-2.5">
          <Input label="Name" value={name} onChange={setName} placeholder="population" grow required maxLength={30} />
          <div className="flex flex-col">
            <div className="flex items-center mb-1.5"><span className="text-[10px] font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--fg)", opacity: 0.7 }}>Value</span><HoverInfo text="The starting amount of this stock at time zero. For example, a population stock might start at 10,000." /></div>
            <input type="number" step="any" value={value} onChange={(e) => setValue(e.target.value)} placeholder="100" className="w-24 h-10 rounded-lg px-3 text-[12px] font-mono bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-white/85 outline-none focus:border-[rgba(var(--accent-rgb),0.35)]" />
          </div>
          <div className="flex flex-col">
            <div className="flex items-center mb-1.5"><span className="text-[10px] font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--fg)", opacity: 0.7 }}>Deviation</span><HoverInfo text="Monte Carlo uncertainty range. A 35% deviation means the simulation will sample this stock's initial value from ±35% around the set value across runs, letting you explore how sensitive outcomes are to this variable." /></div>
            <input type="number" step="any" value={deviation} onChange={(e) => setDeviation(e.target.value)} placeholder="35" className="w-20 h-10 rounded-lg px-3 text-[12px] font-mono bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-white/85 outline-none focus:border-[rgba(var(--accent-rgb),0.35)]" />
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-widest" style={{ color: "var(--fg)", opacity: 0.5 }}>
            Description <span style={{ fontWeight: 400, opacity: 0.5 }}>(optional)</span>
          </label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What this stock represents…"
            rows={2}
            className="w-full rounded-lg px-3 py-2 text-[12px] resize-none transition-all"
            style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", color: "rgba(var(--fg-rgb),0.85)", outline: "none", fontFamily: "inherit" }}
            onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(var(--accent-rgb), 0.35)")}
            onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-subtle)")}
          />
        </div>

        <div className="flex justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="h-[36px] rounded-lg px-4 text-[12px] font-medium transition-all duration-200"
            style={{ color: "var(--fg)", opacity: 0.6, border: "1px solid var(--border-subtle)" }}
            onMouseEnter={(e) => (e.currentTarget.style.opacity = "1")}
            onMouseLeave={(e) => (e.currentTarget.style.opacity = "0.6")}
          >
            Cancel
          </button>
          <GoldBtn type="button" onClick={handleSave} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </GoldBtn>
        </div>
      </div>
    </div>
  );
}
