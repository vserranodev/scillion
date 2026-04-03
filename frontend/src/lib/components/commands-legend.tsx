"use client";

import React, { useState } from "react";

const COMMANDS = [
  { cmd: "/blueprint",                 desc: "Load template",      group: "action" },
  { cmd: "/simulate",                  desc: "Run simulation",     group: "action" },
  { cmd: "/optimize",                  desc: "Optimize model",     group: "action" },
  { cmd: "/create_state",              desc: "New model",          group: "create" },
  { cmd: "/create_stock",              desc: "New stock",          group: "create" },
  { cmd: "/create_flow",               desc: "New flow",           group: "create" },
  { cmd: "/create_auxiliary_variable", desc: "New variable",       group: "create" },
  { cmd: "/update_stock",              desc: "Edit stock",         group: "update" },
  { cmd: "/update_flow",               desc: "Edit flow",          group: "update" },
  { cmd: "/update_variable",           desc: "Edit variable",      group: "update" },
];

const GROUP_COLORS = {
  action: { bg: "rgba(212,168,67,0.1)",   border: "rgba(212,168,67,0.2)",  cmd: "rgba(212,168,67,0.9)",  desc: "rgba(212,168,67,0.5)"  },
  create: { bg: "rgba(74,222,128,0.07)",  border: "rgba(74,222,128,0.15)", cmd: "rgba(74,222,128,0.85)", desc: "rgba(74,222,128,0.4)"  },
  update: { bg: "rgba(255,255,255,0.04)", border: "rgba(255,255,255,0.09)",cmd: "rgba(255,255,255,0.6)", desc: "rgba(255,255,255,0.3)" },
};

export function CommandLegend() {
  const [show, setShow] = useState(false);

  return (
    <div className="px-3.5 mb-1">
      <button
        type="button"
        onClick={() => setShow(!show)}
        className="flex items-center gap-1.5 text-[9px] uppercase tracking-[0.12em] transition-all"
        style={{ color: show ? "var(--accent)" : "rgba(255,255,255,0.3)" }}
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
