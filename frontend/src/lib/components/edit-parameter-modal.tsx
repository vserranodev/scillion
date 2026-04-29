"use client";

import { useEffect, useState } from "react";
import type { AuxiliaryVariableRead, StockRead } from "@/lib/api";
import {
  createAuxiliaryVariable,
  updateAuxiliaryVariable,
  getAuxiliaryVariableOperands,
  deleteAuxiliaryVariableOperand,
  createAuxiliaryVariableOperand,
} from "@/lib/api";
import type { Operand } from "./ui";
import { Input, GoldBtn, Hint, M, extractOperandNamesFromFormula } from "./ui";
import { OperandPicker } from "./operand-picker";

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

function OperationHoverInfo() {
  return (
    <div className="group/info inline-flex ml-1 mb-0.5">
      <button type="button" className="flex h-4 w-4 items-center justify-center rounded-full bg-white/5 border border-white/10 text-white/40 hover:text-white/70 hover:bg-white/10 transition-all">
        <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
      </button>
      <div className="pointer-events-none absolute top-full left-1/2 -translate-x-1/2 mt-2 w-64 opacity-0 group-hover/info:opacity-100 transition-opacity z-50">
        <div className="mx-auto w-2 h-2 -mb-1 rotate-45" style={{ background: "var(--bg-overlay)", borderLeft: "1px solid rgba(var(--fg-rgb),0.1)", borderTop: "1px solid rgba(var(--fg-rgb),0.1)" }} />
        <div className="rounded-xl px-3 py-3 space-y-2.5" style={{ background: "var(--bg-overlay)", border: "1px solid rgba(var(--fg-rgb),0.1)", boxShadow: "0 8px 32px rgba(0,0,0,0.4)" }}>
          <p className="text-[9px] font-bold uppercase tracking-widest text-white/30">Operation formula</p>
          <p className="text-[11px] leading-relaxed text-white/55">Reference named <span className="text-amber-400/80">stocks</span> and other <span className="text-blue-400/80">parameters</span> by their exact name, combined with operators. Leave empty to use the fixed value above.</p>
          <div>
            <p className="text-[9px] font-bold uppercase tracking-widest text-white/25 mb-1.5">Supported operators</p>
            <div className="flex gap-1 flex-wrap">
              {["+", "−", "×", "÷", "( )"].map(op => (
                <code key={op} className="px-1.5 py-0.5 rounded text-[10px] font-mono text-white/50" style={{ background: "rgba(var(--fg-rgb),0.06)", border: "1px solid rgba(var(--fg-rgb),0.08)" }}>{op}</code>
              ))}
            </div>
          </div>
          <div>
            <p className="text-[9px] font-bold uppercase tracking-widest text-blue-400/40 mb-0.5">Example</p>
            <code className="text-[10px] font-mono text-blue-300/70">interest_rate * capital_base</code>
          </div>
          <p className="text-[10px] text-white/30">You can mix named stocks/parameters with inline numbers (e.g. <code className="font-mono">interest_rate / 12</code>).</p>
        </div>
      </div>
    </div>
  );
}

type Props =
  | { mode: "create"; stateId: number; stocks: StockRead[]; auxVars: AuxiliaryVariableRead[]; onClose: () => void; onSaved: () => void; suggestedOperation?: string; suggestedName?: string; suggestedOperands?: Operand[]; suggestedValue?: string; suggestedDescription?: string }
  | { mode: "edit"; variable: AuxiliaryVariableRead; stocks: StockRead[]; auxVars: AuxiliaryVariableRead[]; onClose: () => void; onSaved: () => void; suggestedOperation?: string; suggestedName?: string; suggestedOperands?: Operand[]; suggestedValue?: string; suggestedDescription?: string };

