"use client";

import { useState } from "react";
import Link from "next/link";
import { Navbar } from "@/lib/components";

/* ── Shared number formatter (mirrors playground) ───── */

function fmtVal(v: number): string {
  if (Math.abs(v) >= 1_000_000) return (v / 1_000_000).toFixed(2) + "M";
  if (Math.abs(v) >= 1_000) return (v / 1_000).toFixed(1) + "k";
  if (Math.abs(v) >= 0.1) return v.toFixed(2);
  if (Math.abs(v) >= 0.001) return v.toFixed(4);
  return v.toExponential(2);
}

/* ── Blueprint data ──────────────────────────────────── */

type Metric = { name: string; unit: string; values: number[]; color: string };

const BLUEPRINTS = [
  {
    id: "investment_portfolio_agency",
    name: "Investment Portfolio Agency",
    description: "Asset management firm where interest rate, inflation, and GDP drive equity/bond indices, portfolio returns, and client satisfaction.",
    category: "business", catBg: "rgba(96,165,250,0.12)", catText: "rgb(147,197,253)",
    stocks: 7, flows: 20, params: 17,
    insight: "Portfolio assets grow 27% over 10 steps despite mid-cycle volatility. Client satisfaction lags returns by ~2 steps.",
    primary: { name: "Portfolio Assets", unit: "M$", color: "rgba(251,191,36,0.85)", values: [1000, 1048, 1112, 1078, 1145, 1198, 1174, 1235, 1274, 1270] } as Metric,
    secondary: [
      { name: "Client Satisfaction", unit: "%", color: "rgba(96,165,250,0.8)", values: [75, 74, 76, 72, 78, 80, 79, 82, 85, 84] },
      { name: "Monthly Returns", unit: "%", color: "rgba(52,211,153,0.8)", values: [5, 6, 8, 4, 7, 9, 7, 10, 11, 9] },
    ] as Metric[],
  },
  {
    id: "workforce_dynamics",
    name: "Workforce Planning Model",
    description: "HR pipeline with hiring, onboarding, promotion, and turnover. Losing senior staff drains knowledge faster than hiring can rebuild it.",
    category: "operations", catBg: "rgba(167,139,250,0.12)", catText: "rgb(196,181,253)",
    stocks: 5, flows: 11, params: 11,
    insight: "Institutional knowledge dips 8 pts before recovering — a classic experience-curve delay as headcount grows 38%.",
    primary: { name: "Institutional Knowledge", unit: "%", color: "rgba(167,139,250,0.85)", values: [80, 78, 76, 74, 75, 77, 79, 81, 82, 83] } as Metric,
    secondary: [
      { name: "Total Headcount", unit: "", color: "rgba(251,191,36,0.8)", values: [100, 108, 115, 112, 120, 128, 125, 132, 138, 138] },
      { name: "Turnover Rate", unit: "%", color: "rgba(248,113,113,0.8)", values: [10, 11, 12, 13, 12, 11, 10, 9, 9, 8] },
    ] as Metric[],
  },
  {
    id: "manufacturing_operations",
    name: "Manufacturing Operations",
    description: "Three interconnected loops: production throughput, workforce & fatigue dynamics, and quality control with rework feedback.",
    category: "industry", catBg: "rgba(52,211,153,0.12)", catText: "rgb(110,231,183)",
    stocks: 9, flows: 16, params: 14,
    insight: "Production climbs 22% while equipment health erodes 9 pts — quality holds through rework until maintenance kicks in.",
    primary: { name: "Production Rate", unit: " u/h", color: "rgba(52,211,153,0.85)", values: [500, 520, 548, 538, 558, 582, 572, 601, 618, 608] } as Metric,
    secondary: [
      { name: "Quality Index", unit: "%", color: "rgba(251,191,36,0.8)", values: [90, 88, 85, 83, 85, 87, 89, 90, 91, 92] },
      { name: "Equipment Health", unit: "%", color: "rgba(248,113,113,0.8)", values: [100, 98, 96, 94, 93, 92, 91, 92, 93, 94] },
    ] as Metric[],
  },
];

