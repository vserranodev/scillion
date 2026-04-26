"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { discoverPatterns } from "@/lib/api";
import { GoldBtn, Input } from "./ui";
import { NoticeToast } from "./notice-toast";

type PatternsResponse = {
  score: number;
  equations: Record<string, string>;
  coefficients: number[][];
  applied: boolean;
  below_threshold: boolean;
  created_flows: string[];
  state_id?: number | null;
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
  onClose: () => void;
  onApplied: (newStateId: number) => void;
  onSuggestion?: (suggestion: PatternsResponse["agent_suggestion"]) => void;
  onPatternsScore?: (score: number) => void;
};

const TIME_NAME_HINTS = new Set(["time", "date", "timestamp", "datetime", "step", "index", "t", "period"]);

type ParsedCsv = {
  rows: Array<Record<string, number>>;
  allColumns: string[];        // all header names
  timeColumn: string | null;   // auto-detected time/index column
  dataColumns: string[];       // numeric data columns (excl. time)
};

function parseCsvText(text: string): ParsedCsv {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length < 2) return { rows: [], allColumns: [], timeColumn: null, dataColumns: [] };

  const separator = lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
  const allColumns = lines[0].split(separator).map((h) => h.trim());

  // Detect time column: first column that is non-numeric OR has a time-hint name.
  let timeColumn: string | null = null;
  const firstDataLine = lines[1].split(separator).map((p) => p.trim());
  for (let i = 0; i < allColumns.length; i++) {
    const name = allColumns[i].toLowerCase();
    const val = firstDataLine[i] ?? "";
    const isNonNumeric = !Number.isFinite(Number(val.replace(",", ".")));
    if (TIME_NAME_HINTS.has(name) || isNonNumeric) { timeColumn = allColumns[i]; break; }
  }

  const rows: Array<Record<string, number>> = [];
  const dataColumns: string[] = [];

  for (const line of lines.slice(1)) {
    const parts = line.split(separator).map((p) => p.trim());
    if (parts.length !== allColumns.length) continue;
    const row: Record<string, number> = {};
    for (let i = 0; i < allColumns.length; i++) {
      if (allColumns[i] === timeColumn) continue;
      const numericValue = Number(parts[i].replace(",", "."));
      if (Number.isFinite(numericValue)) row[allColumns[i]] = numericValue;
    }
    if (Object.keys(row).length > 0) rows.push(row);
  }

  for (const col of allColumns) {
    if (col !== timeColumn && rows.some((r) => col in r)) dataColumns.push(col);
  }

  return { rows, allColumns, timeColumn, dataColumns };
}

// Display-only prettifier — never sent to backend.
function prettifyEquation(eq: string): string {
  return eq
    .replace(/__pow__(\d+)/g, "**$1")   // Open__pow__2 → Open**2
    .replace(/_by_/g, "*")              // Open_by_High → Open*High
    .replace(/_coefficient\b/g, "");    // strip _coefficient suffix from names
}

function extractOperands(expression: string): string[] {
  const tokens = expression.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) ?? [];
  const unique: string[] = [];
  for (const token of tokens) {
    if (!unique.includes(token)) unique.push(token);
  }
  return unique;
}

function validateParsedCsv(parsed: ParsedCsv): string | null {
  if (parsed.rows.length === 0 && parsed.allColumns.length === 0)
    return "Could not read file. Make sure it's a valid CSV with a header row.";
  if (parsed.dataColumns.length === 0)
    return `No numeric columns found${parsed.timeColumn ? ` (only time column "${parsed.timeColumn}" detected)` : ""}. SINDy needs at least one numeric variable.`;
  if (parsed.dataColumns.length < 2)
    return `Only 1 numeric column found ("${parsed.dataColumns[0]}"). SINDy needs at least 2 variables to discover relationships between them.`;
  if (parsed.rows.length < 20)
    return `Only ${parsed.rows.length} rows — at least 20 are needed for reliable pattern detection. Use a longer time series.`;
  return null;
}

