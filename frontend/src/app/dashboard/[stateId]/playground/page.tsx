"use client";

import { useEffect, useState, useCallback, type FormEvent } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  getState,
  getStocks,
  getAuxiliaryVariables,
  getFlows,
  getSimulations,
  optimizeState,
  getPredictiveModels,
  predictPlayground,
  downloadPredictiveModel,
  SimulationExecutionResponse,
  type StateRead,
  type StockRead,
  type AuxiliaryVariableRead,
  type FlowRead,
  type OptimizationExecutionResponse,
  type SimulationRead,
  type PlaygroundModelRead,
  type PlaygroundPredictResponse,
} from "@/lib/api";
import { getAccessToken, clearAccessToken, logoutSession, formatNumber } from "@/lib/utils";
import {
  Shell,
  Card,
  CardHeader,
  Input,
  GoldBtn,
  AuxVarPicker,
  SimulationEngineCard,
  SimulationHistoryPanel,
  SimulationResultsModal,
  NoticeToast,
  type SimRun,
} from "@/lib/components";


// ── HoverInfo tooltip ─────────────────────────────────────────────────────────

function HoverInfo({ text }: { text: string }) {
  return (
    <div className="relative group/info inline-flex ml-1.5">
      <button
        type="button"
        className="flex h-5 w-5 items-center justify-center rounded-full bg-white/5 border border-white/10 text-white/40 hover:text-white/70 hover:bg-white/10 transition-all"
      >
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="16" x2="12" y2="12" />
          <line x1="12" y1="8" x2="12.01" y2="8" />
        </svg>
      </button>
      <div className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-56 opacity-0 group-hover/info:opacity-100 transition-opacity z-50">
        <div className="rounded-xl px-3 py-2.5 text-[11px] leading-relaxed text-white/70" style={{ background: "rgba(15,18,30,0.97)", border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 8px 32px rgba(0,0,0,0.4)" }}>
          {text}
        </div>
        <div className="mx-auto w-2 h-2 -mt-1 rotate-45" style={{ background: "rgba(15,18,30,0.97)", borderRight: "1px solid rgba(255,255,255,0.1)", borderBottom: "1px solid rgba(255,255,255,0.1)" }} />
      </div>
    </div>
  );
}

// ── PredictCard ───────────────────────────────────────────────────────────────

function ForecastChart({ values, color = "rgba(99,200,180,0.8)" }: { values: number[]; color?: string }) {
  const [hover, setHover] = useState<{ xi: number; yi: number; val: number; step: number } | null>(null);
  if (values.length < 2) return null;

  // Layout
  const VB_W = 300, VB_H = 80;
  const PAD = { top: 6, right: 8, bottom: 26, left: 44 };
  const cW = VB_W - PAD.left - PAD.right;
  const cH = VB_H - PAD.top - PAD.bottom;

  const minV = Math.min(...values);
  const maxV = Math.max(...values);
  const isFlat = minV === maxV;
  const range = isFlat ? 1 : maxV - minV;

  const toX = (i: number) => PAD.left + (i / (values.length - 1)) * cW;
  // flat line: draw at vertical center
  const toY = (v: number) => isFlat ? PAD.top + cH / 2 : PAD.top + cH - ((v - minV) / range) * cH;

  const pts = values.map((v, i) => [toX(i), toY(v)] as [number, number]);
  const linePath = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${pts[pts.length - 1][0].toFixed(1)},${(PAD.top + cH).toFixed(1)} L${PAD.left},${(PAD.top + cH).toFixed(1)} Z`;

  const gradId = `fc-${color.replace(/[^a-z0-9]/gi, "").slice(0, 8)}`;

  function handleMouseMove(e: React.MouseEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const scaleX = VB_W / rect.width;
    const mx = (e.clientX - rect.left) * scaleX;
    const rawIdx = (mx - PAD.left) / cW * (values.length - 1);
    const idx = Math.max(0, Math.min(values.length - 1, Math.round(rawIdx)));
    setHover({ xi: pts[idx][0], yi: pts[idx][1], val: values[idx], step: idx + 1 });
  }

  function handleTouchMove(e: React.TouchEvent<SVGSVGElement>) {
    const touch = e.touches[0];
    if (!touch) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const scaleX = VB_W / rect.width;
    const mx = (touch.clientX - rect.left) * scaleX;
    const rawIdx = (mx - PAD.left) / cW * (values.length - 1);
    const idx = Math.max(0, Math.min(values.length - 1, Math.round(rawIdx)));
    setHover({ xi: pts[idx][0], yi: pts[idx][1], val: values[idx], step: idx + 1 });
  }

  function fmtVal(v: number) {
    if (Math.abs(v) >= 1_000_000) return (v / 1_000_000).toFixed(2) + "M";
    if (Math.abs(v) >= 1_000) return (v / 1_000).toFixed(1) + "k";
    if (Math.abs(v) >= 0.1) return v.toFixed(2);
    if (Math.abs(v) >= 0.001) return v.toFixed(4);
    return v.toExponential(2);
  }

  return (
    <div className="relative w-full">
      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        width="100%"
        className="cursor-crosshair overflow-visible"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHover(null)}
        onTouchMove={handleTouchMove}
        onTouchStart={handleTouchMove}
        onTouchEnd={() => setHover(null)}
        style={{ touchAction: "none" }}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.2" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Axis lines */}
        <line x1={PAD.left} y1={PAD.top} x2={PAD.left} y2={PAD.top + cH} stroke="rgba(255,255,255,0.08)" strokeWidth="0.8" />
        <line x1={PAD.left} y1={PAD.top + cH} x2={PAD.left + cW} y2={PAD.top + cH} stroke="rgba(255,255,255,0.08)" strokeWidth="0.8" />

        {/* Y gridlines + labels */}
        {(isFlat ? [minV] : [minV, (minV + maxV) / 2, maxV]).map((v, i) => {
          const y = toY(v);
          return (
            <g key={i}>
              <line x1={PAD.left} y1={y} x2={PAD.left + cW} y2={y} stroke="rgba(255,255,255,0.04)" strokeWidth="0.6" strokeDasharray="3,3" />
              <text x={PAD.left - 4} y={y + 3.5} textAnchor="end" fontSize="7" fill="rgba(255,255,255,0.3)" fontFamily="monospace">
                {fmtVal(v)}
              </text>
            </g>
          );
        })}

        {/* X axis labels — 0 = input (now), last = final forecast step */}
        <text x={PAD.left} y={VB_H - 10} textAnchor="middle" fontSize="7" fill="rgba(255,255,255,0.25)" fontFamily="monospace">0</text>
        <text x={PAD.left + cW / 2} y={VB_H - 10} textAnchor="middle" fontSize="7" fill="rgba(255,255,255,0.18)" fontFamily="monospace">{Math.round((values.length - 1) / 2)}</text>
        <text x={PAD.left + cW} y={VB_H - 10} textAnchor="middle" fontSize="7" fill="rgba(255,255,255,0.25)" fontFamily="monospace">{values.length - 1}</text>
        {/* X axis title */}
        <text x={PAD.left + cW / 2} y={VB_H - 1} textAnchor="middle" fontSize="6" fill="rgba(255,255,255,0.18)" fontFamily="monospace" fontStyle="italic">time step →</text>
        {/* Y axis title */}
        <text x={6} y={PAD.top + cH / 2} textAnchor="middle" fontSize="6" fill="rgba(255,255,255,0.18)" fontFamily="monospace" fontStyle="italic" transform={`rotate(-90, 6, ${PAD.top + cH / 2})`}>value</text>

        {/* Area + line */}
        <path d={areaPath} fill={`url(#${gradId})`} />
        <path d={linePath} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />

        {/* End dot */}
        <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="2.5" fill={color} />

        {/* Hover */}
        {hover && (
          <>
            <line x1={hover.xi} y1={PAD.top} x2={hover.xi} y2={PAD.top + cH} stroke={color} strokeWidth="0.8" strokeDasharray="2,2" opacity="0.5" />
            <circle cx={hover.xi} cy={hover.yi} r="3.5" fill={color} stroke="rgba(0,0,0,0.7)" strokeWidth="1.2" />
          </>
        )}
      </svg>

      {/* Hover bubble */}
      {hover && (
        <div
          className="pointer-events-none absolute text-[9px] font-mono px-2 py-1 rounded-lg whitespace-nowrap z-20 flex flex-col gap-0.5"
          style={{
            top: 0,
            left: `${(hover.xi / VB_W) * 100}%`,
            transform: hover.xi > VB_W * 0.65 ? "translateX(-110%)" : "translateX(8px)",
            background: "rgba(10,12,20,0.96)",
            border: `1px solid ${color}40`,
            boxShadow: `0 4px 16px rgba(0,0,0,0.5)`,
          }}
        >
          <span style={{ color }}>{fmtVal(hover.val)}</span>
          <span style={{ color: "rgba(255,255,255,0.35)" }}>Step {hover.step}</span>
        </div>
      )}
    </div>
  );
}

function DownloadConfirmModal({
  model,
  onConfirm,
  onCancel,
}: {
  model: PlaygroundModelRead;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(0,0,0,0.7)", backdropFilter: "blur(4px)" }}
    >
      <div
        className="w-full max-w-md rounded-2xl flex flex-col gap-5 p-6"
        style={{ background: "rgba(10,12,20,0.98)", border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 24px 64px rgba(0,0,0,0.6)" }}
      >
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex-shrink-0 w-9 h-9 rounded-xl bg-teal-500/10 border border-teal-500/20 flex items-center justify-center">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgba(45,212,191,0.8)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
          </div>
          <div>
            <h3 className="text-[14px] font-semibold text-white/90">Export ScillionNet model</h3>
            <p className="text-[11px] text-white/40 mt-0.5">
              {model.n_vars} variables · {model.steps_trained_on} training steps · {model.epochs} epochs
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2 text-[11px] text-white/50 leading-relaxed">
          <p>
            Downloads a <span className="text-white/70 font-medium">self-contained JSON bundle</span> with everything needed to reconstruct and run this model outside this platform:
          </p>
          <ul className="flex flex-col gap-1 ml-3 list-disc list-outside text-white/40">
            <li><span className="text-white/60">model_weights</span> — base64 PyTorch state_dict</li>
            <li><span className="text-white/60">x_min / x_range / delta_x_min / delta_x_range</span> — value & delta scaling</li>
            <li><span className="text-white/60">dynamics_jacobian_matrix</span> — causal coupling map [n×n]</li>
            <li><span className="text-white/60">output_correlation_matrix</span> — Pearson co-position [n×n]</li>
            <li><span className="text-white/60">variable_names / variable_bounds / architecture params</span></li>
          </ul>
          <p className="mt-1">
            Reconstruct in Python with{" "}
            <span className="font-mono text-teal-400/70">ScillionNet.from_base64(...)</span> and the saved scaling tensors.
          </p>
        </div>

        <div className="flex items-center justify-end gap-3 pt-1 border-t border-white/5">
          <button
            onClick={onCancel}
            className="px-4 py-2 rounded-lg text-[12px] text-white/40 hover:text-white/60 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="px-5 py-2 rounded-lg text-[12px] font-semibold text-teal-900 transition-all hover:brightness-110"
            style={{ background: "rgba(45,212,191,0.85)", boxShadow: "0 0 20px rgba(45,212,191,0.2)" }}
          >
            Export JSON
          </button>
        </div>
      </div>
    </div>
  );
}

function PredictCard({
  stateId,
  stocks,
  parameters = [],
  refreshKey = 0,
}: {
  stateId: number;
  stocks: StockRead[];
  parameters?: AuxiliaryVariableRead[];
  refreshKey?: number;
}) {
  const [models, setModels] = useState<PlaygroundModelRead[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [inputVector, setInputVector] = useState<Record<string, string>>({});
  const [nSteps, setNSteps] = useState(12);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PlaygroundPredictResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showDownloadModal, setShowDownloadModal] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    getPredictiveModels({ path: { state_id: stateId } }).then((res) => {
      if (res.data && Array.isArray(res.data)) {
        setModels(res.data);
        if (res.data.length > 0) setSelectedId((prev) => prev || String(res.data![0].id));
      }
    });
  }, [stateId, refreshKey]);

  const selectedModel = models.find((m) => String(m.id) === selectedId);

  // Pre-fill input vector from current stock initial values when model changes
  useEffect(() => {
    if (!selectedModel) return;
    const prefilled: Record<string, string> = {};
    selectedModel.variable_names.forEach((name) => {
      const stock = stocks.find((s) => s.name === name);
      const param = parameters.find((p) => p.name === name);
      prefilled[name] = stock
        ? String(stock.initial_value)
        : param?.value !== undefined
        ? String(param.value)
        : "0";
    });
    setInputVector(prefilled);
    setResult(null);
  }, [selectedId, selectedModel, stocks, parameters]);

  async function handleDownloadConfirm() {
    if (!selectedModel) return;
    setShowDownloadModal(false);
    setDownloading(true);
    try {
      const res = await downloadPredictiveModel({ path: { model_id: selectedModel.id } });
      if (res.error) return;
      const blob = new Blob([JSON.stringify(res.data)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `scillion_state${stateId}_model${selectedModel.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setDownloading(false);
    }
  }

  async function runPredict() {
    if (!selectedModel) return;
    setBusy(true);
    setError(null);
    setResult(null);
    const input_vector = selectedModel.variable_names.map(
      (n) => parseFloat(inputVector[n] ?? "0") || 0
    );
    const res = await predictPlayground({
      body: {
        predictive_model_id: selectedModel.id,
        input_vector,
        n_steps: nSteps,
      },
    });
    if (res.error) {
      setError((res.error as any)?.detail ?? "Prediction failed");
    } else {
      setResult(res.data ?? null);
    }
    setBusy(false);
  }

  return (
    <Card className="bg-[#0a0c12] border-teal-500/10 shadow-2xl shadow-teal-500/5 flex flex-col">
      <div className="flex items-center gap-1 pb-0">
        <CardHeader
          label="Predictive engine"
          icon={
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2L2 7l10 5 10-5-10-5z" />
              <path d="M2 17l10 5 10-5" />
              <path d="M2 12l10 5 10-5" />
            </svg>
          }
        />
        <HoverInfo text="Use a trained predictive model to forecast how your system evolves over time. Select a model, tell it where your system stands today by entering current variable values, then choose how many steps ahead to project. To create a model, run a simulation with the 'Train predictive model' toggle enabled." />
      </div>

      {models.length === 0 ? (
        <div className="mt-6 flex-1 flex flex-col items-center justify-center gap-3 py-10 text-center">
          <div className="w-10 h-10 rounded-full bg-white/5 flex items-center justify-center">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="1.5">
              <path d="M12 2L2 7l10 5 10-5-10-5z" />
              <path d="M2 17l10 5 10-5" />
              <path d="M2 12l10 5 10-5" />
            </svg>
          </div>
          <p className="text-[12px] text-white/30 max-w-[200px]">
            No predictive model yet. Run a simulation with <span className="text-white/50 font-medium">Train predictive model on simulation data</span> enabled.
          </p>
        </div>
      ) : (
        <div className="mt-6 flex-1 flex flex-col gap-5">
          {/* Model selector */}
          <div className="flex flex-col gap-2">
            <label className="text-[10px] font-bold text-white/40 uppercase tracking-widest">Model</label>
            <select
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              className="w-full h-10 bg-white/5 border border-white/10 rounded-lg px-3 text-sm text-white outline-none focus:border-teal-500/50"
            >
              {models.map((m) => (
                <option key={m.id} value={String(m.id)}>
                  {m.name}
                </option>
              ))}
            </select>
            {selectedModel && (
              <div className="flex items-center px-1">
                <div className="flex gap-3 text-[10px] text-white/30 font-mono">
                  <span>{selectedModel.n_vars} variables</span>
                  <span>| {selectedModel.steps_trained_on} steps |</span>
                  <span>{selectedModel.epochs} epochs</span>
                </div>
              </div>
            )}
          </div>

          {/* Input vector */}
          {selectedModel && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5">
                <label className="text-[10px] font-bold text-white/40 uppercase tracking-widest">Starting point</label>
                <HoverInfo text="The model needs to know where your system is right now. Enter the current real-world value for each variable — the prediction will project forward from this exact state. Values are pre-filled from your model's initial settings. Adjust the values if needed before running a prediction run." />
              </div>
              {(() => {
                const stockNamesSet = new Set(stocks.map((s) => s.name));
                const stockInputVars = selectedModel.variable_names.filter((n) => stockNamesSet.has(n));
                const paramInputVars = selectedModel.variable_names.filter((n) => !stockNamesSet.has(n));
                function renderInputField(name: string) {
                  return (
                    <div key={name} className="flex flex-col gap-1">
                      <label className="text-[9px] text-white/30 truncate" title={name}>{name}</label>
                      <input
                        type="number"
                        value={inputVector[name] ?? "0"}
                        onChange={(e) =>
                          setInputVector((prev) => ({ ...prev, [name]: e.target.value }))
                        }
                        className="h-8 bg-white/5 border border-white/10 rounded-lg px-2 text-xs text-white font-mono outline-none focus:border-teal-500/50"
                      />
                    </div>
                  );
                }
                return (
                  <div className="max-h-[220px] overflow-y-auto pr-1 custom-scrollbar flex flex-col gap-3">
                    {stockInputVars.length > 0 && (
                      <div>
                        <div className="text-[9px] font-bold text-amber-400/50 uppercase tracking-widest mb-2">Stocks</div>
                        <div className="grid grid-cols-2 gap-2">
                          {stockInputVars.map(renderInputField)}
                        </div>
                      </div>
                    )}
                    {paramInputVars.length > 0 && (
                      <div>
                        <div className="text-[9px] font-bold text-blue-400/50 uppercase tracking-widest mb-2">Parameters</div>
                        <div className="grid grid-cols-2 gap-2">
                          {paramInputVars.map(renderInputField)}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}

          {/* n_steps */}
          <div className="flex flex-col gap-2">
            <label className="text-[11px] text-white/50 italic">
              How many steps into the future? — <span className="font-semibold not-italic text-white/70">{nSteps}</span>
            </label>
            <input
              type="range"
              min={1}
              max={50}
              value={nSteps}
              onChange={(e) => setNSteps(parseInt(e.target.value))}
              className="w-full accent-teal-500"
            />
          </div>

          {error && <p className="text-[11px] text-red-400/80">{error}</p>}

          <div className="mt-auto pt-4 flex justify-end border-t border-white/5">
            <GoldBtn onClick={runPredict} disabled={busy || !selectedModel}>
              {busy ? (
                <span className="flex items-center gap-2">
                  <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                  Predicting...
                </span>
              ) : (
                <>
                  <svg className="sm:hidden w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 17L9 11L13 14L20 7" />
                    <polyline points="15 7 20 7 20 12" />
                  </svg>
                  <span className="hidden sm:inline">Predict</span>
                </>
              )}
            </GoldBtn>
          </div>

          {/* Results */}
          {result && (() => {
            const stockNames = new Set(stocks.map((s) => s.name));
            const stockVars = result.variable_names.map((name, i) => ({ name, i })).filter(({ name }) => stockNames.has(name));
            const paramVars = result.variable_names.map((name, i) => ({ name, i })).filter(({ name }) => !stockNames.has(name));

            function renderVarCard({ name, i }: { name: string; i: number }) {
              const trajectory = result!.sequence.map((s) => s.prediction[i]);
              const inputVal = parseFloat(inputVector[name] ?? "0") || 0;
              const chartValues = [inputVal, ...trajectory]; // step 0 = user input (now), steps 1..N = forecast
              const finalVal = trajectory[trajectory.length - 1];
              const delta = finalVal - inputVal;
              const pct = inputVal !== 0 ? (delta / Math.abs(inputVal)) * 100 : 0;
              const isFlat = Math.abs(pct) < 0.05;
              const up = delta >= 0;
              const chartColor = isFlat ? "rgba(150,150,170,0.7)" : up ? "rgba(99,200,180,0.85)" : "rgba(248,113,113,0.75)";
              return (
                <div key={name} className="rounded-xl bg-white/[0.02] border border-white/5 hover:border-white/10 transition-colors px-3 pt-2.5 pb-1">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] font-medium text-white/70 truncate max-w-[55%]" title={name}>{name}</span>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-mono" style={{ color: chartColor }}>{finalVal != null ? formatNumber(finalVal) : "—"}</span>
                      <span
                        className={`text-[10px] font-mono ${isFlat ? "text-white/25" : up ? "text-emerald-400/80" : "text-red-400/80"}`}
                        title={`From your input (${formatNumber(inputVal)}) to step ${trajectory.length}`}
                      >
                        {isFlat ? "≈ 0%" : `${up ? "▲" : "▼"} ${Math.abs(pct).toFixed(1)}%`}
                      </span>
                    </div>
                  </div>
                  <ForecastChart values={chartValues} color={chartColor} />
                </div>
              );
            }

            return (
              <div className="mt-2 border-t border-white/5 pt-4">
                <p className="text-[10px] font-bold text-white/40 uppercase tracking-widest mb-3">
                  {result.n_steps}-step forecast
                </p>
                <div className="flex flex-col gap-4 sm:max-h-[520px] sm:overflow-y-auto pr-1 custom-scrollbar">
                  {stockVars.length > 0 && (
                    <div className="flex flex-col gap-2">
                      <p className="text-[9px] font-bold text-amber-500/50 uppercase tracking-widest px-1">Stocks</p>
                      {stockVars.map(renderVarCard)}
                    </div>
                  )}
                  {paramVars.length > 0 && (
                    <div className="flex flex-col gap-2">
                      <p className="text-[9px] font-bold text-blue-400/50 uppercase tracking-widest px-1">Parameters</p>
                      {paramVars.map(renderVarCard)}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {showDownloadModal && selectedModel && (
        <DownloadConfirmModal
          model={selectedModel}
          onConfirm={handleDownloadConfirm}
          onCancel={() => setShowDownloadModal(false)}
        />
      )}
    </Card>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function PlaygroundPage() {
  const params = useParams();
  const router = useRouter();
  const stateId = Number(params.stateId);

  const [state, setState] = useState<StateRead | null>(null);
  const [stocks, setStocks] = useState<StockRead[]>([]);
  const [auxVars, setAuxVars] = useState<AuxiliaryVariableRead[]>([]);
  const [flows, setFlows] = useState<FlowRead[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [predictModelsVersion, setPredictModelsVersion] = useState(0);
  const [simHistory, setSimHistory] = useState<SimRun[]>([]);
  const [showSimHistoryModal, setShowSimHistoryModal] = useState(false);
  const [showSimResultsModal, setShowSimResultsModal] = useState(false);
  const [selectedSimulation, setSelectedSimulation] = useState<SimulationRead | null>(null);

  const [optSteps, setOptSteps] = useState("12");
  const [optDt, setOptDt] = useState("1");
  const [optTarget, setOptTarget] = useState("");
  const [optParamIds, setOptParamIds] = useState<number[]>([]);
  const [optMode, setOptMode] = useState<"maximize" | "minimize">("maximize");
  const [optLr, setOptLr] = useState("0.01");
  const [optEpochs, setOptEpochs] = useState("20");
  const [optResult, setOptResult] = useState<OptimizationExecutionResponse | null>(null);
  const [optBusy, setOptBusy] = useState(false);

  const handleAuthError = useCallback(async () => {
    clearAccessToken();
    try { if (typeof logoutSession === "function") await logoutSession(); } catch {}
    router.replace("/");
  }, [router]);

  const load = useCallback(async () => {
    if (!getAccessToken()) { await handleAuthError(); return; }
    const [sRes, stRes, avRes, fRes] = await Promise.all([
      getState({ path: { state_id: stateId } }),
      getStocks({ query: { state_id: stateId } }),
      getAuxiliaryVariables({ query: { state_id: stateId } }),
      getFlows({ query: { state_id: stateId } }),
    ]);
    if ([sRes, stRes, avRes, fRes].some(r => r.response?.status === 401)) {
      await handleAuthError(); return;
    }
    if (sRes.error) { setError("State not found"); return; }
    setState(sRes.data ?? null);
    setStocks(stRes.data ?? []);
    setAuxVars(avRes.data ?? []);
    setFlows(fRes.data ?? []);
  }, [stateId, handleAuthError]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    async function loadPastSimulations() {
      if (!getAccessToken()) return;
      const res = await getSimulations({ query: { state_id: stateId } });
      if (res.data && Array.isArray(res.data)) {
        const past: SimRun[] = res.data
          .map((sim) => {
            const results = sim.results as Record<string, any>;
            if (!results?.history) return null;
            return {
              state_id: (results.state_id as number) ?? stateId,
              final_stocks: (results.final_stocks ?? {}) as Record<string, any>,
              history: (results.history ?? {}) as Record<string, any[]>,
              gradients: (results.gradients ?? {}) as Record<string, any>,
              agent_suggestion: results.agent_suggestion ?? null,
              runAt: sim.created_at || new Date().toISOString(),
              simulationId: sim.id,
            } as SimRun;
          })
          .filter((x): x is SimRun => x !== null)
          .sort((a, b) => new Date(b.runAt).getTime() - new Date(a.runAt).getTime());
        if (past.length > 0) { setSimHistory(past); }
      }
    }
    void loadPastSimulations();
  }, [stateId]);

  async function handleSimulateResult(run: SimulationExecutionResponse) {
    const newRun: SimRun = {
      simulationId: Date.now(),
      state_id: stateId,
      final_stocks: run.final_stocks,
      history: run.history,
      gradients: run.gradients,
      agent_suggestion: null,
      runAt: new Date().toISOString(),
    };
    setSimHistory((prev) => [newRun, ...prev].slice(0, 5));
    setPredictModelsVersion((v) => v + 1);
    setShowSimHistoryModal(true);
  }

  async function handleOptimize(e: FormEvent) {
    e.preventDefault();
    if (!optTarget || optParamIds.length === 0) return;
    setOptBusy(true); setOptResult(null); setError(null);
    const res = await optimizeState({
      body: {
        state_id: stateId,
        steps: parseInt(optSteps, 10) || 12,
        dt: parseFloat(optDt) || 1,
        target_stock_id: parseInt(optTarget, 10),
        parameter_variable_ids: optParamIds,
        mode: optMode,
        learning_rate: parseFloat(optLr) || 0.01,
        epochs: parseInt(optEpochs, 10) || 20,
        with_agent: true,
      } as never,
    });
    if (res.response?.status === 401) { await handleAuthError(); return; }
    if (res.error) setError("Optimization failed.");
    else setOptResult(res.data ?? null);
    setOptBusy(false);
  }

  function fmt(v: number | number[] | number[][]): string {
    if (typeof v === "number") return v.toFixed(2);
    if (Array.isArray(v) && typeof v[0] === "number") return (v as number[]).map((n) => n.toFixed(2)).join(", ");
    return JSON.stringify(v);
  }

  if (!state) return <Shell><div className="py-20 text-center opacity-50 text-white">Loading playground...</div></Shell>;

  return (
    <Shell>
      <NoticeToast message={notice} onClose={() => setNotice(null)} tone="success" />

      <div className="mx-auto max-w-7xl px-4 sm:px-8 pt-8 sm:pt-12 pb-20 sm:pb-32">

        {/* ── Header ── */}
        <header className="mb-12 flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/5 pb-8">
          <div className="space-y-1">
            <Link href={`/dashboard/${stateId}`} className="text-[11px] text-white/30 hover:text-white/60 transition-colors flex items-center gap-1.5 mb-2">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M19 12H5M12 19l-7-7 7-7" /></svg>
              {state.name}
            </Link>
            <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-white">Playground</h1>
            <p className="text-sm text-white/40">Simulate, optimize, and predict.</p>
          </div>
        </header>

        {error && (
          <div className="mb-8 flex items-center justify-between rounded-xl px-4 py-3" style={{ background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.15)" }}>
            <p className="text-[13px]" style={{ color: "var(--error)" }}>{error}</p>
            <button onClick={() => setError(null)} className="text-[12px] font-medium underline" style={{ color: "var(--error)", opacity: 0.8 }}>dismiss</button>
          </div>
        )}

        {/* ── Cards grid ── */}
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">

          {/* Simulation */}
          <SimulationEngineCard
            stateId={stateId}
            stocks={stocks}
            auxVars={auxVars}
            flows={flows}
            onSimulate={handleSimulateResult}
            onError={(msg) => setError(msg)}
            onShowHistory={() => setShowSimHistoryModal(true)}
            simHistory={simHistory}
          />

          {/* Predict */}
          <PredictCard stateId={stateId} stocks={stocks} parameters={auxVars} refreshKey={predictModelsVersion} />

          {/* Optimization */}
          <div className="relative lg:col-span-2">
            {process.env.NEXT_PUBLIC_DEBUG?.toLowerCase() === "false" && (
              <div className="absolute inset-0 z-10 rounded-2xl flex flex-col items-center justify-center gap-3 backdrop-blur-[2px]"
                style={{ background: "rgba(7,10,20,0.72)", border: "1px solid rgba(129,140,248,0.25)" }}>
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="rgba(129,140,248,0.7)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
                <p className="text-[12px] font-semibold" style={{ color: "rgba(255,255,255,0.7)" }}>Upgrade to unlock</p>
                <p className="text-[10px] text-center max-w-[160px]" style={{ color: "rgba(255,255,255,0.35)" }}>Optimization engine is only available on personalized plans.</p>
              </div>
            )}
            <Card accentBorder="violet" className="bg-[#0a0c12] border-violet-500/10 shadow-2xl shadow-violet-500/5 flex flex-col">
              <div className="flex items-center gap-1">
                <CardHeader label="Optimization engine" icon="◎" />
                <HoverInfo text="Find the parameter values that maximize or minimize a target stock. Choose which parameters to tune, set the learning rate and number of epochs, and let the engine run gradient descent over repeated simulations to find the optimal configuration." />
              </div>
              <form onSubmit={handleOptimize} className="mt-6 flex-1 flex flex-col space-y-4">
                <div className="flex flex-col gap-5 mb-2">
                  <Input label="STEPS" value={optSteps} onChange={setOptSteps} placeholder="12" />
                  <Input label={<>Δ<sub style={{ fontSize: "0.85em", textTransform: "lowercase" }}>t</sub></>} value={optDt} onChange={setOptDt} placeholder="1" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Input label="EPOCHS" value={optEpochs} onChange={setOptEpochs} />
                  <Input label="LR" value={optLr} onChange={setOptLr} />
                </div>
                <AuxVarPicker label="TRAINABLE PARAMETERS" selectedIds={optParamIds} onChange={setOptParamIds} auxVars={auxVars.filter((a) => !a.operation)} />
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-bold text-white/40 uppercase tracking-widest mb-2 block">Mode</label>
                    <select value={optMode} onChange={(e: any) => setOptMode(e.target.value)} className="w-full h-10 bg-white/5 border border-white/10 rounded-lg px-3 text-sm text-white outline-none focus:border-violet-500/50">
                      <option value="maximize">Max</option>
                      <option value="minimize">Min</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-white/40 uppercase tracking-widest mb-2 block">Target</label>
                    <select value={optTarget} onChange={(e) => setOptTarget(e.target.value)} className="w-full h-10 bg-white/5 border border-white/10 rounded-lg px-3 text-sm text-white outline-none focus:border-violet-500/50">
                      <option value="">Stock</option>
                      {stocks.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </div>
                </div>
                <div className="mt-auto pt-4 flex justify-end border-t border-white/5">
                  <GoldBtn type="submit" disabled={optBusy}>
                    {optBusy ? (
                      <span className="flex items-center gap-2">
                        <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                        </svg>
                        Optimizing...
                      </span>
                    ) : (
                      <>
                        <svg className="sm:hidden w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <circle cx="12" cy="12" r="3" />
                          <path d="M12 2v3M12 19v3M4.22 4.22l2.12 2.12M17.66 17.66l2.12 2.12M2 12h3M19 12h3M4.22 19.78l2.12-2.12M17.66 6.34l2.12-2.12" />
                        </svg>
                        <span className="hidden sm:inline">Execute optimization engine</span>
                      </>
                    )}
                  </GoldBtn>
                </div>
              </form>
            </Card>
          </div>

        </div>
      </div>

      {/* ── Modals ── */}
      {showSimHistoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={() => setShowSimHistoryModal(false)}>
          <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }} />
          <div className="relative w-full max-w-2xl max-h-[90vh] rounded-2xl overflow-auto flex flex-col p-6" style={{ background: "var(--bg-raised)", border: "1px solid var(--border-subtle)" }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[14px] font-semibold text-white">Simulation history</h2>
              <button type="button" onClick={() => setShowSimHistoryModal(false)} className="text-[18px] leading-none opacity-40 hover:opacity-100 transition-opacity text-white">×</button>
            </div>
            <SimulationHistoryPanel
              stateId={stateId}
              onSelectSimulation={(sim) => { setSelectedSimulation(sim); setShowSimHistoryModal(false); setShowSimResultsModal(true); }}
            />
          </div>
        </div>
      )}
      {showSimResultsModal && selectedSimulation && (
        <SimulationResultsModal
          key={selectedSimulation.id}
          simulation={selectedSimulation}
          onClose={() => { setShowSimResultsModal(false); setSelectedSimulation(null); }}
          stocks={stocks}
          parameters={auxVars}
          flows={flows}
        />
      )}
    </Shell>
  );
}
