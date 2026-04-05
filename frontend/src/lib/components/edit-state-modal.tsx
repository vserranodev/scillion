"use client";

import { useState } from "react";
import type { StateRead } from "@/lib/api";
import { createState, updateState } from "@/lib/api";
import { GoldBtn, Input } from "./ui";

type Props =
  | { mode: "create"; onClose: () => void; onSaved: () => void; suggestedName?: string; suggestedDescription?: string }
  | { mode: "edit"; state: StateRead; onClose: () => void; onSaved: () => void; suggestedName?: string; suggestedDescription?: string };

export function EditStateModal(props: Props) {
  const { onClose, onSaved } = props;
  const suggestedName = "suggestedName" in props ? props.suggestedName : undefined;
  const suggestedDesc = "suggestedDescription" in props ? props.suggestedDescription : undefined;
  const isEdit = props.mode === "edit";
  const [name, setName] = useState(isEdit ? props.state.name ?? "" : (suggestedName ?? ""));
  const [description, setDescription] = useState(isEdit ? (suggestedDesc ?? props.state.description ?? "") : (suggestedDesc ?? ""));
  const [dimensionality, setDimensionality] = useState(isEdit ? String(props.state.dimensionality ?? 1) : "1");
  const [randomness, setRandomness] = useState(isEdit ? String((props.state.randomness ?? 0) * 100) : "0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    const dim = Math.max(1, parseInt(dimensionality) || 1);
    const rand = Math.max(0, Math.min(1, (parseFloat(randomness) || 0) / 100));

    if (props.mode === "edit") {
      const result = await updateState({
        path: { state_id: props.state.id },
        body: { name: name.trim(), description: description.trim() || null, dimensionality: dim, randomness: rand },
      });
      if (result.error) { setError("Failed to update state."); setBusy(false); return; }
    } else {
      const result = await createState({
        body: { name: name.trim(), description: description.trim() || null, dimensionality: dim, randomness: rand },
      });
      if (result.error) { setError("Failed to create state."); setBusy(false); return; }
    }

    setBusy(false);
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center px-4 dv-overlay-in" onClick={onClose}>
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
      <div
        className="relative w-full max-w-lg rounded-2xl p-5 dv-scale-in"
        style={{ background: "var(--bg-raised)", border: "1px solid var(--border-default)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-[14px] font-semibold" style={{ color: "white" }}>
            {props.mode === "edit" ? "Edit state" : "New state"}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-[18px] leading-none transition-opacity duration-150"
            style={{ color: "white", opacity: 0.4 }}
            onMouseEnter={(e) => (e.currentTarget.style.opacity = "1")}
            onMouseLeave={(e) => (e.currentTarget.style.opacity = "0.4")}
          >
            ×
          </button>
        </div>

        {error && <p className="mb-3 text-[12px]" style={{ color: "var(--error)" }}>{error}</p>}

        <div className="space-y-3">
          <Input label="Name" value={name} onChange={setName} required grow />
          <Input label="Description" value={description} onChange={setDescription} grow />
          <div className="flex gap-2">
            <Input label="Dimensionality" value={dimensionality} onChange={setDimensionality} placeholder="1" w="w-28" />
            <Input label="Randomness (%)" value={randomness} onChange={setRandomness} placeholder="0" w="w-28" />
          </div>
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-[36px] rounded-lg px-3 text-[12px] font-medium"
            style={{ color: "white", opacity: 0.7, border: "1px solid var(--border-default)" }}
          >
            Cancel
          </button>
          <GoldBtn type="button" onClick={handleSave} disabled={busy || !name.trim()}>
            {busy ? "Saving…" : "Save"}
          </GoldBtn>
        </div>
      </div>
    </div>
  );
}
