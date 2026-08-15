"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  forceSimulation,
  forceLink,
  forceManyBody,
  forceCenter,
  forceCollide,
  type SimulationNodeDatum,
  type SimulationLinkDatum,
} from "d3-force";
import { zoom as d3zoom, zoomIdentity, type ZoomBehavior } from "d3-zoom";
import { select } from "d3-selection";
import { createPortal } from "react-dom";
import { getParameters, getSimulations, simulateState } from "@/lib/api";
import type { ModelGraph, ParameterRead, StateRead, SimulationSummary } from "@/lib/api";
import { flattenHistory, compactNumber } from "@/lib/utils";

/* ── types ────────────────────────────────────────────────────────────────── */

type NodeKind = "stateful" | "stateless" | "derived";

interface GNode extends SimulationNodeDatum {
  id: string;
  name: string;
  kind: NodeKind;
  // A setting that feeds exactly one formula and nothing else. It has no behaviour to plot — it is
  // constant — so it is drawn as a small chip beside the quantity it feeds instead of taking a full
  // node in the input column, where it would only add a long edge across the canvas.
  satellite?: boolean;
}

interface RawLink extends SimulationLinkDatum<GNode> {
  source: string;
  target: string;
  direction: "pos" | "neg" | "neutral";
  correlation: number; // |Pearson r|, 0–1, used for edge thickness
  influence: number;   // OLS β ≈ ∂target/∂source, in model units
}

/* ── helpers ──────────────────────────────────────────────────────────────── */

function extractVarNames(operation: string, known: Set<string>): string[] {
  const tokens = operation.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) ?? [];
  return [...new Set(tokens.filter((t) => known.has(t)))];
}

const finite = (v: number) => isFinite(v) && !isNaN(v);


function pearsonCorr(a: number[], b: number[]): number {
  const pairs = Array.from({ length: Math.min(a.length, b.length) }, (_, i) => [a[i], b[i]])
    .filter(([x, y]) => finite(x) && finite(y));
  const n = pairs.length;
  if (n < 2) return 0;
  const mA = pairs.reduce((s, [x]) => s + x, 0) / n;
  const mB = pairs.reduce((s, [, y]) => s + y, 0) / n;
  let num = 0, dA = 0, dB = 0;
  for (const [x, y] of pairs) {
    const da = x - mA, db = y - mB;
    num += da * db; dA += da * da; dB += db * db;
  }
  const denom = Math.sqrt(dA * dB);
  return denom === 0 ? 0 : num / denom;
}

// OLS slope β = Cov(X,Y)/Var(X) ≈ ∂Y/∂X estimated from a single simulation run
function olsSlope(x: number[], y: number[]): number {
  const pairs = Array.from({ length: Math.min(x.length, y.length) }, (_, i) => [x[i], y[i]])
    .filter(([a, b]) => finite(a) && finite(b));
  const n = pairs.length;
  if (n < 2) return 0;
  const mX = pairs.reduce((s, [a]) => s + a, 0) / n;
  const mY = pairs.reduce((s, [, b]) => s + b, 0) / n;
  let cov = 0, varX = 0;
  for (const [a, b] of pairs) {
    cov += (a - mX) * (b - mY);
    varX += (a - mX) ** 2;
  }
  return varX === 0 ? 0 : cov / varX;
}

const NODE_W = 96;
const NODE_H = 58; // taller than the base graph: name · live value · behaviour sparkline
const NODE_PAD = 80; // collision radius — keeps nodes well apart

// A node's drawn label and box width — shared by the renderer and by the edge geometry, so arrows
// always land exactly on a box edge instead of near it.
const nodeLabel = (name: string) => (name.length > 14 ? name.slice(0, 12) + "…" : name);
const nodeWidth = (name: string) => Math.max(NODE_W, nodeLabel(name).length * 7 + 24);

// Node colour carries ANALYTICAL meaning, never the authoring taxonomy (stateful/stateless):
// a node is tinted by its BEHAVIOUR over the run — rising, declining, or flat. One glance at the
// canvas answers "what's growing, what's shrinking" across the whole system.
type Trend = "up" | "down" | "flat";
const trendStyle = (trend: Trend) =>
  trend === "up"
    ? { bg: "rgba(var(--c-pos-rgb),0.22)", border: "rgb(var(--c-pos-rgb))", text: "rgb(var(--c-pos-rgb))" }
    : trend === "down"
      ? { bg: "rgba(var(--c-neg-rgb),0.22)", border: "rgb(var(--c-neg-rgb))", text: "rgb(var(--c-neg-rgb))" }
      : { bg: "rgba(var(--fg-rgb),0.10)", border: "rgba(var(--fg-rgb),0.65)", text: "rgba(var(--fg-rgb),0.9)" };

const edgeColor = (dir: RawLink["direction"]) =>
  dir === "pos" ? "rgba(var(--c-pos-rgb),0.6)" : dir === "neg" ? "rgba(var(--c-neg-rgb),0.6)" : "rgba(160,160,180,0.4)";

const arrowId = (dir: RawLink["direction"]) =>
  dir === "pos" ? "ig-a-pos" : dir === "neg" ? "ig-a-neg" : "ig-a-neu";

/* ── component ────────────────────────────────────────────────────────────── */

