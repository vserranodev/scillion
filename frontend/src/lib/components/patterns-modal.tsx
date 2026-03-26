"use client";

import { useMemo, useState, type FormEvent } from "react";
import { getAccessToken } from "@/lib/utils";
import { GoldBtn, Input } from "./ui";
import { NoticeToast } from "./notice-toast";

type PatternsResponse = {
  score: number;
  equations: Record<string, string>;
  coefficients: number[][];
  applied: boolean;
  created_flows: string[];
  agent_suggestion?: {
    status?: "ok" | "warning" | "critical";
    findings?: string[];
    actions?: string[];
    confidence?: number;
  } | null;
};

type EquationPreview = {
  target: string;
  operation: string;
  operands: string[];
};

type PatternsModalProps = {
  open: boolean;
  stateId: number;
  agentSessionId: string;
  onClose: () => void;
  onApplied: () => Promise<void>;
  onSuggestion?: (suggestion: PatternsResponse["agent_suggestion"]) => void;
  onPatternsScore?: (score: number) => void;
};

function parseCsvText(text: string): Array<Record<string, number>> {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length < 2) return [];

  const separator = lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
  const headers = lines[0].split(separator).map((h) => h.trim());
  const rows: Array<Record<string, number>> = [];

  for (const line of lines.slice(1)) {
    const parts = line.split(separator).map((p) => p.trim());
    if (parts.length !== headers.length) continue;
    const row: Record<string, number> = {};
    for (let i = 0; i < headers.length; i++) {
      const normalized = parts[i].replace(",", ".");
      const numericValue = Number(normalized);
      if (Number.isFinite(numericValue)) row[headers[i]] = numericValue;
    }
    if (Object.keys(row).length > 0) rows.push(row);
  }
  return rows;
}

function extractOperands(expression: string): string[] {
  const tokens = expression.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) ?? [];
  const unique: string[] = [];
  for (const token of tokens) {
    if (!unique.includes(token)) unique.push(token);
  }
  return unique;
}

function toUserFriendlyPatternsError(rawError: unknown): string {
  const text = rawError instanceof Error ? rawError.message : String(rawError ?? "");
  const lower = text.toLowerCase();

  if (lower.includes("session expired") || lower.includes("401") || lower.includes("not authenticated")) {
    return "Your session expired. Please log in again and retry.";
  }
  if (lower.includes("failed to fetch") || lower.includes("networkerror") || lower.includes("network")) {
    return "Connection issue. Check if the server is running and try again.";
  }
  if (lower.includes("window_length") || lower.includes("size of x") || lower.includes("too few rows")) {
    return "The CSV has too few rows for pattern detection. Upload a longer time series or lower the smoothing gradient requirements.";
  }
  if (lower.includes("too many values to unpack")) {
    return "Pattern engine dependency mismatch. Please refresh server dependencies and try again.";
  }
  if (lower.includes("csv") || lower.includes("dataframe") || lower.includes("columns")) {
    return "CSV format is not valid. Use a header row with numeric columns, clear names and no empty dataset.";
  }
  if (lower.includes("r2") || lower.includes("score")) {
    return "Patterns were detected with low confidence. Try lowering threshold or degree, then run again.";
  }

  return "We could not get patterns from this file. Verify CSV format and parameters, then try again.";
}

