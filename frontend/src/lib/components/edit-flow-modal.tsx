"use client";

import { useEffect, useState } from "react";
import type { FlowRead, StockRead, AuxiliaryVariableRead } from "@/lib/api";
import {
  createFlow,
  updateFlow,
  getFlowOperands,
  deleteFlowOperand,
  createFlowOperand,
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
      <div className="pointer-events-none absolute top-full left-1/2 -translate-x-1/2 mt-2 w-56 opacity-0 group-hover/info:opacity-100 transition-opacity z-50">
        <div className="mx-auto w-2 h-2 -mb-1 rotate-45" style={{ background: "var(--bg-overlay)", borderLeft: "1px solid rgba(var(--fg-rgb),0.1)", borderTop: "1px solid rgba(var(--fg-rgb),0.1)" }} />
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
          <p className="text-[11px] leading-relaxed text-white/55">Reference named <span className="text-amber-400/80">stocks</span> and <span className="text-blue-400/80">parameters</span> by their exact name, combined with operators.</p>
          <div>
            <p className="text-[9px] font-bold uppercase tracking-widest text-white/25 mb-1.5">Supported operators</p>
            <div className="flex gap-1 flex-wrap">
              {["+", "−", "×", "÷", "( )"].map(op => (
                <code key={op} className="px-1.5 py-0.5 rounded text-[10px] font-mono text-white/50" style={{ background: "rgba(var(--fg-rgb),0.06)", border: "1px solid rgba(var(--fg-rgb),0.08)" }}>{op}</code>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <div>
              <p className="text-[9px] font-bold uppercase tracking-widest text-emerald-500/40 mb-0.5">Inflow</p>
              <code className="text-[10px] font-mono text-emerald-400/70">birth_rate * population</code>
            </div>
            <div>
              <p className="text-[9px] font-bold uppercase tracking-widest text-red-400/40 mb-0.5">Outflow</p>
              <code className="text-[10px] font-mono text-red-400/65">-churn_rate * customers</code>
            </div>
          </div>
          <p className="text-[10px] text-white/30">You can mix named stocks/parameters with inline numbers (e.g. <code className="font-mono">population * 0.03</code>).</p>
        </div>
      </div>
    </div>
  );
}

type Props =
  | { mode: "create"; stateId: number; stocks: StockRead[]; auxVars: AuxiliaryVariableRead[]; onClose: () => void; onSaved: () => void; suggestedName?: string; suggestedOperation?: string; suggestedStockIds?: number[]; suggestedOperands?: Operand[]; suggestedDescription?: string }
  | { mode: "edit"; flow: FlowRead; stocks: StockRead[]; auxVars: AuxiliaryVariableRead[]; onClose: () => void; onSaved: () => void; suggestedName?: string; suggestedOperation?: string; suggestedStockIds?: number[]; suggestedOperands?: Operand[]; suggestedDescription?: string };

export function EditFlowModal(props: Props) {
  const { onClose, onSaved, stocks, auxVars } = props;
  const isCreate = props.mode === "create";
  const suggestedName = "suggestedName" in props ? props.suggestedName : undefined;
  const suggestedOp = "suggestedOperation" in props ? props.suggestedOperation : undefined;
  const suggestedStks = "suggestedStockIds" in props ? props.suggestedStockIds : undefined;
  const suggestedDescription = "suggestedDescription" in props ? props.suggestedDescription : undefined;
  const [name, setName] = useState(isCreate ? (suggestedName ?? "") : (suggestedName ?? props.flow.name));
  const [stockIds, setStockIds] = useState<string[]>(
    isCreate
      ? suggestedStks ? suggestedStks.map(String) : []
      : (suggestedStks ? suggestedStks.map(String) : (props.flow.stock_ids ?? []).map(String))
  );
  const [operation, setOperation] = useState(isCreate ? (suggestedOp ?? "") : (suggestedOp ?? props.flow.operation));
  const [description, setDescription] = useState(isCreate ? (suggestedDescription ?? "") : (suggestedDescription ?? props.flow.description ?? ""));
  const [operands, setOperands] = useState<Operand[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleStockId = (stockId: string) => {
    setStockIds(prev =>
      prev.includes(stockId)
        ? prev.filter(id => id !== stockId)
        : [...prev, stockId]
    );
  };

  const flowId = props.mode === "edit" ? props.flow.id : null;

  useEffect(() => {
    if (flowId === null) return;
    (async () => {
      const res = await getFlowOperands({ path: { flow_id: flowId } });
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
  }, [flowId, stocks, auxVars]);

  async function handleSave() {
    if (!name.trim() || stockIds.length === 0 || !operation.trim()) return;
    setBusy(true);
    setError(null);

    const trimmedOp = operation.trim();
    const extractedNames = extractOperandNamesFromFormula(trimmedOp);
    const matchedOperands = operands.filter((op) => extractedNames.includes(op.name));
    const parsedStockIds = stockIds.map(id => parseInt(id, 10));

    if (props.mode === "edit") {
      const patchRes = await updateFlow({
        path: { flow_id: props.flow.id },
        body: { name: name.trim(), stock_ids: parsedStockIds, operation: trimmedOp, description: description.trim() || null },
      });
      if (patchRes.error) { setError((patchRes.error as any)?.detail ?? "Couldn't save the flow. Possible causes: unknown variable names in the formula, or no target stock selected."); setBusy(false); return; }

      const oldRes = await getFlowOperands({ path: { flow_id: props.flow.id } });
      if (oldRes.data) {
        for (const old of oldRes.data) {
          await deleteFlowOperand({ path: { operand_id: old.id } });
        }
      }
      if (matchedOperands.length > 0) {
        for (let i = 0; i < matchedOperands.length; i++) {
          const op = matchedOperands[i];
          await createFlowOperand({
            path: { flow_id: props.flow.id },
            body: {
              flow_id: props.flow.id,
              operand_stock_id: op.kind === "stock" ? op.id : null,
              operand_auxiliary_variable_id: op.kind === "aux" ? op.id : null,
              position: i,
            },
          });
        }
      }
    } else {
      const createRes = await createFlow({
        body: { state_id: props.stateId, stock_ids: parsedStockIds, name: name.trim(), operation: trimmedOp, description: description.trim() || null },
      });
      if (createRes.error) { setError((createRes.error as any)?.detail ?? "Couldn't create the flow. Possible causes: unknown variable names in the formula, or no target stock selected."); setBusy(false); return; }
      const newId = createRes.data!.id;
      for (let i = 0; i < matchedOperands.length; i++) {
        const op = matchedOperands[i];
        await createFlowOperand({
          path: { flow_id: newId },
          body: {
            flow_id: newId,
            operand_stock_id: op.kind === "stock" ? op.id : null,
            operand_auxiliary_variable_id: op.kind === "aux" ? op.id : null,
            position: i,
          },
        });
      }
    }

    setBusy(false);
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center dv-overlay-in p-4" onClick={onClose}>
      <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }} />
      <div
        className="relative w-full max-w-sm rounded-2xl p-4 space-y-3 dv-scale-in flex flex-col max-h-[85vh]"
        style={{ background: "var(--bg-raised)", border: "1px solid var(--border-subtle)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-[14px] font-semibold" style={{ color: "var(--fg)" }}>
            {props.mode === "edit" ? "Edit flow" : "New flow"}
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

        <div className="overflow-y-auto pr-2 space-y-3 flex-1">
          {error && <p className="text-[12px]" style={{ color: "var(--error)" }}>{error}</p>}

          <div>
            <Input label="Name" value={name} onChange={setName} placeholder="births" grow required maxLength={30} />
          </div>

          <div>
            <div className="flex items-center mb-2">
              <label className="text-[11px] font-semibold uppercase tracking-widest" style={{ color: "var(--fg)", opacity: 0.5 }}>Target Stocks</label>
              <HoverInfo text="Which stocks does this flow affect? An inflow increases the stock each step, an outflow decreases it. A flow can target multiple stocks simultaneously." />
            </div>
            <div className="flex flex-wrap gap-2 overflow-y-auto" style={{ maxHeight: stocks.length > 5 ? "7.5rem" : undefined }}>
              {stocks.map((s) => {
                const isSelected = stockIds.includes(String(s.id));
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => toggleStockId(String(s.id))}
                    className="px-3 py-1.5 rounded-full text-[12px] font-medium transition-all duration-150 border cursor-pointer"
                    style={{
                      background: isSelected ? "rgba(var(--accent-rgb), 0.2)" : "rgba(var(--fg-rgb),0.05)",
                      border: isSelected ? "1px solid rgba(var(--accent-rgb), 0.5)" : "1px solid rgba(var(--fg-rgb),0.1)",
                      color: isSelected ? "var(--accent)" : "rgba(var(--fg-rgb),0.7)",
                    }}
                  >
                    {s.name}
                  </button>
                );
              })}
            </div>
            {stockIds.length === 0 && <p className="text-[11px] mt-2" style={{ color: "var(--error)" }}>Select at least one stock</p>}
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
              required
            />
          </div>

          <OperandPicker
            operands={operands}
            onChange={setOperands}
            stocks={stocks}
            auxVars={auxVars}
            onInsert={(token) => setOperation((prev) => prev ? `${prev} ${token}` : token)}
          />

          <Hint>Click a name above to add it to the formula. Use <M>+</M> <M>-</M> <M>*</M> <M>/</M>... between them.</Hint>

          <div>
            <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-widest" style={{ color: "var(--fg)", opacity: 0.5 }}>
              Description <span style={{ fontWeight: 400, opacity: 0.5 }}>(optional)</span>
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value.slice(0, 300))}
              placeholder="What this flow represents…"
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
