"use client";

import { LineChart } from "./line-chart";
import { formatNumber } from "@/lib/utils";

// ── Types ─────────────────────────────────────────────────────────────────────

export type SimulationChartBlock = {
  type: "simulation_chart";
  history: Record<string, number[]>;
  steps: number;
};

export type MetricCardsBlock = {
  type: "metric_cards";
  summary: Record<string, { initial: number; final: number; min?: number; max?: number }>;
  final_stocks: Record<string, number>;
};

export type CustomChartBlock = {
  type: "custom_chart";
  title: string;
  series: { name: string; values: number[] }[];
  x_label?: string;
  y_label?: string;
};

export type CustomMetricCardsBlock = {
  type: "custom_metric_cards";
  title: string;
  cards: { label: string; value: number; delta?: number; unit?: string }[];
};

export type CustomTableBlock = {
  type: "custom_table";
  title: string;
  headers: string[];
  rows: (string | number)[][];
};

export type RichBlock =
  | SimulationChartBlock
  | MetricCardsBlock
  | CustomChartBlock
  | CustomMetricCardsBlock
  | CustomTableBlock;

// ── Shared primitives ─────────────────────────────────────────────────────────

function BlockHeader({ title }: { title: string }) {
  if (!title) return null;
  return (
    <div className="px-3 pt-2.5 pb-1">
      <p className="text-[9px] uppercase tracking-[0.14em] font-medium" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>
        {title}
      </p>
    </div>
  );
}

function ChartContainer({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div
      className="mt-2.5 rounded-xl overflow-hidden"
      style={{ background: "rgba(var(--fg-rgb),0.04)", border: "1px solid rgba(var(--fg-rgb),0.10)" }}
    >
      <BlockHeader title={title} />
      <div style={{ minHeight: 180 }}>{children}</div>
    </div>
  );
}

// ── Sub-renderers ─────────────────────────────────────────────────────────────

function SimulationChartBlock({ block }: { block: SimulationChartBlock }) {
  const series = Object.entries(block.history)
    .filter(([, vals]) => vals.length > 0)
    .map(([name, values]) => ({ name, values }));
  if (!series.length) return null;
  return (
    <ChartContainer title={`Simulation · ${block.steps} steps`}>
      <LineChart series={series} x_label="Step" height={180} />
    </ChartContainer>
  );
}

function MetricCardsBlock({ block }: { block: MetricCardsBlock }) {
  const entries = Object.entries(block.summary);
  if (!entries.length) return null;
  return (
    <div className="mt-2.5 grid grid-cols-2 gap-1.5">
      {entries.map(([name, v]) => {
        const delta = v.final - v.initial;
        const pct = v.initial !== 0 ? ((delta / Math.abs(v.initial)) * 100) : null;
        const isUp = delta >= 0;
        return (
          <div
            key={name}
            className="rounded-xl px-3 py-2"
            style={{ background: "rgba(var(--fg-rgb),0.05)", border: "1px solid rgba(var(--fg-rgb),0.10)" }}
          >
            <p className="text-[9px] font-mono truncate mb-1" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>{name}</p>
            <p className="text-[13px] font-semibold font-mono leading-none" style={{ color: "rgba(var(--fg-rgb),0.9)" }}>
              {formatNumber(v.final)}
            </p>
            {pct !== null && (
              <p className="text-[9px] font-mono mt-1" style={{ color: isUp ? "rgba(var(--c-pos-rgb),0.8)" : "rgba(var(--c-neg-rgb),0.8)" }}>
                {isUp ? "▲" : "▼"} {Math.abs(pct).toFixed(1)}%
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

function CustomChartBlock({ block }: { block: CustomChartBlock }) {
  const series = block.series.filter((s) => s.values.length > 0);
  if (!series.length) return null;
  return (
    <ChartContainer title={block.title}>
      <LineChart series={series} x_label={block.x_label} y_label={block.y_label} height={180} />
    </ChartContainer>
  );
}

function CustomMetricCardsBlock({ block }: { block: CustomMetricCardsBlock }) {
  if (!block.cards.length) return null;
  return (
    <div className="mt-2.5">
      <BlockHeader title={block.title} />
      <div className="grid grid-cols-2 gap-1.5 mt-1">
        {block.cards.map((card, i) => {
          const isUp = (card.delta ?? 0) >= 0;
          return (
            <div
              key={i}
              className="rounded-xl px-3 py-2"
              style={{ background: "rgba(var(--fg-rgb),0.05)", border: "1px solid rgba(var(--fg-rgb),0.10)" }}
            >
              <p className="text-[9px] font-mono truncate mb-1" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>{card.label}</p>
              <p className="text-[13px] font-semibold font-mono leading-none" style={{ color: "rgba(var(--fg-rgb),0.9)" }}>
                {formatNumber(card.value)}{card.unit ? <span className="text-[10px] ml-0.5" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>{card.unit}</span> : null}
              </p>
              {card.delta !== undefined && (
                <p className="text-[9px] font-mono mt-1" style={{ color: isUp ? "rgba(var(--c-pos-rgb),0.8)" : "rgba(var(--c-neg-rgb),0.8)" }}>
                  {isUp ? "▲" : "▼"} {formatNumber(Math.abs(card.delta))}{card.unit ?? ""}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CustomTableBlock({ block }: { block: CustomTableBlock }) {
  if (!block.rows.length) return null;
  return (
    <div
      className="mt-2.5 rounded-xl overflow-hidden"
      style={{ background: "rgba(var(--fg-rgb),0.04)", border: "1px solid rgba(var(--fg-rgb),0.10)" }}
    >
      <BlockHeader title={block.title} />
      <div className="overflow-x-auto">
        <table className="w-full text-[11px]">
          {block.headers.length > 0 && (
            <thead>
              <tr style={{ borderBottom: "1px solid rgba(var(--fg-rgb),0.08)" }}>
                {block.headers.map((h, i) => (
                  <th
                    key={i}
                    className="px-2 sm:px-3 py-1.5 text-left font-medium font-mono"
                    style={{ color: "rgba(var(--fg-rgb),0.45)" }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {block.rows.map((row, ri) => (
              <tr
                key={ri}
                style={{ borderBottom: ri < block.rows.length - 1 ? "1px solid rgba(var(--fg-rgb),0.05)" : "none" }}
              >
                {row.map((cell, ci) => (
                  <td
                    key={ci}
                    className="px-2 sm:px-3 py-1.5 font-mono"
                    style={{ color: ci === 0 ? "rgba(var(--fg-rgb),0.8)" : "rgba(var(--fg-rgb),0.6)" }}
                  >
                    {typeof cell === "number" ? formatNumber(cell) : cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Renderer ──────────────────────────────────────────────────────────────────

export function RichBlockRenderer({ blocks }: { blocks: RichBlock[] }) {
  if (!blocks.length) return null;
  return (
    <div className="mt-1 space-y-0">
      {blocks.map((block, i) => {
        if (block.type === "simulation_chart")    return <SimulationChartBlock key={i} block={block} />;
        if (block.type === "metric_cards")        return <MetricCardsBlock key={i} block={block} />;
        if (block.type === "custom_chart")        return <CustomChartBlock key={i} block={block} />;
        if (block.type === "custom_metric_cards") return <CustomMetricCardsBlock key={i} block={block} />;
        if (block.type === "custom_table")        return <CustomTableBlock key={i} block={block} />;
        return null;
      })}
    </div>
  );
}