/* ── BlueprintChart — mirrors playground ForecastChart ─ */

function BlueprintChart({ metric }: { metric: Metric }) {
  const { name, values, color } = metric;
  const [hover, setHover] = useState<{ xi: number; yi: number; val: number; step: number } | null>(null);
  if (values.length < 2) return null;

  const VB_W = 300, VB_H = 88;
  const PAD = { top: 8, right: 8, bottom: 26, left: 44 };
  const cW = VB_W - PAD.left - PAD.right;
  const cH = VB_H - PAD.top - PAD.bottom;
  const minV = Math.min(...values), maxV = Math.max(...values);
  const isFlat = minV === maxV;
  const range = isFlat ? 1 : maxV - minV;
  const toX = (i: number) => PAD.left + (i / (values.length - 1)) * cW;
  const toY = (v: number) => isFlat ? PAD.top + cH / 2 : PAD.top + cH - ((v - minV) / range) * cH;
  const pts = values.map((v, i) => [toX(i), toY(v)] as [number, number]);
  const linePath = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${pts[pts.length - 1][0].toFixed(1)},${(PAD.top + cH).toFixed(1)} L${PAD.left},${(PAD.top + cH).toFixed(1)} Z`;
  const gradId = `bc-${name.replace(/\W/g, "")}`;

  function onMouseMove(e: React.MouseEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const mx = ((e.clientX - r.left) / r.width) * VB_W;
    const idx = Math.max(0, Math.min(values.length - 1, Math.round((mx - PAD.left) / cW * (values.length - 1))));
    setHover({ xi: pts[idx][0], yi: pts[idx][1], val: values[idx], step: idx });
  }

  return (
    <div className="relative w-full">
      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        width="100%"
        className="cursor-crosshair overflow-visible"
        onMouseMove={onMouseMove}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.2" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Axes */}
        <line x1={PAD.left} y1={PAD.top} x2={PAD.left} y2={PAD.top + cH} stroke="rgba(255,255,255,0.08)" strokeWidth="0.8" />
        <line x1={PAD.left} y1={PAD.top + cH} x2={PAD.left + cW} y2={PAD.top + cH} stroke="rgba(255,255,255,0.08)" strokeWidth="0.8" />

        {/* Y gridlines + labels */}
        {(isFlat ? [minV] : [minV, (minV + maxV) / 2, maxV]).map((v, i) => (
          <g key={i}>
            <line x1={PAD.left} y1={toY(v)} x2={PAD.left + cW} y2={toY(v)} stroke="rgba(255,255,255,0.04)" strokeWidth="0.6" strokeDasharray="3,3" />
            <text x={PAD.left - 4} y={toY(v) + 3.5} textAnchor="end" fontSize="7" fill="rgba(255,255,255,0.30)" fontFamily="monospace">{fmtVal(v)}</text>
          </g>
        ))}

        {/* X labels */}
        <text x={PAD.left} y={VB_H - 10} textAnchor="middle" fontSize="7" fill="rgba(255,255,255,0.25)" fontFamily="monospace">0</text>
        <text x={PAD.left + cW / 2} y={VB_H - 10} textAnchor="middle" fontSize="7" fill="rgba(255,255,255,0.18)" fontFamily="monospace">{Math.round((values.length - 1) / 2)}</text>
        <text x={PAD.left + cW} y={VB_H - 10} textAnchor="middle" fontSize="7" fill="rgba(255,255,255,0.25)" fontFamily="monospace">{values.length - 1}</text>
        <text x={PAD.left + cW / 2} y={VB_H - 1} textAnchor="middle" fontSize="6" fill="rgba(255,255,255,0.18)" fontFamily="monospace" fontStyle="italic">time step →</text>
        <text x={6} y={PAD.top + cH / 2} textAnchor="middle" fontSize="6" fill="rgba(255,255,255,0.18)" fontFamily="monospace" fontStyle="italic" transform={`rotate(-90,6,${PAD.top + cH / 2})`}>value</text>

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
            boxShadow: "0 4px 16px rgba(0,0,0,0.5)",
          }}
        >
          <span style={{ color }}>{fmtVal(hover.val)}{metric.unit}</span>
          <span style={{ color: "rgba(255,255,255,0.35)" }}>Step {hover.step}</span>
        </div>
      )}
    </div>
  );
}

/* ── MiniSparkline — secondary metrics ───────────────── */

function MiniSparkline({ metric }: { metric: Metric }) {
  const { name, values, color } = metric;
  if (values.length < 2) return null;
  const W = 60, H = 22, PL = 2, PR = 2, PT = 2, PB = 2;
  const iW = W - PL - PR, iH = H - PT - PB;
  const mn = Math.min(...values), mx = Math.max(...values);
  const rng = mx - mn || 1;
  const n = values.length;
  const px = (i: number) => PL + (i / (n - 1)) * iW;
  const py = (v: number) => PT + iH - ((v - mn) / rng) * iH;
  const pts = values.map((v, i) => `${px(i).toFixed(1)},${py(v).toFixed(1)}`);
  const gradId = `ms-${name.replace(/\W/g, "")}`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} style={{ display: "block", flexShrink: 0 }}>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.18" />
          <stop offset="100%" stopColor={color} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <path d={`M${px(0).toFixed(1)},${PT + iH} ${pts.join(" ")} L${px(n - 1).toFixed(1)},${PT + iH} Z`} fill={`url(#${gradId})`} />
      <path d={`M${pts.join("L")}`} fill="none" stroke={color} strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={px(n - 1)} cy={py(values[n - 1])} r="1.8" fill={color} />
    </svg>
  );
}

