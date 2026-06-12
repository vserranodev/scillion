"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import type { SimulationExecutionResponse, BlueprintStructureResponse } from "@/lib/api";
import { LineChart, type Series } from "@/lib/components/line-chart";
import { ModelInfluenceGraph } from "@/lib/components/simulation-influence-graph";
import { compactNumber } from "@/lib/utils";

const ModelStructureGraph = dynamic(
  () => import("@/lib/components/model-structure-graph").then(m => m.ModelStructureGraph),
  { ssr: false }
);

function pctChange(vals: number[]): number {
  if (!vals || vals.length < 2 || vals[0] === 0) return 0;
  return ((vals[vals.length - 1] - vals[0]) / Math.abs(vals[0])) * 100;
}

type Tab = "sim" | "influence" | "structure";

function DemoCard({
  name,
  result,
  structure,
}: {
  name?: string;
  result: SimulationExecutionResponse;
  structure: BlueprintStructureResponse | null;
}) {
  const [tab, setTab] = useState<Tab>("structure");
  const [expanded, setExpanded] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);

  const toggle = () => {
    setExpanded((prev) => {
      const next = !prev;
      if (next) setHasOpened(true);
      return next;
    });
  };

  const history = result.history as Record<string, number[]>;
  const parameter_names = Object.keys(result.parameters ?? {});

  const candidates = parameter_names
    .filter(n => Array.isArray(history[n]) && history[n].length > 1)
    .map(n => ({ n, p: pctChange(history[n]), peak: Math.max(...history[n].map(Math.abs)) }))
    .sort((a, b) => Math.abs(b.p) - Math.abs(a.p))
    .slice(0, 12);

  // Drop variables whose scale is more than 50× the group median — they crush the y-axis
  const medianPeak = [...candidates.map(c => c.peak)].sort((a, b) => a - b)[Math.floor(candidates.length / 2)];
  const ranked = candidates
    .filter(c => c.peak >= medianPeak / 50 && c.peak <= medianPeak * 50)
    .slice(0, 6);

  const series: Series[] = ranked.map(({ n }) => ({
    name: n.replace(/_/g, " "),
    values: history[n],
  }));

  const TABS: { id: Tab; label: string }[] = [
    { id: "structure", label: "Structure" },
    { id: "sim", label: "Simulation" },
    { id: "influence", label: "Influence Graph" },
  ];

  return (
    <div className="group/card rounded-2xl overflow-hidden transition-all duration-500"
      style={{
        background: "var(--bg-raised)",
        border: `1px solid ${expanded ? "rgba(var(--accent-rgb),0.22)" : "rgba(var(--fg-rgb),0.07)"}`,
        boxShadow: expanded ? "0 18px 60px -24px rgba(0,0,0,0.55)" : "none",
      }}>

      {/* Header — click to expand / collapse */}
      <button
        type="button"
        onClick={toggle}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left transition-colors duration-300 hover:bg-[rgba(var(--fg-rgb),0.02)]"
        style={{ borderBottom: expanded ? "1px solid rgba(var(--fg-rgb),0.06)" : "1px solid transparent" }}
      >
        {name && (
          <div className="flex items-center gap-3 min-w-0">
            <span className="shrink-0 text-[9px] font-bold uppercase tracking-widest px-3 py-1 rounded-full"
              style={{
                background: "rgba(var(--accent-rgb),0.1)",
                color: "var(--accent)",
                border: "1px solid rgba(var(--accent-rgb),0.25)",
              }}>
              Blueprint
            </span>
            <p className="text-[13px] font-semibold tracking-tight truncate" style={{ color: "var(--fg)" }}>{name}</p>
          </div>
        )}
        <div className="flex items-center gap-3 shrink-0 ml-auto">
          <span className="hidden sm:inline text-[10.5px] font-medium tracking-tight transition-opacity duration-300"
            style={{ color: "rgba(var(--fg-rgb),0.4)", opacity: expanded ? 0 : 1 }}>
            {expanded ? "" : "View"}
          </span>
          {/* chevron */}
          <span className="grid place-items-center h-7 w-7 rounded-full transition-all duration-500"
            style={{
              background: expanded ? "rgba(var(--accent-rgb),0.12)" : "rgba(var(--fg-rgb),0.05)",
              border: `1px solid ${expanded ? "rgba(var(--accent-rgb),0.25)" : "rgba(var(--fg-rgb),0.08)"}`,
              transform: expanded ? "rotate(180deg)" : "rotate(0deg)",
            }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
              stroke={expanded ? "var(--accent)" : "rgba(var(--fg-rgb),0.5)"}
              strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </span>
        </div>
      </button>

      {/* Collapsible body — grid-rows 0fr→1fr for smooth auto-height animation */}
      <div
        className="grid transition-[grid-template-rows] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
        style={{ gridTemplateRows: expanded ? "1fr" : "0fr" }}
      >
        <div className="overflow-hidden min-h-0">
          <div
            className="transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
            style={{
              opacity: expanded ? 1 : 0,
              transform: expanded ? "translateY(0)" : "translateY(8px)",
            }}
          >
            {hasOpened && (
              <>
                {/* Tabs */}
                <div className="flex items-center gap-0.5 px-5 pt-3 pb-1">
                  {TABS.map(t => (
                    <button
                      key={t.id}
                      onClick={() => setTab(t.id)}
                      className="px-3 py-1 rounded-lg text-[11px] font-medium transition-all"
                      style={{
                        background: tab === t.id ? "rgba(var(--accent-rgb),0.12)" : "transparent",
                        color: tab === t.id ? "var(--accent)" : "rgba(var(--fg-rgb),0.45)",
                        border: tab === t.id ? "1px solid rgba(var(--accent-rgb),0.22)" : "1px solid transparent",
                      }}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {/* Simulation tab */}
                {tab === "sim" && (
                  <>
                    <div className="p-4 grid grid-cols-3 gap-2">
                      {ranked.map(({ n, p }) => {
                        const val = (result.parameters as Record<string, number>)[n];
                        const pos = p >= 0;
                        const significant = Math.abs(p) > 0.05;
                        return (
                          <div key={n} className="flex flex-col gap-1 rounded-xl p-3"
                            style={{
                              background: significant
                                ? pos ? "rgba(var(--c-pos-rgb),0.06)" : "rgba(var(--c-neg-rgb),0.06)"
                                : "rgba(var(--fg-rgb),0.03)",
                              border: `1px solid ${significant
                                ? pos ? "rgba(var(--c-pos-rgb),0.18)" : "rgba(var(--c-neg-rgb),0.18)"
                                : "rgba(var(--fg-rgb),0.06)"}`,
                            }}>
                            <span className="text-[8.5px] font-bold uppercase tracking-widest truncate leading-none"
                              style={{ color: "rgba(var(--fg-rgb),0.36)" }}>
                              {n.replace(/_/g, " ")}
                            </span>
                            <span className="text-[17px] font-bold tabular-nums tracking-tight leading-tight mt-0.5"
                              style={{ color: "var(--fg)" }}>
                              {compactNumber(val)}
                            </span>
                            {significant && (
                              <span className="text-[10px] font-semibold tabular-nums leading-none"
                                style={{ color: pos ? "rgba(var(--c-pos-rgb),0.85)" : "rgba(var(--c-neg-rgb),0.85)" }}>
                                {pos ? "↑" : "↓"}&thinsp;{Math.abs(p).toFixed(1)}%
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <div style={{ height: "1px", background: "rgba(var(--fg-rgb),0.06)" }} />
                    <div className="px-3 py-3">
                      <LineChart series={series} x_label="Step" height={240} />
                    </div>
                  </>
                )}

                {/* Influence Graph tab */}
                {tab === "influence" && (
                  <div className="p-4" style={{ height: 480 }}>
                    {structure ? (
                      <ModelInfluenceGraph
                        history={result.history as Record<string, number[]>}
                        stateful_parameters={structure.parameters.filter(p => p.kind === "stateful")}
                        parameters={structure.parameters.filter(p => p.kind === "stateless")}
                      />
                    ) : (
                      <div className="flex items-center justify-center h-full text-[12px]"
                        style={{ color: "rgba(var(--fg-rgb),0.35)" }}>
                        Structure data unavailable.
                      </div>
                    )}
                  </div>
                )}

                {/* Structure tab */}
                {tab === "structure" && (
                  <div className="p-4" style={{ height: 480 }}>
                    {structure ? (
                      <ModelStructureGraph
                        stateful_parameters={structure.parameters.filter(p => p.kind === "stateful")}
                        stateless_parameters={structure.parameters.filter(p => p.kind === "stateless")}
                        overrides={{}}
                        onOverride={() => {}}
                        readOnly
                      />
                    ) : (
                      <div className="flex items-center justify-center h-full text-[12px]"
                        style={{ color: "rgba(var(--fg-rgb),0.35)" }}>
                        Structure data unavailable.
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function DemoSimCards({
  results,
  names,
  structures,
}: {
  results: SimulationExecutionResponse[];
  names?: string[];
  structures?: (BlueprintStructureResponse | null)[];
}) {
  const top = results.slice(0, 2);
  const bottom = results.slice(2);

  return (
    <div className="flex flex-col gap-8">
      {/* row 1 — two cards side by side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
        {top.map((r, i) => (
          <DemoCard
            key={i}
            name={names?.[i]}
            result={r}
            structure={structures?.[i] ?? null}
          />
        ))}
      </div>
      {/* row 2 */}
      {bottom.length === 1 && (
        <div className="flex justify-center">
          <div className="w-full lg:w-[calc(50%-16px)]">
            <DemoCard
              key={2}
              name={names?.[2]}
              result={bottom[0]}
              structure={structures?.[2] ?? null}
            />
          </div>
        </div>
      )}
      {bottom.length >= 2 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
          {bottom.map((r, i) => (
            <DemoCard
              key={i + 2}
              name={names?.[i + 2]}
              result={r}
              structure={structures?.[i + 2] ?? null}
            />
          ))}
        </div>
      )}
    </div>
  );
}
