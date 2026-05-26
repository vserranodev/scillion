"use client";

import { useState } from "react";
import type { StateRead } from "@/lib/api";
import { createState, updateState, getStocks, getAuxiliaryVariables, updateStock, updateAuxiliaryVariable } from "@/lib/api";
import { GoldBtn, Input, InfoButton } from "./ui";

type Axis = { size: string; name: string; labels: string[] };

type Props =
  | { mode: "create"; onClose: () => void; onSaved: () => void; suggestedName?: string; suggestedDescription?: string }
  | { mode: "edit"; state: StateRead; onClose: () => void; onSaved: () => void; suggestedName?: string; suggestedDescription?: string };

function initAxes(props: Props): Axis[] {
  if (props.mode === "create") return [{ size: "1", name: "", labels: [] }];
  const d = props.state.dimensionality ?? 1;
  const l = props.state.labels;
  const axisLabels = props.state.axis_labels ?? [];
  if (Array.isArray(d)) {
    return d.map((size, i) => ({
      size: String(size),
      name: axisLabels[i] ?? "",
      labels: Array.isArray(l?.[i]) ? (l![i] as string[]) : [],
    }));
  }
  return [{ size: String(d), name: axisLabels[0] ?? "", labels: Array.isArray(l?.[0]) ? [] : (l as string[] | null) ?? [] }];
}