/* ── Pill ─────────────────────────────────────────────── */

function Pill({ label }: { label: string }) {
  return <span className="text-[10px]" style={{ color: "rgba(255,255,255,0.28)" }}>{label}</span>;
}

/* ── Page ─────────────────────────────────────────────── */

export default function HomePage() {
  const [simulating, setSimulating] = useState<string | null>(null);
  const [simDone, setSimDone] = useState<Set<string>>(new Set());

  async function runSim(id: string) {
    setSimulating(id);
    await new Promise((r) => setTimeout(r, 2400));
    setSimulating(null);
    setSimDone((prev) => new Set(prev).add(id));
  }

  return (
    <main className="min-h-screen" style={{ background: "var(--bg-base)" }}>
      <Navbar
        rightSlot={(
          <Link
            href="/auth"
            className="rounded-full px-5 py-1.5 text-[13px] font-semibold transition-all duration-200"
            style={{ background: "var(--accent)", color: "var(--bg-base)" }}
            onMouseEnter={(e) => (e.currentTarget.style.filter = "brightness(1.15)")}
            onMouseLeave={(e) => (e.currentTarget.style.filter = "none")}
          >
            Sign in
          </Link>
        )}
      />

      {/* ── Hero ── */}
      <section className="relative overflow-hidden">
        <div
          className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 h-[600px] w-[800px] opacity-[0.07] blur-[120px]"
          style={{ background: "radial-gradient(circle, var(--accent), transparent 70%)" }}
        />
        <div className="relative mx-auto max-w-3xl px-6 pt-28 pb-24 text-center">
          <div
            className="mx-auto mb-8 inline-flex items-center gap-2.5 rounded-full px-4 py-1.5"
            style={{ background: "var(--bg-raised)", border: "1px solid rgba(212,168,67,0.15)" }}
          >
            <span className="h-[5px] w-[5px] rounded-full" style={{ background: "var(--accent)", boxShadow: "0 0 6px var(--accent)" }} />
            <span className="text-[12px] font-medium tracking-wide" style={{ color: "white" }}>System Dynamics Engine</span>
          </div>
          <h1 className="text-[clamp(2.4rem,5.5vw,3.75rem)] font-bold leading-[1.08] tracking-[-0.03em]" style={{ color: "white" }}>
            Model, simulate &<br />
            <span style={{ color: "var(--accent)" }}>optimize</span> complex dynamic systems
          </h1>
          <p className="mx-auto mt-5 max-w-md text-[15px] leading-relaxed" style={{ color: "white", opacity: 0.75 }}>
            Build complex models. Simulate and optimize parameters with AI.
          </p>
          <div className="mt-10 flex items-center justify-center gap-3">
            <Link
              href="/auth"
              className="rounded-full px-7 py-2.5 text-[13px] font-semibold transition-all duration-200"
              style={{ background: "var(--accent)", color: "var(--bg-base)" }}
              onMouseEnter={(e) => (e.currentTarget.style.filter = "brightness(1.15)")}
              onMouseLeave={(e) => (e.currentTarget.style.filter = "none")}
            >
              Get started
            </Link>
          </div>
        </div>
      </section>

      {/* ── Capabilities ── */}
      <section className="mx-auto max-w-4xl px-6 pb-20">
        <div className="mb-10 text-center">
          <h2 className="text-[clamp(1.4rem,3vw,2rem)] font-bold tracking-tight leading-tight" style={{ color: "white" }}>
            Take the lead on spotting<br />
            <span style={{ color: "var(--accent)" }}>causal relations</span>
          </h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">

          {/* Model */}
          <div className="relative rounded-2xl p-7 overflow-hidden flex flex-col gap-5" style={{ background: "rgba(14,17,28,0.95)", border: "1px solid rgba(255,255,255,0.07)", borderTop: "1px solid rgba(251,191,36,0.28)" }}>
            <div className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(ellipse 90% 70% at 0% 0%, rgba(251,191,36,0.08) 0%, transparent 65%)" }} />
            <div className="relative flex items-center justify-between">
              <span className="text-[9px] font-bold uppercase tracking-widest" style={{ color: "rgba(251,191,36,0.7)" }}>Model</span>
              <svg width="44" height="24" viewBox="0 0 44 24" fill="none" opacity="0.22">
                <circle cx="5" cy="12" r="3.5" stroke="rgba(251,191,36,1)" strokeWidth="1.3"/>
                <circle cx="22" cy="12" r="3.5" stroke="rgba(251,191,36,1)" strokeWidth="1.3"/>
                <circle cx="39" cy="12" r="3.5" stroke="rgba(251,191,36,1)" strokeWidth="1.3"/>
                <path d="M8.5 12h10M25.5 12h10" stroke="rgba(251,191,36,1)" strokeWidth="1" strokeDasharray="2 1.5"/>
                <path d="M16.5 10l2 2-2 2M24.5 10l2 2-2 2" stroke="rgba(251,191,36,1)" strokeWidth="1" strokeLinecap="round"/>
              </svg>
            </div>
            <div className="relative flex flex-col gap-3">
              <p className="text-[15px] font-semibold leading-snug" style={{ color: "rgba(255,255,255,0.92)" }}>Stocks, flows & parameters</p>
              <p className="text-[12px] leading-relaxed" style={{ color: "rgba(255,255,255,0.42)" }}>Every system is built from three primitives. <span style={{ color: "rgba(255,255,255,0.68)" }}>Stocks</span> are quantities that accumulate over time — revenue, headcount, inventory. <span style={{ color: "rgba(255,255,255,0.68)" }}>Flows</span> are the rates that change them — hiring, spend, churn. <span style={{ color: "rgba(255,255,255,0.68)" }}>Parameters</span> are the constants and computed ratios that govern those rates. Scillion resolves all dependencies automatically, so you define the logic and the engine handles the math.</p>
              <div className="pt-1 border-t" style={{ borderColor: "rgba(255,255,255,0.05)" }}>
                <div className="flex flex-wrap gap-1.5 pt-2">
                  {["Accumulation", "Rates of change", "Feedback loops", "Causal structure"].map(t => (
                    <span key={t} className="text-[9px] font-medium px-2 py-0.5 rounded-full" style={{ background: "rgba(251,191,36,0.07)", color: "rgba(251,191,36,0.55)", border: "1px solid rgba(251,191,36,0.12)" }}>{t}</span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Simulate */}
          <div className="relative rounded-2xl p-7 overflow-hidden flex flex-col gap-5" style={{ background: "rgba(14,17,28,0.95)", border: "1px solid rgba(255,255,255,0.07)", borderTop: "1px solid rgba(96,165,250,0.28)" }}>
            <div className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(ellipse 90% 70% at 0% 0%, rgba(96,165,250,0.08) 0%, transparent 65%)" }} />
            <div className="relative flex items-center justify-between">
              <span className="text-[9px] font-bold uppercase tracking-widest" style={{ color: "rgba(96,165,250,0.7)" }}>Simulate</span>
              <svg width="44" height="24" viewBox="0 0 44 24" fill="none" opacity="0.22">
                <polyline points="2,21 10,21 10,15 18,15 18,10 27,10 27,6 35,6 35,3" stroke="rgba(96,165,250,1)" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
                <circle cx="35" cy="3" r="2" fill="rgba(96,165,250,1)"/>
              </svg>
            </div>
            <div className="relative flex flex-col gap-3">
              <p className="text-[15px] font-semibold leading-snug" style={{ color: "rgba(255,255,255,0.92)" }}>Step-by-step system evolution</p>
              <p className="text-[12px] leading-relaxed" style={{ color: "rgba(255,255,255,0.42)" }}>The engine steps forward in time, resolving every causal relationship at each interval. Flows update stocks, feedback loops close. <span style={{ color: "rgba(255,255,255,0.68)" }}>Every variable's full history is recorded</span> — so you can inspect any point in time, not just the final state. Run Monte Carlo uncertainty analysis by assigning deviation ranges to any parameter and sampling thousands of trajectories at once.</p>
              <div className="pt-1 border-t" style={{ borderColor: "rgba(255,255,255,0.05)" }}>
                <div className="flex flex-wrap gap-1.5 pt-2">
                  {["Time-step integration", "Monte Carlo", "Full history", "Uncertainty bands"].map(t => (
                    <span key={t} className="text-[9px] font-medium px-2 py-0.5 rounded-full" style={{ background: "rgba(96,165,250,0.07)", color: "rgba(96,165,250,0.55)", border: "1px solid rgba(96,165,250,0.12)" }}>{t}</span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Optimize */}
          <div className="relative rounded-2xl p-7 overflow-hidden flex flex-col gap-5" style={{ background: "rgba(14,17,28,0.95)", border: "1px solid rgba(255,255,255,0.07)", borderTop: "1px solid rgba(52,211,153,0.28)" }}>
            <div className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(ellipse 90% 70% at 0% 0%, rgba(52,211,153,0.08) 0%, transparent 65%)" }} />
            <div className="relative flex items-center justify-between">
              <span className="text-[9px] font-bold uppercase tracking-widest" style={{ color: "rgba(52,211,153,0.7)" }}>Optimize</span>
              <svg width="44" height="24" viewBox="0 0 44 24" fill="none" opacity="0.22">
                <path d="M2 5 C8 5 10 20 17 18 C24 16 26 9 32 7 C36 6 39 9 42 10" stroke="rgba(52,211,153,1)" strokeWidth="1.3" strokeLinecap="round" fill="none"/>
                <circle cx="42" cy="10" r="2.2" fill="rgba(52,211,153,1)"/>
                <path d="M2 22h40" stroke="rgba(52,211,153,0.25)" strokeWidth="0.8" strokeDasharray="2 2"/>
              </svg>
            </div>
            <div className="relative flex flex-col gap-3">
              <p className="text-[15px] font-semibold leading-snug" style={{ color: "rgba(255,255,255,0.92)" }}>Find the levers that matter</p>
              <p className="text-[12px] leading-relaxed" style={{ color: "rgba(255,255,255,0.42)" }}>Pick any stock as your target — profit, retention, throughput — and tell the engine whether to maximize or minimize it. It <span style={{ color: "rgba(255,255,255,0.68)" }}>explores the parameter space across simulation runs</span>, adjusting values iteratively and converging on the combination that moves your outcome furthest in the right direction. No manual trial and error.</p>
              <div className="pt-1 border-t" style={{ borderColor: "rgba(255,255,255,0.05)" }}>
                <div className="flex flex-wrap gap-1.5 pt-2">
                  {["Parameter search", "Gradient convergence", "Any target stock", "Maximize or minimize"].map(t => (
                    <span key={t} className="text-[9px] font-medium px-2 py-0.5 rounded-full" style={{ background: "rgba(52,211,153,0.07)", color: "rgba(52,211,153,0.55)", border: "1px solid rgba(52,211,153,0.12)" }}>{t}</span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Predict */}
          <div className="relative rounded-2xl p-7 overflow-hidden flex flex-col gap-5" style={{ background: "rgba(14,17,28,0.95)", border: "1px solid rgba(255,255,255,0.07)", borderTop: "1px solid rgba(167,139,250,0.28)" }}>
            <div className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(ellipse 90% 70% at 0% 0%, rgba(167,139,250,0.08) 0%, transparent 65%)" }} />
            <div className="relative flex items-center justify-between">
              <span className="text-[9px] font-bold uppercase tracking-widest" style={{ color: "rgba(167,139,250,0.7)" }}>Predict</span>
              <svg width="44" height="24" viewBox="0 0 44 24" fill="none" opacity="0.22">
                <circle cx="5" cy="7" r="2.2" stroke="rgba(167,139,250,1)" strokeWidth="1.1"/>
                <circle cx="5" cy="12" r="2.2" stroke="rgba(167,139,250,1)" strokeWidth="1.1"/>
                <circle cx="5" cy="17" r="2.2" stroke="rgba(167,139,250,1)" strokeWidth="1.1"/>
                <circle cx="22" cy="9" r="2.2" stroke="rgba(167,139,250,1)" strokeWidth="1.1"/>
                <circle cx="22" cy="15" r="2.2" stroke="rgba(167,139,250,1)" strokeWidth="1.1"/>
                <circle cx="39" cy="12" r="2.8" fill="rgba(167,139,250,0.25)" stroke="rgba(167,139,250,1)" strokeWidth="1.1"/>
                <path d="M7.2 7.8l12.6 1.1M7.2 12h12.6M7.2 16.2l12.6-1.1M24.2 9.5l12.6 2.2M24.2 14.5l12.6-2.2" stroke="rgba(167,139,250,0.45)" strokeWidth="0.9"/>
              </svg>
            </div>
            <div className="relative flex flex-col gap-3">
              <p className="text-[15px] font-semibold leading-snug" style={{ color: "rgba(255,255,255,0.92)" }}>Patterns learned from simulation</p>
              <p className="text-[12px] leading-relaxed" style={{ color: "rgba(255,255,255,0.42)" }}>Each simulation run is encoded as a <span style={{ color: "rgba(255,255,255,0.68)" }}>structured causal vector</span> — capturing variables, their relationships, and how each changed over time. ScillionNet, a neural network trained on those embeddings, learns the underlying dynamics of your specific model and forecasts new scenarios <span style={{ color: "rgba(255,255,255,0.68)" }}>without re-running the full engine</span> each time.</p>
              <div className="pt-1 border-t" style={{ borderColor: "rgba(255,255,255,0.05)" }}>
                <div className="flex flex-wrap gap-1.5 pt-2">
                  {["Causal embeddings", "ScillionNet", "Instant forecasting", "Structural learning"].map(t => (
                    <span key={t} className="text-[9px] font-medium px-2 py-0.5 rounded-full" style={{ background: "rgba(167,139,250,0.07)", color: "rgba(167,139,250,0.55)", border: "1px solid rgba(167,139,250,0.12)" }}>{t}</span>
                  ))}
                </div>
              </div>
            </div>
          </div>

        </div>
      </section>

      {/* ── Blueprints ── */}
      <section className="mx-auto max-w-5xl px-6 py-20">
        <div className="mb-10 text-center">
          <p className="text-[10px] font-bold uppercase tracking-widest mb-3" style={{ color: "var(--accent)", opacity: 0.7 }}>
            Ready-to-run models
          </p>
          <h2 className="text-[clamp(1.5rem,3vw,2.25rem)] font-bold tracking-tight" style={{ color: "white" }}>
            Explore blueprints
          </h2>
          <p className="mt-3 text-[14px]" style={{ color: "rgba(255,255,255,0.45)" }}>
            Pre-built system dynamics models you can load, simulate, and customize instantly.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-start">
          {BLUEPRINTS.map((bp) => {
            const isRunning = simulating === bp.id;
            const isDone = simDone.has(bp.id);
            const anyRunning = simulating !== null;
            const lastPrimary = bp.primary.values[bp.primary.values.length - 1];

            return (
              <div
                key={bp.id}
                className="flex flex-col rounded-2xl p-5"
                style={{ background: "var(--bg-raised)", border: "1px solid rgba(255,255,255,0.07)" }}
              >
                {/* Header */}
                <div className="flex items-center justify-between mb-3">
                  <span
                    className="text-[8px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full"
                    style={{ background: bp.catBg, color: bp.catText }}
                  >
                    {bp.category}
                  </span>
                  <div className="flex items-center gap-3">
                    <Pill label={`${bp.stocks} stocks`} />
                    <Pill label={`${bp.flows} flows`} />
                    <Pill label={`${bp.params} params`} />
                  </div>
                </div>

                <h3 className="text-[13px] font-semibold mb-1.5 leading-snug" style={{ color: "white" }}>{bp.name}</h3>
                <p className="text-[11px] leading-relaxed mb-4" style={{ color: "rgba(255,255,255,0.40)" }}>
                  {bp.description}
                </p>

                {/* Run button */}
                {!isDone && (
                  <button
                    onClick={() => { if (!anyRunning) runSim(bp.id); }}
                    disabled={anyRunning}
                    className="w-full rounded-lg py-2 text-[12px] font-semibold transition-all duration-200 flex items-center justify-center gap-2 mb-3"
                    style={{
                      background: isRunning ? "rgba(212,168,67,0.06)" : "rgba(212,168,67,0.10)",
                      color: anyRunning && !isRunning ? "rgba(255,255,255,0.18)" : "var(--accent)",
                      border: `1px solid ${isRunning ? "rgba(212,168,67,0.25)" : "rgba(212,168,67,0.18)"}`,
                      cursor: anyRunning && !isRunning ? "default" : "pointer",
                    }}
                  >
                    {isRunning ? (
                      <>
                        <span className="relative flex h-2 w-2">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75" style={{ background: "var(--accent)" }} />
                          <span className="relative inline-flex rounded-full h-2 w-2" style={{ background: "var(--accent)" }} />
                        </span>
                        Simulating…
                      </>
                    ) : (
                      <>
                        <svg width="9" height="10" viewBox="0 0 9 10" fill="currentColor"><path d="M0 0l9 5-9 5V0z" /></svg>
                        Run simulation
                      </>
                    )}
                  </button>
                )}

                {/* Results */}
                {isDone && (
                  <div>
                    {/* Primary metric header */}
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[9px] font-mono font-semibold" style={{ color: bp.primary.color }}>{bp.primary.name}</span>
                      <span className="text-[11px] font-mono font-bold tabular-nums" style={{ color: bp.primary.color }}>
                        {fmtVal(lastPrimary)}{bp.primary.unit}
                      </span>
                    </div>

                    {/* Primary chart */}
                    <div className="mb-3">
                      <BlueprintChart metric={bp.primary} />
                    </div>

                    {/* Secondary metrics */}
                    <div
                      className="rounded-xl mb-3 divide-y divide-white/[0.04]"
                      style={{ border: "1px solid rgba(255,255,255,0.06)" }}
                    >
                      {bp.secondary.map((m) => (
                        <div key={m.name} className="flex items-center gap-3 px-3 py-2">
                          <span className="text-[9px] font-mono flex-1 truncate" style={{ color: "rgba(255,255,255,0.38)" }}>{m.name}</span>
                          <MiniSparkline metric={m} />
                          <span className="text-[9px] font-mono tabular-nums w-12 text-right shrink-0" style={{ color: m.color }}>
                            {fmtVal(m.values[m.values.length - 1])}{m.unit}
                          </span>
                        </div>
                      ))}
                    </div>

                    {/* Insight */}
                    <p className="text-[10px] leading-relaxed mb-3" style={{ color: "rgba(255,255,255,0.35)" }}>
                      <span className="font-semibold" style={{ color: "var(--accent)", opacity: 0.75 }}>Insight — </span>
                      {bp.insight}
                    </p>

                    {/* CTAs */}
                    <div className="flex gap-2">
                      <Link
                        href="/auth"
                        className="flex-1 rounded-lg py-1.5 text-center text-[11px] font-semibold transition-all duration-200"
                        style={{ background: "rgba(212,168,67,0.10)", color: "var(--accent)", border: "1px solid rgba(212,168,67,0.18)" }}
                        onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.background = "rgba(212,168,67,0.18)"; }}
                        onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = "rgba(212,168,67,0.10)"; }}
                      >
                        Sign in to use
                      </Link>
                      <button
                        onClick={() => setSimDone((prev) => { const n = new Set(prev); n.delete(bp.id); return n; })}
                        className="px-3 rounded-lg text-[13px] transition-all"
                        style={{ color: "rgba(255,255,255,0.22)", border: "1px solid rgba(255,255,255,0.07)" }}
                        onMouseEnter={(e) => { e.currentTarget.style.color = "rgba(255,255,255,0.55)"; }}
                        onMouseLeave={(e) => { e.currentTarget.style.color = "rgba(255,255,255,0.22)"; }}
                      >
                        ↺
                      </button>
                    </div>
                  </div>
                )}

                {/* Sign in link (pre-sim) */}
                {!isDone && (
                  <Link
                    href="/auth"
                    className="w-full rounded-lg py-2 text-center text-[11px] font-medium transition-all duration-200"
                    style={{ color: "rgba(255,255,255,0.22)", border: "1px solid rgba(255,255,255,0.06)" }}
                    onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.color = "rgba(255,255,255,0.5)"; }}
                    onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.color = "rgba(255,255,255,0.22)"; }}
                  >
                    Sign in to use
                  </Link>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* ── Divider ── */}
      <div className="mx-auto max-w-6xl px-6">
        <div style={{ height: "1px", background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.06) 30%, rgba(255,255,255,0.06) 70%, transparent)" }} />
      </div>

      {/* ── Footer ── */}
      <footer className="pb-10">
        <div className="mx-auto max-w-6xl px-6">
          <p className="pt-6 text-center text-[12px]" style={{ color: "white", opacity: 0.4 }}>
            © {new Date().getFullYear()} Scillion
          </p>
        </div>
      </footer>
    </main>
  );
}