export function PatternsModal({
  open,
  stateId,
  agentSessionId,
  onClose,
  onApplied,
  onSuggestion,
  onPatternsScore,
}: PatternsModalProps) {
  const [csvName, setCsvName] = useState("");
  const [rows, setRows] = useState<Array<Record<string, number>>>([]);
  const [threshold, setThreshold] = useState("0.1");
  const [degree, setDegree] = useState("3");
  const [minR2, setMinR2] = useState("0.8");
  const [busyAnalyze, setBusyAnalyze] = useState(false);
  const [busyApply, setBusyApply] = useState(false);
  const [result, setResult] = useState<PatternsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editedEquations, setEditedEquations] = useState<Record<string, string>>({});

  const previews: EquationPreview[] = useMemo(() => {
    return Object.entries(editedEquations).map(([target, operation]) => ({
      target,
      operation,
      operands: extractOperands(operation),
    }));
  }, [editedEquations]);

  async function requestPatterns(applyIfPass: boolean, equationsOverride?: Record<string, string>) {
    const token = getAccessToken();
    if (!token) throw new Error("Session expired. Please login again.");

    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1:8000";
    const response = await fetch(`${baseUrl}/api/v1/patterns`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        state_id: stateId,
        data: rows,
        threshold: parseFloat(threshold) || 0.1,
        degree: parseInt(degree, 10) || 3,
        r2_pass: parseFloat(minR2) || 0.8,
        apply_if_pass: applyIfPass,
        equations_override: equationsOverride ?? null,
        with_agent: true,
        agent_session_id: agentSessionId,
      }),
    });

    const payload = await response.json();
    if (!response.ok) {
      const detail = typeof payload?.detail === "string" ? payload.detail : "Patterns execution failed.";
      throw new Error(toUserFriendlyPatternsError(detail));
    }
    return payload as PatternsResponse;
  }

  async function handleAnalyze(e: FormEvent) {
    e.preventDefault();
    if (rows.length === 0) {
      setError("Upload a valid CSV first.");
      return;
    }
    setBusyAnalyze(true);
    setError(null);
    setResult(null);
    try {
      const payload = await requestPatterns(false);
      setResult(payload);
      setEditedEquations(payload.equations);
      onSuggestion?.(payload.agent_suggestion ?? null);
      onPatternsScore?.(payload.score);
    } catch (err) {
      setError(toUserFriendlyPatternsError(err));
    } finally {
      setBusyAnalyze(false);
    }
  }

  async function handleApply() {
    if (rows.length === 0 || Object.keys(editedEquations).length === 0) {
      setError("Analyze first and keep at least one equation.");
      return;
    }
    setBusyApply(true);
    setError(null);
    try {
      const payload = await requestPatterns(true, editedEquations);
      setResult(payload);
      onSuggestion?.(payload.agent_suggestion ?? null);
      onPatternsScore?.(payload.score);
      if (payload.applied) await onApplied();
    } catch (err) {
      setError(toUserFriendlyPatternsError(err));
    } finally {
      setBusyApply(false);
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center px-4">
      <div className="absolute inset-0 bg-black/65" onClick={onClose} />
      <div
        className="relative w-full max-w-4xl rounded-2xl p-5"
        style={{ background: "var(--bg-raised)", border: "1px solid var(--border-default)" }}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-[15px] font-semibold" style={{ color: "white" }}>SINDy Patterns</h3>
          <button type="button" onClick={onClose} className="text-[13px]" style={{ color: "white", opacity: 0.7 }}>
            ✕
          </button>
        </div>

        <form onSubmit={handleAnalyze} className="space-y-3">
          <div>
            <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-widest" style={{ color: "white", opacity: 0.7 }}>
              CSV file
            </label>
            <input
              type="file"
              accept=".csv,text/csv"
              className="w-full rounded-lg px-3 py-2 text-[13px]"
              style={{ background: "var(--bg-surface)", border: "1px solid var(--border-default)", color: "white" }}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const text = await file.text();
                const parsedRows = parseCsvText(text);
                setCsvName(file.name);
                setRows(parsedRows);
                setResult(null);
                setEditedEquations({});
                setError(parsedRows.length === 0 ? "CSV invalid or empty." : null);
              }}
            />
            {csvName && (
              <p className="mt-1 text-[11px]" style={{ color: "white", opacity: 0.7 }}>
                {csvName} · {rows.length} rows
              </p>
            )}
          </div>

          <div className="grid gap-2.5 sm:grid-cols-3">
            <Input label="Threshold" value={threshold} onChange={setThreshold} placeholder="0.1" />
            <Input label="Degree" value={degree} onChange={setDegree} placeholder="3" />
            <Input label="Min R2" value={minR2} onChange={setMinR2} placeholder="0.8" />
          </div>

          <div className="flex items-center justify-end gap-2">
            {previews.length === 0 && (
              <GoldBtn type="submit" disabled={busyAnalyze}>
                {busyAnalyze ? "Getting…" : "Get patterns"}
              </GoldBtn>
            )}
          </div>
        </form>
        <NoticeToast message={error} onClose={() => setError(null)} tone="warning" />

        {result && (
          <div className="mt-3 rounded-lg px-3 py-2 text-[12px] space-y-1" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-default)" }}>
            <p style={{ color: "white" }}>R2 = {result.score.toFixed(4)}</p>
            <p style={{ color: "white", opacity: 0.85 }}>
              Applied: {result.applied ? "yes" : "no"} · Created flows: {result.created_flows.length}
            </p>
          </div>
        )}

        {previews.length > 0 && (
          <div className="mt-4 space-y-3 max-h-[320px] overflow-y-auto pr-1">
            {previews.map((item) => (
              <div key={item.target} className="rounded-xl p-3" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-default)" }}>
                <p className="text-[11px] font-semibold uppercase tracking-widest mb-2" style={{ color: "white", opacity: 0.7 }}>
                  Target stock: {item.target}
                </p>
                <label className="mb-1 block text-[10px] font-semibold uppercase tracking-widest" style={{ color: "white", opacity: 0.6 }}>
                  Operation (editable)
                </label>
                <textarea
                  value={item.operation}
                  onChange={(e) => setEditedEquations((prev) => ({ ...prev, [item.target]: e.target.value }))}
                  className="w-full min-h-[76px] rounded-lg px-3 py-2 text-[12px] font-mono"
                  style={{ background: "var(--bg-raised)", border: "1px solid var(--border-default)", color: "white" }}
                />
                <div className="mt-2">
                  <p className="text-[10px] font-semibold uppercase tracking-widest mb-1" style={{ color: "white", opacity: 0.6 }}>
                    Operands inferred
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {item.operands.length > 0 ? item.operands.map((operand) => (
                      <span
                        key={`${item.target}-${operand}`}
                        className="rounded px-1.5 py-0.5 text-[10px] font-mono"
                        style={{ background: "var(--bg-raised)", color: "white", border: "1px solid var(--border-subtle)" }}
                      >
                        {operand}
                      </span>
                    )) : <span className="text-[11px]" style={{ color: "white", opacity: 0.7 }}>No operands detected</span>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-4 flex items-center justify-end gap-2">
          {previews.length > 0 && (
            <GoldBtn type="button" onClick={() => { void handleApply(); }} disabled={busyApply}>
              {busyApply ? "Saving…" : "Save"}
            </GoldBtn>
          )}
        </div>
      </div>
    </div>
  );
}
