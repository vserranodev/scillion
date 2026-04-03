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
import { Input, GoldBtn, Hint, M } from "./ui";

function toNamedFormula(formula: string, ops: Operand[]): string {
  let result = formula;
  for (let i = ops.length - 1; i >= 0; i--)
    result = result.replaceAll(`x${i}`, ops[i].name);
  return result;
}

function toIndexedFormula(formula: string, ops: Operand[]): string {
  let result = formula;
  const sorted = [...ops.entries()].sort((a, b) => b[1].name.length - a[1].name.length);
  for (const [i, op] of sorted)
    result = result.replaceAll(op.name, `x${i}`);
  return result;
}
import { OperandPicker } from "./operand-picker";

type Props =
  | { mode: "create"; stateId: number; stocks: StockRead[]; auxVars: AuxiliaryVariableRead[]; onClose: () => void; onSaved: () => void; suggestedName?: string; suggestedOperation?: string; suggestedStockId?: number; suggestedOperands?: Operand[]; suggestedDescription?: string }
  | { mode: "edit"; flow: FlowRead; stocks: StockRead[]; auxVars: AuxiliaryVariableRead[]; onClose: () => void; onSaved: () => void; suggestedName?: string; suggestedOperation?: string; suggestedStockId?: number; suggestedOperands?: Operand[]; suggestedDescription?: string };

