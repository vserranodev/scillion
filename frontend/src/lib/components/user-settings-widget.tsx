"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { getCurrentUser, getUserSettings, updateUserSettings, getMcpToken, regenerateMcpToken, type UserSettings } from "@/lib/api";

type UserProfile = {
  email: string;
  name?: string | null;
};

const DOMAIN_OPTIONS = [
  "",
  "Finance & Unit Economics",
  "Operations & Supply Chain",
  "Workforce & HR",
  "Marketing & Growth",
  "Healthcare & Epidemiology",
  "Real Estate & Asset Management",
  "Project & Programme Management",
  "Sustainability & Energy",
];

function SettingsModal({ onClose }: { onClose: () => void }) {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [settings, setSettings] = useState<UserSettings>({ custom_instructions: "", preferred_domain: "", agent_autonomy_level: "supervised" });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [mcpToken, setMcpToken] = useState<string | null>(null);
  const [mcpUrl, setMcpUrl] = useState<string | null>(null);
  const [mcpCopied, setMcpCopied] = useState(false);
  const [mcpRegenerating, setMcpRegenerating] = useState(false);
  const [mcpOpen, setMcpOpen] = useState(false);

  useEffect(() => {
    Promise.all([getCurrentUser(), getUserSettings(), getMcpToken()])
      .then(([me, s, mcp]) => {
        if (me.data) setProfile({ email: me.data.email, name: me.data.name });
        if (s.data) setSettings({
          custom_instructions: s.data.custom_instructions ?? "",
          preferred_domain: s.data.preferred_domain ?? "",
          agent_autonomy_level: s.data.agent_autonomy_level ?? "supervised",
        });
        if (mcp.data) { setMcpToken(mcp.data.mcp_token); setMcpUrl(mcp.data.mcp_url); }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  async function handleRegenerateMcp() {
    setMcpRegenerating(true);
    const res = await regenerateMcpToken();
    if (res.data) { setMcpToken(res.data.mcp_token); setMcpUrl(res.data.mcp_url); }
    setMcpRegenerating(false);
  }

  function handleCopyMcpUrl() {
    if (!mcpUrl) return;
    navigator.clipboard.writeText(mcpUrl);
    setMcpCopied(true);
    setTimeout(() => setMcpCopied(false), 2000);
  }

  async function handleSave() {
    setSaving(true);
    setSaved(false);
    try {
      await updateUserSettings({ body: settings });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-end justify-start p-6"
      style={{ pointerEvents: "none" }}
    >
      <div
        className="relative rounded-2xl flex flex-col gap-5 p-6"
        style={{
          width: "400px",
          maxWidth: "calc(100vw - 32px)",
          pointerEvents: "auto",
          background: "var(--bg-overlay)",
          border: "1px solid rgba(var(--fg-rgb),0.09)",
          boxShadow: "0 24px 64px rgba(0,0,0,0.7), 0 0 0 1px rgba(var(--accent-rgb),0.04)",
        }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[13px] font-medium" style={{ color: "rgba(var(--fg-rgb),0.9)" }}>
              AI preferences
            </h2>
            {profile && (
              <p className="text-[11px] mt-0.5 truncate" style={{ color: "rgba(var(--fg-rgb),0.58)" }}>
                {profile.name ? `${profile.name} · ` : ""}{profile.email}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex-shrink-0 h-7 w-7 flex items-center justify-center rounded-lg text-[11px] transition-colors duration-150"
            style={{ color: "rgba(var(--fg-rgb),0.65)", border: "1px solid rgba(var(--fg-rgb),0.09)" }}
            onMouseEnter={(e) => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.8)"; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.65)"; }}
          >
            ✕
          </button>
        </div>

        {loading ? (
          <div className="text-[11px] text-center py-4" style={{ color: "rgba(var(--fg-rgb),0.58)" }}>Loading…</div>
        ) : (
          <>
            {/* Custom instructions */}
            <div className="flex flex-col gap-1.5">
              <label className="text-[10px] uppercase tracking-[0.14em] font-medium" style={{ color: "rgba(var(--fg-rgb),0.58)" }}>
                Custom instructions
              </label>
              <textarea
                rows={5}
                placeholder="e.g. Always use SI units. Prefer conservative parameter estimates. Keep explanations concise."
                value={settings.custom_instructions}
                onChange={(e) => setSettings((s) => ({ ...s, custom_instructions: e.target.value }))}
                className="resize-none rounded-xl px-3 py-2.5 text-[11px] leading-relaxed outline-none custom-scrollbar"
                style={{
                  background: "rgba(var(--fg-rgb),0.04)",
                  border: "1px solid rgba(var(--fg-rgb),0.08)",
                  color: "rgba(var(--fg-rgb),0.8)",
                }}
                maxLength={2000}
              />
              <span className="text-right text-[9px]" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>
                {(settings.custom_instructions ?? "").length} / 2000
              </span>
            </div>

            {/* Preferred domain */}
            <div className="flex flex-col gap-1.5">
              <label className="text-[10px] uppercase tracking-[0.14em] font-medium" style={{ color: "rgba(var(--fg-rgb),0.58)" }}>
                Primary domain
              </label>
              <div className="relative">
                <select
                  value={settings.preferred_domain}
                  onChange={(e) => setSettings((s) => ({ ...s, preferred_domain: e.target.value }))}
                  className="w-full rounded-xl px-3 py-2.5 text-[11px] outline-none appearance-none pr-8"
                  style={{
                    background: "rgba(var(--fg-rgb),0.04)",
                    border: "1px solid rgba(var(--fg-rgb),0.08)",
                    color: settings.preferred_domain ? "rgba(var(--fg-rgb),0.8)" : "rgba(var(--fg-rgb),0.58)",
                  }}
                >
                  {DOMAIN_OPTIONS.map((d) => (
                    <option key={d} value={d} style={{ background: "var(--bg-overlay)" }}>
                      {d || "No preference"}
                    </option>
                  ))}
                </select>
                {/* Chevron */}
                <svg
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  width="10" height="10" viewBox="0 0 24 24" fill="none"
                  stroke="rgba(var(--fg-rgb),0.58)" strokeWidth="2.5"
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </div>
            </div>

            {/* Agent autonomy */}
            <div className="flex flex-col gap-1.5">
              <label className="text-[10px] uppercase tracking-[0.14em] font-medium" style={{ color: "rgba(var(--fg-rgb),0.58)" }}>
                Agent autonomy
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {([
                  { value: "supervised", label: "Supervised", desc: "All changes require confirmation" },
                  { value: "autonomous", label: "Autonomous", desc: "All changes apply without confirmation" },
                ] as const).map(({ value, label, desc }) => {
                  const active = settings.agent_autonomy_level === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setSettings((s) => ({ ...s, agent_autonomy_level: value }))}
                      className="flex flex-col gap-1 rounded-xl px-2.5 py-2 text-left transition-all duration-150"
                      style={{
                        background: active ? "rgba(var(--accent-rgb),0.1)" : "rgba(var(--fg-rgb),0.04)",
                        border: `1px solid ${active ? "rgba(var(--accent-rgb),0.3)" : "rgba(var(--fg-rgb),0.08)"}`,
                      }}
                    >
                      <span className="text-[11px] font-medium" style={{ color: active ? "rgba(var(--accent-rgb),0.9)" : "rgba(var(--fg-rgb),0.75)" }}>
                        {label}
                      </span>
                      <span className="text-[9px] leading-snug" style={{ color: "rgba(var(--fg-rgb),0.45)" }}>
                        {desc}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* MCP Connect */}
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => setMcpOpen((o) => !o)}
                className="flex items-center gap-2 text-left"
              >
                <span className="text-[10px] uppercase tracking-[0.14em] font-medium" style={{ color: "rgba(var(--fg-rgb),0.58)" }}>
                  Connect via MCP
                </span>
                <svg
                  width="9" height="9" viewBox="0 0 24 24" fill="none"
                  stroke="rgba(var(--fg-rgb),0.4)" strokeWidth="2.5"
                  style={{ transform: mcpOpen ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 150ms" }}
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>
              {mcpOpen && (
                <div
                  className="flex flex-col gap-2 rounded-xl px-3 py-2.5"
                  style={{ background: "rgba(var(--fg-rgb),0.04)", border: "1px solid rgba(var(--fg-rgb),0.08)" }}
                >
                  <p className="text-[10px] leading-relaxed" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>
                    Connect any MCP-compatible AI into Scillion AI. Paste the URL below into your AI's MCP settings.
                  </p>
                  <div className="flex items-center gap-2">
                    <code
                      className="flex-1 text-[10px] rounded-lg px-2 py-1.5 truncate font-mono"
                      style={{ background: "rgba(var(--fg-rgb),0.06)", color: "rgba(var(--fg-rgb),0.7)", border: "1px solid rgba(var(--fg-rgb),0.06)" }}
                    >
                      {mcpUrl ?? "—"}
                    </code>
                    <button
                      type="button"
                      onClick={handleCopyMcpUrl}
                      disabled={!mcpUrl}
                      className="flex-shrink-0 h-7 px-3 rounded-lg text-[10px] font-medium transition-all duration-150"
                      style={{
                        background: mcpCopied ? "rgba(80,200,120,0.1)" : "rgba(var(--fg-rgb),0.06)",
                        border: `1px solid ${mcpCopied ? "rgba(80,200,120,0.25)" : "rgba(var(--fg-rgb),0.09)"}`,
                        color: mcpCopied ? "var(--success)" : "rgba(var(--fg-rgb),0.65)",
                      }}
                    >
                      {mcpCopied ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={handleRegenerateMcp}
                    disabled={mcpRegenerating}
                    className="self-start text-[10px] transition-colors duration-150"
                    style={{ color: mcpRegenerating ? "rgba(var(--fg-rgb),0.35)" : "rgba(var(--fg-rgb),0.45)" }}
                    onMouseEnter={(e) => { if (!mcpRegenerating) e.currentTarget.style.color = "rgba(var(--fg-rgb),0.65)"; }}
                    onMouseLeave={(e) => { if (!mcpRegenerating) e.currentTarget.style.color = "rgba(var(--fg-rgb),0.45)"; }}
                  >
                    {mcpRegenerating ? "Regenerating…" : "Regenerate token"}
                  </button>
                </div>
              )}
            </div>

            {/* Save */}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="h-8 px-5 rounded-xl text-[11px] font-medium transition-all duration-150"
                style={{
                  background: saved ? "rgba(80,200,120,0.12)" : "rgba(var(--accent-rgb),0.12)",
                  border: `1px solid ${saved ? "rgba(80,200,120,0.3)" : "rgba(var(--accent-rgb),0.25)"}`,
                  color: saved ? "rgba(100,220,140,0.9)" : "rgba(var(--accent-rgb),0.9)",
                  opacity: saving ? 0.6 : 1,
                }}
              >
                {saving ? "Saving…" : saved ? "Saved" : "Save"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function UserSettingsWidget() {
  const [open, setOpen] = useState(false);

  return (
    <>
      {/* Fixed trigger — bottom-left, symmetric to the chat widget */}
      <div className="fixed bottom-6 left-6 z-[9990]">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex items-center justify-center rounded-2xl transition-all duration-200"
          style={{
            width: "48px",
            height: "48px",
            background: open
              ? "rgba(var(--accent-rgb),0.15)"
              : "var(--bg-surface)",
            border: `1px solid ${open ? "rgba(var(--accent-rgb),0.3)" : "rgba(var(--fg-rgb),0.09)"}`,
            boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
            color: open ? "rgba(var(--accent-rgb),0.9)" : "rgba(var(--fg-rgb),0.68)",
          }}
          onMouseEnter={(e) => {
            if (!open) {
              e.currentTarget.style.color = "rgba(var(--fg-rgb),0.75)";
              e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.18)";
            }
          }}
          onMouseLeave={(e) => {
            if (!open) {
              e.currentTarget.style.color = "rgba(var(--fg-rgb),0.68)";
              e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.09)";
            }
          }}
          title="AI preferences"
          aria-label="Open AI preferences"
        >
          {/* Gear icon */}
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>
      </div>

      {open && <SettingsModal onClose={() => setOpen(false)} />}
    </>
  );
}