function toUserFriendlyPatternsError(rawError: unknown): string {
  const text = rawError instanceof Error ? rawError.message : String(rawError ?? "");
  const lower = text.toLowerCase();

  if (lower.includes("session expired") || lower.includes("401") || lower.includes("not authenticated"))
    return "Session expired. Please log in again and retry.";
  if (lower.includes("failed to fetch") || lower.includes("networkerror") || lower.includes("network"))
    return "Connection issue. Check if the server is running and try again.";
  if (lower.includes("window_length") || lower.includes("size of x") || lower.includes("too few rows") || lower.includes("short"))
    return "Too few rows for pattern detection — upload a longer time series or reduce the smoothing window.";
  if (lower.includes("too many values to unpack"))
    return "Internal engine mismatch. Please reload the page and try again.";
  if (lower.includes("no features") || lower.includes("epsilon"))
    return "All equation terms fell below the sparsity threshold — try a lower Threshold value (e.g. 0.001).";
  if (lower.includes("constant") || lower.includes("singular") || lower.includes("svd"))
    return "One or more columns are constant or perfectly correlated — SINDy can't fit those. Check for duplicate or static columns.";
  if (lower.includes("no numeric") || lower.includes("no stock") || lower.includes("no column"))
    return "No valid numeric columns found after filtering. Check your CSV format.";
  if (lower.includes("column") || lower.includes("dataframe"))
    return "Column mismatch or empty dataset. Make sure all rows have the same number of values as the header.";

  return `Analysis failed: ${text.slice(0, 120)}`;
}