export function EditFlowModal(props: Props) {
  const { onClose, onSaved, stocks, auxVars } = props;
  const isCreate = props.mode === "create";
  const suggestedName = "suggestedName" in props ? props.suggestedName : undefined;
  const suggestedOp = "suggestedOperation" in props ? props.suggestedOperation : undefined;
  const suggestedStk = "suggestedStockId" in props ? props.suggestedStockId : undefined;
  const suggestedOps = "suggestedOperands" in props ? props.suggestedOperands : undefined;
  const suggestedDescription = "suggestedDescription" in props ? props.suggestedDescription : undefined;
  const [name, setName] = useState(isCreate ? (suggestedName ?? "") : (suggestedName ?? props.flow.name));
  const [stockId, setStockId] = useState(isCreate ? (suggestedStk ? String(suggestedStk) : "") : (suggestedStk ? String(suggestedStk) : String(props.flow.stock_id)));
  const initOps = suggestedOps ?? (isCreate ? [] : []);
  const initOp = (() => {
    const raw = isCreate ? (suggestedOp ?? "") : (suggestedOp ?? props.flow.operation);
    return initOps.length > 0 ? toNamedFormula(raw, initOps) : raw;
  })();
  const initOperands = initOps.filter((op) => initOp.includes(op.name));
  const [operation, setOperation] = useState(initOp);
  const [description, setDescription] = useState(isCreate ? (suggestedDescription ?? "") : (suggestedDescription ?? props.flow.description ?? ""));
  const [operands, setOperands] = useState<Operand[]>(initOperands);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const flowId = props.mode === "edit" ? props.flow.id : null;

  useEffect(() => {
    if (flowId === null) return;
    (async () => {
      const res = await getFlowOperands({ path: { flow_id: flowId } });
      if (!res.data) return;
      const sorted = [...res.data].sort((a, b) => a.position - b.position);
      setOperands(
        sorted.map((op) => {
          if (op.operand_stock_id != null) {
            const s = stocks.find((s) => s.id === op.operand_stock_id);
            return { kind: "stock" as const, id: op.operand_stock_id, name: s?.name ?? `stock ${op.operand_stock_id}` };
          }
          const a = auxVars.find((a) => a.id === op.operand_auxiliary_variable_id);
          return { kind: "aux" as const, id: op.operand_auxiliary_variable_id!, name: a?.name ?? `aux ${op.operand_auxiliary_variable_id}` };
        }),
      );
      setOperation((prev) => {
        const resolved = sorted.map((op) => {
          if (op.operand_stock_id != null) {
            const s = stocks.find((s) => s.id === op.operand_stock_id);
            return { kind: "stock" as const, id: op.operand_stock_id, name: s?.name ?? `stock ${op.operand_stock_id}` };
          }
          const a = auxVars.find((a) => a.id === op.operand_auxiliary_variable_id);
          return { kind: "aux" as const, id: op.operand_auxiliary_variable_id!, name: a?.name ?? `aux ${op.operand_auxiliary_variable_id}` };
        });
        return toNamedFormula(prev, resolved);
      });
    })();
  }, [flowId, stocks, auxVars]);

  async function handleSave() {
    if (!name.trim() || !stockId || !operation.trim()) return;
    setBusy(true);
    setError(null);

    if (props.mode === "edit") {
      const patchRes = await updateFlow({
        path: { flow_id: props.flow.id },
        body: { name: name.trim(), stock_id: parseInt(stockId, 10), operation: toIndexedFormula(operation.trim(), operands), description: description.trim() || null },
      });
      if (patchRes.error) { setError("Couldn't save the flow. Check all fields are filled in correctly."); setBusy(false); return; }

      const oldRes = await getFlowOperands({ path: { flow_id: props.flow.id } });
      if (oldRes.data) {
        for (const old of oldRes.data) {
          await deleteFlowOperand({ path: { operand_id: old.id } });
        }
      }
      if (operands.length > 0) {
        for (let i = 0; i < operands.length; i++) {
          const op = operands[i];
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
        body: { state_id: props.stateId, stock_id: parseInt(stockId, 10), name: name.trim(), operation: toIndexedFormula(operation.trim(), operands), description: description.trim() || null },
      });
      if (createRes.error) { setError("Couldn't create the flow. Make sure a name, stock, and formula are set."); setBusy(false); return; }
      const newId = createRes.data!.id;
      for (let i = 0; i < operands.length; i++) {
        const op = operands[i];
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
        className="relative w-full max-w-md rounded-2xl p-6 space-y-4 dv-scale-in"
        style={{ background: "var(--bg-raised)", border: "1px solid var(--border-subtle)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-[14px] font-semibold" style={{ color: "white" }}>
            {props.mode === "edit" ? "Edit flow" : "New flow"}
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

        {error && <p className="text-[12px]" style={{ color: "var(--error)" }}>{error}</p>}

        <div className="flex items-end gap-2.5">
          <Input label="Name" value={name} onChange={setName} placeholder="births" grow required />
          <div>
            <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-widest" style={{ color: "white", opacity: 0.5 }}>Stock</label>
            <select
              value={stockId}
              onChange={(e) => setStockId(e.target.value)}
              className="h-[38px] rounded-lg px-3 text-[13px] transition-all duration-200"
              style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", color: "white" }}
              onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(212, 168, 67, 0.35)")}
              onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-subtle)")}
              required
            >
              <option value="">Select…</option>
              {stocks.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-widest" style={{ color: "white", opacity: 0.5 }}>Operation</label>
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
            onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(212, 168, 67, 0.35)")}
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

        <Hint>Click a name above to add it to the formula. Use <M>+</M> <M>-</M> <M>*</M> <M>/</M><M>+</M> between them.</Hint>

        <div>
          <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-widest" style={{ color: "white", opacity: 0.5 }}>
            Description <span style={{ fontWeight: 400, opacity: 0.5 }}>(optional)</span>
          </label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What this flow represents…"
            rows={2}
            className="w-full rounded-lg px-3 py-2 text-[12px] resize-none transition-all"
            style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", color: "rgba(255,255,255,0.85)", outline: "none", fontFamily: "inherit" }}
            onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(212, 168, 67, 0.35)")}
            onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-subtle)")}
          />
        </div>

        <div className="flex justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="h-[36px] rounded-lg px-4 text-[12px] font-medium transition-all duration-200"
            style={{ color: "white", opacity: 0.6, border: "1px solid var(--border-subtle)" }}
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