export function EditVariableModal(props: Props) {
  const { onClose, onSaved, stocks, auxVars } = props;
  const suggestedName = "suggestedName" in props ? props.suggestedName : undefined;
  const suggestedOp = "suggestedOperation" in props ? props.suggestedOperation : undefined;
  const suggestedVal = "suggestedValue" in props ? props.suggestedValue : undefined;
  const suggestedDescription = "suggestedDescription" in props ? props.suggestedDescription : undefined;
  const isCreate = props.mode === "create";
  const [name, setName] = useState(isCreate ? (suggestedName ?? "") : (suggestedName ?? props.variable.name));
  const [value, setValue] = useState(isCreate ? (suggestedVal ?? "0") : (suggestedVal ?? String(props.variable.value)));
  const [deviation, setDeviation] = useState(isCreate ? "0" : String((props.variable.deviation ?? 0) * 100));
  const [operation, setOperation] = useState(isCreate ? (suggestedOp ?? "") : (suggestedOp ?? props.variable.operation ?? ""));
  const [description, setDescription] = useState(isCreate ? (suggestedDescription ?? "") : (suggestedDescription ?? props.variable.description ?? ""));
  const [operands, setOperands] = useState<Operand[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const variableId = props.mode === "edit" ? props.variable.id : null;

  useEffect(() => {
    if (variableId === null) return;
    (async () => {
      const res = await getAuxiliaryVariableOperands({ path: { auxiliary_variable_id: variableId } });
      if (!res.data) return;
      const sorted = [...res.data].sort((a, b) => a.position - b.position);
      const resolved = sorted.map((op) => {
        if (op.operand_stock_id != null) {
          const s = stocks.find((s) => s.id === op.operand_stock_id);
          return { kind: "stock" as const, id: op.operand_stock_id, name: s?.name ?? `stock ${op.operand_stock_id}` };
        }
        const a = auxVars.find((a) => a.id === op.operand_auxiliary_variable_id);
        return { kind: "aux" as const, id: op.operand_auxiliary_variable_id!, name: a?.name ?? `aux ${op.operand_auxiliary_variable_id}` };
      });
      setOperands(resolved);
    })();
  }, [variableId, stocks, auxVars]);

  async function handleSave() {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);

    const trimmedOp = operation.trim();
    const extractedNames = trimmedOp ? extractOperandNamesFromFormula(trimmedOp) : [];
    const matchedOperands = operands.filter((op) => extractedNames.includes(op.name));

    const dev = Math.max(0, Math.min(1, (parseFloat(deviation) || 0) / 100));

    if (props.mode === "edit") {
      const patchRes = await updateAuxiliaryVariable({
        path: { variable_id: props.variable.id },
        body: { name: name.trim(), value: parseFloat(value) || 0, deviation: dev, operation: trimmedOp || null, description: description.trim() || null },
      });
      if (patchRes.error) { setError((patchRes.error as any)?.detail ?? "Couldn't save the parameter. Possible causes: name already in use, unknown variable names in the formula, or invalid formula syntax."); setBusy(false); return; }

      const oldRes = await getAuxiliaryVariableOperands({ path: { auxiliary_variable_id: props.variable.id } });
      if (oldRes.data) {
        for (const old of oldRes.data) {
          await deleteAuxiliaryVariableOperand({ path: { operand_id: old.id } });
        }
      }
      if (trimmedOp && matchedOperands.length > 0) {
        for (let i = 0; i < matchedOperands.length; i++) {
          const op = matchedOperands[i];
          await createAuxiliaryVariableOperand({
            path: { auxiliary_variable_id: props.variable.id },
            body: {
              auxiliary_variable_id: props.variable.id,
              operand_stock_id: op.kind === "stock" ? op.id : null,
              operand_auxiliary_variable_id: op.kind === "aux" ? op.id : null,
              position: i,
            },
          });
        }
      }
    } else {
      const createRes = await createAuxiliaryVariable({
        body: { state_id: props.stateId, name: name.trim(), value: parseFloat(value) || 0, deviation: dev, operation: trimmedOp || null, description: description.trim() || null },
      });
      if (createRes.error) { setError((createRes.error as any)?.detail ?? "Couldn't create the parameter. Possible causes: name already in use, unknown variable names in the formula, or invalid formula syntax."); setBusy(false); return; }
      const newId = createRes.data!.id;
      if (trimmedOp && matchedOperands.length > 0) {
        for (let i = 0; i < matchedOperands.length; i++) {
          const op = matchedOperands[i];
          await createAuxiliaryVariableOperand({
            path: { auxiliary_variable_id: newId },
            body: {
              auxiliary_variable_id: newId,
              operand_stock_id: op.kind === "stock" ? op.id : null,
              operand_auxiliary_variable_id: op.kind === "aux" ? op.id : null,
              position: i,
            },
          });
        }
      }
    }

    setBusy(false);
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center dv-overlay-in p-4" onClick={onClose}>
      <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }} />
      <div
        className="relative w-full max-w-md rounded-2xl p-6 dv-scale-in flex flex-col max-h-[88vh]"
        style={{ background: "var(--bg-raised)", border: "1px solid var(--border-subtle)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4 shrink-0">
          <h3 className="text-[14px] font-semibold" style={{ color: "rgba(96,165,250,0.9)" }}>
            {props.mode === "edit" ? "Edit parameter" : "New parameter"}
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

        <div className="overflow-y-auto flex-1 pr-1 space-y-4">

        {error && <p className="text-[12px]" style={{ color: "var(--error)" }}>{error}</p>}

        <div className="flex items-end gap-2.5">
          <Input label="Name" value={name} onChange={setName} placeholder="birth_rate" grow required maxLength={30} />
          {!operation.trim() && (
          <div className="flex flex-col">
            <div className="flex items-center mb-1.5"><span className="text-[10px] font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--fg)", opacity: 0.7 }}>Value</span><HoverInfo text="A fixed numeric value for this parameter. Used directly in the simulation if no operation is defined. E.g. 0.03 for a 3% birth rate." /></div>
            <input type="number" step="any" value={value} onChange={(e) => setValue(e.target.value)} placeholder="0.03" className="w-20 h-10 rounded-lg px-3 text-[12px] font-mono bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-white/85 outline-none focus:border-[rgba(var(--accent-rgb),0.35)]" />
          </div>
          )}
          {!operation.trim() && (
            <div className="flex flex-col">
              <div className="flex items-center mb-1.5"><span className="text-[10px] font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--fg)", opacity: 0.7 }}>Deviation</span><HoverInfo text="Monte Carlo uncertainty range. A 35% deviation means this parameter is sampled from ±35% of its value across simulation runs, revealing how sensitive outcomes are to changes in this parameter." /></div>
              <input type="number" step="any" value={deviation} onChange={(e) => setDeviation(e.target.value)} placeholder="35" className="w-20 h-10 rounded-lg px-3 text-[12px] font-mono bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-white/85 outline-none focus:border-[rgba(var(--accent-rgb),0.35)]" />
            </div>
          )}
        </div>

        <div>
          <div className="relative flex items-center mb-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-widest" style={{ color: "var(--fg)", opacity: 0.5 }}>Operation</label>
            <OperationHoverInfo />
          </div>
          <input
            type="text"
            value={operation}
            onChange={(e) => setOperation(e.target.value)}
            placeholder="interest_rate * return_on_investment"
            className="w-full h-10 rounded-lg px-3 text-[12px] font-mono transition-all"
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--border-subtle)",
              color: "var(--accent)",
            }}
            onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(var(--accent-rgb), 0.35)")}
            onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-subtle)")}
          />
        </div>

        <OperandPicker
          operands={operands}
          onChange={setOperands}
          stocks={stocks}
          auxVars={auxVars}
          onInsert={(token) => setOperation((prev) => prev ? `${prev} ${token}` : token)}
        />

        <Hint>Click a name above to add it to the formula. Use <M>+</M> <M>-</M> <M>*</M> <M>/</M><M>...</M> between them.</Hint>

        <div>
          <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-widest" style={{ color: "var(--fg)", opacity: 0.5 }}>
            Description <span style={{ fontWeight: 400, opacity: 0.5 }}>(optional)</span>
          </label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value.slice(0, 300))}
            placeholder="What this parameter represents…"
            rows={4}
            maxLength={300}
            className="w-full rounded-lg px-3 py-2 text-[12px] resize-none transition-all"
            style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", color: "rgba(var(--fg-rgb),0.85)", outline: "none", fontFamily: "inherit" }}
            onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(var(--accent-rgb), 0.35)")}
            onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-subtle)")}
          />
          <p className="text-right text-[10px] mt-1 font-mono tabular-nums" style={{ color: description.length >= 280 ? "rgba(var(--c-neg-rgb),0.8)" : "rgba(var(--fg-rgb),0.55)" }}>
            {300 - description.length} left
          </p>
        </div>

        </div>{/* end scrollable area */}

        <div className="flex justify-end gap-2.5 pt-3 shrink-0 border-t border-white/[0.06] mt-1">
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