export function PatternsModal({
  open,
  onClose,
  onApplied,
  onSuggestion,
  onPatternsScore,
}: PatternsModalProps) {
  const [stateName, setStateName] = useState("");
  const [csvName, setCsvName] = useState("");
  const [rows, setRows] = useState<Array<Record<string, number>>>([]);
  const [detectedColumns, setDetectedColumns] = useState<string[]>([]);
  const [timeColumn, setTimeColumn] = useState<string | null>(null);
  const [threshold, setThreshold] = useState("0.1");
  const [degree, setDegree] = useState("3");
  const [busyAnalyze, setBusyAnalyze] = useState(false);
  const [busyApply, setBusyApply] = useState(false);
  const [result, setResult] = useState<PatternsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editedEquations, setEditedEquations] = useState<Record<string, string>>({});
  const [columnRoles, setColumnRoles] = useState<Record<string, "stock" | "parameter">>({});
  const [uploadToast, setUploadToast] = useState<string | null>(null);
  const [analyzeToast, setAnalyzeToast] = useState<string | null>(null);

  useEffect(() => {
    if (!busyAnalyze || detectedColumns.length === 0) {
      setAnalyzeToast(null);
      return;
    }
    let i = 0;
    setAnalyzeToast(`Finding equation for ${detectedColumns[0]}…`);
    const id = setInterval(() => {
      i = (i + 1) % detectedColumns.length;
      setAnalyzeToast(`Finding equation for ${detectedColumns[i]}…`);
    }, 900);
    return () => clearInterval(id);
  }, [busyAnalyze, detectedColumns]);

  const previews: EquationPreview[] = useMemo(() => {
    return Object.entries(editedEquations).map(([target, operation]) => ({
      target,
      operation,
      operands: extractOperands(operation),
    }));
  }, [editedEquations]);

  async function requestPatterns(applyIfPass: boolean, equationsOverride?: Record<string, string>) {
    const res = await discoverPatterns({
      body: {
        state_name: applyIfPass ? stateName.trim() : undefined,
        data: rows,
        threshold: parseFloat(threshold) || 0.1,
        degree: parseInt(degree, 10) || 3,
        r2_pass: 0.8,
        apply_if_pass: applyIfPass,
        equations_override: equationsOverride ?? null,
        with_agent: true,
        roles: applyIfPass && Object.keys(columnRoles).length > 0 ? columnRoles : undefined,
      },
    });

    if (res.error) {
      const errAny = res.error as unknown as { detail?: unknown };
      const detail = typeof errAny?.detail === "string" ? errAny.detail : "Patterns execution failed.";
      throw new Error(toUserFriendlyPatternsError(detail));
    }

    return res.data as PatternsResponse;
  }

  async function handleAnalyze(e: FormEvent) {
    e.preventDefault();
    if (!stateName.trim()) {
      setError("Enter a model name before analysing.");
      return;
    }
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
      // Default all discovered columns to "stock"; user can flip to "parameter".
      const defaultRoles = Object.fromEntries(Object.keys(payload.equations).map((k) => [k, "stock" as const]));
      setColumnRoles(defaultRoles);
      onSuggestion?.(payload.agent_suggestion ?? null);
      onPatternsScore?.(payload.score);
    } catch (err) {
      setError(toUserFriendlyPatternsError(err));
    } finally {
      setBusyAnalyze(false);
    }
  }

  async function handleApply() {
    if (!stateName.trim()) {
      setError("Enter a model name first.");
      return;
    }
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
      if (payload.applied && payload.state_id != null) {
        onApplied(payload.state_id);
      }
    } catch (err) {
      setError(toUserFriendlyPatternsError(err));
    } finally {
      setBusyApply(false);
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center px-4 py-6">
      <div className="absolute inset-0 bg-black/70" onClick={onClose} />
      <div
        className="relative w-full max-w-3xl rounded-2xl overflow-hidden flex flex-col"
        style={{ background: "var(--bg-raised)", border: "1px solid rgba(var(--fg-rgb),0.08)", boxShadow: "0 24px 64px rgba(0,0,0,0.6)", maxHeight: "calc(100vh - 48px)" }}
      >
        {/* Header */}
        <div className="px-5 pt-5 pb-4" style={{ borderBottom: "1px solid rgba(var(--fg-rgb),0.06)" }}>
          <div className="flex items-start justify-between">
            <div>
              <div className="flex items-center gap-2 mb-0.5">
                <span className="text-[10px] font-bold uppercase tracking-[0.15em]" style={{ color: "var(--accent)", opacity: 0.8 }}>SINDy</span>
                <span style={{ color: "rgba(var(--fg-rgb),0.15)" }}>·</span>
                <span className="text-[10px] uppercase tracking-widest" style={{ color: "rgba(var(--fg-rgb),0.60)" }}>Pattern recognition</span>
              </div>
              <h3 className="text-[16px] font-semibold leading-tight" style={{ color: "var(--fg)" }}>Discover equations from data</h3>
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="group relative flex items-center">
                <span className="flex h-6 w-6 cursor-default items-center justify-center rounded-md" style={{ color: "rgba(var(--fg-rgb),0.65)", background: "rgba(var(--fg-rgb),0.04)", border: "1px solid rgba(var(--fg-rgb),0.08)" }}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
                </span>
                <div className="pointer-events-none absolute right-0 top-full mt-2 w-72 rounded-xl px-4 py-3 opacity-0 group-hover:opacity-100 transition-opacity duration-150 z-20"
                  style={{ background: "var(--bg-overlay)", border: "1px solid rgba(var(--fg-rgb),0.1)", boxShadow: "0 8px 32px rgba(0,0,0,0.5)" }}>
                  <p className="text-[11px] font-semibold mb-1.5" style={{ color: "var(--fg)" }}>How it works</p>
                  <p className="text-[10px] leading-relaxed mb-3" style={{ color: "rgba(var(--fg-rgb),0.6)" }}>
                    SINDy identifies the sparsest set of equations that explain how your variables evolve over time. Upload a CSV and it builds a dynamical system from your data.
                  </p>
                  <p className="text-[10px] font-semibold mb-1" style={{ color: "var(--fg)" }}>CSV format</p>
                  <ul className="text-[10px] leading-relaxed space-y-0.5 mb-3" style={{ color: "rgba(var(--fg-rgb),0.6)" }}>
                    <li>• First row = column names</li>
                    <li>• Each row = one time step, oldest first</li>
                    <li>• Date/time column auto-detected and stripped</li>
                    <li>• Comma or semicolon · min. 20 rows</li>
                  </ul>
                  <p className="text-[10px] font-semibold mb-1" style={{ color: "var(--fg)" }}>After analysis</p>
                  <p className="text-[10px] leading-relaxed" style={{ color: "rgba(var(--fg-rgb),0.6)" }}>
                    Label each column as <strong style={{ color: "rgb(110,210,130)" }}>Stock</strong> (gets a flow) or <strong style={{ color: "rgb(130,170,255)" }}>Parameter</strong> (constant coefficient or auxiliary variable), then confirm.
                  </p>
                </div>
              </span>
              <button type="button" onClick={onClose} className="flex h-6 w-6 items-center justify-center rounded-md text-[12px] transition-colors" style={{ color: "rgba(var(--fg-rgb),0.65)", background: "rgba(var(--fg-rgb),0.04)", border: "1px solid rgba(var(--fg-rgb),0.08)" }}>✕</button>
            </div>
          </div>
        </div>

        <div className="px-5 py-4 space-y-4 overflow-y-auto flex-1">
          <form onSubmit={handleAnalyze} className="space-y-4">
            {/* Model name */}
            <div>
              <div className="flex items-center gap-1 mb-1.5">
                <label className="text-[11px] font-semibold uppercase tracking-widest" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>Model name</label>
                <span className="text-[10px] ml-0.5" style={{ color: "rgb(220,100,80)" }}>*</span>
              </div>
              <Input
                label=""
                value={stateName}
                onChange={setStateName}
                placeholder="e.g. Supply chain operations dynamics"
              />
            </div>

            {/* CSV upload zone */}
            <div>
              <div className="flex items-center gap-1.5 mb-2">
                <label className="text-[11px] font-semibold uppercase tracking-widest" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>Dataset</label>
                <span className="group relative flex items-center cursor-default">
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ color: "rgba(var(--fg-rgb),0.55)" }}><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
                  <span className="pointer-events-none absolute bottom-full left-0 mb-1.5 w-56 rounded-lg px-2.5 py-2 text-[10px] leading-relaxed opacity-0 group-hover:opacity-100 transition-opacity z-10"
                    style={{ background: "var(--bg-overlay)", border: "1px solid rgba(var(--fg-rgb),0.1)", color: "rgba(var(--fg-rgb),0.7)" }}>
                    Time-series CSV. One row = one time measurement step. Numeric columns only — date/time column auto-detected.
                  </span>
                </span>
              </div>
              <label className="relative flex flex-col items-center justify-center rounded-xl cursor-pointer transition-all duration-150 group/upload"
                style={{
                  background: csvName ? "rgba(var(--fg-rgb),0.02)" : "rgba(var(--fg-rgb),0.015)",
                  border: csvName ? "1px solid rgba(var(--fg-rgb),0.12)" : "1.5px dashed rgba(var(--fg-rgb),0.1)",
                  minHeight: csvName ? "auto" : "80px",
                  padding: csvName ? "10px 14px" : "20px 14px",
                }}>
                <input type="file" accept=".csv,text/csv" className="absolute inset-0 opacity-0 cursor-pointer"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const text = await file.text();
                    const parsed = parseCsvText(text);
                    setCsvName(file.name);
                    setRows(parsed.rows);
                    setDetectedColumns(parsed.dataColumns);
                    setTimeColumn(parsed.timeColumn);
                    setResult(null);
                    setEditedEquations({});
                    setColumnRoles({});
                    const validationError = validateParsedCsv(parsed);
                    setError(validationError);
                    if (!validationError) {
                      setUploadToast(`${file.name} loaded · ${parsed.rows.length.toLocaleString()} rows`);
                      setTimeout(() => setUploadToast(null), 3000);
                    }
                  }}
                />
                {csvName ? (
                  <div className="flex items-center gap-3 w-full">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg" style={{ background: "rgba(var(--fg-rgb),0.06)", border: "1px solid rgba(var(--fg-rgb),0.1)" }}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ color: "rgba(var(--fg-rgb),0.6)" }}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-[12px] font-medium truncate" style={{ color: "var(--fg)" }}>{csvName}</p>
                      <p className="text-[10px]" style={{ color: "rgba(var(--fg-rgb),0.65)" }}>{rows.length.toLocaleString()} rows · click to replace</p>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-1 text-center">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ color: "rgba(var(--fg-rgb),0.55)" }}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                    <p className="text-[11px]" style={{ color: "rgba(var(--fg-rgb),0.60)" }}>Drop a CSV or click to browse</p>
                  </div>
                )}
              </label>
              {/* Column preview chips */}
              {detectedColumns.length > 0 && (
                <div className="mt-2">
                <p className="text-[9px] font-bold uppercase tracking-widest mb-1.5" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>
                  {detectedColumns.length} column{detectedColumns.length !== 1 ? "s" : ""} detected
                </p>
                <div className="flex flex-wrap gap-1.5 items-center">
                  {timeColumn && (
                    <span className="group relative flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-medium cursor-default"
                      style={{ background: "rgba(255,200,80,0.1)", border: "1px solid rgba(255,200,80,0.2)", color: "rgb(255,200,80)" }}>
                      <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                      {timeColumn}
                      <span className="pointer-events-none absolute bottom-full left-0 mb-1.5 w-52 rounded-lg px-2.5 py-2 text-[10px] leading-relaxed opacity-0 group-hover:opacity-100 transition-opacity z-10"
                        style={{ background: "var(--bg-overlay)", border: "1px solid rgba(var(--fg-rgb),0.1)", color: "rgba(var(--fg-rgb),0.7)" }}>
                        Auto-detected as time axis — excluded from SINDy, used only to compute the time step Δt between observations.
                      </span>
                    </span>
                  )}
                  {detectedColumns.map((col) => (
                    <span key={col} className="rounded-md px-2 py-0.5 text-[10px] font-medium"
                      style={{ background: "rgba(var(--fg-rgb),0.05)", border: "1px solid rgba(var(--fg-rgb),0.08)", color: "rgba(var(--fg-rgb),0.55)" }}>
                      {col}
                    </span>
                  ))}
                </div>
                </div>
              )}
            </div>

            {/* Parameters row */}
            <div className="grid gap-3 sm:grid-cols-3">
              {([
                { key: "threshold", label: "Threshold", value: threshold, set: setThreshold, placeholder: "0.1", tip: "Sparsity control (0.01–0.5). Lower = more terms. Higher = simpler, sparser equations." },
                { key: "degree", label: "Degree", value: degree, set: setDegree, placeholder: "3", tip: "Max polynomial degree (1–5). Higher = more complex patterns, slower, overfitting risk." },
              ] as const).map(({ key, label, value, set, placeholder, tip }) => (
                <div key={key}>
                  <div className="flex items-center gap-1 mb-1.5">
                    <label className="text-[11px] font-semibold uppercase tracking-widest" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>{label}</label>
                    <span className="group relative flex items-center cursor-default">
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ color: "rgba(var(--fg-rgb),0.55)" }}><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
                      <span className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 w-44 rounded-lg px-2.5 py-2 text-[10px] leading-relaxed opacity-0 group-hover:opacity-100 transition-opacity z-10"
                        style={{ background: "var(--bg-overlay)", border: "1px solid rgba(var(--fg-rgb),0.1)", color: "rgba(var(--fg-rgb),0.7)" }}>{tip}</span>
                    </span>
                  </div>
                  <Input label="" value={value} onChange={set} placeholder={placeholder} />
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2">
              {previews.length > 0 && (
                <button type="submit" disabled={busyAnalyze}
                  className="px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-opacity"
                  style={{ background: "rgba(var(--fg-rgb),0.06)", border: "1px solid rgba(var(--fg-rgb),0.1)", color: "rgba(var(--fg-rgb),0.6)" }}>
                  {busyAnalyze ? "Analysing…" : "Re-analyze"}
                </button>
              )}
              {previews.length === 0 && (
                <GoldBtn type="submit" disabled={busyAnalyze}>
                  {busyAnalyze ? "Analysing…" : "Analyze"}
                </GoldBtn>
              )}
            </div>
          </form>

          <NoticeToast message={error} onClose={() => setError(null)} tone="warning" />
          <NoticeToast message={uploadToast} onClose={() => setUploadToast(null)} tone="success" />

          {/* R² gauge */}
          {result && !result.applied && (() => {
            const score = result.score;
            const threshold = 0.8;
            // Clamp score to [0,1] for the bar; show actual value in label.
            const barPct = Math.max(0, Math.min(1, score)) * 100;
            const thresholdPct = Math.max(0, Math.min(1, threshold)) * 100;
            const barColor = result.below_threshold ? "rgb(255,150,50)" : "rgb(100,200,120)";
            return (
              <div className="rounded-xl px-4 py-3 space-y-2" style={{
                background: result.below_threshold ? "rgba(255,150,50,0.05)" : "rgba(100,200,120,0.05)",
                border: result.below_threshold ? "1px solid rgba(255,150,50,0.18)" : "1px solid rgba(100,200,120,0.18)",
              }}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-bold tabular-nums" style={{ color: barColor }}>R² {score.toFixed(4)}</span>
                    {result.below_threshold
                      ? <span className="text-[10px] px-1.5 py-0.5 rounded-md" style={{ background: "rgba(255,150,50,0.15)", color: "rgb(255,165,70)" }}>below threshold</span>
                      : <span className="text-[10px] px-1.5 py-0.5 rounded-md" style={{ background: "rgba(100,200,120,0.15)", color: "rgb(110,210,130)" }}>good fit</span>
                    }
                  </div>
                  <div className="flex items-center gap-3 text-[11px]" style={{ color: "rgba(var(--fg-rgb),0.65)" }}>
                    <span><span style={{ color: "rgb(110,210,130)" }}>{previews.filter(p => (columnRoles[p.target] ?? "stock") === "stock").length}</span> stocks</span>
                    <span><span style={{ color: "rgb(130,170,255)" }}>{previews.filter(p => columnRoles[p.target] === "parameter").length}</span> params</span>
                    <span><span style={{ color: "rgba(var(--fg-rgb),0.6)" }}>{previews.filter(p => (columnRoles[p.target] ?? "stock") === "stock").length}</span> flows</span>
                  </div>
                </div>
                {/* Track */}
                <div className="relative h-1.5 w-full rounded-full overflow-hidden" style={{ background: "rgba(var(--fg-rgb),0.07)" }}>
                  <div className="absolute left-0 top-0 h-full rounded-full transition-all duration-500" style={{ width: `${barPct}%`, background: barColor }} />
                  {/* Threshold marker */}
                  <div className="absolute top-0 h-full w-0.5 rounded-full" style={{ left: `${thresholdPct}%`, background: "rgba(var(--fg-rgb),0.60)" }} />
                </div>
                <div className="flex justify-between text-[9px]" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>
                  <span>0</span>
                  <span style={{ position: "relative", left: `calc(${thresholdPct}% - 24px)` }}>threshold {threshold}</span>
                  <span>1</span>
                </div>
              </div>
            );
          })()}

          {result?.applied && (
            <div className="rounded-xl px-4 py-3 flex items-center gap-3" style={{ background: "rgba(100,200,120,0.08)", border: "1px solid rgba(100,200,120,0.25)" }}>
              <div className="h-2 w-2 rounded-full" style={{ background: "rgb(100,200,120)" }} />
              <span className="text-[12px] font-semibold" style={{ color: "rgb(110,210,130)" }}>Created in state</span>
              <span className="text-[11px]" style={{ color: "rgba(var(--fg-rgb),0.65)" }}>{result.created_flows.length} flows · R² {result.score.toFixed(4)}</span>
            </div>
          )}

          {/* Equation cards */}
          {previews.length > 0 && (
            <div className="space-y-2 -mx-1 px-1">
              {previews.map((item) => {
                const role = columnRoles[item.target] ?? "stock";
                const isStock = role === "stock";
                const accentColor = isStock ? "rgb(110,210,130)" : "rgb(130,170,255)";
                const accentBg = isStock ? "rgba(100,200,120,0.1)" : "rgba(120,160,255,0.1)";
                const accentBorder = isStock ? "rgba(100,200,120,0.18)" : "rgba(120,160,255,0.18)";
                return (
                <div key={item.target} className="rounded-xl overflow-hidden transition-all duration-150" style={{ border: `1px solid ${result?.below_threshold ? "rgba(255,150,50,0.18)" : accentBorder}` }}>
                  {/* Card header */}
                  <div className="flex items-center justify-between px-3 py-2" style={{ background: result?.below_threshold ? "rgba(255,150,50,0.06)" : accentBg }}>
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold" style={{ color: "var(--fg)" }}>{item.target}</span>
                      <span className="text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-md" style={{ background: result?.below_threshold ? "rgba(255,150,50,0.15)" : accentBg, color: result?.below_threshold ? "rgb(255,165,70)" : accentColor, border: `1px solid ${result?.below_threshold ? "rgba(255,150,50,0.2)" : accentBorder}` }}>
                        {result?.below_threshold ? "low confidence" : role}
                      </span>
                    </div>
                    <div className="flex items-center rounded-lg overflow-hidden" style={{ border: "1px solid rgba(var(--fg-rgb),0.08)" }}>
                      {(["stock", "parameter"] as const).map((r) => {
                        const active = role === r;
                        return (
                          <button key={r} type="button"
                            onClick={() => setColumnRoles((prev) => ({ ...prev, [item.target]: r }))}
                            className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider transition-all duration-100"
                            style={{
                              background: active ? (r === "stock" ? "rgba(100,200,120,0.18)" : "rgba(120,160,255,0.18)") : "transparent",
                              color: active ? (r === "stock" ? "rgb(110,210,130)" : "rgb(130,170,255)") : "rgba(var(--fg-rgb),0.55)",
                            }}>
                            {r}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {/* Equation body */}
                  <div className="px-3 pb-3 pt-2.5" style={{ background: "var(--bg-surface)" }}>
                    {/* Pretty read-only display */}
                    <div className="mb-2 rounded-lg px-3 py-2 text-[11px] font-mono leading-relaxed break-all"
                      style={{ background: "var(--bg-raised)", border: "1px solid rgba(var(--fg-rgb),0.07)", color: "rgba(var(--fg-rgb),0.8)" }}>
                      {prettifyEquation(item.operation)}
                    </div>
                    {/* Raw editable — for advanced tweaks */}
                    <details className="group/raw">
                      <summary className="cursor-pointer text-[9px] font-bold uppercase tracking-widest mb-1 select-none" style={{ color: "rgba(var(--fg-rgb),0.55)", listStyle: "none" }}>
                        <span className="group-open/raw:hidden">▸ edit raw equation</span>
                        <span className="hidden group-open/raw:inline">▾ edit raw equation</span>
                      </summary>
                      <textarea
                        value={item.operation}
                        onChange={(e) => setEditedEquations((prev) => ({ ...prev, [item.target]: e.target.value }))}
                        className="w-full min-h-[60px] rounded-lg px-3 py-2 text-[10px] font-mono resize-none"
                        style={{ background: "var(--bg-raised)", border: "1px solid rgba(var(--fg-rgb),0.1)", color: "rgba(var(--fg-rgb),0.6)", lineHeight: "1.6" }}
                      />
                    </details>
                    {item.operands.length > 0 && (
                      <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                        <span className="text-[9px] font-bold uppercase tracking-widest shrink-0" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>uses</span>
                        {item.operands.filter(o => !o.endsWith("_coefficient")).map((operand) => (
                          <span key={`${item.target}-${operand}`} className="rounded-md px-1.5 py-0.5 text-[10px] font-mono"
                            style={{ background: "rgba(var(--fg-rgb),0.05)", color: "rgba(var(--fg-rgb),0.55)", border: "1px solid rgba(var(--fg-rgb),0.07)" }}>
                            {operand}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                );
              })}
            </div>
          )}

          {previews.length > 0 && (
            <div className="mt-2 flex justify-end">
              <GoldBtn type="button" onClick={() => { void handleApply(); }} disabled={busyApply}>
                {busyApply ? "Creating…" : "Create in state"}
              </GoldBtn>
            </div>
          )}
        </div>{/* end px-5 py-4 */}
      </div>

      <NoticeToast message={analyzeToast} onClose={() => {}} tone="loading" />
    </div>
  );
}
