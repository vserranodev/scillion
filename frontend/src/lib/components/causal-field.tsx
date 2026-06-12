"use client";

/**
 * CausalField — an ambient, living canvas of nodes (parameters) linked by
 * causal edges, with signal pulses propagating along them. It is the Scillion
 * influence-graph idea rendered as motion: the page breathes from first paint.
 *
 * Pure canvas + requestAnimationFrame (GPU-friendly), DPR-aware, theme-aware
 * (reads CSS custom properties), pauses when off-screen or tab-hidden, and
 * renders a single static frame under `prefers-reduced-motion`.
 */

import { useEffect, useRef } from "react";

type Node = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  hue: string;
  phase: number;
  hub: boolean;
};

type Pulse = { a: number; b: number; t: number; speed: number };

export function CausalField({ className = "" }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    const readVars = () => {
      const styles = getComputedStyle(document.documentElement);
      return {
        accent: styles.getPropertyValue("--accent-rgb").trim() || "212,168,67",
        indigo: "129,140,248",
        fg: styles.getPropertyValue("--fg-rgb").trim() || "228,229,234",
      };
    };
    let palette = readVars();

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let width = 0;
    let height = 0;
    let nodes: Node[] = [];
    let pulses: Pulse[] = [];

    const nodeCount = () =>
      Math.max(34, Math.min(96, Math.floor((width * height) / 17000)));
    const linkDist = () => Math.min(width, height) * 0.24;

    const seed = () => {
      const count = nodeCount();
      nodes = Array.from({ length: count }, () => {
        const hub = Math.random() < 0.14; // a few prominent hub nodes
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 0.16,
          vy: (Math.random() - 0.5) * 0.16,
          r: hub ? 3.2 + Math.random() * 2.4 : 1.5 + Math.random() * 2.2,
          hue: Math.random() < 0.78 ? palette.accent : palette.indigo,
          phase: Math.random() * Math.PI * 2,
          hub,
        };
      });
      pulses = [];
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      seed();
    };

    let time = 0;

    const step = (delta: number) => {
      time += delta;
      ctx.clearRect(0, 0, width, height);

      // advance node positions, bounce at edges
      for (const node of nodes) {
        node.x += node.vx;
        node.y += node.vy;
        if (node.x < 0 || node.x > width) node.vx *= -1;
        if (node.y < 0 || node.y > height) node.vy *= -1;
      }

      // causal edges between nearby nodes
      const maxDist = linkDist();
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const dist = Math.hypot(dx, dy);
          if (dist < maxDist) {
            const proximity = 1 - dist / maxDist;
            const alpha = proximity * 0.46;
            // edges touching a hub glow gold; the rest stay neutral
            const hueLine = a.hub || b.hub ? palette.accent : palette.fg;
            ctx.strokeStyle = `rgba(${hueLine}, ${alpha.toFixed(3)})`;
            ctx.lineWidth = a.hub || b.hub ? 1.1 : 0.85;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }

      // occasionally launch a signal pulse along an edge
      if (!reduced && pulses.length < 18 && Math.random() < 0.12) {
        const from = Math.floor(Math.random() * nodes.length);
        let to = -1;
        let bestPick = Infinity;
        for (let j = 0; j < nodes.length; j++) {
          if (j === from) continue;
          const dist = Math.hypot(
            nodes[from].x - nodes[j].x,
            nodes[from].y - nodes[j].y,
          );
          if (dist < maxDist && Math.random() < 0.4 && dist < bestPick) {
            bestPick = dist;
            to = j;
          }
        }
        if (to >= 0) {
          pulses.push({ a: from, b: to, t: 0, speed: 0.012 + Math.random() * 0.018 });
        }
      }

      // advance + draw pulses — additive light for a real glow, with a trailing tail
      pulses = pulses.filter((p) => p.t < 1);
      ctx.globalCompositeOperation = "lighter";
      for (const pulse of pulses) {
        pulse.t += pulse.speed;
        const a = nodes[pulse.a];
        const b = nodes[pulse.b];
        if (!a || !b) continue;
        const x = a.x + (b.x - a.x) * pulse.t;
        const y = a.y + (b.y - a.y) * pulse.t;
        // motion tail
        const tailT = Math.max(0, pulse.t - 0.12);
        const tx = a.x + (b.x - a.x) * tailT;
        const ty = a.y + (b.y - a.y) * tailT;
        const tail = ctx.createLinearGradient(tx, ty, x, y);
        tail.addColorStop(0, `rgba(${palette.accent}, 0)`);
        tail.addColorStop(1, `rgba(${palette.accent}, 0.5)`);
        ctx.strokeStyle = tail;
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(x, y);
        ctx.stroke();
        // glow halo
        const glow = ctx.createRadialGradient(x, y, 0, x, y, 10);
        glow.addColorStop(0, `rgba(${palette.accent}, 0.9)`);
        glow.addColorStop(1, `rgba(${palette.accent}, 0)`);
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(x, y, 10, 0, Math.PI * 2);
        ctx.fill();
        // white-hot core
        ctx.fillStyle = `rgba(255, 250, 235, 0.95)`;
        ctx.beginPath();
        ctx.arc(x, y, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";

      // draw nodes with a soft twinkle
      for (const node of nodes) {
        const twinkle = 0.5 + 0.5 * Math.sin(time * 0.001 + node.phase);
        const glowRadius = node.r * (node.hub ? 4.2 : 3.6);
        const glow = ctx.createRadialGradient(
          node.x,
          node.y,
          0,
          node.x,
          node.y,
          glowRadius,
        );
        glow.addColorStop(0, `rgba(${node.hue}, ${(0.55 + 0.45 * twinkle).toFixed(3)})`);
        glow.addColorStop(1, `rgba(${node.hue}, 0)`);
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(node.x, node.y, glowRadius, 0, Math.PI * 2);
        ctx.fill();
        // hub ring
        if (node.hub) {
          ctx.strokeStyle = `rgba(${node.hue}, ${(0.3 + 0.25 * twinkle).toFixed(3)})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(node.x, node.y, node.r + 3.5, 0, Math.PI * 2);
          ctx.stroke();
        }
        // solid core
        ctx.fillStyle = `rgba(${node.hue}, ${node.hub ? 1 : 0.9})`;
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    let raf = 0;
    let last = performance.now();
    let running = false;

    const loop = (ts: number) => {
      const delta = Math.min(34, ts - last);
      last = ts;
      step(delta);
      raf = requestAnimationFrame(loop);
    };

    const start = () => {
      if (running || reduced) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(loop);
    };
    const stop = () => {
      running = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };

    resize();
    if (reduced) {
      // single static frame
      step(0);
    } else {
      start();
    }

    // pause when scrolled out of view
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) start();
          else stop();
        });
      },
      { threshold: 0 },
    );
    observer.observe(canvas);

    // pause when tab hidden
    const onVisibility = () => {
      if (document.hidden) stop();
      else start();
    };
    document.addEventListener("visibilitychange", onVisibility);

    const onResize = () => {
      palette = readVars();
      resize();
    };
    window.addEventListener("resize", onResize);

    return () => {
      stop();
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      aria-hidden
      style={{ width: "100%", height: "100%", display: "block" }}
    />
  );
}
