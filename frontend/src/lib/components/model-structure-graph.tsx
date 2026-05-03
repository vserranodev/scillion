"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  forceSimulation, forceLink, forceManyBody, forceCenter, forceCollide,
  type SimulationNodeDatum, type SimulationLinkDatum,
} from "d3-force";
import { zoom as d3zoom, zoomIdentity, type ZoomBehavior } from "d3-zoom";
import { select } from "d3-selection";
import type { StockRead, AuxiliaryVariableRead, FlowRead } from "@/lib/api";

function extractVarNames(formula: string, known: Set<string>): string[] {
  const tokens = formula.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) ?? [];
  return [...new Set(tokens.filter(t => known.has(t)))];
}

type NodeKind = "stock" | "param" | "derived";

interface GNode extends SimulationNodeDatum {
  id: string;
  name: string;
  kind: NodeKind;
  entityId: number;
  value: number;
  formula?: string;
}

interface GLink extends SimulationLinkDatum<GNode> {
  id: string;
}

const KIND_COLOR: Record<NodeKind, string> = {
  stock:   "rgba(234,179,8,0.85)",
  param:   "rgba(96,165,250,0.9)",
  derived: "rgba(167,139,250,0.9)",
};
const KIND_BG: Record<NodeKind, string> = {
  stock:   "rgba(234,179,8,0.08)",
  param:   "rgba(96,165,250,0.08)",
  derived: "rgba(167,139,250,0.08)",
};

const NODE_W = 120;
const NODE_H = 36;
const NODE_PAD = 80;

interface Props {
  stocks: StockRead[];
  parameters: AuxiliaryVariableRead[];
  flows: FlowRead[];
  overrides: Record<number, number>;
  onOverride: (kind: "stock" | "param", id: number, value: number | null) => void;
}

interface EditState { nodeId: string; value: string; x: number; y: number }
interface InfoState { nodeId: string; x: number; y: number }

