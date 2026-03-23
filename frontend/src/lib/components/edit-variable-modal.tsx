"use client";

import { useEffect, useState } from "react";
import type { AuxiliaryVariableRead, StockRead } from "@/lib/api";
import {
  updateAuxiliaryVariable,
  getAuxiliaryVariableOperands,
  deleteAuxiliaryVariableOperand,
  createAuxiliaryVariableOperand,
} from "@/lib/api";
import type { Operand } from "./ui";
import { Input, GoldBtn, Hint, M } from "./ui";
import { OperandPicker } from "./operand-picker";

export function EditVariableModal({
  variable,
  stocks,
  auxVars,
  onClose,
  onSaved,
}: {
  variable: AuxiliaryVariableRead;
  stocks: StockRead[];
  auxVars: AuxiliaryVariableRead[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(variable.name);
  const [value, setValue] = useState(String(variable.value));
  const [operation, setOperation] = useState(variable.operation ?? "");
  const [operands, setOperands] = useState<Operand[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* Load existing operands on mount */
  useEffect(() => {
    (async () => {
      const res = await getAuxiliaryVariableOperands({ path: { auxiliary_variable_id: variable.id } });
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
    })();
  }, [variable.id, stocks, auxVars]);

  async function handleSave() {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);

    /* 1. Patch the variable itself */
    const patchRes = await updateAuxiliaryVariable({
      path: { variable_id: variable.id },
      body: { name: name.trim(), value: parseFloat(value) || 0, operation: operation.trim() || null },
    });
    if (patchRes.error) { setError("Failed to update variable"); setBusy(false); return; }

    /* 2. Replace operands: delete all old, create new */
    const oldRes = await getAuxiliaryVariableOperands({ path: { auxiliary_variable_id: variable.id } });
    if (oldRes.data) {
      for (const old of oldRes.data) {
        await deleteAuxiliaryVariableOperand({ path: { operand_id: old.id } });
      }
    }
    if (operation.trim() && operands.length > 0) {
      for (let i = 0; i < operands.length; i++) {
        const op = operands[i];
        await createAuxiliaryVariableOperand({
          path: { auxiliary_variable_id: variable.id },
          body: {
            auxiliary_variable_id: variable.id,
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
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onClose}>
      {/* Backdrop */}
      <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }} />

      {/* Modal */}
      <div
        className="relative w-full max-w-md rounded-2xl p-6 space-y-4"
        style={{ background: "var(--bg-raised)", border: "1px solid var(--border-subtle)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-[14px] font-semibold" style={{ color: "white" }}>
            Edit variable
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
          <Input label="Name" value={name} onChange={setName} placeholder="birth_rate" grow required />
          <Input label="Value" value={value} onChange={setValue} placeholder="0.03" w="w-20" />
        </div>

        <Input label="Operation" value={operation} onChange={setOperation} placeholder="x0 * x1" grow />

        {operation.trim() && (
          <OperandPicker operands={operands} onChange={setOperands} stocks={stocks} auxVars={auxVars} />
        )}

        {operation.trim() && (
          <Hint>Use <M>x0</M>, <M>x1</M>… in the operation. Each maps to the operand at that position.</Hint>
        )}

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
          <GoldBtn type="button" onClick={handleSave} disabled={busy}>{busy ? "Saving…" : "Save"}</GoldBtn>
        </div>
      </div>
    </div>
  );
}
