"use client";

import { useState } from "react";
import type { StateRead } from "@/lib/api";
import { createState, updateState, getStocks, getAuxiliaryVariables, updateStock, updateAuxiliaryVariable } from "@/lib/api";
import { GoldBtn, Input, InfoButton } from "./ui";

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
  const [labels, setLabels] = useState<string[]>(isEdit ? (Array.isArray(props.state.labels?.[0]) ? [] : (props.state.labels as string[] | null) ?? []) : []);
  const [dimensionDeviations, setDimensionDeviations] = useState<(number | undefined)[]>(isEdit ? (props.state.dimension_deviations ?? []).map((d) => d === 0 ? undefined : d) : []);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [advancedOpenDimensions, setAdvancedOpenDimensions] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetConfirm, setResetConfirm] = useState(false);
  const [resetting, setResetting] = useState(false);

  const dim = Math.max(1, parseInt(dimensionality) || 1);

  function setLabel(index: number, value: string) {
    setLabels((prev) => {
      const next = [...prev];
      next[index] = value;
      return next;
    });
  }

  function setDimensionDeviation(index: number, value: string) {
    setDimensionDeviations((prev) => {
      const next = [...prev];
      next[index] = value === "" ? undefined : parseFloat(value);
      return next;
    });
  }

  function toggleAdvancedForDimension(index: number) {
    setAdvancedOpenDimensions((prev) => {
      const next = new Set(prev);
      next.has(index) ? next.delete(index) : next.add(index);
      return next;
    });
  }

  async function handleResetDeviations() {
    if (!isEdit) return;
    setResetting(true);
    const [stocksRes, auxRes] = await Promise.all([
      getStocks({ query: { state_id: props.state.id } }),
      getAuxiliaryVariables({ query: { state_id: props.state.id } }),
    ]);
    const stocks = stocksRes.data ?? [];
    const auxVars = (auxRes.data ?? []).filter((v) => v.operation === null);
    await Promise.all([
      updateState({ path: { state_id: props.state.id }, body: { dimension_deviations: null } }),
      ...stocks.map((s) => updateStock({ path: { stock_id: s.id }, body: { deviation: 0.25 } })),
      ...auxVars.map((v) => updateAuxiliaryVariable({ path: { variable_id: v.id }, body: { deviation: 0.25 } })),
    ]);
    setDimensionDeviations([]);
    setResetting(false);
    setResetConfirm(false);
  }

  async function handleSave() {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    const resolvedLabels = dim > 1 ? labels.slice(0, dim) : null;
    const resolvedDimensionDeviations = dim > 1 && dimensionDeviations.some((d) => d !== undefined && d !== 0)
      ? Array.from({ length: dim }, (_, i) => dimensionDeviations[i] ?? 0)
      : null;

    if (props.mode === "edit") {
      const result = await updateState({
        path: { state_id: props.state.id },
        body: { name: name.trim(), description: description.trim() || null, dimensionality: dim, labels: resolvedLabels, dimension_deviations: resolvedDimensionDeviations },
      });
      if (result.error) { setError("Failed to update model."); setBusy(false); return; }
    } else {
      const result = await createState({
        body: { name: name.trim(), description: description.trim() || null, dimensionality: dim, labels: resolvedLabels, dimension_deviations: resolvedDimensionDeviations },
      });
      if (result.error) { setError("Failed to create model."); setBusy(false); return; }
    }

    setBusy(false);
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-[70] overflow-y-auto flex p-6 dv-overlay-in" onClick={onClose}>
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
      <div
        className="relative w-full max-w-lg rounded-2xl p-5 dv-scale-in m-auto"
        style={{ background: "var(--bg-raised)", border: "1px solid var(--border-default)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-[14px] font-semibold" style={{ color: "var(--fg)" }}>
            {props.mode === "edit" ? "Edit model" : "New model"}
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

        {error && <p className="mb-3 text-[12px]" style={{ color: "var(--error)" }}>{error}</p>}

        <div className="space-y-3">
          <Input label="Name" value={name} onChange={setName} required grow />
          <Input label="Description" value={description} onChange={setDescription} grow />
          <div>
            <div className="flex items-center gap-1 mb-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-widest" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>Dimensions</label>
              <InfoButton text="Number of independent paths to simulate in parallel. Each dimension starts from the same initial values (plus any deviation) and evolves independently." />
            </div>
            <Input label="" value={dimensionality} onChange={setDimensionality} placeholder="1" w="w-28" />
          </div>

          {dim > 1 && (
            <div style={{ border: "1px solid rgba(var(--fg-rgb),0.08)", borderRadius: "10px", overflow: "hidden" }}>
              <button
                type="button"
                onClick={() => setLabelsOpen((prev) => !prev)}
                className="w-full flex items-center justify-between px-3 py-2 text-[11px] font-semibold uppercase tracking-widest transition-colors duration-150"
                style={{ color: "rgba(var(--fg-rgb),0.5)", background: "rgba(var(--fg-rgb),0.02)" }}
              >
                <span>Labels</span>
                <span style={{ opacity: 0.4 }}>{labelsOpen ? "▲" : "▼"}</span>
              </button>
              {labelsOpen && (
                <div className="px-3 py-2 space-y-3 max-h-64 overflow-y-auto">
                  {Array.from({ length: dim }, (_, i) => (
                    <div key={i} className="space-y-1">
                      <input
                        type="text"
                        value={labels[i] ?? ""}
                        onChange={(e) => setLabel(i, e.target.value)}
                        placeholder={`Dimension ${i + 1}`}
                        className="w-full h-[32px] rounded-lg px-3 text-[12px] transition-all duration-200"
                        style={{ background: "rgba(var(--fg-rgb),0.018)", border: "1px solid rgba(var(--fg-rgb),0.10)", color: "rgba(var(--fg-rgb),1)" }}
                      />
                      <button
                        type="button"
                        onClick={() => toggleAdvancedForDimension(i)}
                        className="text-[10px] font-medium px-1 transition-opacity duration-150"
                        style={{ color: "rgba(var(--fg-rgb),0.35)" }}
                      >
                        Advanced {advancedOpenDimensions.has(i) ? "▲" : "▼"}
                      </button>
                      {advancedOpenDimensions.has(i) && (
                        <div className="flex items-center gap-2 pl-1">
                          <span className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: "rgba(var(--fg-rgb),0.4)" }}>Dimension deviation</span>
                          <input
                            type="number"
                            value={dimensionDeviations[i] ?? ""}
                            onChange={(e) => setDimensionDeviation(i, e.target.value)}
                            placeholder="%"
                            step="0.01"
                            min="-1"
                            max="1"
                            className="w-20 h-[28px] rounded-lg px-2 text-[11px]"
                            style={{ background: "rgba(var(--fg-rgb),0.018)", border: "1px solid rgba(var(--fg-rgb),0.10)", color: "rgba(var(--fg-rgb),1)" }}
                          />
                          <InfoButton text="Deviation offset for this specific dimension, added on top of each variable's own deviation. Effective deviation = variable deviation + this indicated deviation." align="center" />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="mt-4 flex items-center justify-between gap-2">
          {isEdit && (
            <div className="flex items-center gap-2">
              {resetConfirm ? (
                <>
                  <span className="text-[11px]" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>Reset all deviations to 25%?</span>
                  <button
                    type="button"
                    onClick={handleResetDeviations}
                    disabled={resetting}
                    className="h-[28px] rounded-lg px-2.5 text-[11px] font-medium"
                    style={{ background: "rgba(251,146,60,0.15)", border: "1px solid rgba(251,146,60,0.4)", color: "rgb(251,146,60)" }}
                  >
                    {resetting ? "Resetting…" : "Confirm"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setResetConfirm(false)}
                    className="h-[28px] rounded-lg px-2.5 text-[11px] font-medium"
                    style={{ color: "rgba(var(--fg-rgb),0.5)", border: "1px solid rgba(var(--fg-rgb),0.12)" }}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setResetConfirm(true)}
                  className="h-[28px] rounded-lg px-2.5 text-[11px] font-medium transition-opacity duration-150"
                  style={{ color: "rgba(var(--fg-rgb),0.4)", border: "1px solid rgba(var(--fg-rgb),0.1)" }}
                  onMouseEnter={(e) => (e.currentTarget.style.opacity = "1")}
                  onMouseLeave={(e) => (e.currentTarget.style.opacity = "0.7")}
                >
                  Reset
                </button>
              )}
            </div>
          )}
          <div className="flex gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="h-[36px] rounded-lg px-3 text-[12px] font-medium"
              style={{ color: "var(--fg)", opacity: 0.7, border: "1px solid var(--border-default)" }}
            >
              Cancel
            </button>
            <GoldBtn type="button" onClick={handleSave} disabled={busy || !name.trim()}>
              {busy ? "Saving…" : "Save"}
            </GoldBtn>
          </div>
        </div>
      </div>
    </div>
  );
}