export function EditStateModal(props: Props) {
  const { onClose, onSaved } = props;
  const isEdit = props.mode === "edit";
  const suggestedName = "suggestedName" in props ? props.suggestedName : undefined;
  const suggestedDesc = "suggestedDescription" in props ? props.suggestedDescription : undefined;

  const [name, setName] = useState(isEdit ? props.state.name ?? "" : (suggestedName ?? ""));
  const [description, setDescription] = useState(isEdit ? (suggestedDesc ?? props.state.description ?? "") : (suggestedDesc ?? ""));
  const [axes, setAxes] = useState<Axis[]>(() => initAxes(props));
  const [dimensionDeviations, setDimensionDeviations] = useState<(number | undefined)[]>(
    isEdit ? (props.state.dimension_deviations ?? []).map((d) => d === 0 ? undefined : d) : []
  );
  const [labelsOpenAxes, setLabelsOpenAxes] = useState<Set<number>>(new Set());
  const [nameEditingAxes, setNameEditingAxes] = useState<Set<number>>(new Set());
  const [advancedOpenSlots, setAdvancedOpenSlots] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetConfirm, setResetConfirm] = useState(false);
  const [resetting, setResetting] = useState(false);

  const axisSize = (ax: Axis) => Math.max(1, parseInt(ax.size) || 1);
  const flatDim = axes.reduce((acc, ax) => acc * axisSize(ax), 1);
  const isMultiAxis = axes.length > 1;

  function setAxisSize(axisIndex: number, value: string) {
    setAxes(prev => prev.map((ax, i) => i === axisIndex ? { ...ax, size: value } : ax));
  }

  function setAxisName(axisIndex: number, value: string) {
    setAxes(prev => prev.map((ax, i) => i === axisIndex ? { ...ax, name: value } : ax));
  }

  function setAxisLabel(axisIndex: number, slotIndex: number, value: string) {
    setAxes(prev => prev.map((ax, i) => {
      if (i !== axisIndex) return ax;
      const next = [...ax.labels];
      next[slotIndex] = value;
      return { ...ax, labels: next };
    }));
  }

  function toggleAxisLabels(axisIndex: number) {
    setLabelsOpenAxes(prev => {
      const next = new Set(prev);
      next.has(axisIndex) ? next.delete(axisIndex) : next.add(axisIndex);
      return next;
    });
  }

  function toggleAdvancedSlot(slotIndex: number) {
    setAdvancedOpenSlots(prev => {
      const next = new Set(prev);
      next.has(slotIndex) ? next.delete(slotIndex) : next.add(slotIndex);
      return next;
    });
  }

  function setDimensionDeviation(index: number, value: string) {
    setDimensionDeviations(prev => {
      const next = [...prev];
      next[index] = value === "" ? undefined : parseFloat(value);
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

    const resolvedDimensionality: number | number[] = isMultiAxis ? axes.map(axisSize) : axisSize(axes[0]);

    const resolvedLabels: string[] | string[][] | null = (() => {
      if (flatDim <= 1) return null;
      if (isMultiAxis) {
        return axes.map((ax, i) =>
          Array.from({ length: axisSize(ax) }, (_, j) => ax.labels[j]?.trim() || `Axis ${i + 1} · ${j + 1}`)
        );
      }
      const size = axisSize(axes[0]);
      const flat = Array.from({ length: size }, (_, i) => axes[0].labels[i] ?? "");
      return flat.some(l => l.trim()) ? flat : null;
    })();

    const resolvedDimensionDeviations = flatDim > 1 && dimensionDeviations.some(d => d !== undefined && d !== 0)
      ? Array.from({ length: flatDim }, (_, i) => dimensionDeviations[i] ?? 0)
      : null;

    const resolvedAxisLabels: string[] | null = (() => {
      const names = axes.map(ax => ax.name.trim());
      return names.some(n => n) ? names : null;
    })();

    const body = {
      name: name.trim(),
      description: description.trim() || null,
      dimensionality: resolvedDimensionality,
      labels: resolvedLabels,
      axis_labels: resolvedAxisLabels,
      dimension_deviations: resolvedDimensionDeviations,
    };

    const result = isEdit
      ? await updateState({ path: { state_id: props.state.id }, body })
      : await createState({ body });

    if (result.error) { setError(isEdit ? "Failed to update model." : "Failed to create model."); setBusy(false); return; }
    setBusy(false);
    onSaved();
  }

  const inputStyle = { background: "rgba(var(--fg-rgb),0.018)", border: "1px solid rgba(var(--fg-rgb),0.10)", color: "rgba(var(--fg-rgb),1)" };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-6 dv-overlay-in" onClick={onClose}>
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
      <div
        className="relative w-full max-w-lg rounded-2xl flex flex-col dv-scale-in"
        style={{ background: "var(--bg-raised)", border: "1px solid var(--border-default)", maxHeight: "90vh" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Fixed header */}
        <div className="px-5 pt-5 pb-3 shrink-0 flex items-center justify-between">
          <h3 className="text-[14px] font-semibold" style={{ color: "var(--fg)" }}>
            {isEdit ? "Edit model" : "New model"}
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

        {/* Scrollable body */}
        <div className="overflow-y-auto flex-1 px-5 pb-2 space-y-3">
          {error && <p className="text-[12px]" style={{ color: "var(--error)" }}>{error}</p>}

          <Input label="Name" value={name} onChange={setName} required grow />
          <Input label="Description" value={description} onChange={setDescription} grow />

          {/* Axes */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <div className="flex items-center gap-1">
                <label className="text-[11px] font-semibold uppercase tracking-widest" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>Dimensions</label>
                <InfoButton text="Run multiple versions of your model in one simulation — each dimension is a separate path. Add a second axis to model combinations, e.g. 5 scenarios × 10 regions." align="center" />
              </div>
              <div className="flex items-center gap-2">
                {flatDim > 1 && (
                  <span className="text-[10px] font-mono" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>
                    {isMultiAxis ? `[${axes.map(axisSize).join(" × ")}] = ` : ""}{flatDim} dimensions
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setAxes(prev => [...prev, { size: "1", name: "", labels: [] }])}
                  className="h-6 rounded-md px-2 text-[10px] font-medium transition-opacity"
                  style={{ background: "rgba(var(--fg-rgb),0.05)", border: "1px solid rgba(var(--fg-rgb),0.1)", color: "rgba(var(--fg-rgb),0.5)" }}
                  onMouseEnter={(e) => (e.currentTarget.style.opacity = "1")}
                  onMouseLeave={(e) => (e.currentTarget.style.opacity = "0.7")}
                >
                  + axis
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {axes.map((ax, axisIndex) => {
                const size = axisSize(ax);
                const open = labelsOpenAxes.has(axisIndex);
                return (
                  <div key={axisIndex} style={{ border: "1px solid rgba(var(--fg-rgb),0.08)", borderRadius: "10px", overflow: "hidden" }}>
                    {/* Axis header row */}
                    <div className="flex items-center gap-2 px-3 py-2" style={{ background: "rgba(var(--fg-rgb),0.02)" }}>
                      {isMultiAxis && (
                        <span className="text-[10px] font-semibold uppercase tracking-widest shrink-0" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>
                          Axis {axisIndex + 1}
                        </span>
                      )}
                      {(size > 1 || isMultiAxis) && (() => {
                        const editingName = nameEditingAxes.has(axisIndex);
                        const toggleNameEdit = () => setNameEditingAxes(prev => {
                          const next = new Set(prev);
                          next.has(axisIndex) ? next.delete(axisIndex) : next.add(axisIndex);
                          return next;
                        });
                        return editingName ? (
                          <input
                            autoFocus
                            type="text"
                            value={ax.name}
                            onChange={(e) => setAxisName(axisIndex, e.target.value)}
                            onBlur={toggleNameEdit}
                            onKeyDown={(e) => e.key === "Enter" && toggleNameEdit()}
                            placeholder="Name…"
                            className="flex-1 min-w-0 bg-transparent outline-none text-[12px] h-[22px]"
                            style={{ color: "rgba(var(--fg-rgb),0.75)", borderBottom: "1px solid rgba(var(--fg-rgb),0.25)" }}
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={toggleNameEdit}
                            className="flex-1 min-w-0 flex items-center gap-1 group text-left"
                          >
                            <span className="text-[12px] truncate" style={{ color: ax.name ? "rgba(var(--fg-rgb),0.75)" : "rgba(var(--fg-rgb),0.25)" }}>
                              {ax.name || "Name…"}
                            </span>
                            <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="opacity-0 group-hover:opacity-100 shrink-0 transition-opacity" style={{ color: "rgba(var(--fg-rgb),0.4)" }}>
                              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                            </svg>
                          </button>
                        );
                      })()}
                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          type="number"
                          value={ax.size}
                          onChange={(e) => setAxisSize(axisIndex, e.target.value)}
                          min="1"
                          className="w-14 h-[26px] rounded-md px-2 text-[12px] text-center"
                          style={inputStyle}
                        />
                        <span className="text-[10px]" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>dim.</span>
                      </div>
                      {size > 0 && (
                        <button
                          type="button"
                          onClick={() => toggleAxisLabels(axisIndex)}
                          className="text-[10px] font-medium transition-opacity ml-1"
                          style={{ color: "rgba(var(--fg-rgb),0.4)" }}
                        >
                          Labels {open ? "▲" : "▼"}
                        </button>
                      )}
                      {axes.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setAxes(prev => prev.filter((_, i) => i !== axisIndex))}
                          className="ml-auto text-[13px] leading-none transition-opacity"
                          style={{ color: "rgba(var(--c-neg-rgb),0.45)" }}
                          onMouseEnter={(e) => (e.currentTarget.style.opacity = "1")}
                          onMouseLeave={(e) => (e.currentTarget.style.opacity = "0.6")}
                        >
                          ×
                        </button>
                      )}
                    </div>

                    {/* Labels list */}
                    {open && (
                      <div className="px-3 py-2 space-y-1.5 max-h-52 overflow-y-auto" style={{ borderTop: "1px solid rgba(var(--fg-rgb),0.06)" }}>
                        {Array.from({ length: size }, (_, slotIndex) => (
                          <div key={slotIndex} className="space-y-1">
                            <input
                              type="text"
                              value={ax.labels[slotIndex] ?? ""}
                              onChange={(e) => setAxisLabel(axisIndex, slotIndex, e.target.value)}
                              placeholder={`Dimension ${slotIndex + 1}`}
                              className="w-full h-[28px] rounded-lg px-3 text-[12px]"
                              style={inputStyle}
                            />
                            {/* Per-slot deviation only for single-axis 1D */}
                            {!isMultiAxis && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => toggleAdvancedSlot(slotIndex)}
                                  className="text-[10px] font-medium px-1 transition-opacity"
                                  style={{ color: "rgba(var(--fg-rgb),0.35)" }}
                                >
                                  Deviation {advancedOpenSlots.has(slotIndex) ? "▲" : "▼"}
                                </button>
                                {advancedOpenSlots.has(slotIndex) && (
                                  <div className="flex items-center gap-2 pl-1">
                                    <input
                                      type="number"
                                      value={dimensionDeviations[slotIndex] ?? ""}
                                      onChange={(e) => setDimensionDeviation(slotIndex, e.target.value)}
                                      placeholder="0.0"
                                      step="0.01"
                                      min="-1"
                                      max="1"
                                      className="w-20 h-[26px] rounded-lg px-2 text-[11px]"
                                      style={inputStyle}
                                    />
                                    <InfoButton text="Deviation offset for this dimension, added on top of each variable's own deviation." align="center" />
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Fixed footer */}
        <div className="px-5 py-4 shrink-0 flex items-center justify-between gap-2" style={{ borderTop: "1px solid rgba(var(--fg-rgb),0.06)" }}>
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
                  className="h-[28px] rounded-lg px-2.5 text-[11px] font-medium transition-opacity"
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