export function ModelStructureGraph({ stocks, parameters, flows, overrides, onOverride }: Props) {
  const svgRef    = useRef<SVGSVGElement>(null);
  const gRef      = useRef<SVGGElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const zb        = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const [edit, setEdit] = useState<EditState | null>(null);
  const editInputRef = useRef<HTMLInputElement>(null);
  const [infoNode, setInfoNode] = useState<InfoState | null>(null);

  // ── nodes ─────────────────────────────────────────────────────────────────
  const gnodes = useMemo<GNode[]>(() => [
    ...stocks.map(s => ({
      id: `s-${s.id}`, name: s.name, kind: "stock" as NodeKind,
      entityId: s.id, value: s.initial_value ?? 0,
    })),
    ...parameters.map(p => ({
      id: `p-${p.id}`, name: p.name,
      kind: (p.operation === null ? "param" : "derived") as NodeKind,
      entityId: p.id, value: p.value ?? 0, formula: p.operation ?? undefined,
    })),
  ], [stocks, parameters]);

  // ── links ─────────────────────────────────────────────────────────────────
  const glinks = useMemo<GLink[]>(() => {
    const known = new Set(gnodes.map(n => n.name));
    const nameToId = new Map(gnodes.map(n => [n.name, n.id]));
    const seen = new Set<string>();
    const links: GLink[] = [];
    function addEdge(src: string, tgt: string) {
      if (src === tgt) return;
      const s = nameToId.get(src), t = nameToId.get(tgt);
      if (!s || !t) return;
      const k = `${s}→${t}`;
      if (seen.has(k)) return;
      seen.add(k);
      links.push({ id: k, source: s, target: t });
    }
    for (const flow of flows) {
      if (!flow.operation) continue;
      const inputs = extractVarNames(flow.operation, known);
      const targets = stocks.filter(s => flow.stock_ids?.includes(s.id)).map(s => s.name);
      for (const inp of inputs) for (const tgt of targets) addEdge(inp, tgt);
    }
    for (const param of parameters) {
      if (!param.operation) continue;
      const inputs = extractVarNames(param.operation, known);
      for (const inp of inputs) addEdge(inp, param.name);
    }
    return links;
  }, [gnodes, stocks, parameters, flows]);

  // ── force layout (centred at 0,0 — zoom handles viewport) ─────────────────
  const layoutNodes = useMemo<GNode[]>(() => {
    if (!gnodes.length) return [];
    const ns: GNode[] = gnodes.map(n => ({ ...n, x: undefined, y: undefined }));
    const ls = glinks.map(l => ({ source: l.source, target: l.target }));
    forceSimulation<GNode>(ns)
      .force("link", forceLink<GNode, typeof ls[0]>(ls).id(d => d.id).distance(160).strength(0.5))
      .force("charge", forceManyBody<GNode>().strength(-600))
      .force("center", forceCenter(0, 0))
      .force("collision", forceCollide<GNode>(NODE_PAD))
      .stop()
      .tick(400);
    return ns;
  }, [gnodes, glinks]);

  // ── d3-zoom — same pattern as influence graph ──────────────────────────────
  useEffect(() => {
    const svgEl = svgRef.current;
    const gEl   = gRef.current;
    if (!svgEl || !gEl) return;

    const svg = select<SVGSVGElement, unknown>(svgEl);
    const g   = select<SVGGElement,   unknown>(gEl);

    const zoom = d3zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.05, 5])
      .on("zoom", ev => g.attr("transform", ev.transform.toString()));

    zb.current = zoom;
    svg.call(zoom).on("dblclick.zoom", null);

    // auto-fit after layout
    requestAnimationFrame(() => {
      const bbox = gEl.getBBox();
      const w  = svgEl.clientWidth  || svgEl.getBoundingClientRect().width;
      const hh = svgEl.clientHeight || svgEl.getBoundingClientRect().height;
      if (!bbox.width || !w) return;
      const pad = 60;
      const s  = Math.min((w - pad) / bbox.width, (hh - pad) / bbox.height, 1) * 0.88;
      const tx = (w  - bbox.width  * s) / 2 - bbox.x * s;
      const ty = (hh - bbox.height * s) / 2 - bbox.y * s;
      svg.call(zoom.transform, zoomIdentity.translate(tx, ty).scale(s));
    });

    return () => { svg.on(".zoom", null); };
  }, [layoutNodes]);

  // focus edit input on open
  useEffect(() => { if (edit) editInputRef.current?.focus(); }, [edit?.nodeId]);

  function commitEdit() {
    if (!edit) return;
    const node = gnodes.find(n => n.id === edit.nodeId);
    if (!node) { setEdit(null); return; }
    const parsed = parseFloat(edit.value);
    if (!isNaN(parsed)) onOverride(node.kind === "stock" ? "stock" : "param", node.entityId, parsed);
    setEdit(null);
  }

  if (!gnodes.length) return null;

  const nodeById = new Map(layoutNodes.map(n => [n.id, n]));

  const resolvedLinks = glinks.map(l => ({
    ...l,
    source: typeof l.source === "string" ? l.source : (l.source as GNode).id,
    target: typeof l.target === "string" ? l.target : (l.target as GNode).id,
  }));

  return (
    <div
      ref={canvasRef}
      className="relative rounded-lg overflow-hidden w-full"
      style={{ height: 440, border: "1px solid rgba(var(--fg-rgb),0.07)", background: "rgba(var(--fg-rgb),0.01)" }}
    >
      <svg ref={svgRef} width="100%" height="100%" style={{ display: "block", cursor: "grab" }}
        onClick={() => { setEdit(null); setInfoNode(null); }}
      >
        <defs>
          <marker id="sg-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
            <path d="M0,0 L0,6 L6,3 z" fill="rgba(var(--fg-rgb),0.25)" />
          </marker>
        </defs>
        <g ref={gRef}>
          {/* edges */}
          {resolvedLinks.map(l => {
            const src = nodeById.get(l.source as string);
            const tgt = nodeById.get(l.target as string);
            if (!src || !tgt || src.x == null || tgt.x == null) return null;
            const dx = tgt.x! - src.x!, dy = tgt.y! - src.y!;
            const len = Math.sqrt(dx * dx + dy * dy) || 1;
            const ux = dx / len, uy = dy / len;
            const x1 = src.x! + ux * (NODE_W / 2 + 2);
            const y1 = src.y! + uy * (NODE_H / 2 + 2);
            const x2 = tgt.x! - ux * (NODE_W / 2 + 8);
            const y2 = tgt.y! - uy * (NODE_H / 2 + 8);
            return (
              <line key={l.id} x1={x1} y1={y1} x2={x2} y2={y2}
                stroke="rgba(var(--fg-rgb),0.14)" strokeWidth="1.5" markerEnd="url(#sg-arrow)" />
            );
          })}

          {/* nodes */}
          {layoutNodes.map(node => {
            if (node.x == null || node.y == null) return null;
            const nx = node.x - NODE_W / 2;
            const ny = node.y - NODE_H / 2;
            const color = KIND_COLOR[node.kind];
            const bg    = KIND_BG[node.kind];
            const isEditable  = node.kind === "stock" || node.kind === "param";
            const isDerived   = node.kind === "derived";
            const isOverridden = overrides[node.entityId] !== undefined;
            const displayVal  = isOverridden ? overrides[node.entityId] : node.value;

            return (
              <g
                key={node.id}
                style={{ cursor: isEditable || isDerived ? "pointer" : "default" }}
                onClick={e => {
                  e.stopPropagation();
                  const rect = canvasRef.current!.getBoundingClientRect();
                  if (isEditable) {
                    setInfoNode(null);
                    setEdit({
                      nodeId: node.id,
                      value: String(displayVal),
                      x: e.clientX - rect.left,
                      y: e.clientY - rect.top,
                    });
                  } else if (isDerived) {
                    setEdit(null);
                    setInfoNode(prev => prev?.nodeId === node.id ? null : {
                      nodeId: node.id,
                      x: e.clientX - rect.left,
                      y: e.clientY - rect.top,
                    });
                  }
                }}
              >
                <rect x={nx} y={ny} width={NODE_W} height={NODE_H} rx={7}
                  fill={bg}
                  stroke={isOverridden ? "rgba(234,179,8,0.7)" : color}
                  strokeWidth={isOverridden ? 1.8 : 1.2}
                />
                {/* kind dot */}
                <circle cx={nx + 11} cy={node.y} r={3.5} fill={color} opacity={0.85} />
                {/* name */}
                <text x={nx + 22} y={node.y - 5}
                  fontSize={9} fontWeight="600" fill="rgba(var(--fg-rgb),0.88)"
                  style={{ fontFamily: "ui-sans-serif, system-ui, sans-serif" }}
                >
                  {node.name.length > 15 ? node.name.slice(0, 14) + "…" : node.name}
                </text>
                {/* value / formula */}
                {node.kind === "derived" ? (
                  <>
                    <text x={nx + 22} y={node.y + 8}
                      fontSize={7.5} fill="rgba(var(--fg-rgb),0.38)"
                      style={{ fontFamily: "monospace" }}
                    >
                      {(node.formula ?? "").length > 14 ? (node.formula ?? "").slice(0, 13) + "…" : node.formula}
                    </text>
                    {/* ⓘ badge — top-right corner */}
                    <circle cx={nx + NODE_W - 7} cy={ny + 7} r={5.5}
                      fill="rgba(167,139,250,0.12)" stroke="rgba(167,139,250,0.4)" strokeWidth="0.8" />
                    <text x={nx + NODE_W - 7} y={ny + 10.5} textAnchor="middle"
                      fontSize={7} fontWeight="700" fill="rgba(167,139,250,0.85)"
                      style={{ fontFamily: "ui-sans-serif, system-ui, sans-serif" }}
                    >i</text>
                  </>
                ) : (
                  <text x={nx + 22} y={node.y + 8}
                    fontSize={8.5} style={{ fontFamily: "monospace" }}
                    fill={isOverridden ? "rgba(234,179,8,0.9)" : "rgba(var(--fg-rgb),0.42)"}
                  >
                    = {displayVal}
                  </text>
                )}
                {/* override reset badge */}
                {isOverridden && (
                  <g onClick={e => { e.stopPropagation(); onOverride(node.kind === "stock" ? "stock" : "param", node.entityId, null); }}>
                    <circle cx={nx + NODE_W - 7} cy={ny + 7} r={6.5}
                      fill="rgba(234,179,8,0.15)" stroke="rgba(234,179,8,0.45)" strokeWidth="1" />
                    <text x={nx + NODE_W - 7} y={ny + 11} textAnchor="middle" fontSize={8} fill="rgba(234,179,8,0.9)">×</text>
                  </g>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {/* inline edit popup — positioned at click coordinates */}
      {edit && (() => {
        const node = gnodes.find(n => n.id === edit.nodeId);
        if (!node) return null;
        const containerW = canvasRef.current?.clientWidth ?? 600;
        const popW = 160;
        const left = Math.min(edit.x + 8, containerW - popW - 8);
        const top  = edit.y + 8;
        return (
          <div
            className="absolute z-30 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg shadow-xl"
            style={{
              left, top, minWidth: popW,
              background: "var(--bg-raised)",
              border: "1px solid rgba(234,179,8,0.45)",
              boxShadow: "0 6px 24px rgba(0,0,0,0.35)",
            }}
          >
            <span className="text-[9px] font-bold uppercase tracking-wide flex-shrink-0" style={{ color: "rgba(var(--fg-rgb),0.4)" }}>
              {node.kind === "stock" ? "init" : "val"}
            </span>
            <input
              ref={editInputRef}
              type="number"
              step="any"
              value={edit.value}
              onChange={e => setEdit(prev => prev ? { ...prev, value: e.target.value } : null)}
              onKeyDown={e => { if (e.key === "Enter") commitEdit(); if (e.key === "Escape") setEdit(null); }}
              onBlur={commitEdit}
              className="flex-1 bg-transparent outline-none text-[11px] font-mono min-w-0"
              style={{ color: "rgba(var(--fg-rgb),0.9)", width: 72 }}
            />
            <button type="button" onMouseDown={e => { e.preventDefault(); commitEdit(); }}
              className="flex-shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded"
              style={{ background: "rgba(234,179,8,0.15)", color: "rgba(234,179,8,0.9)" }}
            >set</button>
          </div>
        );
      })()}

      {/* derived node info popup */}
      {infoNode && (() => {
        const node = gnodes.find(n => n.id === infoNode.nodeId);
        if (!node) return null;
        const containerW = canvasRef.current?.clientWidth ?? 600;
        const popW = 220;
        const left = Math.min(infoNode.x + 8, containerW - popW - 8);
        const top  = infoNode.y + 8;
        return (
          <div
            className="absolute z-30 rounded-xl shadow-xl"
            style={{
              left, top, width: popW,
              background: "var(--bg-raised)",
              border: "1px solid rgba(167,139,250,0.35)",
              boxShadow: "0 6px 24px rgba(0,0,0,0.35)",
            }}
          >
            <div className="flex items-start gap-2 px-3 pt-2.5 pb-2" style={{ borderBottom: "1px solid rgba(var(--fg-rgb),0.07)" }}>
              <span className="text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded flex-shrink-0 mt-px" style={{ background: "rgba(167,139,250,0.12)", color: "rgba(167,139,250,0.9)" }}>formula</span>
              <span className="text-[10px] font-semibold leading-snug flex-1 break-words" style={{ color: "rgba(var(--fg-rgb),0.85)" }}>{node.name}</span>
              <button type="button" onClick={() => setInfoNode(null)}
                className="flex-shrink-0 w-4 h-4 flex items-center justify-center rounded text-[11px] font-bold transition-colors hover:bg-white/10"
                style={{ color: "rgba(var(--fg-rgb),0.35)" }}
              >×</button>
            </div>
            <div className="px-3 py-2.5 flex flex-col gap-2">
              <code className="text-[10px] font-mono leading-relaxed break-all" style={{ color: "rgba(167,139,250,0.9)" }}>
                {node.formula ?? "—"}
              </code>
              <p className="text-[9px] leading-snug" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>
                This value is computed at each simulation step and cannot be overridden directly. To change it, edit the formula in the parameter settings.
              </p>
            </div>
          </div>
        );
      })()}

      {/* zoom buttons */}
      <div className="absolute bottom-2 right-2 flex flex-col gap-1">
        {(["+", "−", "⊙"] as const).map(label => (
          <button
            key={label}
            onClick={() => {
              const svgEl = svgRef.current;
              const gEl   = gRef.current;
              if (!svgEl || !zb.current) return;
              const svg = select<SVGSVGElement, unknown>(svgEl);
              if (label === "+") {
                svg.call(zb.current.scaleBy, 1.35);
              } else if (label === "−") {
                svg.call(zb.current.scaleBy, 1 / 1.35);
              } else if (gEl) {
                const bbox = gEl.getBBox();
                const w = svgEl.clientWidth, hh = svgEl.clientHeight;
                if (!bbox.width || !w) return;
                const pad = 60;
                const s  = Math.min((w - pad) / bbox.width, (hh - pad) / bbox.height, 1) * 0.88;
                const tx = (w  - bbox.width  * s) / 2 - bbox.x * s;
                const ty = (hh - bbox.height * s) / 2 - bbox.y * s;
                svg.call(zb.current.transform, zoomIdentity.translate(tx, ty).scale(s));
              }
            }}
            className="w-6 h-6 rounded flex items-center justify-center text-[11px] font-bold transition-all select-none"
            style={{ background: "rgba(var(--fg-rgb),0.08)", color: "rgba(var(--fg-rgb),0.55)", border: "1px solid rgba(var(--fg-rgb),0.12)" }}
          >{label}</button>
        ))}
      </div>

      {/* legend */}
      <div className="absolute bottom-2 left-2 flex items-center gap-3">
        {(["stock", "param", "derived"] as NodeKind[]).map(k => (
          <div key={k} className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: KIND_COLOR[k] }} />
            <span className="text-[8px] font-medium capitalize" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>
              {k === "param" ? "constant" : k === "derived" ? "formula" : "stock"}
            </span>
          </div>
        ))}
        <div className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: "rgba(234,179,8,0.7)" }} />
          <span className="text-[8px] font-medium" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>overridden</span>
        </div>
        <span className="text-[8px]" style={{ color: "rgba(var(--fg-rgb),0.25)" }}>drag · +/− zoom</span>
      </div>
    </div>
  );
}