function MasterGraphCore({
  history: rawHistory,
  baseline: rawBaseline,
  stateful_parameters,
  parameters,
  gradientMatrix,
  graph,
  title,
  canvasHeight = 420,
}: {
  history: Record<string, number[] | number[][]>;
  /** The pre-what-if run. When present, nodes show a ghost of it behind the live sparkline plus a
   * Δ% badge — so dragging a slider makes it EVIDENT how every other parameter responds. */
  baseline?: Record<string, number[] | number[][]> | null;
  stateful_parameters: ParameterRead[];
  parameters: ParameterRead[];
  gradientMatrix?: Record<string, Record<string, number>>;
  /** The canonical model graph from the backend (services/graph.py) — when present, trends,
   * deltas, volatility, rankings and second-order structure come from it; local math is only
   * the fallback for callers that don't provide it. */
  graph?: ModelGraph | null;
  title?: string;
  canvasHeight?: number;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const gRef = useRef<SVGGElement>(null);
  const zb = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState<Map<string, { x: number; y: number; w?: number; h?: number }>>(new Map);
  const [downloading, setDownloading] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  // Focus zones: clicking nodes ADDS them to the focus set (re-click removes) so two or more
  // neighbourhoods can be compared side by side. Each focused node gets its own ring colour; the
  // chips row above the canvas keeps the set visible and one-tap manageable, so it never gets
  // confusing. Background click clears everything.
  const [focusIds, setFocusIds] = useState<string[]>([]);
  // Node search — the entry point into a complex model: type, pick, the graph focuses it.
  const [searchQuery, setSearchQuery] = useState("");
  // How the model is ARRANGED. "structure" lays it out by causal depth — one column per level,
  // flow strictly left to right — so position itself carries meaning: how far downstream a
  // quantity sits, and which arrows run backwards (feedback). "organic" is the force layout,
  // kept for exploring dense clusters where columns get tall.
  const [layoutMode, setLayoutMode] = useState<"structure" | "organic">("structure");
  // Which way causality runs on screen. Vertical by default: a model is usually deep rather than
  // wide, and putting its long axis where the natural scroll gesture already lives means following
  // a chain costs no thought. Horizontal stays one click away for shallow, wide models.
  const [flowAxis, setFlowAxis] = useState<"vertical" | "horizontal">("vertical");
  // Receding planes: a mild vertical skew per column, so the levels read as depth rather than
  // as a flat wall of boxes. Purely presentational — geometry and hit-testing are untouched.
  const [depthView, setDepthView] = useState(true);
  // Second-order overlay. An interaction is NOT a causal edge: it is symmetric, it connects two
  // levers rather than a cause to an effect, and it lives outside the wiring entirely. So it is
  // drawn as its own layer — arcs with no arrowheads — and is off until asked for, because a
  // model's first reading should be its causal skeleton.
  const [showInteractions, setShowInteractions] = useState(false);

  async function downloadPDF() {
    if (downloading || layoutNodes.length === 0) return;
    setDownloading(true);
    try {
      const { jsPDF } = await import("jspdf");

      // Compute bounds from node positions
      const pad = 60;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const n of layoutNodes) {
        if (n.x == null || n.y == null) continue;
        const lbl = n.name.length > 14 ? n.name.slice(0, 12) + "…" : n.name;
        const nw = Math.max(NODE_W, lbl.length * 7 + 24);
        minX = Math.min(minX, n.x - nw / 2);
        maxX = Math.max(maxX, n.x + nw / 2);
        minY = Math.min(minY, n.y - NODE_H / 2);
        maxY = Math.max(maxY, n.y + NODE_H / 2);
      }
      const cw = maxX - minX + pad * 2;
      const ch = maxY - minY + pad * 2;
      const ox = -minX + pad; // offset to shift graph into canvas coords
      const oy = -minY + pad;

      // Scale to a fixed target width (4000px) — keeps canvas within browser limits
      // regardless of how large the force layout coordinate space is
      const TARGET_PX = 6000;
      const scale = TARGET_PX / cw;
      const canvas = document.createElement("canvas");
      canvas.width  = Math.round(cw * scale);
      canvas.height = Math.round(ch * scale);
      const ctx = canvas.getContext("2d")!;
      ctx.scale(scale, scale);

      // Read theme + CSS variables
      const cs = getComputedStyle(document.documentElement);
      const isLight = document.documentElement.getAttribute("data-theme") === "light";
      const parseRgb = (s: string, fb: [number,number,number]): [number,number,number] => {
        const p = s.split(",").map(v => parseInt(v.trim(), 10));
        return p.length === 3 && p.every(n => !isNaN(n)) ? (p as [number,number,number]) : fb;
      };
      const aRgb = parseRgb(cs.getPropertyValue("--c-amber-rgb").trim(), isLight ? [146,64,14]   : [212,168,67]);
      const bRgb = parseRgb(cs.getPropertyValue("--c-blue-rgb").trim(),  isLight ? [30,64,175]   : [96,165,250]);
      const pRgb = parseRgb(cs.getPropertyValue("--c-pos-rgb").trim(),   isLight ? [5,150,105]   : [52,211,153]);
      const nRgb = parseRgb(cs.getPropertyValue("--c-neg-rgb").trim(),   isLight ? [220,38,38]   : [248,113,113]);

      const bgColor    = isLight ? "#ffffff"  : "#0d0f1a";
      const nodeText   = isLight ? "#1e293b"  : "#f1f5f9";
      const titleRgb   = isLight ? [15,23,42]    : [241,245,249] as [number,number,number];
      const subRgb     = isLight ? [100,116,139] : [148,163,184] as [number,number,number];

      const colAmber = { fill: `rgba(${aRgb},0.14)`, stroke: `rgba(${aRgb},0.9)` };
      const colBlue  = { fill: `rgba(${bRgb},0.14)`, stroke: `rgba(${bRgb},0.9)` };
      const colPos   = `rgba(${pRgb},0.9)`;
      const colNeg   = `rgba(${nRgb},0.9)`;
      const colNeu   = isLight ? "#9ca3af" : "#6b7280";

      // Background
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, cw, ch);
      const maxInf    = Math.max(...glinks.map(l => Math.abs(l.influence)), 1e-9);
      const nById     = new Map(layoutNodes.map(n => [n.id, n]));

      // Draw edges
      for (const link of glinks) {
        const src = nById.get(link.source as string);
        const tgt = nById.get(link.target as string);
        if (!src || !tgt || src.x == null || tgt.x == null) continue;
        const dx = tgt.x! - src.x!, dy = tgt.y! - src.y!;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const ux = dx / dist, uy = dy / dist;
        const snw = Math.max(NODE_W, (src.name.length > 14 ? 14 : src.name.length) * 7 + 24);
        const tnw = Math.max(NODE_W, (tgt.name.length > 14 ? 14 : tgt.name.length) * 7 + 24);
        const x1 = src.x! + ox + ux * (snw / 2 + 4);
        const y1 = src.y! + oy + uy * (NODE_H / 2 + 4);
        const x2 = tgt.x! + ox - ux * (tnw / 2 + 10);
        const y2 = tgt.y! + oy - uy * (NODE_H / 2 + 10);
        const col = link.direction === "pos" ? colPos : link.direction === "neg" ? colNeg : colNeu;
        const sw = 1 + (Math.abs(link.influence) / maxInf) * 3;

        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.strokeStyle = col;
        ctx.lineWidth = sw;
        ctx.stroke();

        // Arrowhead
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const al = 8, aa = Math.PI / 6;
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - al * Math.cos(ang - aa), y2 - al * Math.sin(ang - aa));
        ctx.lineTo(x2 - al * Math.cos(ang + aa), y2 - al * Math.sin(ang + aa));
        ctx.closePath();
        ctx.fillStyle = col;
        ctx.fill();
      }

      // Draw nodes
      for (const node of layoutNodes) {
        if (node.x == null || node.y == null) continue;
        const lbl = node.name.length > 14 ? node.name.slice(0, 12) + "…" : node.name;
        const nw = Math.max(NODE_W, lbl.length * 7 + 24);
        const x = node.x + ox - nw / 2, y = node.y + oy - NODE_H / 2;
        // Uniform node colour — the master graph never separates by parameter kind.
        void colAmber; void colBlue;
        const c = { fill: isLight ? "rgba(51,65,85,0.08)" : "rgba(241,245,249,0.10)", stroke: isLight ? "rgba(51,65,85,0.9)" : "rgba(241,245,249,0.75)" };
        const r = 6;

        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + nw - r, y);
        ctx.arcTo(x + nw, y, x + nw, y + r, r);
        ctx.lineTo(x + nw, y + NODE_H - r);
        ctx.arcTo(x + nw, y + NODE_H, x + nw - r, y + NODE_H, r);
        ctx.lineTo(x + r, y + NODE_H);
        ctx.arcTo(x, y + NODE_H, x, y + NODE_H - r, r);
        ctx.lineTo(x, y + r);
        ctx.arcTo(x, y, x + r, y, r);
        ctx.closePath();
        ctx.fillStyle = c.fill;
        ctx.fill();
        ctx.strokeStyle = c.stroke;
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = nodeText;
        ctx.font = "bold 10px ui-sans-serif, system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(lbl, x + nw / 2, y + NODE_H / 2);
      }

      // Build PDF — A1 width, height proportional to graph
      const margin = 15, headerH = 28, pdfW = 841;
      const imgW = pdfW - 2 * margin;
      const imgH = imgW * (ch / cw);
      const pdfH = imgH + headerH + 2 * margin;
      const pdf = new jsPDF({ unit: "mm", format: [pdfW, pdfH] });

      // Page background for dark theme
      if (!isLight) {
        pdf.setFillColor(13, 15, 26);
        pdf.rect(0, 0, pdfW, pdfH, "F");
      }

      const docTitle = title || "Influence Graph";
      pdf.setFontSize(20);
      pdf.setTextColor(titleRgb[0], titleRgb[1], titleRgb[2]);
      pdf.text(docTitle, margin, margin + 12);
      pdf.setFontSize(9);
      pdf.setTextColor(subRgb[0], subRgb[1], subRgb[2]);
      pdf.text(
        `Generated ${new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })} · Causal Dynamics Influence Graph`,
        margin, margin + 20
      );

      pdf.addImage(canvas.toDataURL("image/png"), "PNG", margin, headerH + margin, imgW, imgH);

      const safeName = docTitle.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
      pdf.save(`${safeName || "influence-graph"}.pdf`);
    } finally {
      setDownloading(false);
    }
  }

  function downloadHTML() {
    const containerEl = canvasRef.current;
    if (!containerEl || layoutNodes.length === 0) return;

    const cs = getComputedStyle(document.documentElement);
    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    const cssVars = ["--c-amber-rgb","--c-blue-rgb","--c-pos-rgb","--c-neg-rgb","--fg-rgb","--bg-overlay","--border-default"]
      .map(v => `${v}: ${cs.getPropertyValue(v).trim() || (v === "--bg-overlay" ? (isLight ? "#fff" : "#1a1d2e") : "")};`)
      .join("\n      ");

    // Clone the whole container — preserves current SVG transform + any open labels
    const clone = containerEl.cloneNode(true) as HTMLDivElement;
    clone.id = "graph-container";
    clone.style.cssText = "position:relative;flex:1;min-height:0;border-radius:8px;overflow:hidden;border:1px solid rgba(var(--fg-rgb),0.07);background:rgba(var(--fg-rgb),0.01)";
    const cloneSvg = clone.querySelector("svg");
    if (cloneSvg) { cloneSvg.setAttribute("xmlns", "http://www.w3.org/2000/svg"); cloneSvg.style.cursor = "grab"; }

    const graphHTML = clone.outerHTML;

    // Node + link data so JS can build new labels on click
    const nodeData = layoutNodes.map(n => ({ id: n.id, name: n.name, kind: n.kind }));
    const linkData = glinks.map(l => ({
      source: l.source as string, target: l.target as string,
      correlation: l.correlation, influence: l.influence,
    }));
    const safe = (v: unknown) => JSON.stringify(v).replace(/<\/script>/gi, "<\\/script>");

    const bgColor  = isLight ? "#ffffff" : "#0d0f1a";
    const textCol  = isLight ? "rgba(15,23,42,0.9)" : "rgba(241,245,249,0.9)";
    const subCol   = isLight ? "rgba(100,116,139,0.7)" : "rgba(148,163,184,0.4)";
    const docTitle = title || "Influence Graph";
    const safeName = docTitle.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
    const dateStr  = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

    const js = `(function(){
  var NODES=JSON.parse(document.getElementById('__nodes').textContent);
  var LINKS=JSON.parse(document.getElementById('__links').textContent);
  var nodeById=new Map(NODES.map(function(n){return[n.id,n];}));
  var container=document.getElementById('graph-container');
  var svgEl=container.querySelector('svg');
  var innerG=svgEl.querySelector('g');
  var pinned=new Map();

  // ── Restore zoom state from cloned transform ─────────────────────────────
  var tx=0,ty=0,sc=1;
  var tf=innerG.getAttribute('transform')||'';
  var tm=tf.match(/translate\\(([^, )]+)[, ]([^)]+)\\)/);
  var sm=tf.match(/scale\\(([^)]+)\\)/);
  if(tm){tx=+tm[1];ty=+tm[2];}if(sm)sc=+sm[1];
  function applyTfm(){innerG.setAttribute('transform','translate('+tx+','+ty+') scale('+sc+')');}

  // ── Wheel zoom (ctrl/cmd+scroll or pinch) ────────────────────────────────
  svgEl.addEventListener('wheel',function(e){
    if(!e.ctrlKey&&!e.metaKey)return;
    e.preventDefault();
    var f=e.deltaY<0?1.12:1/1.12,r=svgEl.getBoundingClientRect();
    var mx=e.clientX-r.left,my=e.clientY-r.top;
    tx=mx-(mx-tx)*f;ty=my-(my-ty)*f;sc=Math.max(0.08,Math.min(5,sc*f));applyTfm();
  },{passive:false});

  // ── Pointer pan ──────────────────────────────────────────────────────────
  svgEl.addEventListener('pointerdown',function(e){
    if(e.target.closest('[data-node-id]'))return;
    e.preventDefault();svgEl.setPointerCapture(e.pointerId);svgEl.style.cursor='grabbing';
    var sx=e.clientX,sy=e.clientY,stx=tx,sty=ty;
    function mv(me){tx=stx+me.clientX-sx;ty=sty+me.clientY-sy;applyTfm();}
    function up(){svgEl.removeEventListener('pointermove',mv);svgEl.removeEventListener('pointerup',up);svgEl.style.cursor='grab';}
    svgEl.addEventListener('pointermove',mv);svgEl.addEventListener('pointerup',up);
  });

  // ── Zoom buttons ─────────────────────────────────────────────────────────
  container.querySelectorAll('[data-zoom]').forEach(function(btn){
    btn.addEventListener('click',function(){
      var z=btn.getAttribute('data-zoom'),r=svgEl.getBoundingClientRect(),cx=r.width/2,cy=r.height/2,f;
      if(z==='+'){f=1.35;tx=cx-(cx-tx)*f;ty=cy-(cy-ty)*f;sc=Math.min(5,sc*f);}
      else if(z==='−'){f=1/1.35;tx=cx-(cx-tx)*f;ty=cy-(cy-ty)*f;sc=Math.max(0.08,sc*f);}
      else{var bb=innerG.getBBox(),w=r.width,h=r.height,pad=60;if(!bb.width)return;
        var s=Math.min((w-pad)/bb.width,(h-pad)/bb.height,1)*0.9;
        tx=(w-bb.width*s)/2-bb.x*s;ty=(h-bb.height*s)/2-bb.y*s;sc=s;}
      applyTfm();
    });
  });

  // ── Label drag + resize ──────────────────────────────────────────────────
  function attachLabel(div,nodeId){
    div.style.cursor='grab';div.style.userSelect='none';
    div.addEventListener('mousemove',function(e){
      var r=div.getBoundingClientRect(),E=8,l=e.clientX<r.left+E,rr=e.clientX>r.right-E,t=e.clientY<r.top+E,b=e.clientY>r.bottom-E;
      if(l&&t)div.style.cursor='nw-resize';else if(rr&&t)div.style.cursor='ne-resize';
      else if(l&&b)div.style.cursor='sw-resize';else if(rr&&b)div.style.cursor='se-resize';
      else if(l||rr)div.style.cursor='ew-resize';else if(t||b)div.style.cursor='ns-resize';
      else div.style.cursor='grab';
    });
    div.addEventListener('mouseleave',function(){div.style.cursor='grab';});
    div.addEventListener('pointerdown',function(e){
      if(e.target.closest('button'))return;
      var r=div.getBoundingClientRect(),E=8;
      var nL=e.clientX<r.left+E,nR=e.clientX>r.right-E,nT=e.clientY<r.top+E,nB=e.clientY>r.bottom-E;
      var isRes=nL||nR||nT||nB;
      e.preventDefault();e.stopPropagation();div.setPointerCapture(e.pointerId);
      var sx=e.clientX,sy=e.clientY,sw=r.width,sh=r.height,spx=div.offsetLeft,spy=div.offsetTop;
      function mv(me){
        var dx=me.clientX-sx,dy=me.clientY-sy,x=spx,y=spy,w=sw,h=sh;
        if(!isRes){div.style.left=(spx+dx)+'px';div.style.top=(spy+dy)+'px';}
        else{if(nR)w=Math.max(160,sw+dx);if(nL){w=Math.max(160,sw-dx);x=spx+sw-w;}
          if(nB)h=Math.max(60,sh+dy);if(nT){h=Math.max(60,sh-dy);y=spy+sh-h;}
          div.style.left=x+'px';div.style.top=y+'px';div.style.width=w+'px';div.style.height=h+'px';}
      }
      function up(){div.removeEventListener('pointermove',mv);div.removeEventListener('pointerup',up);}
      div.addEventListener('pointermove',mv);div.addEventListener('pointerup',up);
    });
    div.querySelector('button').addEventListener('click',function(e){
      e.stopPropagation();div.remove();pinned.delete(nodeId);
      var ng=container.querySelector('[data-node-id="'+nodeId+'"] rect');
      if(ng){ng.style.strokeWidth='2';ng.style.filter='';}
    });
    pinned.set(nodeId,div);
  }

  // ── Re-attach handlers to labels that came from the clone ────────────────
  container.querySelectorAll('[data-label-for]').forEach(function(div){
    attachLabel(div,div.getAttribute('data-label-for'));
  });

  // ── Create a new label ───────────────────────────────────────────────────
  function v(name){return getComputedStyle(document.documentElement).getPropertyValue(name).trim();}
  function makeLabel(nodeId,x,y){
    var node=nodeById.get(nodeId);if(!node)return;
    var fgRgb=v('--fg-rgb'),posRgb=v('--c-pos-rgb'),negRgb=v('--c-neg-rgb');
    var border='rgba('+fgRgb+',0.55)';
    var rels=LINKS.filter(function(l){return l.source===nodeId||l.target===nodeId;})
      .map(function(l){
        var isOutgoing=l.source===nodeId;
        var oid=isOutgoing?l.target:l.source,other=nodeById.get(oid);if(!other)return '';
        var oRgb=fgRgb;
        var inf=l.influence,col=inf>0?'rgba('+posRgb+',1)':inf<0?'rgba('+negRgb+',1)':'rgba(160,160,180,0.7)';
        var val=inf!==0?(inf>0?'+':'−')+Math.abs(inf).toFixed(1)+'%':'—';
        var corr=l.correlation>0?Math.round(l.correlation*100)+'%':'—';
        var dirLabel=isOutgoing?'influences':'influenced by';
        var dirBg=isOutgoing?'rgba('+posRgb+',0.10)':'rgba('+fgRgb+',0.06)';
        var dirCol=isOutgoing?'rgba('+posRgb+',0.75)':'rgba('+fgRgb+',0.45)';
        return '<div style="display:flex;flex-direction:column;gap:3px;padding:4px 0">'
          +'<div style="display:flex;align-items:center;gap:6px">'
          +'<span style="width:7px;height:7px;border-radius:50%;flex-shrink:0;background:'+col+'"></span>'
          +'<span style="font-size:10px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:rgba('+oRgb+',0.85)">'+other.name+'</span>'
          +'<div style="margin-left:auto;display:flex;flex-direction:column;align-items:flex-end;gap:1px;flex-shrink:0">'
          +'<span style="font-size:10px;font-family:monospace;font-weight:700;color:'+col+'">'+val+'</span>'
          +'<span style="font-size:8px;font-family:monospace;color:rgba('+fgRgb+',0.3)">r='+corr+'</span>'
          +'</div></div>'
          +'<span style="font-size:7px;font-weight:700;text-transform:uppercase;letter-spacing:0.07em;padding:1px 5px;border-radius:3px;align-self:flex-start;background:'+dirBg+';color:'+dirCol+'">'+dirLabel+'</span>'
          +'</div>';
      }).join('');
    var relBlock=rels?'<div style="display:flex;flex-direction:column;padding:8px 12px;gap:6px">'+rels+'</div>'
      :'<div style="padding:4px 12px 10px;font-size:9px;color:rgba('+fgRgb+',0.35)">No connections</div>';
    var div=document.createElement('div');
    div.setAttribute('data-label-for',nodeId);
    div.style.cssText='position:absolute;z-index:30;border-radius:12px;box-shadow:0 8px 32px rgba(0,0,0,0.4);left:'+x+'px;top:'+y+'px;min-width:160px;min-height:60px;overflow:auto;background:var(--bg-overlay);border:1.5px solid '+border;
    div.innerHTML='<div style="display:flex;align-items:center;gap:8px;padding:10px 12px 8px;border-bottom:1px solid rgba('+fgRgb+',0.07)">'
      +'<span style="font-size:11px;font-weight:700;color:rgba('+fgRgb+',0.92)">'+node.name+'</span>'
      +'<button style="margin-left:auto;flex-shrink:0;width:20px;height:20px;display:flex;align-items:center;justify-content:center;border-radius:4px;font-size:13px;font-weight:700;background:transparent;border:none;cursor:pointer;color:rgba('+fgRgb+',0.4)">\xd7</button>'
      +'</div>'+relBlock;
    container.appendChild(div);
    attachLabel(div,nodeId);
  }

  // ── Node click → toggle label ─────────────────────────────────────────────
  container.querySelectorAll('[data-node-id]').forEach(function(el){
    var nodeId=el.getAttribute('data-node-id');
    el.style.cursor='pointer';
    el.addEventListener('click',function(e){
      e.stopPropagation();
      if(pinned.has(nodeId)){
        pinned.get(nodeId).remove();pinned.delete(nodeId);
        var rct=el.querySelector('rect');if(rct){rct.style.strokeWidth='2';rct.style.filter='';}
      }else{
        var cr=container.getBoundingClientRect();
        makeLabel(nodeId,e.clientX-cr.left+14,e.clientY-cr.top+14);
        var rct=el.querySelector('rect');if(rct){rct.style.strokeWidth='2.5';rct.style.filter='brightness(1.15)';}
      }
    });
  });

  // Highlight nodes whose labels came from the clone
  container.querySelectorAll('[data-label-for]').forEach(function(div){
    var rct=container.querySelector('[data-node-id="'+div.getAttribute('data-label-for')+'"] rect');
    if(rct){rct.style.strokeWidth='2.5';rct.style.filter='brightness(1.15)';}
  });

  // Info panel toggle
  var infoPanel=document.querySelector('.info');
  document.getElementById('info-toggle').addEventListener('click',function(){
    var open=infoPanel.style.display==='block';
    infoPanel.style.display=open?'none':'block';
    this.style.background=open?'':'rgba(128,128,128,0.2)';
  });
})();`;

    const html = `<!DOCTYPE html>
<html lang="en" data-theme="${isLight ? "light" : "dark"}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Scillion — ${docTitle}</title>
  <meta name="description" content="Influence graph created with Scillion. Build and simulate your own models at scillion.com">
  <style>
    :root { ${cssVars} }
    *,*::before,*::after{margin:0;padding:0;box-sizing:border-box}
    html,body{width:100%;height:100%;background:${bgColor};font-family:ui-sans-serif,system-ui,-apple-system,sans-serif}
    .page{display:flex;flex-direction:column;height:100vh;padding:20px 24px 12px}
    .hdr{margin-bottom:12px;flex-shrink:0;display:flex;align-items:baseline;justify-content:space-between;gap:16px}
    .hdr-left{display:flex;flex-direction:column;gap:3px}
    .ttl{font-size:15px;font-weight:700;color:${textCol}}
    .sub{font-size:10px;color:${subCol}}
    .brand{font-size:10px;font-weight:500;color:${subCol};white-space:nowrap;flex-shrink:0;text-decoration:none;opacity:0.7}
    .brand:hover{opacity:1}
    .info-btn{background:rgba(128,128,128,0.08);border:1px solid rgba(128,128,128,0.15);border-radius:50%;width:22px;height:22px;display:flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0;color:${subCol};font-size:11px;font-weight:700;line-height:1;transition:background 0.15s}
    .info-btn:hover{background:rgba(128,128,128,0.18)}
    .footer{flex-shrink:0;padding-top:8px;text-align:center;font-size:9px;color:${subCol};opacity:0.6;letter-spacing:0.04em}
    .info{display:none;flex-shrink:0;margin-top:10px;border-radius:10px;padding:12px 16px;background:rgba(128,128,128,0.04);border:1px solid rgba(128,128,128,0.1)}
    .info-title{font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:${subCol};margin-bottom:8px}
    .info-grid{display:grid;grid-template-columns:auto 1fr;column-gap:12px;row-gap:5px}
    .info-label{font-size:10px;font-weight:600;white-space:nowrap;color:${textCol};opacity:0.6}
    .info-desc{font-size:10px;color:${subCol}}
  </style>
</head>
<body>
  <div class="page">
    <div class="hdr">
      <div class="hdr-left">
        <div class="ttl">${docTitle}</div>
        <div class="sub">Generated ${dateStr} · Influence Graph</div>
      </div>
      <div style="display:flex;align-items:center;gap:8px">
        <button class="info-btn" id="info-toggle" title="How to read this graph">i</button>
        <a class="brand" href="https://scillion.com" target="_blank" rel="noopener">scillion.com</a>
      </div>
    </div>
    ${graphHTML}
    <div class="info">
      <div class="info-title">How to read this graph</div>
      <div class="info-grid">
        <span class="info-label">Nodes</span><span class="info-desc">Each node is a model parameter with its trajectory embedded. Click a node to inspect its direct relationships.</span>
        <span class="info-label">Arrow direction</span><span class="info-desc">A → B means A appears directly in B's operation. Follow arrows to trace how value propagates through the model.</span>
        <span class="info-label">Arrow colour</span><span class="info-desc">Green = positive influence (A grows → B grows). Red = negative (A grows → B falls). Determined from the OLS slope across the full simulation run.</span>
        <span class="info-label">Arrow thickness</span><span class="info-desc">Proportional to |Pearson r|. Thick = strong linear co-variation. Thin = weak or indirect relationship.</span>
        <span class="info-label">% in labels</span><span class="info-desc">Share of total incoming influence on the target from this source — normalised across all inputs. Tells you which driver matters most.</span>
        <span class="info-label">r in labels</span><span class="info-desc">Pearson correlation (0–100%). High r with low % means co-movement through a shared upstream cause, not a direct link.</span>
        <span class="info-label">0% influence</span><span class="info-desc">Structurally connected but gradient was zero — common when a threshold or conditional branch was never triggered during this run.</span>
        <span class="info-label">Interact</span><span class="info-desc">Click any node to pin a detail card. Drag to reposition, resize from any edge. Ctrl+scroll or pinch to zoom. ⊙ resets the view.</span>
      </div>
    </div>
    <div class="footer">scillion.com</div>
  </div>
  <script type="application/json" id="__nodes">${safe(nodeData)}</script>
  <script type="application/json" id="__links">${safe(linkData)}</script>
  <script>${js}</script>
</body>
</html>`;

    const blob = new Blob([html], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeName || "influence-graph"}.html`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const h = useMemo(() => flattenHistory(rawHistory), [rawHistory]);

  /* nodes */
  const gnodes = useMemo<GNode[]>(() => [
    ...stateful_parameters.map(stateful_parameter => ({ id: `s-${stateful_parameter.id}`, name: stateful_parameter.name, kind: "stateful" as NodeKind })),
    ...parameters.map(p => ({
      id: `p-${p.id}`,
      name: p.name,
      kind: (p.operation === null ? "stateless" : "derived") as NodeKind,
    })),
  ], [stateful_parameters, parameters]);

  /* links */
  const glinks = useMemo<RawLink[]>(() => {
    const known = new Set([...stateful_parameters.map(s => s.name), ...parameters.map(p => p.name)]);
    const nameToId = new Map<string, string>([
      ...stateful_parameters.map(s => [s.name, `s-${s.id}`] as [string, string]),
      ...parameters.map(p => [p.name, `p-${p.id}`] as [string, string]),
    ]);
    const linkMap = new Map<string, RawLink>();

    function addEdge(inp: string, tgt: string) {
      if (inp === tgt) return;
      const srcId = nameToId.get(inp);
      const tgtId = nameToId.get(tgt);
      if (!srcId || !tgtId) return;
      const key = `${srcId}→${tgtId}`;
      if (linkMap.has(key)) return;
      const corr = (h[inp] && h[tgt]) ? pearsonCorr(h[inp], h[tgt]) : 0;
      const rawGrad = gradientMatrix?.[tgt]?.[inp] ?? null;
      const influence = (rawGrad !== null && finite(rawGrad)) ? rawGrad : (h[inp] && h[tgt] ? olsSlope(h[inp], h[tgt]) : 0);
      const direction: RawLink["direction"] = influence > 0 ? "pos" : influence < 0 ? "neg" : "neutral";
      linkMap.set(key, { source: srcId, target: tgtId, direction, correlation: Math.abs(corr), influence });
    }

    // Edges from all parameter formulas
    for (const param of [...parameters, ...stateful_parameters]) {
      if (!param.operation) continue;
      const inputs = extractVarNames(param.operation, known);
      for (const inp of inputs) addEdge(inp, param.name);
    }

    const links = [...linkMap.values()];
    // Normalize influence per target → percentage of total absolute influence
    const targetTotals = new Map<string, number>();
    for (const l of links) targetTotals.set(l.target as string, (targetTotals.get(l.target as string) ?? 0) + Math.abs(l.influence));
    return links.map(l => {
      const total = targetTotals.get(l.target as string) ?? 0;
      return { ...l, influence: total > 0 ? (l.influence / total) * 100 : 0 };
    });
  }, [stateful_parameters, parameters, h, gradientMatrix]);

  /* ── Structural layout — the model drawn as the thing it actually is ──────────────────────
   *
   * A model is a computation graph: constants feed derived quantities, which feed accumulators.
   * Laying it out by CAUSAL DEPTH makes that structure literal — one column per level, flow
   * strictly left to right — so the geometry answers questions on sight: how far downstream a
   * quantity sits, what shares its level (computed from the same generation of inputs), and
   * which arrows run backwards. In a force layout none of that is true: position is an artifact
   * of a physics simulation, so a reader cannot infer anything from where a node landed.
   *
   * Depth is the longest path from an input. Edges that close a cycle are found first (depth-first
   * search back edges) and left out of the depth computation, so a feedback loop cannot push its
   * own level to infinity — and those same edges become the only right-to-left curves on the
   * canvas, which is exactly what a feedback loop is. Within a level, nodes are ordered by the
   * average height of their neighbours (barycentre sweeps, the standard crossing-reduction), and
   * tall levels wrap into sub-columns so the canvas keeps a readable proportion.
   */
  const structure = useMemo(() => {
    const vertical = flowAxis === "vertical";
    const LAYER_GAP = vertical ? 190 : 300;   // between levels, along the flow
    const ROW_GAP = vertical ? 150 : 96;      // between siblings, across the flow
    const WRAP_GAP = vertical ? 96 : 136;     // between wrapped sub-lines of a crowded level
    const MAX_PER_LINE = 12;
    const STAIR = depthView ? 26 : 0; // receding planes: each level steps slightly across the flow
    const allIds = gnodes.map(n => n.id);
    const outgoingAll = new Map<string, string[]>(allIds.map(id => [id, [] as string[]]));
    const incomingAll = new Map<string, string[]>(allIds.map(id => [id, [] as string[]]));
    for (const link of glinks) {
      const source = link.source as string, target = link.target as string;
      if (!outgoingAll.has(source) || !incomingAll.has(target)) continue;
      outgoingAll.get(source)!.push(target);
      incomingAll.get(target)!.push(source);
    }

    // Satellites: settings that nothing feeds and that feed exactly one formula. They carry no
    // behaviour — a constant does not move — so putting them in the input column only buys a long
    // edge across the canvas. Lifted out of the levels entirely and parked beside their consumer,
    // which is where a reader looks for them anyway.
    const satelliteOf = new Map<string, string>();
    for (const id of allIds) {
      if (incomingAll.get(id)!.length === 0 && outgoingAll.get(id)!.length === 1) {
        satelliteOf.set(id, outgoingAll.get(id)![0]);
      }
    }
    const ids = allIds.filter(id => !satelliteOf.has(id));
    const outgoing = new Map<string, string[]>(ids.map(id => [id, (outgoingAll.get(id) ?? []).filter(t => !satelliteOf.has(t))]));
    const incoming = new Map<string, string[]>(ids.map(id => [id, (incomingAll.get(id) ?? []).filter(s => !satelliteOf.has(s))]));

    // Strongly connected components — the model's actual cyclic subsystems. Condensing them turns
    // the graph into a true DAG, with no back-edge removal anywhere: a cycle lives INSIDE a
    // component, never between them. Every multi-node component is then drawn as a closed ring,
    // because that is precisely what it is — a part of the system that circulates instead of
    // flowing. Feedback stops being an exception drawn as a long return arc and becomes geometry.
    // Tarjan's algorithm, iterative: recursion would overflow the stack on a large model.
    const componentOf = new Map<string, number>();
    const components: string[][] = [];
    {
      const index = new Map<string, number>(), lowLink = new Map<string, number>();
      const onStack = new Set<string>(), pending: string[] = [];
      let counter = 0;
      for (const root of ids) {
        if (index.has(root)) continue;
        const work: Array<{ id: string; next: number }> = [{ id: root, next: 0 }];
        while (work.length) {
          const frame = work[work.length - 1];
          if (frame.next === 0) {
            index.set(frame.id, counter); lowLink.set(frame.id, counter); counter++;
            pending.push(frame.id); onStack.add(frame.id);
          }
          const children = outgoing.get(frame.id)!;
          let descended = false;
          while (frame.next < children.length) {
            const child = children[frame.next++];
            if (!index.has(child)) { work.push({ id: child, next: 0 }); descended = true; break; }
            if (onStack.has(child)) lowLink.set(frame.id, Math.min(lowLink.get(frame.id)!, index.get(child)!));
          }
          if (descended) continue;
          if (lowLink.get(frame.id) === index.get(frame.id)) {
            const component: string[] = [];
            for (;;) {
              const member = pending.pop()!;
              onStack.delete(member);
              component.push(member);
              if (member === frame.id) break;
            }
            for (const member of component) componentOf.set(member, components.length);
            components.push(component);
          }
          work.pop();
          if (work.length) {
            const parent = work[work.length - 1];
            lowLink.set(parent.id, Math.min(lowLink.get(parent.id)!, lowLink.get(frame.id)!));
          }
        }
      }
    }
    const componentSize = (id: string) => components[componentOf.get(id) ?? -1]?.length ?? 1;
    const inSameCycle = (source: string, target: string) =>
      componentOf.get(source) != null && componentOf.get(source) === componentOf.get(target)
      && componentSize(source) > 1;

    // The condensation: one node per component, and it is acyclic by construction.
    const componentOutgoing = components.map(() => new Set<number>());
    const componentIncoming = components.map(() => new Set<number>());
    for (const id of ids) {
      const from = componentOf.get(id)!;
      for (const child of outgoing.get(id) ?? []) {
        const to = componentOf.get(child);
        if (to == null || to === from) continue;
        componentOutgoing[from].add(to);
        componentIncoming[to].add(from);
      }
    }

    // Longest-path depth over the condensation — no cycles to guard against.
    const componentDepth = components.map(() => 0);
    const parentsLeft = components.map((_, component) => componentIncoming[component].size);
    const queue = components.map((_, component) => component).filter(component => parentsLeft[component] === 0);
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const current = queue[cursor];
      for (const child of componentOutgoing[current]) {
        componentDepth[child] = Math.max(componentDepth[child], componentDepth[current] + 1);
        if (--parentsLeft[child] === 0) queue.push(child);
      }
    }
    const depthOf = new Map<string, number>(ids.map(id => [id, componentDepth[componentOf.get(id)!] ?? 0]));
    const isBackEdge = (source: string, target: string) =>
      !inSameCycle(source, target) && (depthOf.get(target) ?? 0) <= (depthOf.get(source) ?? 0);

    const levels: number[][] = [];
    components.forEach((_, component) => { (levels[componentDepth[component]] ??= []).push(component); });

    // Barycentre sweeps over the condensation — order each level by where its neighbours sit.
    const seatOf = new Map<number, number>();
    const reindex = () => { for (const level of levels) level?.forEach((component, seat) => seatOf.set(component, seat)); };
    reindex();
    for (let sweep = 0; sweep < 8; sweep++) {
      const downstream = sweep % 2 === 0;
      const order = levels.map((_, index) => (downstream ? index : levels.length - 1 - index));
      for (const levelIndex of order) {
        const level = levels[levelIndex];
        if (!level || level.length < 2) continue;
        const neighbours = downstream ? componentIncoming : componentOutgoing;
        const barycentre = new Map<number, number>();
        for (const component of level) {
          const seats = [...neighbours[component]].map(other => seatOf.get(other)).filter((seat): seat is number => seat != null);
          barycentre.set(component, seats.length
            ? seats.reduce((sum, seat) => sum + seat, 0) / seats.length
            : seatOf.get(component) ?? 0);
        }
        level.sort((a, b) => barycentre.get(a)! - barycentre.get(b)!);
        reindex();
      }
    }

    // Going around a ring should follow the loop's own direction, so members are ordered by
    // walking the cycle from wherever the rest of the model enters it.
    const ringOrder = (members: string[]): string[] => {
      const inside = new Set(members);
      const entry = members.reduce((best, id) => {
        const external = (incoming.get(id) ?? []).filter(source => !inside.has(source)).length;
        const bestExternal = (incoming.get(best) ?? []).filter(source => !inside.has(source)).length;
        return external > bestExternal ? id : best;
      }, members[0]);
      const ordered: string[] = [], seen = new Set<string>();
      let current: string | undefined = entry;
      while (current && !seen.has(current)) {
        ordered.push(current); seen.add(current);
        current = (outgoing.get(current) ?? []).find(next => inside.has(next) && !seen.has(next));
      }
      for (const member of members) if (!seen.has(member)) ordered.push(member);
      return ordered;
    };
    const RING_SPACING = 104;
    const ringRadius = (size: number) => Math.max(120, (size * RING_SPACING) / (2 * Math.PI));

    // Positions. One line per level along the flow axis; a crowded level wraps into parallel
    // sub-lines so the canvas keeps a readable proportion. `along` runs with the flow, `across`
    // runs perpendicular to it — the vertical and horizontal arrangements are the same geometry
    // with the two swapped, so nothing below has to be written twice.
    const placed = new Map<string, { x: number; y: number }>();
    const bands: Array<{ level: number; x0: number; x1: number; y0: number; y1: number; count: number }> = [];
    const rings: Array<{ id: number; cx: number; cy: number; radius: number; size: number }> = [];
    const toPoint = (along: number, across: number) => (vertical ? { x: across, y: along } : { x: along, y: across });
    let cursorAlong = 0;
    levels.forEach((level, levelIndex) => {
      if (!level?.length) return;
      const stair = levelIndex * STAIR;
      // Each component claims room across the level: a lone node one seat, a cycle its diameter.
      const footprint = level.map(component =>
        components[component].length > 1 ? 2 * ringRadius(components[component].length) + ROW_GAP : ROW_GAP);
      const spread = footprint.reduce((sum, size) => sum + size, 0);
      let thickness = 0, acrossCursor = -spread / 2;
      let lowest = Infinity, highest = -Infinity;

      level.forEach((component, seat) => {
        const members = components[component];
        const centreAcross = acrossCursor + footprint[seat] / 2 + stair;
        acrossCursor += footprint[seat];
        if (members.length === 1) {
          placed.set(members[0], toPoint(cursorAlong, centreAcross));
          lowest = Math.min(lowest, centreAcross); highest = Math.max(highest, centreAcross);
          return;
        }
        // A cycle: its members sit on a closed ring, walked in the loop's own direction.
        const radius = ringRadius(members.length);
        const ordered = ringOrder(members);
        ordered.forEach((id, position) => {
          const angle = (position / ordered.length) * 2 * Math.PI - Math.PI / 2;
          const along = cursorAlong + radius + Math.sin(angle) * radius;
          const across = centreAcross + Math.cos(angle) * radius;
          placed.set(id, toPoint(along, across));
          lowest = Math.min(lowest, across); highest = Math.max(highest, across);
        });
        const centre = toPoint(cursorAlong + radius, centreAcross);
        rings.push({ id: component, cx: centre.x, cy: centre.y, radius, size: members.length });
        thickness = Math.max(thickness, 2 * radius);
      });

      const start = toPoint(cursorAlong, lowest), end = toPoint(cursorAlong + thickness, highest);
      bands.push({
        level: levelIndex,
        x0: Math.min(start.x, end.x), x1: Math.max(start.x, end.x),
        y0: Math.min(start.y, end.y), y1: Math.max(start.y, end.y),
        count: level.reduce((sum, component) => sum + components[component].length, 0),
      });
      cursorAlong += thickness + LAYER_GAP;
    });

    // Satellites park just upstream of their consumer, stacked so several settings on one formula
    // stay tidy.
    const satellitesByHost = new Map<string, string[]>();
    for (const [id, host] of satelliteOf) (satellitesByHost.get(host) ?? satellitesByHost.set(host, []).get(host)!).push(id);
    for (const [host, attached] of satellitesByHost) {
      const anchor = placed.get(host);
      if (!anchor) continue;
      attached.forEach((id, index) => {
        const offset = (index - (attached.length - 1) / 2) * (vertical ? 118 : 26);
        placed.set(id, vertical
          ? { x: anchor.x + offset, y: anchor.y - 78 }
          : { x: anchor.x - 128, y: anchor.y + offset });
      });
    }

    const nodes: GNode[] = gnodes.map(node => ({
      ...node,
      satellite: satelliteOf.has(node.id),
      ...(placed.get(node.id) ?? { x: 0, y: 0 }),
    }));
    return {
      nodes, depthOf, bands, rings, isBackEdge, inSameCycle, vertical,
      satelliteCount: satelliteOf.size,
      cycleNodeCount: components.reduce((sum, members) => sum + (members.length > 1 ? members.length : 0), 0),
    };
  }, [gnodes, glinks, depthView, flowAxis]);

  /* Organic (force) layout — kept for dense clusters, run synchronously to convergence. */
  const organicNodes = useMemo<GNode[]>(() => {
    if (gnodes.length === 0) return [];
    const ns: GNode[] = gnodes.map(n => ({ ...n, x: undefined, y: undefined }));
    const ls = glinks.map(l => ({ source: l.source, target: l.target }));
    forceSimulation<GNode>(ns)
      .force("link", forceLink<GNode, typeof ls[0]>(ls).id(d => d.id).distance(200).strength(0.35))
      .force("charge", forceManyBody<GNode>().strength(-800))
      .force("center", forceCenter(0, 0))
      .force("collision", forceCollide<GNode>(NODE_PAD))
      .stop()
      .tick(400);
    return ns;
  }, [gnodes, glinks]);

  const layoutNodes = layoutMode === "structure" ? structure.nodes : organicNodes;

  /* d3-zoom — re-attach when layout changes */
  useEffect(() => {
    const svgEl = svgRef.current;
    const gEl = gRef.current;
    if (!svgEl || !gEl) return;

    const svg = select<SVGSVGElement, unknown>(svgEl);
    const g = select<SVGGElement, unknown>(gEl);

    const zoom = d3zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.08, 5])
      .on("zoom", ev => g.attr("transform", ev.transform.toString()));

    zb.current = zoom;
    svg.call(zoom).on("dblclick.zoom", null);

    requestAnimationFrame(() => {
      const bbox = gEl.getBBox();
      const w = svgEl.clientWidth || svgEl.getBoundingClientRect().width;
      const hh = svgEl.clientHeight || svgEl.getBoundingClientRect().height;
      if (bbox.width === 0 || bbox.height === 0 || w === 0 || hh === 0) return;
      const pad = 60;
      const s = Math.min((w - pad) / bbox.width, (hh - pad) / bbox.height, 1) * 0.9;
      const tx = (w - bbox.width * s) / 2 - bbox.x * s;
      const ty = (hh - bbox.height * s) / 2 - bbox.y * s;
      svg.call(zoom.transform, zoomIdentity.translate(tx, ty).scale(s));
    });

    return () => { svg.on(".zoom", null); };
  }, [layoutNodes]);

  if (stateful_parameters.length === 0 || parameters.length === 0) {
    return (
      <div className="flex items-center justify-center py-10 text-[12px]" style={{ color: "rgba(var(--fg-rgb),0.4)" }}>
        Add stateful and stateless parameters to see the influence graph.
      </div>
    );
  }

  const nodeById = new Map(layoutNodes.map(n => [n.id, n]));
  const maxInfluence = Math.max(...glinks.map(l => Math.abs(l.influence)), 1e-9);

  /* Second-order structure as drawable pairs. The Hessian tensor's contracted view is preferred;
   * until it lands (it is computed in the background) the Jacobian's Gram matrix stands in — the
   * first-order alignment between levers, which is free and answers a nearby question: do these
   * two push the system the same way? Whichever is used is stated in the legend, never implied. */
  const nodeByName = new Map(layoutNodes.map(n => [n.name, n]));
  const interactionPairs = useMemo(() => {
    const hessian = graph?.hessian as {
      status?: string;
      mixed_partials?: { a: string; b: string; value: number; signed_value?: number; through?: string }[];
    } | undefined;
    const gram = graph?.jacobian_gram as { status?: string; top_aligned?: { a: string; b: string; cosine: number }[] } | undefined;
    if (hessian?.status === "computed" && hessian.mixed_partials?.length) {
      return {
        basis: "second-order ∂²" as const,
        pairs: hessian.mixed_partials.map(partial => ({
          a: partial.a, b: partial.b,
          strength: Math.abs(partial.value),
          positive: (partial.signed_value ?? partial.value) > 0,
          detail: partial.through ? `strongest through ${partial.through}` : undefined,
        })),
      };
    }
    if (gram?.status === "computed" && gram.top_aligned?.length) {
      return {
        basis: "alignment JᵀJ" as const,
        pairs: gram.top_aligned.map(pair => ({
          a: pair.a, b: pair.b,
          strength: Math.abs(pair.cosine),
          positive: pair.cosine > 0,
          detail: `cosine ${pair.cosine.toFixed(2)}`,
        })),
      };
    }
    return null;
  }, [graph]);
  const maxInteraction = Math.max(...(interactionPairs?.pairs ?? []).map(p => p.strength), 1e-9);

  /* Edge geometry — a causal channel, not a straight stab across the canvas.
   * In structure mode a forward edge leaves the right face of its source and enters the left face
   * of its target along a horizontal tangent, so every arrow reads as flow down the columns. An
   * edge that runs backwards is a feedback loop: it dives below the row and returns, the only
   * right-to-left travel on the canvas, which makes loops findable at a glance instead of hidden
   * in a tangle. */
  const edgeGeometry = (source: GNode, target: GNode) => {
    const sourceHalf = nodeWidth(source.name) / 2, targetHalf = nodeWidth(target.name) / 2;
    const sourceX = source.x!, sourceY = source.y!, targetX = target.x!, targetY = target.y!;
    if (layoutMode === "structure") {
      // A satellite sits right beside the formula it feeds: a short straight stub, because a curve
      // over that distance would only be decoration.
      if (source.satellite) {
        return { d: `M${sourceX},${sourceY} L${targetX},${targetY}`, feedback: false, stub: true };
      }
      // Inside a cycle the two nodes are neighbours on a ring, so the edge is a short chord that
      // bows with the ring — travel around the loop, not across the canvas.
      if (structure.inSameCycle(source.id, target.id)) {
        const dx = targetX - sourceX, dy = targetY - sourceY;
        const distance = Math.hypot(dx, dy) || 1;
        const bow = Math.min(distance * 0.16, 26);
        return {
          d: `M${sourceX},${sourceY} Q${(sourceX + targetX) / 2 - (dy / distance) * bow},${(sourceY + targetY) / 2 + (dx / distance) * bow} ${targetX},${targetY}`,
          feedback: false,
          ring: true,
        };
      }
      const forward = (structure.depthOf.get(target.id) ?? 0) > (structure.depthOf.get(source.id) ?? 0);
      if (structure.vertical) {
        if (forward) {
          const startY = sourceY + NODE_H / 2, endY = targetY - NODE_H / 2 - 9;
          const reach = Math.max(38, (endY - startY) * 0.45);
          return {
            d: `M${sourceX},${startY} C${sourceX},${startY + reach} ${targetX},${endY - reach} ${targetX},${endY}`,
            feedback: false,
          };
        }
        // Feedback runs against the flow, so it swings out to the side and comes back — the only
        // upstream travel on the canvas.
        const startX = sourceX + sourceHalf, endX = targetX + targetHalf + 9;
        const swing = 70 + Math.min(130, Math.abs(sourceY - targetY) * 0.14);
        return {
          d: `M${startX},${sourceY} C${startX + swing},${sourceY} ${endX + swing},${targetY} ${endX},${targetY}`,
          feedback: true,
        };
      }
      if (forward) {
        const startX = sourceX + sourceHalf, endX = targetX - targetHalf - 9;
        const reach = Math.max(46, (endX - startX) * 0.45);
        return {
          d: `M${startX},${sourceY} C${startX + reach},${sourceY} ${endX - reach},${targetY} ${endX},${targetY}`,
          feedback: false,
        };
      }
      const startY = sourceY + NODE_H / 2, endY = targetY + NODE_H / 2 + 9;
      const dip = 64 + Math.min(130, Math.abs(sourceX - targetX) * 0.14);
      return {
        d: `M${sourceX},${startY} C${sourceX},${startY + dip} ${targetX},${endY + dip} ${targetX},${endY}`,
        feedback: true,
      };
    }
    const dx = targetX - sourceX, dy = targetY - sourceY;
    const distance = Math.hypot(dx, dy) || 1;
    const ux = dx / distance, uy = dy / distance;
    const startX = sourceX + ux * (sourceHalf + 4), startY = sourceY + uy * (NODE_H / 2 + 4);
    const endX = targetX - ux * (targetHalf + 10), endY = targetY - uy * (NODE_H / 2 + 10);
    const bow = Math.min(distance * 0.12, 34);
    return {
      d: `M${startX},${startY} Q${(startX + endX) / 2 - uy * bow},${(startY + endY) / 2 + ux * bow} ${endX},${endY}`,
      feedback: false,
    };
  };

  // Baseline (pre-what-if) series, flattened like the live history.
  const hb = useMemo(() => (rawBaseline ? flattenHistory(rawBaseline) : null), [rawBaseline]);

  // Union of every focused node's direct causal neighbourhood (each + everything one edge away).
  const focusNeighbourhood = useMemo(() => {
    if (focusIds.length === 0) return null;
    const inZone = new Set<string>(focusIds);
    for (const link of glinks) {
      if (focusIds.includes(link.source as string)) inZone.add(link.target as string);
      if (focusIds.includes(link.target as string)) inZone.add(link.source as string);
    }
    return inZone;
  }, [focusIds, glinks]);
  const edgeTouchesFocus = (link: RawLink) =>
    focusIds.length > 0 && (focusIds.includes(link.source as string) || focusIds.includes(link.target as string));
  // Distinct ring colour per focused node, so compared zones stay tellable-apart.
  const FOCUS_RING_COLORS = [
    "rgba(var(--accent-rgb),0.95)",
    "rgba(var(--c-blue-rgb),0.95)",
    "rgba(168,85,247,0.95)",
    "rgba(var(--c-teal-rgb),0.95)",
    "rgba(236,72,153,0.95)",
  ];
  const focusRingColor = (nodeId: string) => {
    const index = focusIds.indexOf(nodeId);
    return index >= 0 ? FOCUS_RING_COLORS[index % FOCUS_RING_COLORS.length] : null;
  };

  // Value shown ON the node: last sample of the active series, else the parameter's stored value
  // (covers the "current values" source, where there is no series).
  const paramByName = useMemo(() => {
    const byName = new Map<string, ParameterRead>();
    for (const p of [...stateful_parameters, ...parameters]) byName.set(p.name, p);
    return byName;
  }, [stateful_parameters, parameters]);
  const scalarValue = (value: unknown): number | null => {
    if (typeof value === "number") return isFinite(value) ? value : null;
    if (Array.isArray(value)) {
      const leaves = value.map(scalarValue).filter((n): n is number => n !== null);
      return leaves.length ? leaves.reduce((sum, n) => sum + n, 0) / leaves.length : null;
    }
    return null;
  };
  const valueOf = (name: string): number | null => {
    const series = h[name];
    if (series?.length) {
      const last = series[series.length - 1];
      if (isFinite(last)) return last;
    }
    return scalarValue(paramByName.get(name)?.value);
  };

  // Canonical per-node behaviour from the backend graph, when provided.
  const backendNode = (name: string): Record<string, unknown> | null =>
    (graph?.nodes?.[name] as Record<string, unknown> | undefined) ?? null;

  /** A node's behaviour over the run: rising, declining, or flat. Backend-canonical when available. */
  const trendOf = (name: string): Trend => {
    const canonical = backendNode(name)?.trend;
    if (canonical === "up" || canonical === "down" || canonical === "flat") return canonical;
    const series = h[name];
    if (!series || series.length < 2) return "flat";
    const first = series[0], last = series[series.length - 1];
    if (!isFinite(first) || !isFinite(last)) return "flat";
    const change = (last - first) / (Math.abs(first) > 1e-12 ? Math.abs(first) : 1);
    return change > 0.02 ? "up" : change < -0.02 ? "down" : "flat";
  };

  // Driver weight: total |influence| a node EXERTS on others. Drivers get a visibly thicker
  // border — the analyst spots what moves the system without reading a single formula.
  const outInfluence = useMemo(() => {
    const totals = new Map<string, number>();
    for (const link of glinks) {
      const src = link.source as string;
      totals.set(src, (totals.get(src) ?? 0) + Math.abs(link.influence));
    }
    return totals;
  }, [glinks]);
  const maxOutInfluence = Math.max(...outInfluence.values(), 1e-9);

  // ── Guided analysis: the panel TELLS the analyst where to look ────────────
  // "Top" according to WHAT is a lens the analyst picks — influence exerted, influence received,
  // connectivity, volatility, or what-if Δ. Changing the lens re-ranks the chips dynamically.
  const inInfluence = useMemo(() => {
    const totals = new Map<string, number>();
    for (const link of glinks) {
      const tgt = link.target as string;
      totals.set(tgt, (totals.get(tgt) ?? 0) + Math.abs(link.influence));
    }
    return totals;
  }, [glinks]);
  const degreeOf = useMemo(() => {
    const counts = new Map<string, number>();
    for (const link of glinks) {
      counts.set(link.source as string, (counts.get(link.source as string) ?? 0) + 1);
      counts.set(link.target as string, (counts.get(link.target as string) ?? 0) + 1);
    }
    return counts;
  }, [glinks]);

  /** Final-value change vs baseline, as a fraction (0.12 = +12%). Backend-canonical when the
   * graph carries the server-computed what-if delta; local math is the fallback. */
  const deltaVsBaseline = (name: string): number | null => {
    const canonical = backendNode(name)?.delta;
    if (typeof canonical === "number" && isFinite(canonical)) return canonical;
    if (!hb) return null;
    const now = h[name], before = hb[name];
    if (!now?.length || !before?.length) return null;
    const a = before[before.length - 1], b = now[now.length - 1];
    if (!isFinite(a) || !isFinite(b) || Math.abs(a) < 1e-12) return null;
    return (b - a) / Math.abs(a);
  };

  // The ranking lens — what "top" MEANS is the analyst's choice, and the chips re-rank live.
  const [rankLens, setRankLens] = useState<"influence-out" | "influence-in" | "connections" | "volatility" | "whatif" | "curvature" | "alignment">("influence-out");
  const nameToNodeId = useMemo(() => {
    const byName = new Map<string, string>();
    for (const parameter of stateful_parameters) byName.set(parameter.name, `s-${parameter.id}`);
    for (const parameter of parameters) byName.set(parameter.name, `p-${parameter.id}`);
    return byName;
  }, [stateful_parameters, parameters]);
  // Canonical rankings from the backend graph — keyed by the backend's mathematical lens names.
  const backendRanking = (lens: string): { name: string; value: number }[] | null => {
    const entries = graph?.rankings?.[
      lens === "influence-out" ? "sensitivity_out"
      : lens === "influence-in" ? "sensitivity_in"
      : lens === "connections" ? "degree"
      : lens === "whatif" ? "what_if_delta"
      : lens
    ];
    if (!Array.isArray(entries) || entries.length === 0) return null;
    return entries
      .filter((entry): entry is { name: string; value: number } =>
        typeof (entry as { name?: unknown }).name === "string" && typeof (entry as { value?: unknown }).value === "number")
      .slice(0, 3);
  };

  /** Trajectory range relative to its mean — how unstable a parameter was over the run.
   * Backend-canonical when available. */
  const volatilityOf = (name: string): number | null => {
    const canonical = backendNode(name)?.volatility;
    if (typeof canonical === "number" && isFinite(canonical)) return canonical;
    const series = h[name];
    if (!series || series.length < 2) return null;
    const lo = Math.min(...series), hi = Math.max(...series);
    if (!isFinite(lo) || !isFinite(hi)) return null;
    const mean = series.reduce((sum, v) => sum + v, 0) / series.length;
    return (hi - lo) / (Math.abs(mean) > 1e-12 ? Math.abs(mean) : 1);
  };

  const fmtPct = (v: number) => `${Math.abs(v * 100) >= 1000 ? compactNumber(Math.abs(v * 100)) : Math.abs(v * 100).toFixed(1)}%`;
  const rankedChips: { id: string; metric: string; tone?: "up" | "down"; share?: number; hint?: string }[] = (() => {
    // Backend-canonical rankings first — the structure service already ranked every lens.
    const canonical = backendRanking(rankLens);
    if (canonical) {
      const chips: { id: string; metric: string; tone?: "up" | "down"; share?: number; hint?: string }[] = [];
      // Sensitivity and curvature sum derivatives taken against DIFFERENT targets, each in its own
      // units — the absolute total is dimensionally meaningless and, on a compounding model, runs
      // to 1e27. What is meaningful is the comparison between parameters, so these lenses report
      // each one's share of the strongest. Lenses that are already dimensionless (percentages,
      // link counts) keep their own units.
      const strongest = Math.max(...canonical.map(entry => Math.abs(entry.value)), 1e-12);
      const leader = canonical[0]?.name;
      for (const { name, value } of canonical) {
        const id = nameToNodeId.get(name);
        if (!id) continue;
        const share = Math.abs(value) / strongest;
        // A bare "100%" beside a parameter reads as its VALUE. It is not: it is how this one
        // compares to the strongest of them. So the leader says so in words, and the rest are
        // stated as a fraction OF it — the comparison is the whole point of a ranking.
        const relative = name === leader ? "strongest" : `${fmtPct(share)} of top`;
        const metric =
          rankLens === "connections" ? `${value} link${value === 1 ? "" : "s"}`
          : rankLens === "volatility" ? `±${fmtPct(value / 2)}`
          : rankLens === "whatif" ? `${value > 0 ? "▲" : "▼"}${fmtPct(value)}`
          : relative;
        const hint =
          rankLens === "connections" ? `${name} is wired to ${value} other parameter${value === 1 ? "" : "s"}`
          : rankLens === "volatility" ? `${name} swings ±${fmtPct(value / 2)} around its own average over the run`
          : rankLens === "whatif" ? `${name} moved ${fmtPct(value)} ${value > 0 ? "up" : "down"} versus the baseline run`
          : rankLens === "curvature" ? `${name}'s effect bends ${name === leader ? "more than any other lever's" : `${fmtPct(share)} as much as ${leader}'s`} — second-order (∂²)`
          : rankLens === "alignment" ? `${name} moves the system ${name === leader ? "along more directions than any other lever" : `${fmtPct(share)} as much as ${leader}`} — first-order (JᵀJ)`
          : `${name} ${name === leader ? "exerts the most influence in the model" : `exerts ${fmtPct(share)} of the influence ${leader} does`}`;
        chips.push({
          id, metric, share, hint,
          ...(rankLens === "whatif" ? { tone: (value > 0 ? "up" : "down") as "up" | "down" } : {}),
        });
      }
      return chips;
    }
    if (rankLens === "curvature") return []; // second-order only exists server-side
    if (rankLens === "whatif") {
      if (!hb) return [];
      return layoutNodes
        .map(n => ({ id: n.id, delta: deltaVsBaseline(n.name) }))
        .filter((m): m is { id: string; delta: number } => m.delta != null && Math.abs(m.delta) >= 0.0005)
        .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
        .slice(0, 3)
        .map(m => ({ id: m.id, metric: `${m.delta > 0 ? "▲" : "▼"}${fmtPct(m.delta)}`, tone: (m.delta > 0 ? "up" : "down") as "up" | "down" }));
    }
    if (rankLens === "volatility") {
      return layoutNodes
        .map(n => ({ id: n.id, v: volatilityOf(n.name) }))
        .filter((m): m is { id: string; v: number } => m.v != null && m.v > 0.001)
        .sort((a, b) => b.v - a.v)
        .slice(0, 3)
        .map(m => ({ id: m.id, metric: `±${fmtPct(m.v / 2)}` }));
    }
    const totals = rankLens === "influence-out" ? outInfluence : rankLens === "influence-in" ? inInfluence : degreeOf;
    return [...totals.entries()]
      .filter(([, total]) => total > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([id, total]) => ({ id, metric: rankLens === "connections" ? `${total} link${total === 1 ? "" : "s"}` : `β ${compactNumber(total)}` }));
  })();
  const lensIcon =
    rankLens === "influence-out" ? "ti-bolt"
    : rankLens === "influence-in" ? "ti-target"
    : rankLens === "connections" ? "ti-affiliate"
    : rankLens === "volatility" ? "ti-wave-sine"
    : rankLens === "curvature" ? "ti-math-function"
    : rankLens === "alignment" ? "ti-vector-triangle"
    : "ti-adjustments";

  const searchMatches = searchQuery.trim().length > 0
    ? layoutNodes.filter(n => n.name.toLowerCase().includes(searchQuery.trim().toLowerCase())).slice(0, 6)
    : [];

  const toggleFocus = (id: string) =>
    setFocusIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));

  return (
    <div className="w-full flex flex-col gap-2">
      {/* ── Insight strip — guided entry into the model ─────────────────── */}
      <div className="flex items-center gap-1.5 flex-wrap min-h-[26px]">
        {/* The lens: what "top" is ranked BY. Changing it re-ranks the chips live. */}
        <select
          value={rankLens}
          onChange={e => setRankLens(e.target.value as typeof rankLens)}
          className="h-[24px] rounded-full pl-2 pr-1 text-[9.5px] font-semibold outline-none cursor-pointer"
          style={{ background: "rgba(var(--fg-rgb),0.05)", border: "1px solid rgba(var(--fg-rgb),0.12)", color: "rgba(var(--fg-rgb),0.65)" }}
          title="Rank the top parameters by…"
        >
          <option value="influence-out">Top · influence exerted</option>
          <option value="influence-in">Top · influence received</option>
          <option value="connections">Top · most connected</option>
          <option value="volatility">Top · most volatile</option>
          <option value="whatif" disabled={!hb}>Top · what-if Δ{hb ? "" : " (move a slider)"}</option>
          <option value="curvature" disabled={!backendRanking("curvature")}>Top · curvature (∂²)</option>
          <option value="alignment" disabled={!backendRanking("alignment")}>Top · alignment (JᵀJ)</option>
        </select>
        {rankedChips.map(chip => {
          const node = nodeById.get(chip.id);
          if (!node) return null;
          const active = focusIds.includes(chip.id);
          const toneStyle = chip.tone === "up"
            ? { background: "rgba(var(--c-pos-rgb),0.10)", border: "1px solid rgba(var(--c-pos-rgb),0.35)", color: "rgb(var(--c-pos-rgb))" }
            : chip.tone === "down"
              ? { background: "rgba(var(--c-neg-rgb),0.10)", border: "1px solid rgba(var(--c-neg-rgb),0.35)", color: "rgb(var(--c-neg-rgb))" }
              : {
                  background: active ? "rgba(var(--accent-rgb),0.14)" : "rgba(var(--fg-rgb),0.05)",
                  border: `1px solid ${active ? "rgba(var(--accent-rgb),0.5)" : "rgba(var(--fg-rgb),0.12)"}`,
                  color: active ? "rgba(var(--accent-rgb),0.95)" : "rgba(var(--fg-rgb),0.7)",
                };
          return (
            <button
              key={chip.id}
              type="button"
              onClick={() => toggleFocus(chip.id)}
              className="relative flex items-center gap-1 h-[22px] px-2 rounded-full text-[9.5px] font-semibold transition-all hover:brightness-115 overflow-hidden"
              style={toneStyle}
              title={`${chip.hint ?? node.name} · click to focus its zone`}
            >
              {/* The rank as a quantity, not just an order: the fill is how this one measures
                  against the strongest, readable before the number is even parsed. */}
              {chip.share != null && (
                <span
                  className="absolute inset-y-0 left-0 pointer-events-none"
                  style={{ width: `${Math.max(3, chip.share * 100)}%`, background: "currentColor", opacity: 0.14 }}
                  aria-hidden="true"
                />
              )}
              <i className={`ti ${lensIcon} text-[9px] relative`} aria-hidden="true"></i>
              <span className="max-w-[104px] truncate relative">{node.name}</span>
              <span className="font-mono text-[8.5px] relative" style={{ opacity: 0.75 }}>{chip.metric}</span>
            </button>
          );
        })}
        {/* Arrangement — structure (causal columns) or organic (force). Depth adds receding planes. */}
        <div className="ml-auto flex items-center gap-1 flex-shrink-0">
          <div className="flex items-center rounded-full p-[2px]" style={{ background: "rgba(var(--fg-rgb),0.05)", border: "1px solid rgba(var(--fg-rgb),0.12)" }}>
            {([["structure", "ti-binary-tree", "Structure — columns by causal depth, flow left to right"],
               ["organic", "ti-affiliate", "Organic — force layout, good for dense clusters"]] as const).map(([mode, icon, hint]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setLayoutMode(mode)}
                title={hint}
                className="h-[20px] px-2 rounded-full text-[9px] font-semibold transition-all capitalize"
                style={layoutMode === mode
                  ? { background: "rgba(var(--accent-rgb),0.16)", color: "rgba(var(--accent-rgb),0.95)" }
                  : { background: "transparent", color: "rgba(var(--fg-rgb),0.5)" }}
              >
                <i className={`ti ${icon} text-[10px] mr-1 align-middle`} aria-hidden="true"></i>
                {mode}
              </button>
            ))}
          </div>
          {layoutMode === "structure" && (
            <button
              type="button"
              onClick={() => setFlowAxis(axis => (axis === "vertical" ? "horizontal" : "vertical"))}
              title={flowAxis === "vertical" ? "Causality runs downward — switch to left-to-right" : "Causality runs left to right — switch to downward"}
              className="h-[24px] px-2 rounded-full text-[9px] font-semibold transition-all"
              style={{ background: "rgba(var(--fg-rgb),0.05)", border: "1px solid rgba(var(--fg-rgb),0.12)", color: "rgba(var(--fg-rgb),0.55)" }}
            >
              <i className={`ti ${flowAxis === "vertical" ? "ti-arrow-down" : "ti-arrow-right"} text-[10px] mr-1 align-middle`} aria-hidden="true"></i>
              Flow
            </button>
          )}
          {layoutMode === "structure" && (
            <button
              type="button"
              onClick={() => setDepthView(v => !v)}
              title="Receding planes — levels step down so the structure reads with depth"
              className="h-[24px] px-2 rounded-full text-[9px] font-semibold transition-all"
              style={depthView
                ? { background: "rgba(var(--accent-rgb),0.12)", border: "1px solid rgba(var(--accent-rgb),0.35)", color: "rgba(var(--accent-rgb),0.9)" }
                : { background: "rgba(var(--fg-rgb),0.05)", border: "1px solid rgba(var(--fg-rgb),0.12)", color: "rgba(var(--fg-rgb),0.5)" }}
            >
              <i className="ti ti-stack-2 text-[10px] mr-1 align-middle" aria-hidden="true"></i>
              Depth
            </button>
          )}
          {interactionPairs && (
            <button
              type="button"
              onClick={() => setShowInteractions(v => !v)}
              title={`How levers bend together — ${interactionPairs.basis}. Symmetric, so drawn without arrowheads.`}
              className="h-[24px] px-2 rounded-full text-[9px] font-semibold transition-all"
              style={showInteractions
                ? { background: "rgba(var(--accent-rgb),0.12)", border: "1px solid rgba(var(--accent-rgb),0.35)", color: "rgba(var(--accent-rgb),0.9)" }
                : { background: "rgba(var(--fg-rgb),0.05)", border: "1px solid rgba(var(--fg-rgb),0.12)", color: "rgba(var(--fg-rgb),0.5)" }}
            >
              <i className="ti ti-topology-star-3 text-[10px] mr-1 align-middle" aria-hidden="true"></i>
              Interactions
            </button>
          )}
        </div>
        {/* Search — find any parameter in a complex model, focus it in one keystroke. */}
        <div className="relative flex-shrink-0">
          <i className="ti ti-search text-[10px] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: "rgba(var(--fg-rgb),0.35)" }} aria-hidden="true"></i>
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter" && searchMatches[0]) { toggleFocus(searchMatches[0].id); setSearchQuery(""); }
              if (e.key === "Escape") setSearchQuery("");
            }}
            placeholder="Find parameter…"
            className="h-[24px] w-[150px] rounded-full pl-6 pr-2 text-[10px] outline-none transition-all focus:w-[190px]"
            style={{ background: "rgba(var(--fg-rgb),0.05)", border: "1px solid rgba(var(--fg-rgb),0.12)", color: "var(--fg)" }}
          />
          {searchMatches.length > 0 && (
            <div className="absolute right-0 top-full mt-1 z-40 w-[210px] rounded-lg p-1 shadow-xl" style={{ background: "var(--bg-overlay)", border: "1px solid rgba(var(--fg-rgb),0.12)" }}>
              {searchMatches.map(n => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => { toggleFocus(n.id); setSearchQuery(""); }}
                  className="w-full flex items-center gap-1.5 text-left text-[10px] rounded px-1.5 py-1 hover:bg-white/[0.06] truncate"
                  style={{ color: "rgba(var(--fg-rgb),0.8)" }}
                >
                  <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: trendStyle(trendOf(n.name)).border }} />
                  <span className="truncate">{n.name}</span>
                  {valueOf(n.name) != null && <span className="ml-auto font-mono text-[9px]" style={{ color: "rgba(var(--fg-rgb),0.45)" }}>{compactNumber(valueOf(n.name)!)}</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div
        ref={canvasRef}
        className="relative rounded-lg overflow-hidden"
        style={{
          height: canvasHeight,
          border: "1px solid rgba(var(--fg-rgb),0.07)",
          // Subtle depth instead of a flat wash — the canvas reads as a stage, not a void.
          background: "radial-gradient(120% 90% at 50% 0%, rgba(var(--accent-rgb),0.05), transparent 55%), rgba(var(--fg-rgb),0.015)",
        }}
      >
        {/* Focus set chips — the compared zones, visible and one-tap removable. */}
        {focusIds.length > 0 && (
          <div className="absolute left-2 top-2 z-20 flex items-center gap-1.5 flex-wrap pr-16">
            {focusIds.map((id) => {
              const node = nodeById.get(id);
              if (!node) return null;
              const color = focusRingColor(id)!;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFocusIds(prev => prev.filter(x => x !== id))}
                  className="flex items-center gap-1.5 h-[22px] px-2 rounded-full text-[9.5px] font-semibold transition-all hover:brightness-125"
                  style={{ background: "var(--bg-raised)", border: `1.5px solid ${color}`, color: "var(--fg)", boxShadow: "0 2px 10px rgba(0,0,0,0.25)" }}
                  title={`Unfocus ${node.name}`}
                >
                  <span className="w-1.5 h-1.5 rounded-full" style={{ background: color }} />
                  <span className="max-w-[110px] truncate">{node.name}</span>
                  <span style={{ opacity: 0.5 }}>✕</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setFocusIds([])}
              className="h-[22px] px-2 rounded-full text-[9px] font-medium transition-colors hover:brightness-125"
              style={{ background: "rgba(var(--fg-rgb),0.06)", border: "1px solid rgba(var(--fg-rgb),0.14)", color: "rgba(var(--fg-rgb),0.6)" }}
            >
              Clear all
            </button>
          </div>
        )}
        {/* Hover lift on nodes — comfort feedback without any state. */}
        <style>{`[data-node-id]:hover { filter: brightness(1.12); } @keyframes mmgPulse { 0%,100%{opacity:.25} 50%{opacity:1} } @keyframes mmgFlow { to { stroke-dashoffset: -28; } }`}</style>
        <svg ref={svgRef} width="100%" height="100%" style={{ display: "block", cursor: "grab" }} onClick={() => setFocusIds([])}>
          <defs>
            {(["pos", "neg", "neutral"] as const).map(dir => (
              <marker
                key={dir}
                id={arrowId(dir)}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M0,0 L10,5 L0,10 z" style={{ fill:
                  dir === "pos" ? "rgba(var(--c-pos-rgb),0.8)"
                  : dir === "neg" ? "rgba(var(--c-neg-rgb),0.8)"
                  : "rgba(160,160,180,0.6)"
                }} />
              </marker>
            ))}
            {/* Elevation — boxes sit ON the level planes rather than being drawn into them. */}
            <filter id="mmg-lift" x="-30%" y="-30%" width="160%" height="180%">
              <feDropShadow dx="0" dy="3" stdDeviation="4" floodColor="rgb(0,0,0)" floodOpacity="0.35" />
            </filter>
          </defs>
          <g ref={gRef}>
            {/* Level bands — the causal skeleton behind everything: one plane per generation of
                computation, so the eye reads depth before it reads any single node. */}
            {layoutMode === "structure" && structure.bands.map(band => {
              const left = band.x0 - 92, right = band.x1 + 92;
              const top = band.y0 - NODE_H / 2 - 44, bottom = band.y1 + NODE_H / 2 + 22;
              const isFirst = band.level === 0;
              const isLast = band.level === structure.bands.length - 1;
              return (
                <g key={`band-${band.level}`} style={{ pointerEvents: "none" }}>
                  <rect
                    x={left} y={top} width={right - left} height={bottom - top} rx={18}
                    style={{
                      fill: band.level % 2 === 0 ? "rgba(var(--fg-rgb),0.038)" : "rgba(var(--fg-rgb),0.016)",
                      stroke: "rgba(var(--fg-rgb),0.05)",
                    }}
                  />
                  <text
                    x={left + 16} y={top + 22}
                    fontSize="11" fontWeight="700"
                    fontFamily="ui-sans-serif, system-ui, sans-serif"
                    style={{ fill: "rgba(var(--fg-rgb),0.34)", letterSpacing: "0.08em", textTransform: "uppercase" }}
                  >
                    {isFirst ? "Inputs" : isLast ? "Outcomes" : `Level ${band.level}`}
                  </text>
                  <text
                    x={left + 16} y={top + 35}
                    fontSize="9" fontFamily="ui-monospace, monospace"
                    style={{ fill: "rgba(var(--fg-rgb),0.24)" }}
                  >
                    {band.count} node{band.count === 1 ? "" : "s"}
                  </text>
                </g>
              );
            })}
            {/* edges */}
            {glinks.map((link, i) => {
              const src = nodeById.get(link.source as string);
              const tgt = nodeById.get(link.target as string);
              if (!src || !tgt || src.x == null || tgt.x == null) return null;
              const { d, feedback, stub, ring } = edgeGeometry(src, tgt) as { d: string; feedback: boolean; stub?: boolean; ring?: boolean };
              const touches = edgeTouchesFocus(link);
              const dimmed = focusIds.length > 0 && !touches;
              const width = stub ? 1 : (1 + (Math.abs(link.influence) / maxInfluence) * 3) * (touches ? 1.4 : 1);
              return (
                <path
                  key={i}
                  d={d}
                  fill="none"
                  stroke={edgeColor(link.direction)}
                  strokeWidth={width}
                  strokeLinecap="round"
                  markerEnd={stub ? undefined : `url(#${arrowId(link.direction)})`}
                  opacity={dimmed ? 0.05 : touches ? 1 : stub ? 0.35 : feedback ? 0.5 : 0.75}
                  // Focused edges flow: dashes travel source → target, so causal direction is felt,
                  // not deduced. Everything else stays perfectly still.
                  strokeDasharray={touches ? "7 7" : feedback && !ring ? "5 4" : undefined}
                  style={{ transition: "opacity 0.2s", animation: touches ? "mmgFlow 1.1s linear infinite" : undefined }}
                />
              );
            })}
            {/* Cycle rings — a subsystem that CIRCULATES rather than flows. Drawn as the closed
                loop it is, so feedback is visible as shape instead of as arcs doubling back. */}
            {layoutMode === "structure" && structure.rings.map(ring => (
              <g key={`ring-${ring.id}`} style={{ pointerEvents: "none" }}>
                <circle
                  cx={ring.cx} cy={ring.cy} r={ring.radius}
                  fill="none"
                  stroke="rgba(var(--accent-rgb),0.30)"
                  strokeWidth={1.4}
                  strokeDasharray="10 8"
                />
                <text
                  x={ring.cx} y={ring.cy - 4} textAnchor="middle"
                  fontSize="12" fontWeight="700" fontFamily="ui-sans-serif, system-ui, sans-serif"
                  style={{ fill: "rgba(var(--accent-rgb),0.42)", letterSpacing: "0.1em", textTransform: "uppercase" }}
                >
                  Feedback loop
                </text>
                <text
                  x={ring.cx} y={ring.cy + 10} textAnchor="middle"
                  fontSize="9.5" fontFamily="ui-monospace, monospace"
                  style={{ fill: "rgba(var(--accent-rgb),0.32)" }}
                >
                  {ring.size} nodes circulating
                </text>
              </g>
            ))}
            {/* Interaction layer — how two levers bend TOGETHER. Symmetric, so no arrowheads:
                these arcs are deliberately unlike the causal curves, because they are not wiring. */}
            {showInteractions && interactionPairs?.pairs.map((pair, index) => {
              const first = nodeByName.get(pair.a);
              const second = nodeByName.get(pair.b);
              if (!first || !second || first.x == null || second.x == null) return null;
              const midX = (first.x! + second.x!) / 2, midY = (first.y! + second.y!) / 2;
              const dx = second.x! - first.x!, dy = second.y! - first.y!;
              const distance = Math.hypot(dx, dy) || 1;
              const bow = Math.min(distance * 0.28, 150);
              const controlX = midX - (dy / distance) * bow, controlY = midY + (dx / distance) * bow;
              const weight = pair.strength / maxInteraction;
              const colour = pair.positive ? "rgba(var(--c-pos-rgb),1)" : "rgba(var(--c-neg-rgb),1)";
              const touched = focusIds.length === 0 || focusIds.includes(first.id) || focusIds.includes(second.id);
              return (
                <path
                  key={`interaction-${index}`}
                  d={`M${first.x},${first.y} Q${controlX},${controlY} ${second.x},${second.y}`}
                  fill="none"
                  stroke={colour}
                  strokeWidth={1 + weight * 3.5}
                  strokeDasharray="1 7"
                  strokeLinecap="round"
                  opacity={touched ? 0.2 + weight * 0.55 : 0.05}
                  style={{ pointerEvents: "none", transition: "opacity 0.2s" }}
                >
                  <title>{`${pair.a} × ${pair.b}${pair.detail ? ` — ${pair.detail}` : ""}`}</title>
                </path>
              );
            })}
            {/* Satellite settings — drawn as compact chips, not full nodes. A constant has no
                trajectory to plot and no trend to colour, so a full behaviour node would be an
                empty frame; the chip states its name and value, which is all there is. */}
            {layoutMode === "structure" && layoutNodes.map(node => {
              if (!node.satellite || node.x == null || node.y == null) return null;
              const label = nodeLabel(node.name);
              const value = valueOf(node.name);
              const chipWidth = Math.max(58, label.length * 5.6 + 22);
              const isFocus = focusRingColor(node.id) != null;
              const inZone = focusNeighbourhood == null || focusNeighbourhood.has(node.id);
              return (
                <g
                  key={node.id}
                  data-node-id={node.id}
                  transform={`translate(${node.x - chipWidth / 2},${node.y - 9})`}
                  style={{ cursor: "pointer", opacity: inZone ? 1 : 0.12, transition: "opacity 0.2s" }}
                  onClick={e => {
                    e.stopPropagation();
                    setFocusIds(prev => (prev.includes(node.id) ? prev.filter(id => id !== node.id) : [...prev, node.id]));
                  }}
                >
                  <title>{`${node.name}${value != null ? ` = ${compactNumber(value)}` : ""} — a setting feeding only ${nodeById.get(glinks.find(l => l.source === node.id)?.target as string ?? "")?.name ?? "one formula"}`}</title>
                  <rect
                    width={chipWidth} height={18} rx={9}
                    style={{
                      fill: "rgba(var(--fg-rgb),0.06)",
                      stroke: isFocus ? "rgba(var(--accent-rgb),0.9)" : "rgba(var(--fg-rgb),0.16)",
                      strokeWidth: isFocus ? 1.6 : 1,
                    }}
                  />
                  <text x={7} y={12.5} fontSize="7.5" fontWeight="600" fontFamily="ui-sans-serif, system-ui, sans-serif"
                        style={{ fill: "rgba(var(--fg-rgb),0.62)" }}>
                    {label}
                  </text>
                  {value != null && (
                    <text x={chipWidth - 6} y={12.5} textAnchor="end" fontSize="7" fontFamily="ui-monospace, monospace"
                          style={{ fill: "rgba(var(--fg-rgb),0.45)" }}>
                      {compactNumber(value)}
                    </text>
                  )}
                </g>
              );
            })}
            {/* nodes */}
            {layoutNodes.map(node => {
              if (node.x == null || node.y == null) return null;
              if (layoutMode === "structure" && node.satellite) return null;
              const s = trendStyle(trendOf(node.name));
              const isActive = pinned.has(node.id);
              const ringColor = focusRingColor(node.id);
              const isFocus = ringColor != null;
              const inZone = focusNeighbourhood == null || focusNeighbourhood.has(node.id);
              const label = nodeLabel(node.name);
              const nw = nodeWidth(node.name);
              const delta = deltaVsBaseline(node.name);
              const deltaColor = delta != null && delta > 0 ? "rgba(var(--c-pos-rgb),0.95)" : "rgba(var(--c-neg-rgb),0.95)";
              // Drivers (high total outgoing influence) get a thicker border — structure importance
              // visible without reading formulas.
              const driverWeight = (outInfluence.get(node.id) ?? 0) / maxOutInfluence;
              const baseStroke = 1.6 + driverWeight * 2.2;
              return (
                <g
                  key={node.id}
                  data-node-id={node.id}
                  transform={`translate(${node.x - nw / 2},${node.y - NODE_H / 2})`}
                  style={{ cursor: "pointer", opacity: inZone ? 1 : 0.14, transition: "opacity 0.2s" }}
                  onClick={e => {
                    e.stopPropagation();
                    // A click ADDS this node's zone to the focus set (re-click removes it) — so two
                    // or more neighbourhoods can be compared. It also toggles the detail card.
                    setFocusIds(prev => (prev.includes(node.id) ? prev.filter(id => id !== node.id) : [...prev, node.id]));
                    const rect = canvasRef.current!.getBoundingClientRect();
                    const x = e.clientX - rect.left + 14;
                    const y = e.clientY - rect.top + 14;
                    setPinned(prev => {
                      const next = new Map(prev);
                      if (prev.has(node.id)) next.delete(node.id);
                      else next.set(node.id, { x, y });
                      return next;
                    });
                  }}
                >
                  {/* Focus halo — each focused zone keeps its own colour, so compared zones stay apart. */}
                  {isFocus && (
                    <rect
                      x={-3} y={-3} width={nw + 6} height={NODE_H + 6} rx={9}
                      style={{ fill: "none", stroke: ringColor!, strokeWidth: 2, opacity: 0.9 }}
                    />
                  )}
                  <rect
                    width={nw} height={NODE_H} rx={6}
                    style={{
                      fill: s.bg,
                      stroke: s.border,
                      strokeWidth: isActive || isFocus ? Math.max(2.5, baseStroke) : baseStroke,
                      filter: layoutMode === "structure" && depthView ? "url(#mmg-lift)" : undefined,
                    }}
                  />
                  {/* Row 1: name (left) · Δ vs baseline (right, when a what-if is active) */}
                  <text
                    x={7} y={13}
                    fontSize="9"
                    fontWeight="700"
                    fontFamily="ui-sans-serif, system-ui, sans-serif"
                    style={{ fill: "rgba(var(--fg-rgb),0.78)" }}
                  >
                    {label}
                  </text>
                  {delta != null && Math.abs(delta) >= 0.0005 && (
                    <text x={nw - 5} y={13} textAnchor="end" fontSize="7.5" fontWeight="700" fontFamily="ui-monospace, monospace" style={{ fill: deltaColor }}>
                      {delta > 0 ? "▲" : "▼"}{Math.abs(delta * 100) >= 1000 ? compactNumber(Math.abs(delta * 100)) : Math.abs(delta * 100).toFixed(1)}%
                    </text>
                  )}
                  {/* Row 2: the live value — the number an analyst reads at a glance. */}
                  {(() => {
                    const v = valueOf(node.name);
                    return v != null ? (
                      <text x={7} y={29} fontSize="12" fontWeight="800" fontFamily="ui-monospace, monospace" style={{ fill: s.text }}>
                        {compactNumber(v)}
                      </text>
                    ) : null;
                  })()}
                  {/* Row 3: behaviour embedded in structure — the trajectory sparkline. When a what-if
                      is active, the pre-change run stays as a dashed ghost behind the live line. */}
                  {(() => {
                    const raw = h[node.name];
                    if (!raw || raw.length < 2) return null;
                    // Downsample long runs so node sparklines stay cheap even on 3000-step series.
                    const MAX_POINTS = 40;
                    const downsample = (arr: number[]) => {
                      const stride = Math.max(1, Math.ceil(arr.length / MAX_POINTS));
                      return arr.filter((_, i) => i % stride === 0 || i === arr.length - 1);
                    };
                    const series = downsample(raw);
                    const ghost = hb?.[node.name] && hb[node.name].length > 1 ? downsample(hb[node.name]) : null;
                    // One shared scale so the ghost and the live line are directly comparable.
                    const all = ghost ? [...series, ...ghost] : series;
                    const lo = Math.min(...all), hi = Math.max(...all);
                    const span = hi - lo || 1;
                    const x0 = 7, w = nw - 14, y0 = NODE_H - 6, ht = 16;
                    const toPoints = (arr: number[]) => arr
                      .map((v, i) => `${(x0 + (i / (arr.length - 1)) * w).toFixed(1)},${(y0 - ((v - lo) / span) * ht).toFixed(1)}`)
                      .join(" ");
                    return (
                      <>
                        {ghost && <polyline points={toPoints(ghost)} fill="none" stroke="rgba(var(--fg-rgb),0.4)" strokeWidth={1.1} strokeDasharray="2 2" />}
                        <polyline points={toPoints(series)} fill="none" stroke={ghost ? "rgb(var(--c-amber-rgb))" : s.border} strokeWidth={1.6} />
                      </>
                    );
                  })()}
                </g>
              );
            })}
          </g>
        </svg>

        {/* info modal */}
        {showInfo && (
          <div
            className="absolute inset-0 z-40 flex items-center justify-center"
            style={{ background: "rgba(0,0,0,0.45)", backdropFilter: "blur(2px)" }}
            onClick={() => setShowInfo(false)}
          >
            <div
              className="rounded-2xl shadow-2xl"
              style={{
                background: "var(--bg-overlay)",
                border: "1px solid rgba(var(--fg-rgb),0.1)",
                width: 400,
                maxHeight: "85%",
                overflow: "auto",
                padding: "20px 24px 24px",
              }}
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-4">
                <span className="text-[11px] font-bold uppercase tracking-widest" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>How to read this graph</span>
                <button
                  onClick={() => setShowInfo(false)}
                  className="w-6 h-6 flex items-center justify-center rounded-full text-[13px] font-bold transition-colors hover:bg-white/10"
                  style={{ color: "rgba(var(--fg-rgb),0.4)" }}
                >×</button>
              </div>

              {/* How influence is measured */}
              <div className="rounded-xl p-3 mb-4" style={{ background: "rgba(var(--accent-rgb),0.04)", border: "1px solid rgba(var(--accent-rgb),0.12)" }}>
                <p className="text-[9px] font-bold uppercase tracking-widest mb-2" style={{ color: "var(--accent)" }}>How influence is measured</p>
                <p className="text-[11px] leading-relaxed mb-2" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>
                  The simulation engine is fully <strong style={{ color: "var(--fg)" }}>differentiable</strong>. Every formula — stateless computations, stateful integrations — is evaluated as a node in a computational graph that tracks partial derivatives automatically, the same principle used in deep learning frameworks.
                </p>
                <p className="text-[11px] leading-relaxed" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>
                  The engine performs a <strong style={{ color: "var(--fg)" }}>backward pass</strong> (reverse-mode autodiff) from each target variable back through the full formula graph. The result is the exact <strong style={{ color: "var(--fg)" }}>gradient</strong> — ∂(target)/∂(variable) — the rate at which a small change in any upstream variable propagates to the output. This is an analytic derivative, not a statistical estimate.
                </p>
              </div>

              {/* Visual legend */}
              <div className="flex flex-col gap-3.5">
                {([
                  ["Node colour", "Amber = stateful (accumulates value over time, e.g. AUM, headcount). Blue = stateless (constant or derived — drives the integration formulas, e.g. interest rate, churn rate)."],
                  ["Arrow direction", "A → B means A appears directly in B's formula. Follow the arrows to trace how a variable propagates through the model."],
                  ["Arrow colour", "Green = positive gradient: increasing A increases B. Red = negative: increasing A decreases B. The sign comes from ∂B/∂A — the analytic derivative from the backward pass. Use this to distinguish drivers from drags."],
                  ["Arrow thickness", "Proportional to |Pearson r| — how tightly the two variables co-vary over the full simulation horizon. Thick = strong linear co-movement. Thin = weak or indirect. High r with low gradient means co-movement through a shared upstream cause, not a direct link."],
                  ["% in detail labels", "Share of the target's total incoming influence from this specific source — normalised across all inputs. 100% means sole driver. Use this to rank which parameters matter most for a given stateful parameter."],
                  ["0% influence", "Structurally connected (A is in B's formula) but the gradient was zero during this run — common when a threshold, conditional, or gate was never triggered at this operating point."],
                  ["Interact", "Click any node to pin a detail card showing all connections with their gradient share and Pearson r. Drag to reposition, resize from any edge. Ctrl+scroll or pinch to zoom. ⊙ resets the view."],
                ] as [string, string][]).map(([label, desc]) => (
                  <div key={label} className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-bold" style={{ color: "rgba(var(--fg-rgb),0.7)" }}>{label}</span>
                    <span className="text-[11px] leading-relaxed" style={{ color: "rgba(var(--fg-rgb),0.42)" }}>{desc}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* zoom buttons */}
        <div className="absolute bottom-2 right-2 flex flex-col gap-1">
          {(["+", "−", "⊙"] as const).map(label => (
            <button
              key={label}
              data-zoom={label}
              onClick={() => {
                const svgEl = svgRef.current;
                const gEl = gRef.current;
                if (!svgEl || !zb.current) return;
                const svg = select<SVGSVGElement, unknown>(svgEl);
                if (label === "+") svg.call(zb.current.scaleBy, 1.35);
                else if (label === "−") svg.call(zb.current.scaleBy, 1 / 1.35);
                else if (label === "⊙" && gEl) {
                  const bbox = gEl.getBBox();
                  const w = svgEl.clientWidth;
                  const hh = svgEl.clientHeight;
                  if (bbox.width === 0 || w === 0) return;
                  const pad = 60;
                  const s = Math.min((w - pad) / bbox.width, (hh - pad) / bbox.height, 1) * 0.9;
                  const tx = (w - bbox.width * s) / 2 - bbox.x * s;
                  const ty = (hh - bbox.height * s) / 2 - bbox.y * s;
                  svg.call(zb.current.transform, zoomIdentity.translate(tx, ty).scale(s));
                }
              }}
              className="w-6 h-6 rounded flex items-center justify-center text-[11px] font-bold transition-all select-none"
              style={{ background: "rgba(var(--fg-rgb),0.08)", color: "rgba(var(--fg-rgb),0.55)", border: "1px solid rgba(var(--fg-rgb),0.12)" }}
            >
              {label}
            </button>
          ))}
        </div>

        {/* pinned labels */}
        {[...pinned.entries()].map(([nodeId, pos]) => {
          const node = nodeById.get(nodeId);
          if (!node) return null;
          const s = trendStyle(trendOf(node.name));
          const relations = [
            ...glinks.filter(l => (l.source as string) === nodeId).map(l => {
              const other = nodeById.get(l.target as string);
              return { other, dir: l.direction, correlation: l.correlation, influence: l.influence, isOutgoing: true };
            }),
            ...glinks.filter(l => (l.target as string) === nodeId).map(l => {
              const other = nodeById.get(l.source as string);
              return { other, dir: l.direction, correlation: l.correlation, influence: l.influence, isOutgoing: false };
            }),
          ].filter(r => r.other != null);
          const value = valueOf(node.name);
          const delta = deltaVsBaseline(node.name);
          return (
            <div
              key={nodeId}
              data-label-for={nodeId}
              className="absolute z-30 rounded-xl shadow-xl flex flex-col"
              style={{
                left: pos.x,
                top: pos.y,
                width: pos.w ?? 218,
                height: pos.h,
                maxHeight: pos.h ?? 260,
                minWidth: 180,
                minHeight: 72,
                overflow: "hidden",
                background: "var(--bg-overlay)",
                border: `1.5px solid ${s.border}`,
                boxShadow: "0 10px 36px rgba(0,0,0,0.35)",
              }}
              // Edges = resize handles ONLY. The body never captures the pointer, so its scroll works.
              onMouseMove={e => {
                const r = e.currentTarget.getBoundingClientRect();
                const E = 7;
                const l = e.clientX < r.left + E, r2 = e.clientX > r.right - E;
                const t = e.clientY < r.top + E,  b  = e.clientY > r.bottom - E;
                if ((l && t) || (r2 && b)) e.currentTarget.style.cursor = l && t ? "nw-resize" : "se-resize";
                else if ((r2 && t) || (l && b)) e.currentTarget.style.cursor = r2 && t ? "ne-resize" : "sw-resize";
                else if (l || r2) e.currentTarget.style.cursor = "ew-resize";
                else if (t || b) e.currentTarget.style.cursor = "ns-resize";
                else e.currentTarget.style.cursor = "";
              }}
              onMouseLeave={e => { e.currentTarget.style.cursor = ""; }}
              onPointerDown={e => {
                if ((e.target as HTMLElement).closest("button")) return;
                const el = e.currentTarget;
                const r = el.getBoundingClientRect();
                const E = 7;
                const nearL = e.clientX < r.left + E, nearR = e.clientX > r.right - E;
                const nearT = e.clientY < r.top + E,  nearB = e.clientY > r.bottom - E;
                if (!(nearL || nearR || nearT || nearB)) return; // body/header handle their own gestures
                e.preventDefault();
                e.stopPropagation();
                el.setPointerCapture(e.pointerId);
                const startX = e.clientX, startY = e.clientY;
                const startW = r.width, startH = r.height;
                const startPX = pos.x, startPY = pos.y;
                const onMove = (me: PointerEvent) => {
                  const dx = me.clientX - startX, dy = me.clientY - startY;
                  setPinned(prev => {
                    const n = new Map(prev); const c = prev.get(nodeId)!;
                    let x = c.x, y = c.y, w = startW, h = startH;
                    if (nearR) w = Math.max(180, startW + dx);
                    if (nearL) { w = Math.max(180, startW - dx); x = startPX + startW - w; }
                    if (nearB) h = Math.max(72, startH + dy);
                    if (nearT) { h = Math.max(72, startH - dy); y = startPY + startH - h; }
                    n.set(nodeId, { x, y, w, h });
                    return n;
                  });
                };
                const onUp = () => {
                  el.removeEventListener("pointermove", onMove as EventListener);
                  el.removeEventListener("pointerup", onUp);
                };
                el.addEventListener("pointermove", onMove as EventListener);
                el.addEventListener("pointerup", onUp);
              }}
            >
              {/* Header = the drag handle. Name · live value · Δ vs scenario baseline · close. */}
              <div
                className="flex items-center gap-1.5 px-2.5 py-1.5 flex-shrink-0 select-none"
                style={{ borderBottom: "1px solid rgba(var(--fg-rgb),0.07)", cursor: "grab", touchAction: "none" }}
                onPointerDown={e => {
                  if ((e.target as HTMLElement).closest("button")) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const el = e.currentTarget;
                  el.setPointerCapture(e.pointerId);
                  el.style.cursor = "grabbing";
                  const startX = e.clientX, startY = e.clientY;
                  const startPX = pos.x, startPY = pos.y;
                  const onMove = (me: PointerEvent) => {
                    setPinned(prev => {
                      const n = new Map(prev); const c = prev.get(nodeId)!;
                      n.set(nodeId, { ...c, x: startPX + me.clientX - startX, y: startPY + me.clientY - startY });
                      return n;
                    });
                  };
                  const onUp = () => {
                    el.style.cursor = "grab";
                    el.removeEventListener("pointermove", onMove as EventListener);
                    el.removeEventListener("pointerup", onUp);
                  };
                  el.addEventListener("pointermove", onMove as EventListener);
                  el.addEventListener("pointerup", onUp);
                }}
              >
                <span className="text-[10.5px] font-bold leading-tight truncate" style={{ color: "rgba(var(--fg-rgb),0.92)" }}>{node.name}</span>
                {value != null && (
                  <span className="text-[10px] font-mono font-bold flex-shrink-0" style={{ color: s.text }}>{compactNumber(value)}</span>
                )}
                {delta != null && Math.abs(delta) >= 0.0005 && (
                  <span
                    className="text-[8px] font-mono font-bold px-1 py-px rounded flex-shrink-0"
                    style={delta > 0
                      ? { background: "rgba(var(--c-pos-rgb),0.14)", color: "rgb(var(--c-pos-rgb))" }
                      : { background: "rgba(var(--c-neg-rgb),0.14)", color: "rgb(var(--c-neg-rgb))" }}
                    title="Change vs the pre-what-if baseline"
                  >
                    {delta > 0 ? "▲" : "▼"}{Math.abs(delta * 100) >= 1000 ? compactNumber(Math.abs(delta * 100)) : Math.abs(delta * 100).toFixed(1)}%
                  </span>
                )}
                <button
                  className="ml-auto flex-shrink-0 w-[18px] h-[18px] flex items-center justify-center rounded text-[12px] font-bold transition-colors hover:bg-white/10"
                  style={{ color: "rgba(var(--fg-rgb),0.4)" }}
                  onClick={e => {
                    e.stopPropagation();
                    setPinned(prev => { const next = new Map(prev); next.delete(nodeId); return next; });
                  }}
                >×</button>
              </div>
              {/* Body — scrolls freely; compact rows built for side-by-side comparison. */}
              <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
                {relations.length > 0 ? (
                  <div className="flex flex-col px-1.5 py-1.5 gap-0.5">
                    {relations.map((r, i) => (
                      <RelationRow
                        key={i}
                        ownName={node.name}
                        otherName={r.other!.name}
                        isOutgoing={r.isOutgoing}
                        influence={r.influence}
                        correlation={r.correlation}
                        ownSeries={h[node.name]}
                        otherSeries={h[r.other!.name]}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="px-2.5 pb-2 pt-1 text-[9px]" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>No connections</div>
                )}
                {/* Interactions — second order, from the backend Hessian: how THIS lever's effect
                    changes when another moves (∂²output/∂θ∂φ), plus its own curvature. */}
                {(() => {
                  type SecondOrderView = { curvature?: Record<string, number>; mixed_partials?: { a: string; b: string; value: number }[] };
                  const hessian = graph?.hessian as (SecondOrderView & {
                    status?: string;
                    by_output?: Record<string, SecondOrderView>;
                  }) | undefined;
                  if (hessian?.status !== "computed") return null;
                  // Interaction is a property OF a quantity, so the honest slice to read is the one
                  // taken with respect to THIS node — the click already declared which output the
                  // reader cares about. Only when this node is not itself an output (it is a raw
                  // lever) does the view fall back to the whole-system contraction.
                  const ownSlice = hessian.by_output?.[node.name];
                  const view: SecondOrderView = ownSlice ?? hessian;
                  const withRespectTo = ownSlice ? node.name : "the whole system";
                  const ownCurvature = view.curvature?.[node.name];
                  const interactions = (view.mixed_partials ?? [])
                    .filter(partial => (ownSlice ? true : partial.a === node.name || partial.b === node.name))
                    .slice(0, 4);
                  if (ownCurvature == null && interactions.length === 0) return null;
                  return (
                    <div className="px-2 pb-2 pt-1" style={{ borderTop: "1px solid rgba(var(--fg-rgb),0.06)" }}>
                      <div className="text-[8px] font-bold uppercase tracking-[0.1em] mb-1 truncate" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>
                        Interactions · ∂² w.r.t. {withRespectTo}
                      </div>
                      {ownCurvature != null && (
                        <div className="flex items-center gap-1.5 px-1 py-0.5">
                          <span className="text-[9.5px]" style={{ color: "rgba(var(--fg-rgb),0.6)" }}>curvature</span>
                          <span className="ml-auto text-[9.5px] font-mono font-bold" style={{ color: "rgba(var(--fg-rgb),0.75)" }}>{compactNumber(ownCurvature)}</span>
                          <span className="text-[8px]" style={{ color: "rgba(var(--fg-rgb),0.4)" }}>{ownCurvature > 0 ? "accelerating" : "saturating"}</span>
                        </div>
                      )}
                      {interactions.map((partial, index) => {
                        // A pair read against this node names both levers; the whole-system view
                        // names only the partner, since this node is one half of the pair.
                        const pair = partial as { a: string; b: string; value: number; signed_value?: number; through?: string };
                        const label = ownSlice ? `${pair.a} × ${pair.b}` : (pair.a === node.name ? pair.b : pair.a);
                        // The contracted view reports a Frobenius NORM — always positive, so its
                        // sign says nothing. The signed term at the output it acts through is what
                        // tells synergy from antagonism.
                        const signed = pair.signed_value ?? pair.value;
                        const synergy = signed > 0;
                        return (
                          <div key={index} className="flex items-center gap-1.5 px-1 py-0.5 min-w-0" title={pair.through ? `strongest through ${pair.through}` : undefined}>
                            <span className="text-[9.5px] font-semibold truncate" style={{ color: "rgba(var(--fg-rgb),0.75)" }}>{label}</span>
                            <span className="ml-auto text-[9.5px] font-mono font-bold flex-shrink-0" style={{ color: synergy ? "rgb(var(--c-pos-rgb))" : "rgb(var(--c-neg-rgb))" }}>
                              {compactNumber(signed)}
                            </span>
                            <span className="text-[8px] flex-shrink-0" style={{ color: synergy ? "rgba(var(--c-pos-rgb),0.7)" : "rgba(var(--c-neg-rgb),0.7)" }}>
                              {synergy ? "synergy" : "antagonism"}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            </div>
          );
        })}
      </div>

      {/* legend */}
      <div className="flex items-center flex-wrap gap-3 px-1">
        <Dot color="rgba(var(--c-pos-rgb),0.8)" label="rising" square />
        <Dot color="rgba(var(--c-neg-rgb),0.8)" label="declining" square />
        <ArrowDot color="rgba(52,211,153,0.75)" label="positive influence" />
        <ArrowDot color="rgba(248,113,113,0.75)" label="negative influence" />
        <span className="text-[8px] font-medium" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>thicker border = stronger driver</span>
        {layoutMode === "structure" && structure.rings.length > 0 && (
          <span className="flex items-center gap-1 text-[8px] font-medium" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>
            <svg width="12" height="12" aria-hidden="true">
              <circle cx="6" cy="6" r="4.5" fill="none" stroke="rgba(var(--accent-rgb),0.7)" strokeWidth="1.2" strokeDasharray="3 2" />
            </svg>
            ring = a subsystem that circulates ({structure.rings.length} loops, {structure.cycleNodeCount} of {layoutNodes.length} nodes)
          </span>
        )}
        {layoutMode === "structure" && structure.satelliteCount > 0 && (
          <span className="flex items-center gap-1 text-[8px] font-medium" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>
            <svg width="20" height="8" aria-hidden="true">
              <rect x="1" y="1" width="18" height="6" rx="3" fill="rgba(160,160,180,0.18)" stroke="rgba(160,160,180,0.5)" strokeWidth="0.8" />
            </svg>
            small chip = a setting feeding only that one formula ({structure.satelliteCount} of them)
          </span>
        )}
        {showInteractions && interactionPairs && (
          <span className="flex items-center gap-1 text-[8px] font-medium" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>
            <svg width="18" height="8" aria-hidden="true">
              <path d="M1,6 Q9,0 17,6" fill="none" stroke="rgba(var(--c-pos-rgb),0.9)" strokeWidth="1.6" strokeDasharray="1 3" />
            </svg>
            dotted arc = levers bending together ({interactionPairs.basis}); green synergy, red antagonism
          </span>
        )}
        <span className="text-[8px]" style={{ color: "rgba(var(--fg-rgb),0.25)" }}>
          drag to pan · +/− to zoom
        </span>
        <button
          onClick={() => setShowInfo(v => !v)}
          className="flex items-center justify-center w-5 h-5 rounded-full transition-all"
          style={{
            background: showInfo ? "rgba(var(--c-blue-rgb),0.15)" : "rgba(var(--fg-rgb),0.06)",
            border: `1px solid ${showInfo ? "rgba(var(--c-blue-rgb),0.4)" : "rgba(var(--fg-rgb),0.12)"}`,
            color: showInfo ? "rgba(var(--c-blue-rgb),0.9)" : "rgba(var(--fg-rgb),0.4)",
          }}
        >
          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>
          </svg>
        </button>
        <div className="ml-auto flex items-center gap-1.5">
          <button
            onClick={downloadHTML}
            className="flex items-center gap-1 px-2 py-0.5 rounded text-[8px] font-semibold transition-all"
            style={{
              background: "rgba(var(--fg-rgb),0.06)",
              border: "1px solid rgba(var(--fg-rgb),0.12)",
              color: "rgba(var(--fg-rgb),0.55)",
              cursor: "pointer",
            }}
          >
            ↓ HTML
          </button>
          <button
            onClick={downloadPDF}
            disabled={downloading}
            className="flex items-center gap-1 px-2 py-0.5 rounded text-[8px] font-semibold transition-all"
            style={{
              background: "rgba(var(--fg-rgb),0.06)",
              border: "1px solid rgba(var(--fg-rgb),0.12)",
              color: downloading ? "rgba(var(--fg-rgb),0.3)" : "rgba(var(--fg-rgb),0.55)",
              cursor: downloading ? "default" : "pointer",
            }}
          >
            {downloading ? "Exporting…" : "↓ PDF"}
          </button>
        </div>
      </div>

    </div>
  );
}

function Dot({ color, label }: { color: string; label: string; square?: boolean }) {
  return (
    <div className="flex items-center gap-1">
      <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: color }} />
      <span className="text-[8px] font-medium capitalize" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>{label}</span>
    </div>
  );
}

function ArrowDot({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-1">
      <svg width="14" height="8" viewBox="0 0 14 8" fill="none">
        <line x1="1" y1="4" x2="10" y2="4" stroke={color} strokeWidth="1.5" />
        <path d="M8,1 L13,4 L8,7 Z" fill={color} />
      </svg>
      <span className="text-[8px] font-medium capitalize" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>{label}</span>
    </div>
  );
}

/* ── Relation row (node card) ─────────────────────────────────────────────────
 * One relationship, expandable: the header states the link (name · direction · β · r), the
 * dropdown shows BOTH trajectories overlaid on one mini chart — the co-movement ("when this rises,
 * that falls") is visible directly, no formula reading required. */
function RelationRow({ ownName, otherName, isOutgoing, influence, correlation, ownSeries, otherSeries }: {
  ownName: string;
  otherName: string;
  isOutgoing: boolean;
  influence: number;
  correlation: number;
  ownSeries?: number[];
  otherSeries?: number[];
}) {
  const [open, setOpen] = useState(false);
  const displayVal = finite(influence) ? influence : null;
  const col = displayVal != null && displayVal !== 0
    ? (displayVal > 0 ? "rgba(var(--c-pos-rgb),1)" : "rgba(var(--c-neg-rgb),1)")
    : "rgba(160,160,180,0.7)";
  const hasChart = (ownSeries?.length ?? 0) > 1 && (otherSeries?.length ?? 0) > 1;

  // Each series normalised to its own range — shapes become directly comparable.
  const chart = (() => {
    if (!open || !hasChart) return null;
    const W = 196, H = 46, PAD = 3;
    const MAX_POINTS = 60;
    const prep = (arr: number[]) => {
      const stride = Math.max(1, Math.ceil(arr.length / MAX_POINTS));
      const s = arr.filter((_, i) => i % stride === 0 || i === arr.length - 1);
      const lo = Math.min(...s), hi = Math.max(...s), span = hi - lo || 1;
      return s.map((v, i) => `${(PAD + (i / (s.length - 1)) * (W - PAD * 2)).toFixed(1)},${(H - PAD - ((v - lo) / span) * (H - PAD * 2)).toFixed(1)}`).join(" ");
    };
    return (
      <div className="mt-1 rounded-md px-1.5 pt-1 pb-0.5" style={{ background: "rgba(var(--fg-rgb),0.04)", border: "1px solid rgba(var(--fg-rgb),0.06)" }}>
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height: 46, display: "block" }}>
          <polyline points={prep(ownSeries!)} fill="none" stroke="rgba(var(--fg-rgb),0.85)" strokeWidth={1.3} />
          <polyline points={prep(otherSeries!)} fill="none" stroke={col} strokeWidth={1.3} />
        </svg>
        <div className="flex items-center gap-2 pb-0.5">
          <span className="flex items-center gap-1 text-[7.5px]" style={{ color: "rgba(var(--fg-rgb),0.6)" }}>
            <span className="inline-block w-2.5 h-[2px] rounded" style={{ background: "rgba(var(--fg-rgb),0.85)" }} />{ownName}
          </span>
          <span className="flex items-center gap-1 text-[7.5px]" style={{ color: "rgba(var(--fg-rgb),0.6)" }}>
            <span className="inline-block w-2.5 h-[2px] rounded" style={{ background: col }} />{otherName}
          </span>
        </div>
      </div>
    );
  })();

  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={e => { e.stopPropagation(); if (hasChart) setOpen(v => !v); }}
        className="w-full flex items-center gap-2 min-w-0 text-left rounded-md px-1 py-0.5 transition-colors"
        style={{ cursor: hasChart ? "pointer" : "default" }}
        onMouseEnter={e => { if (hasChart) e.currentTarget.style.background = "rgba(var(--fg-rgb),0.04)"; }}
        onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}
      >
        {hasChart && (
          <i className={`ti ti-chevron-${open ? "down" : "right"} text-[8px] flex-shrink-0`} style={{ color: "rgba(var(--fg-rgb),0.35)" }} aria-hidden="true"></i>
        )}
        <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: col }} />
        <div className="flex flex-col min-w-0 gap-0.5">
          <span className="text-[10px] font-semibold truncate" style={{ color: "rgba(var(--fg-rgb),0.85)" }}>{otherName}</span>
          <span
            className="text-[8px] font-bold uppercase tracking-wider px-1.5 py-px rounded w-fit"
            style={isOutgoing
              ? { background: "rgba(var(--c-pos-rgb),0.12)", color: "rgba(var(--c-pos-rgb),0.9)" }
              : { background: "rgba(var(--fg-rgb),0.07)", color: "rgba(var(--fg-rgb),0.45)" }}
          >
            {isOutgoing ? "influences" : "influenced by"}
          </span>
        </div>
        <div className="ml-auto flex flex-col items-end gap-0.5 flex-shrink-0">
          <span className="text-[10px] font-mono font-bold leading-none" style={{ color: col }}>
            {displayVal == null ? "—" : displayVal !== 0 ? `${displayVal > 0 ? "+" : "−"}${Math.abs(displayVal).toFixed(1)}%` : "0%"}
          </span>
          <span className="text-[8px] font-mono leading-none" style={{ color: "rgba(var(--fg-rgb),0.30)" }}>
            r={`${(correlation * 100).toFixed(0)}%`}
          </span>
        </div>
      </button>
      {chart}
    </div>
  );
}

/* ── Master panel wrapper ─────────────────────────────────────────────────────
 *
 * The master-panel evolution of the influence graph (the base component stays untouched in
 * simulation-influence-graph.tsx — this file is its "mastered" clone):
 *   - per-model: pick any model, see everything related to everything, no formulas needed
 *   - behaviour embedded in structure: every node carries its trajectory sparkline
 *   - SyntheSim loop: drag a constant's slider → debounced EPHEMERAL re-simulation
 *     (save:false, parameter_overrides) → the whole graph repaints live
 *   - expandable: inline card on the master panel ⇄ full-screen analysis view
 */

type RawHistory = Record<string, number[] | number[][]>;

export function MasterModelGraph({ states }: { states: StateRead[] }) {
  const [stateId, setStateId] = useState<number | "">("");
  const [expanded, setExpanded] = useState(false);
  const [parameters, setParameters] = useState<ParameterRead[]>([]);
  const [history, setHistory] = useState<RawHistory>({});
  const [steps, setSteps] = useState(20);
  const [overrides, setOverrides] = useState<Record<number, number>>({});
  // The canonical model graph from the backend (Jacobian, Hessian, rankings, deltas) — the single
  // source of analytical truth; the component renders it and computes nothing itself.
  const [graph, setGraph] = useState<ModelGraph | null>(null);
  // The pre-what-if run, so every node can show its ghost trajectory behind the live one. The
  // Δ% figures are NOT derived from this — those are computed server-side against the same
  // baseline and arrive on the graph itself. Cleared on reset / model change.
  const [baseline, setBaseline] = useState<RawHistory | null>(null);
  const baselineRef = useRef<RawHistory>({});
  // Where the series comes from — the same source model as the spotlight tiles:
  // latest run · specific run · ad-hoc projection · current values (data sync).
  const [source, setSource] = useState<{ kind: "latest" | "run" | "projection" | "current"; runId?: number; horizon?: number }>({ kind: "latest" });
  const [runs, setRuns] = useState<SimulationSummary[]>([]);
  const [simming, setSimming] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showSliders, setShowSliders] = useState(true);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hessianRetryCountRef = useRef(0);

  // Default to the first model once states arrive.
  useEffect(() => {
    if (stateId === "" && states.length > 0) setStateId(states[0].id);
  }, [states, stateId]);

  // The Hessian is computed server-side in the background — while it reports "pending", quietly
  // re-fetch a couple of times so Interactions/curvature hydrate the moment it lands.
  useEffect(() => {
    const status = (graph?.hessian as { status?: string } | undefined)?.status;
    if (status !== "pending") { hessianRetryCountRef.current = 0; return; }
    if (hessianRetryCountRef.current >= 3) return;
    hessianRetryCountRef.current += 1;
    const timer = setTimeout(() => resimulate(overrides, steps), 2600);
    return () => clearTimeout(timer);
  }, [graph]); // eslint-disable-line react-hooks/exhaustive-deps

  // Model change → load parameters + the latest completed run's behaviour (fallback: a fresh
  // ephemeral run so the graph is never empty).
  useEffect(() => {
    if (stateId === "") return;
    let live = true;
    setLoading(true);
    setOverrides({});
    setBaseline(null);
    (async () => {
      try {
        const params = ((await getParameters({ query: { state_id: stateId } })).data ?? []) as ParameterRead[];
        if (!live) return;
        setParameters(params);
        // Runs list — feeds both the "latest" resolution and the specific-run selector.
        let completed: SimulationSummary[] = [];
        try {
          const allRuns = ((await getSimulations({ query: { state_id: stateId } })).data ?? []) as SimulationSummary[];
          completed = allRuns
            .filter((r) => r.status === "completed")
            .sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
        } catch { /* selector just stays empty */ }
        if (live) setRuns(completed);

        // The chosen source resolves to a HORIZON (steps · dt); the canonical graph itself is
        // always computed server-side by the structure service in ONE call (attach_graph).
        if (source.kind === "current") {
          // Structure + stored values only — no trajectory without a run.
          if (live) { setHistory({}); setGraph(null); }
          return;
        }
        const referenceRun = source.kind === "run" && source.runId != null
          ? completed.find((r) => r.id === source.runId)
          : completed[0];
        const resolvedSteps = source.kind === "projection" ? (source.horizon ?? 21) : (referenceRun?.steps || 20);
        const resolvedDt = source.kind === "projection" ? 1 : (referenceRun?.dt ?? 1);
        const response = await simulateState({
          body: { state_id: stateId, steps: resolvedSteps, dt: resolvedDt, save: false, attach_graph: true },
        });
        if (live) {
          const loaded = (response.data?.history ?? {}) as RawHistory;
          setHistory(loaded);
          // This run has no overrides, so it IS the baseline every later what-if is measured
          // against. Held locally: the server would only be sending back trajectories this
          // client already has.
          baselineRef.current = loaded;
          setGraph(response.data?.graph ?? null);
          setSteps(resolvedSteps);
        }
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [stateId, source]); // eslint-disable-line react-hooks/exhaustive-deps

  // SyntheSim: a slider moved → debounced canonical re-computation. The backend runs base AND
  // what-if server-side, so every delta in the response is measured against the real baseline;
  // the ghost trajectories are drawn from the override-free run this client already holds.
  const resimulate = (nextOverrides: Record<number, number>, nextSteps: number) => {
    if (stateId === "") return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      setSimming(true);
      try {
        const hasOverrides = Object.keys(nextOverrides).length > 0;
        const parameter_overrides: Record<string, number> = {};
        for (const [parameterId, value] of Object.entries(nextOverrides)) parameter_overrides[parameterId] = value;
        const response = await simulateState({
          body: {
            state_id: stateId, steps: nextSteps, save: false, attach_graph: true,
            ...(hasOverrides ? { parameter_overrides } : {}),
          },
        });
        if (response.data?.history) setHistory(response.data.history as RawHistory);
        setGraph(previous => {
          const next = response.data?.graph ?? null;
          if (!next || !previous) return next;
          // Model-level structure — the midpoint Jacobian and the tensor's heavy views — is
          // unchanged by a what-if and is therefore not re-sent. Carry it across so the panel
          // keeps showing it mid-drag instead of blanking out.
          const merged = { ...next };
          if (!merged.jacobian_midpoint) merged.jacobian_midpoint = previous.jacobian_midpoint;
          const carried = previous.hessian as Record<string, unknown> | undefined;
          const arriving = merged.hessian as Record<string, unknown> | undefined;
          if (carried?.status === "computed" && arriving?.status === "computed" && !arriving.by_output) {
            merged.hessian = { ...arriving, frobenius: carried.frobenius, by_output: carried.by_output };
          }
          return merged;
        });
        setBaseline(Object.keys(nextOverrides).length > 0 ? baselineRef.current : null);
      } catch { /* keep last good state */ }
      finally { setSimming(false); }
    }, 160);
  };

  // Exact partial derivatives, keyed for lookup. They ride on the edges themselves: the canonical
  // Jacobian is a dense matrix over the model's full basis, and rebuilding thousands of entries to
  // read the couple of hundred that are actual structural edges would be waste.
  const partialDerivatives = useMemo(() => {
    const table: Record<string, Record<string, number>> = {};
    for (const edge of (graph?.edges ?? []) as Array<{ source: string; target: string; partial_derivative: number }>) {
      (table[edge.target] ??= {})[edge.source] = edge.partial_derivative;
    }
    return table;
  }, [graph]);

  const setOverride = (parameterId: number, value: number) => {
    const next = { ...overrides, [parameterId]: value };
    setOverrides(next);
    resimulate(next, steps);
  };

  const clearOverrides = () => {
    setOverrides({});
    setBaseline(null);
    resimulate({}, steps);
  };

  // Constants (stateless, no formula) are the SyntheSim handles — everything else derives.
  const constants = parameters.filter((p) => p.kind === "stateless" && p.operation == null && typeof p.value === "number");
  const statefulParams = parameters.filter((p) => p.kind === "stateful");
  const statelessParams = parameters.filter((p) => p.kind === "stateless");
  const modelName = states.find((s) => s.id === stateId)?.name ?? "";
  const overrideCount = Object.keys(overrides).length;

  const sliderBounds = (p: ParameterRead) => {
    const v = overrides[p.id] ?? (typeof p.value === "number" ? p.value : 0);
    const base = typeof p.value === "number" ? p.value : 0;
    const span = Math.abs(base) > 1e-9 ? Math.abs(base) * 2 : 10;
    const lo = base - span, hi = base + span;
    return { v, lo, hi, step: (hi - lo) / 200 };
  };

  const panelBody = (canvasHeight: number) => (
    <>
      {loading ? (
        <div className="relative rounded-lg overflow-hidden" style={{ height: canvasHeight, border: "1px solid rgba(var(--fg-rgb),0.07)", background: "rgba(var(--fg-rgb),0.015)" }}>
          {/* Node-shaped shimmer placeholders — the graph "assembling", not a dead spinner. */}
          {[
            { left: "16%", top: "22%" }, { left: "44%", top: "12%" }, { left: "68%", top: "30%" },
            { left: "28%", top: "58%" }, { left: "56%", top: "66%" }, { left: "78%", top: "58%" },
          ].map((position, index) => (
            <div
              key={index}
              className="absolute rounded-md"
              style={{
                ...position, width: 96, height: 40,
                background: "linear-gradient(90deg, rgba(var(--fg-rgb),0.04) 25%, rgba(var(--fg-rgb),0.09) 50%, rgba(var(--fg-rgb),0.04) 75%)",
                backgroundSize: "200% 100%",
                animation: `mmgShimmer 1.5s ease-in-out ${index * 0.12}s infinite`,
              }}
            />
          ))}
        </div>
      ) : (
        <MasterGraphCore
          history={history}
          baseline={baseline}
          stateful_parameters={statefulParams}
          parameters={statelessParams}
          gradientMatrix={partialDerivatives}
          graph={graph}
          title={modelName}
          canvasHeight={canvasHeight}
        />
      )}

      {/* SyntheSim handles — drag a constant, watch the whole system respond. */}
      {constants.length > 0 && (
        <div
          className="mt-2 rounded-lg px-2.5 py-2 transition-all"
          style={overrideCount > 0
            ? { background: "rgba(var(--c-amber-rgb),0.05)", border: "1px solid rgba(var(--c-amber-rgb),0.25)" }
            : { background: "rgba(var(--fg-rgb),0.02)", border: "1px solid rgba(var(--fg-rgb),0.06)" }}
        >
          <button
            type="button"
            onClick={() => setShowSliders((v) => !v)}
            className="flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-widest"
            style={{ color: "rgba(var(--fg-rgb),0.45)" }}
          >
            <i className={`ti ti-chevron-${showSliders ? "down" : "right"} text-[9px]`} aria-hidden="true"></i>
            What-if · {constants.length} constant{constants.length === 1 ? "" : "s"}
            {overrideCount > 0 && (
              <span className="normal-case tracking-normal font-medium" style={{ color: "rgba(var(--c-amber-rgb),0.9)" }}>
                · {overrideCount} moved
              </span>
            )}
            {simming && <i className="ti ti-loader-2 animate-spin text-[9px]" aria-hidden="true"></i>}
          </button>
          {showSliders && (
            <div className="mt-1.5 grid gap-x-4 gap-y-1.5" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))" }}>
              {constants.map((p) => {
                const { v, lo, hi, step } = sliderBounds(p);
                const moved = overrides[p.id] !== undefined;
                return (
                  <div key={p.id} className="flex items-center gap-2 min-w-0">
                    <span className="text-[10px] truncate flex-1 min-w-0" style={{ color: "var(--fg)", opacity: moved ? 0.9 : 0.55 }} title={p.name}>
                      {p.name}
                    </span>
                    <input
                      type="range"
                      min={lo} max={hi} step={step} value={v}
                      onChange={(e) => setOverride(p.id, parseFloat(e.target.value))}
                      className="flex-1 min-w-[70px]"
                      style={{ accentColor: moved ? "rgb(var(--c-amber-rgb))" : "rgba(var(--fg-rgb),0.4)", height: 3 }}
                    />
                    <span className="text-[10px] font-mono tabular-nums w-[52px] text-right" style={{ color: moved ? "rgb(var(--c-amber-rgb))" : "rgba(var(--fg-rgb),0.6)" }}>
                      {compactNumber(v)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
          {overrideCount > 0 && (
            <button
              type="button"
              onClick={clearOverrides}
              className="mt-1.5 text-[9px] font-medium hover:opacity-100"
              style={{ color: "rgba(var(--fg-rgb),0.45)" }}
            >
              ↺ Reset to model values
            </button>
          )}
        </div>
      )}
    </>
  );

  const header = (
    <div className="flex items-center gap-2 flex-wrap">
      <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.1em]" style={{ color: "var(--fg)", opacity: 0.45 }}>
        Model graph
        {simming && (
          <span className="w-1.5 h-1.5 rounded-full" style={{ background: "rgb(var(--c-amber-rgb))", animation: "mmgPulse 1s ease-in-out infinite" }} title="Re-simulating…" />
        )}
      </span>
      <select
        value={stateId}
        onChange={(e) => { setStateId(Number(e.target.value)); setSource((s) => (s.kind === "run" ? { kind: "latest" } : s)); }}
        className="text-[11px] rounded-md px-2 py-1 outline-none"
        style={{ border: "1px solid rgba(var(--fg-rgb),0.12)", background: "rgba(var(--fg-rgb),0.03)", color: "var(--fg)", maxWidth: 220 }}
      >
        {states.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      {/* Series source — mirrors the spotlight tiles: latest · specific run · projection · current */}
      <select
        value={source.kind}
        onChange={(e) => {
          const kind = e.target.value as "latest" | "run" | "projection" | "current";
          setSource(kind === "run" ? { kind, runId: runs[0]?.id } : kind === "projection" ? { kind, horizon: 21 } : { kind });
        }}
        className="text-[10px] rounded-md px-1.5 py-1 outline-none"
        style={{ border: "1px solid rgba(var(--fg-rgb),0.12)", background: "rgba(var(--fg-rgb),0.03)", color: "rgba(var(--fg-rgb),0.75)" }}
        title="Where the values come from"
      >
        <option value="latest">Latest run</option>
        {runs.length > 0 && <option value="run">Specific run</option>}
        <option value="projection">Projection</option>
        <option value="current">Current values</option>
      </select>
      {source.kind === "run" && (
        <select
          value={source.runId ?? ""}
          onChange={(e) => setSource({ kind: "run", runId: Number(e.target.value) })}
          className="text-[10px] rounded-md px-1.5 py-1 outline-none"
          style={{ border: "1px solid rgba(var(--fg-rgb),0.12)", background: "rgba(var(--fg-rgb),0.03)", color: "rgba(var(--fg-rgb),0.75)", maxWidth: 170 }}
        >
          {runs.map((r) => (
            <option key={r.id} value={r.id}>
              {(r.name?.trim() || `${r.steps} steps`) + (r.created_at ? ` · ${new Date(r.created_at).toLocaleDateString()}` : "")}
            </option>
          ))}
        </select>
      )}
      {source.kind === "projection" && (
        <input
          type="number"
          min={2} max={500}
          value={source.horizon ?? 21}
          onChange={(e) => setSource({ kind: "projection", horizon: Math.max(2, Math.min(500, Number(e.target.value) || 21)) })}
          className="text-[10px] rounded-md px-1.5 py-1 outline-none w-[54px]"
          style={{ border: "1px solid rgba(var(--fg-rgb),0.12)", background: "rgba(var(--fg-rgb),0.03)", color: "rgba(var(--fg-rgb),0.75)" }}
          title="Projection horizon (steps)"
        />
      )}
      {source.kind !== "current" && (
        <span className="text-[9px] font-mono" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>{steps} steps</span>
      )}
      <div className="flex-1" />
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        title={expanded ? "Collapse" : "Expand — full analysis view"}
        className="grid place-items-center rounded-md hover:brightness-125"
        style={{ width: 22, height: 22, color: "var(--fg)", opacity: 0.7, background: "var(--bg-raised)", border: "1px solid rgba(var(--fg-rgb),0.14)" }}
      >
        <i className={`ti ${expanded ? "ti-arrows-minimize" : "ti-arrows-maximize"} text-[11px]`} aria-hidden="true"></i>
      </button>
    </div>
  );

  if (states.length === 0) return null;

  return (
    <section
      className="rounded-xl p-4"
      style={{ border: "1px solid rgba(var(--fg-rgb),0.08)", background: "var(--bg-raised)", boxShadow: "0 8px 30px rgba(0,0,0,0.12)", animation: "mmgFadeUp 0.4s ease both" }}
    >
      <style>{`@keyframes mmgShimmer { 0%{background-position:200% 0} 100%{background-position:-200% 0} } @keyframes mmgFadeUp { from{opacity:0;transform:translateY(8px)} to{opacity:1;transform:none} }`}</style>
      {header}
      <div className="mt-2.5">{panelBody(380)}</div>

      {/* Full analysis view — everything related to everything, full screen. */}
      {expanded && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[130] flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(3px)" }} onClick={() => setExpanded(false)}>
          <div
            className="rounded-2xl p-5 w-[min(96vw,1500px)] max-h-[94vh] overflow-y-auto custom-scrollbar"
            style={{ background: "var(--bg-raised)", border: "1px solid rgba(var(--fg-rgb),0.12)", boxShadow: "0 24px 80px rgba(0,0,0,0.5)" }}
            onClick={(e) => e.stopPropagation()}
          >
            {header}
            <div className="mt-3">{panelBody(Math.max(420, (typeof window !== "undefined" ? window.innerHeight : 900) - 320))}</div>
          </div>
        </div>,
        document.body
      )}
    </section>
  );
}
