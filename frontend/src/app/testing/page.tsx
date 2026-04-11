"use client";

import { useEffect, useState } from "react";
import {
  getCurrentUser,
  getStates,
  runScillionTest,
  trainScillion,
  predictScillion,
  type ScillionTestResponse,
  type ScillionTrainResponse,
  type ScillionPredictResponse,
  type StateRead,
} from "@/lib/api";
import "@/lib/utils";

// ── Mixture density chart ─────────────────────────────────────────────────────
// Renders the full Gaussian mixture density as a smooth SVG curve per variable.
function MixtureDensityChart({
  weights,
  means,
  stds,
  names,
  label,
}: {
  weights: number[][];   // [n_vars, n_components]
  means:   number[][];   // [n_vars, n_components] real-world units
  stds:    number[][];   // [n_vars, n_components] real-world units
  names:   string[];
  label:   string;
}) {
  if (!weights?.length) return null;

  const W = 220;
  const H = 52;
  const N_POINTS = 120;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-white/40 uppercase tracking-widest">{label}</p>
      <div className="flex flex-col gap-5">
        {names.map((name, v) => {
          const w  = weights[v];
          const mu = means[v];
          const si = stds[v];

          if (!w || !mu || !si) return null;

          // Determine x range: cover ±3σ around the outermost means
          const allMeans = mu;
          const allStds  = si;
          const xMin = Math.min(...allMeans.map((m, k) => m - 3 * allStds[k]));
          const xMax = Math.max(...allMeans.map((m, k) => m + 3 * allStds[k]));
          const xRange = xMax - xMin || 1;

          // Evaluate mixture density at N_POINTS
          const densities: number[] = [];
          for (let i = 0; i < N_POINTS; i++) {
            const x   = xMin + (i / (N_POINTS - 1)) * xRange;
            let   pdf = 0;
            for (let k = 0; k < w.length; k++) {
              const z = (x - mu[k]) / si[k];
              pdf += w[k] * Math.exp(-0.5 * z * z) / (si[k] * Math.sqrt(2 * Math.PI));
            }
            densities.push(pdf);
          }

          const maxDensity = Math.max(...densities) || 1;

          // SVG polyline points
          const points = densities
            .map((d, i) => {
              const px = (i / (N_POINTS - 1)) * W;
              const py = H - (d / maxDensity) * H * 0.9;
              return `${px},${py}`;
            })
            .join(" ");

          // Mode = x at max density
          const modeIndex = densities.indexOf(Math.max(...densities));
          const modeX     = (modeIndex / (N_POINTS - 1)) * W;
          const modeValue = xMin + (modeIndex / (N_POINTS - 1)) * xRange;

          return (
            <div key={name} className="flex flex-col gap-1">
              <div className="flex justify-between text-[10px]">
                <span className="text-white/40 font-mono truncate max-w-[140px]" title={name}>
                  {name}
                </span>
                <span className="text-emerald-400 font-mono">
                  mode {modeValue.toFixed(3)}
                </span>
              </div>
              <svg width={W} height={H} className="overflow-visible">
                {/* Area fill */}
                <polyline
                  points={`0,${H} ${points} ${W},${H}`}
                  fill="rgba(99,200,180,0.08)"
                  stroke="none"
                />
                {/* Density curve */}
                <polyline
                  points={points}
                  fill="none"
                  stroke="rgba(99,200,180,0.75)"
                  strokeWidth={1.5}
                />
                {/* Component means as tick marks */}
                {mu.map((m, k) => {
                  const cx = ((m - xMin) / xRange) * W;
                  return (
                    <line
                      key={k}
                      x1={cx} x2={cx} y1={H * 0.7} y2={H}
                      stroke={`rgba(99,200,180,${0.3 + w[k] * 0.7})`}
                      strokeWidth={1}
                    />
                  );
                })}
                {/* Mode line */}
                <line
                  x1={modeX} x2={modeX} y1={0} y2={H}
                  stroke="rgba(99,200,180,0.35)"
                  strokeWidth={1}
                  strokeDasharray="3,3"
                />
              </svg>
              {/* Component summary */}
              <div className="flex gap-3 flex-wrap">
                {mu.map((m, k) => (
                  <span key={k} className="text-[9px] text-white/25 font-mono">
                    k{k + 1} μ={m.toFixed(2)} σ={si[k].toFixed(2)} π={w[k].toFixed(2)}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Heatmap ───────────────────────────────────────────────────────────────────
function Heatmap({ data, label, rowLabels, colLabels }: {
  data: number[][];
  label: string;
  rowLabels?: string[];
  colLabels?: string[];
}) {
  if (!data?.length || !data[0]?.length) return null;
  const flat = data.flat();
  const min  = Math.min(...flat);
  const max  = Math.max(...flat);
  const norm = (v: number) => (max === min ? 0.5 : (v - min) / (max - min));
  const color = (v: number) => {
    const t = norm(v);
    if (t < 0.5) {
      const s = t * 2;
      return `rgb(${Math.round(160 - s * 140)},${Math.round(30 + s * 20)},${Math.round(30 + s * 20)})`;
    }
    const s = (t - 0.5) * 2;
    return `rgb(${Math.round(20 + s * 20)},${Math.round(50 + s * 130)},${Math.round(80 + s * 120)})`;
  };
  const cellSize    = Math.min(20, Math.floor(360 / data.length));
  const labelOffset = rowLabels ? 60 : 0;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-white/40 uppercase tracking-widest">{label}</p>
      <div className="overflow-x-auto">
        <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
          {colLabels && (
            <div style={{ display: "flex", marginLeft: labelOffset }}>
              {colLabels.map((l, j) => (
                <div key={j} style={{ width: cellSize, fontSize: 8, color: "rgba(255,255,255,0.25)", textAlign: "center", overflow: "hidden" }} title={l}>
                  {l.slice(0, 3)}
                </div>
              ))}
            </div>
          )}
          {data.map((row, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 1 }}>
              {rowLabels && (
                <div style={{ width: labelOffset - 4, fontSize: 8, color: "rgba(255,255,255,0.25)", textAlign: "right", paddingRight: 4, overflow: "hidden", whiteSpace: "nowrap" }} title={rowLabels[i]}>
                  {rowLabels[i]?.slice(0, 8)}
                </div>
              )}
              {row.map((v, j) => (
                <div key={j}
                  style={{ width: cellSize, height: cellSize, background: color(v), flexShrink: 0 }}
                  title={`${rowLabels?.[i] ?? i} × ${colLabels?.[j] ?? j}: ${v.toFixed(3)}`}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Loss curve ────────────────────────────────────────────────────────────────
function LossCurve({ losses }: { losses: { epoch: number; loss: number }[] }) {
  if (!losses?.length) return null;
  const maxLoss = Math.max(...losses.map((l) => l.loss));
  const minLoss = Math.min(...losses.map((l) => l.loss));
  const H = 80, W = 400;
  const points = losses.map((l, i) => {
    const x = (i / Math.max(losses.length - 1, 1)) * W;
    const y = H - ((l.loss - minLoss) / (maxLoss - minLoss + 1e-9)) * H;
    return `${x},${y}`;
  }).join(" ");
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-white/40 uppercase tracking-widest">Loss curve</p>
      <svg width={W} height={H} className="overflow-visible">
        <polyline points={points} fill="none" stroke="rgba(99,200,180,0.8)" strokeWidth={1.5} />
      </svg>
      <div className="flex justify-between text-[10px] text-white/30">
        <span>epoch 0</span>
        <span>final loss {losses[losses.length - 1].loss.toFixed(6)}</span>
        <span>epoch {losses[losses.length - 1].epoch}</span>
      </div>
    </div>
  );
}

// ── Forecast vector table ─────────────────────────────────────────────────────
function ForecastVector({ values, names, label }: {
  values: number[];
  names: string[];
  label: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-white/40 uppercase tracking-widest">{label}</p>
      <table className="text-[11px] border-collapse">
        <tbody>
          {names.map((name, i) => (
            <tr key={name}>
              <td className="text-white/40 pr-4 py-0.5 font-mono">{name}</td>
              <td className="text-right font-mono text-white/80">{values[i]?.toFixed(4) ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── UI helpers ────────────────────────────────────────────────────────────────
function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-xl p-5 bg-white/5 border border-white/8 flex flex-col gap-4">
      {children}
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-white/40 uppercase tracking-widest">{children}</p>;
}

// ── Page ──────────────────────────────────────────────────────────────────────
export default function TestingPage() {
  const [authorized, setAuthorized]   = useState<boolean | null>(null);
  const [states, setStates]           = useState<StateRead[]>([]);
  const [stateId, setStateId]         = useState<string>("");
  const [steps, setSteps]             = useState(24);
  const [epochs, setEpochs]           = useState(200);
  const [lr, setLr]                   = useState("0.001");

  const [inferenceLoading, setInferenceLoading] = useState(false);
  const [trainLoading, setTrainLoading]         = useState(false);
  const [predictLoading, setPredictLoading]     = useState(false);

  const [inferenceResult, setInferenceResult] = useState<ScillionTestResponse | null>(null);
  const [trainResult, setTrainResult]         = useState<ScillionTrainResponse | null>(null);
  const [predictResult, setPredictResult]     = useState<ScillionPredictResponse | null>(null);

  const [inputVector, setInputVector] = useState<Record<string, string>>({});
  const [error, setError]             = useState<string | null>(null);

  useEffect(() => {
    getCurrentUser()
      .then(({ data }) => {
        const ok = !!(data as any)?.is_superuser;
        setAuthorized(ok);
        if (ok) getStates().then(({ data: s }) => setStates((s as StateRead[]) ?? []));
      })
      .catch(() => setAuthorized(false));
  }, []);

  useEffect(() => {
    if (!trainResult) return;
    const prefilled: Record<string, string> = {};
    trainResult.variable_names.forEach((name, i) => {
      prefilled[name] = trainResult.predicted_next_state[i]?.toFixed(4) ?? "0";
    });
    setInputVector(prefilled);
    setPredictResult(null);
  }, [trainResult]);

  if (authorized === null) return null;
  if (!authorized)
    return (
      <div className="flex h-screen items-center justify-center text-white/40 text-sm">
        Not authorized.
      </div>
    );

  async function runInference() {
    if (!stateId) return;
    setInferenceLoading(true);
    setError(null);
    setInferenceResult(null);
    try {
      const { data, error: e } = await runScillionTest({ body: { state_id: parseInt(stateId), steps } });
      if (e) throw new Error((e as any).detail ?? "Request failed");
      setInferenceResult(data as ScillionTestResponse);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setInferenceLoading(false);
    }
  }

  async function runTrain() {
    if (!stateId) return;
    setTrainLoading(true);
    setError(null);
    setTrainResult(null);
    setPredictResult(null);
    try {
      const { data, error: e } = await trainScillion({
        body: { state_id: parseInt(stateId), steps, epochs, lr: parseFloat(lr) || 1e-3 },
      });
      if (e) throw new Error((e as any).detail ?? "Request failed");
      setTrainResult(data as ScillionTrainResponse);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setTrainLoading(false);
    }
  }

  async function runPredict() {
    if (!trainResult) return;
    setPredictLoading(true);
    setError(null);
    setPredictResult(null);
    try {
      const inputValues = trainResult.variable_names.map(
        (name) => parseFloat(inputVector[name] ?? "0") || 0
      );
      const { data, error: e } = await predictScillion({
        body: {
          model_weights:             trainResult.model_weights,
          variable_names:            trainResult.variable_names,
          input_vector:              inputValues,
          dynamics_hessian_matrix:   trainResult.dynamics_hessian_matrix,
          output_correlation_matrix: trainResult.output_correlation_matrix,
        },
      });
      if (e) throw new Error((e as any).detail ?? "Request failed");
      setPredictResult(data as ScillionPredictResponse);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setPredictLoading(false);
    }
  }

  function downloadReport() {
    if (!trainResult) return;
    const lines = [
      "SCILLIONNET REPORT",
      `Generated:  ${new Date().toISOString()}`,
      `State ID:   ${trainResult.state_id}`,
      `Steps:      ${trainResult.steps}`,
      `Epochs:     ${trainResult.epochs}`,
      `Final loss: ${trainResult.final_loss.toFixed(6)}`,
      "",
      "PREDICTED NEXT STATE (mode of mixture density)",
      ...trainResult.variable_names.map((n, i) =>
        `  ${n.padEnd(26)} ${trainResult.predicted_next_state[i]?.toFixed(6)}`
      ),
      "",
      "MIXTURE COMPONENTS PER VARIABLE",
      ...trainResult.variable_names.map((n, i) => {
        const components = trainResult.mixture_weights[i].map((w, k) =>
          `k${k + 1}: μ=${trainResult.mixture_means[i][k].toFixed(4)}  σ=${trainResult.mixture_stds[i][k].toFixed(4)}  π=${w.toFixed(4)}`
        ).join("  |  ");
        return `  ${n.padEnd(26)} ${components}`;
      }),
      "",
      "DYNAMICS HESSIAN MATRIX",
      "  " + trainResult.variable_names.map((n) => n.slice(0, 8).padEnd(9)).join(" "),
      ...trainResult.dynamics_hessian_matrix.map((row, i) =>
        `${trainResult.variable_names[i].slice(0, 10).padEnd(10)}  ` + row.map((v) => v.toFixed(3)).join("  ")
      ),
      "",
      "OUTPUT CORRELATION MATRIX",
      "  " + trainResult.variable_names.map((n) => n.slice(0, 8).padEnd(9)).join(" "),
      ...trainResult.output_correlation_matrix.map((row, i) =>
        `${trainResult.variable_names[i].slice(0, 10).padEnd(10)}  ` + row.map((v) => v.toFixed(3)).join("  ")
      ),
      "",
      "LOSS CURVE",
      ...(trainResult.losses as any[]).map(
        (l) => `  epoch ${String(l.epoch).padStart(4)}  loss ${l.loss}`
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/plain" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href     = url;
    a.download = `scillionnet_state${trainResult.state_id}_${trainResult.epochs}ep.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="min-h-screen p-8 text-white" style={{ background: "var(--bg-base, #0a0a0a)" }}>
      <div className="max-w-3xl mx-auto flex flex-col gap-8">

        <div>
          <p className="text-xs text-white/30 uppercase tracking-widest mb-1">Experimental</p>
          <h1 className="text-2xl font-semibold">ScillionNet Playground</h1>
          <p className="text-sm text-white/40 mt-1">
            Dynamics hessian · realization attention · causal transformer · Gaussian mixture output.
          </p>
        </div>

        <Panel>
          <Label>Configuration</Label>
          <div className="flex items-end gap-5 flex-wrap">
            <div className="flex flex-col gap-1">
              <label className="text-xs text-white/40">State</label>
              <select value={stateId} onChange={(e) => setStateId(e.target.value)}
                className="rounded-lg px-3 py-2 text-sm bg-white/5 border border-white/10 outline-none focus:border-white/30">
                <option value="">Select…</option>
                {states.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs text-white/40">Steps — {steps}</label>
              <input type="range" min={4} max={120} value={steps}
                onChange={(e) => setSteps(parseInt(e.target.value))} className="w-36" />
            </div>
          </div>
        </Panel>

        {error && <p className="text-sm text-red-400/80">{error}</p>}

        {/* ── Forward pass ── */}
        <Panel>
          <div className="flex items-center justify-between">
            <Label>Forward pass — untrained</Label>
            <button onClick={runInference} disabled={inferenceLoading || !stateId}
              className="px-4 py-1.5 rounded-lg text-sm font-medium bg-white/8 hover:bg-white/14 disabled:opacity-30 transition-colors">
              {inferenceLoading ? "Running…" : "Run"}
            </button>
          </div>
          {inferenceResult && (
            <div className="flex flex-col gap-6">
              <p className="text-xs text-white/30">
                {inferenceResult.variable_names.length} vars · {inferenceResult.embedding_shape[0]} steps · {inferenceResult.embedding_shape[2]} realizations · {inferenceResult.mixture_weights[0]?.length} components
              </p>
              <div className="flex gap-10 flex-wrap">
                <MixtureDensityChart
                  weights={inferenceResult.mixture_weights}
                  means={inferenceResult.mixture_means}
                  stds={inferenceResult.mixture_stds}
                  names={inferenceResult.variable_names}
                  label="Mixture density (random weights)"
                />
                <ForecastVector
                  values={inferenceResult.predicted_next_state}
                  names={inferenceResult.variable_names}
                  label="Mode (most probable)"
                />
              </div>
              <div className="flex gap-10 flex-wrap">
                <Heatmap data={inferenceResult.dynamics_hessian_matrix}
                  label="Dynamics hessian [n_vars × n_vars]"
                  rowLabels={inferenceResult.variable_names}
                  colLabels={inferenceResult.variable_names} />
                <Heatmap data={inferenceResult.output_correlation_matrix}
                  label="Output correlation [n_vars × n_vars]"
                  rowLabels={inferenceResult.variable_names}
                  colLabels={inferenceResult.variable_names} />
                <Heatmap data={inferenceResult.attention_weights}
                  label="Causal attention [T × T]" />
              </div>
            </div>
          )}
        </Panel>

        {/* ── Training ── */}
        <Panel>
          <div className="flex items-center justify-between">
            <Label>Self-supervised training</Label>
            <button onClick={runTrain} disabled={trainLoading || !stateId}
              className="px-4 py-1.5 rounded-lg text-sm font-medium bg-white/8 hover:bg-white/14 disabled:opacity-30 transition-colors">
              {trainLoading ? "Training…" : "Train"}
            </button>
          </div>
          <div className="flex items-end gap-5 flex-wrap">
            <div className="flex flex-col gap-1">
              <label className="text-xs text-white/40">Epochs — {epochs}</label>
              <input type="range" min={10} max={2000} step={10} value={epochs}
                onChange={(e) => setEpochs(parseInt(e.target.value))} className="w-36" />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs text-white/40">Learning rate</label>
              <input type="text" value={lr} onChange={(e) => setLr(e.target.value)}
                className="w-24 rounded-lg px-3 py-2 text-sm bg-white/5 border border-white/10 outline-none focus:border-white/30 font-mono" />
            </div>
          </div>
          <p className="text-xs text-white/25">
            Loss: Gaussian mixture NLL against all D realizations at step T
          </p>
          {trainResult && (
            <div className="flex flex-col gap-5">
              <LossCurve losses={trainResult.losses as { epoch: number; loss: number }[]} />
              <div className="text-sm text-white/50">
                Final loss <span className="font-mono text-white/80">{trainResult.final_loss.toFixed(6)}</span>
                <span className="text-white/25 ml-3 text-xs">
                  {trainResult.epochs} epochs · {trainResult.variable_names.length} vars · {trainResult.embedding_shape[2]} realizations
                </span>
              </div>
              <div className="flex gap-10 flex-wrap">
                <MixtureDensityChart
                  weights={trainResult.mixture_weights}
                  means={trainResult.mixture_means}
                  stds={trainResult.mixture_stds}
                  names={trainResult.variable_names}
                  label="Mixture density (trained)"
                />
                <ForecastVector
                  values={trainResult.predicted_next_state}
                  names={trainResult.variable_names}
                  label="Mode (most probable)"
                />
              </div>
              <div className="flex gap-10 flex-wrap">
                <Heatmap data={trainResult.dynamics_hessian_matrix}
                  label="Dynamics hessian [n_vars × n_vars]"
                  rowLabels={trainResult.variable_names}
                  colLabels={trainResult.variable_names} />
                <Heatmap data={trainResult.output_correlation_matrix}
                  label="Output correlation [n_vars × n_vars]"
                  rowLabels={trainResult.variable_names}
                  colLabels={trainResult.variable_names} />
              </div>
              <button onClick={downloadReport}
                className="self-start px-4 py-1.5 rounded-lg text-xs font-medium bg-white/5 border border-white/10 hover:bg-white/10 transition-colors">
                Download report
              </button>
            </div>
          )}
        </Panel>

        {/* ── Predict ── */}
        {trainResult && (
          <Panel>
            <div className="flex items-center justify-between">
              <Label>Predict — custom state vector</Label>
              <button onClick={runPredict} disabled={predictLoading}
                className="px-4 py-1.5 rounded-lg text-sm font-medium bg-white/8 hover:bg-white/14 disabled:opacity-30 transition-colors">
                {predictLoading ? "Predicting…" : "Predict"}
              </button>
            </div>
            <p className="text-xs text-white/25">
              Enter current values per variable. Returns the mixture density and mode of the next state.
            </p>
            <div className="grid grid-cols-2 gap-3">
              {trainResult.variable_names.map((name) => (
                <div key={name} className="flex flex-col gap-1">
                  <label className="text-[10px] text-white/40 font-mono truncate" title={name}>{name}</label>
                  <input type="number" value={inputVector[name] ?? ""}
                    onChange={(e) => setInputVector((prev) => ({ ...prev, [name]: e.target.value }))}
                    className="rounded-lg px-3 py-1.5 text-sm bg-white/5 border border-white/10 outline-none focus:border-white/30 font-mono" />
                </div>
              ))}
            </div>
            {predictResult && (
              <div className="flex gap-10 flex-wrap mt-2">
                <MixtureDensityChart
                  weights={predictResult.mixture_weights}
                  means={predictResult.mixture_means}
                  stds={predictResult.mixture_stds}
                  names={predictResult.variable_names}
                  label="Predicted density"
                />
                <ForecastVector
                  values={predictResult.predicted_next_state}
                  names={predictResult.variable_names}
                  label="Mode (most probable)"
                />
              </div>
            )}
          </Panel>
        )}

      </div>
    </div>
  );
}
