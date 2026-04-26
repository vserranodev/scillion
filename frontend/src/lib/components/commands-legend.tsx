"use client";

import React, { useState } from "react";

const COMMANDS = [
  { cmd: "/simulate",        desc: "run the model forward in time",          group: "action" },
  { cmd: "/create_stock",    desc: "add an accumulator (e.g. population)",   group: "create" },
  { cmd: "/create_flow",     desc: "add a rate that changes a stock",        group: "create" },
  { cmd: "/create_parameter",desc: "add a named constant or coefficient",    group: "create" },
  { cmd: "/update_stock",    desc: "rename or change the initial value",     group: "update" },
  { cmd: "/update_flow",     desc: "change the formula or target stock",     group: "update" },
  { cmd: "/update_parameter",desc: "change the value or formula",            group: "update" },
];

const GROUP_COLORS = {
  action: { bg: "rgba(var(--accent-rgb),0.1)",   border: "rgba(var(--accent-rgb),0.2)",  cmd: "rgba(var(--accent-rgb),0.9)",  desc: "rgba(var(--accent-rgb),0.5)"  },
  create: { bg: "rgba(var(--c-pos-rgb),0.07)",  border: "rgba(var(--c-pos-rgb),0.15)", cmd: "rgba(var(--c-pos-rgb),0.85)", desc: "rgba(var(--c-pos-rgb),0.4)"  },
  update: { bg: "rgba(var(--fg-rgb),0.04)", border: "rgba(var(--fg-rgb),0.09)", cmd: "rgba(var(--fg-rgb),0.65)", desc: "rgba(var(--fg-rgb),0.60)" },
};

export function CommandLegend() {
  const [show, setShow] = useState(false);

  return (
    <div className="px-3.5 mb-1">
      <button
        type="button"
        onClick={() => setShow(!show)}
        className="flex items-center gap-1.5 text-[9px] uppercase tracking-[0.12em] transition-all"
        style={{ color: show ? "var(--accent)" : "rgba(var(--fg-rgb),0.58)" }}
      >
        <svg
          width="7" height="7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"
          style={{ transform: show ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.15s" }}
        >
          <path d="M18 15l-6-6-6 6" />
        </svg>
        Commands
      </button>

      {show && (
        <div className="mt-2 flex flex-wrap gap-1.5 animate-in fade-in duration-150">
          {COMMANDS.map((c) => {
            const col = GROUP_COLORS[c.group as keyof typeof GROUP_COLORS];
            return (
              <span
                key={c.cmd}
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[9px] font-mono"
                style={{ background: col.bg, border: `1px solid ${col.border}` }}
              >
                <span style={{ color: col.cmd }}>{c.cmd}</span>
                <span style={{ color: col.desc, fontFamily: "inherit", fontWeight: 400 }}>{c.desc}</span>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
