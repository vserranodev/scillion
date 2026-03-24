"use client";

import { useState } from "react";
import type { StateRead } from "@/lib/api";
import { updateState } from "@/lib/api";
import { GoldBtn, Input } from "./ui";

export function EditStateModal({
  state,
  onClose,
  onSaved,
}: {
  state: StateRead;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(state.name ?? "");
  const [description, setDescription] = useState(state.description ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);

    const result = await updateState({
      path: { state_id: state.id },
      body: {
        name: name.trim(),
        description: description.trim() || null,
      },
    });

    if (result.error) {
      setError("Failed to update state.");
      setBusy(false);
      return;
    }

    setBusy(false);
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center px-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
      <div
        className="relative w-full max-w-lg rounded-2xl p-5"
        style={{ background: "var(--bg-raised)", border: "1px solid var(--border-default)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-[14px] font-semibold" style={{ color: "white" }}>Edit state</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-[15px]"
            style={{ color: "white", opacity: 0.6 }}
          >
            ✕
          </button>
        </div>

        {error && <p className="mb-3 text-[12px]" style={{ color: "var(--error)" }}>{error}</p>}

        <div className="space-y-3">
          <Input label="Name" value={name} onChange={setName} required grow />
          <Input label="Description" value={description} onChange={setDescription} grow />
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
