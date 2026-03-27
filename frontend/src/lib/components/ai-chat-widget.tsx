"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { getAccessToken } from "@/lib/utils";
import { GoldBtn } from "./ui";
import { NoticeToast } from "./notice-toast";

type ChatRole = "user" | "assistant";

type ChatMessage = {
  role: ChatRole;
  content: string;
  createdAt: string;
};

type AgentAction = {
  action_id: string;
  tool_name: string;
  write_action: boolean;
  status: "proposed" | "executed" | "failed" | "cancelled";
  result_message?: string | null;
  parameters?: Record<string, unknown>;
};

const TOOL_LABELS: Record<string, string> = {
  create_state: "Create model",
  update_state: "Update model",
  create_stock: "Create stock",
  update_stock: "Update stock",
  create_auxiliary_variable: "Create auxiliary variable",
  update_auxiliary_variable: "Update auxiliary variable",
  create_auxiliary_variable_operand: "Add auxiliary variable operand",
  update_auxiliary_variable_operand: "Update auxiliary variable operand",
  create_flow: "Create flow",
  update_flow: "Update flow",
  create_flow_operand: "Add flow operand",
  update_flow_operand: "Update flow operand",
};

function formatActionLabel(action: AgentAction): string {
  const label = TOOL_LABELS[action.tool_name] ?? action.tool_name.replace(/_/g, " ");
  const name = typeof action.parameters?.name === "string" ? action.parameters.name : null;
  return name ? `${label}: ${name}` : label;
}

type AgentSuggestion = {
  status?: "ok" | "warning" | "critical";
  findings?: string[];
  actions?: string[];
  confidence?: number;
} | null;

type AIChatWidgetProps = {
  stateId: number;
  sessionId: string;
  targetLabel?: string;
  targetValue?: string;
  optimizationSummary?: string[];
  patternsScore?: number | null;
  latestSuggestion?: AgentSuggestion;
};

function toUserFriendlyChatError(rawError: unknown): string {
  const text = rawError instanceof Error ? rawError.message : String(rawError ?? "");
  const lower = text.toLowerCase();

  if (lower.includes("401") || lower.includes("not authenticated") || lower.includes("forbidden")) {
    return "Your session expired. Please log in again to continue chatting.";
  }
  if (lower.includes("failed to fetch") || lower.includes("networkerror") || lower.includes("network")) {
    return "I cannot reach the assistant service right now. Check your connection status.";
  }
  if (lower.includes("500") || lower.includes("timeout") || lower.includes("unavailable")) {
    return "The assistant is temporarily unavailable. Please retry in a few moments.";
  }

  return "I could not process your request right now. Please try again.";
}

function renderInline(text: string): ReactNode {
  const codeSplit = text.split(/(`[^`]+`)/g);
  return codeSplit.map((chunk, i) => {
    if (chunk.startsWith("`") && chunk.endsWith("`")) {
      return (
        <code
          key={`code-${i}`}
          className="rounded px-1 py-0.5 text-[11px]"
          style={{ background: "rgba(255,255,255,0.08)", color: "white", border: "1px solid rgba(255,255,255,0.14)" }}
        >
          {chunk.slice(1, -1)}
        </code>
      );
    }

    const boldSplit = chunk.split(/(\*\*[^*]+\*\*)/g);
    return (
      <Fragment key={`txt-${i}`}>
        {boldSplit.map((part, j) =>
          part.startsWith("**") && part.endsWith("**") ? (
            <strong key={`b-${i}-${j}`} className="font-semibold" style={{ color: "white" }}>
              {part.slice(2, -2)}
            </strong>
          ) : (
            <Fragment key={`p-${i}-${j}`}>{part}</Fragment>
          ),
        )}
      </Fragment>
    );
  });
}

function renderAssistantMessage(content: string): ReactNode {
  const lines = content.split(/\r?\n/).map((l) => l.trimEnd());
  const hasNumberedLines = lines.some((line) => /^\d+\.\s/.test(line.trim()));
  if (!hasNumberedLines) {
    return <p className="whitespace-pre-wrap">{renderInline(content)}</p>;
  }

  const intro: string[] = [];
  const items: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^\d+\.\s/.test(trimmed)) {
      items.push(trimmed.replace(/^\d+\.\s/, ""));
    } else if (items.length === 0) {
      intro.push(trimmed);
    } else {
      items[items.length - 1] = `${items[items.length - 1]} ${trimmed}`;
    }
  }

  return (
    <div className="space-y-2">
      {intro.length > 0 && (
        <p className="whitespace-pre-wrap">{renderInline(intro.join("\n"))}</p>
      )}
      {items.length > 0 && (
        <ol className="space-y-1.5 pl-4 list-decimal marker:text-white/60">
          {items.map((item, idx) => (
            <li key={`${idx}-${item.slice(0, 24)}`} className="leading-relaxed">
              {renderInline(item)}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function StatusPill({ text }: { text: string }) {
  return (
    <span
      className="inline-flex items-center rounded-full px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-[0.12em]"
      style={{ background: "rgba(255,255,255,0.045)", border: "1px solid rgba(255,255,255,0.10)", color: "white", opacity: 0.78 }}
    >
      {text}
    </span>
  );
}

function MessageTimestamp({ iso }: { iso: string }) {
  const date = new Date(iso);
  const label = Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(date);
  if (!label) return null;
  return (
    <span className="text-[10px]" style={{ color: "white", opacity: 0.45 }}>
      {label}
    </span>
  );
}

const THINKING_PHASES = [
  { after: 0,    text: "Waking up the model…" },
  { after: 1200, text: "Reading your model's state…" },
  { after: 2800, text: "Tracing the causal loops…" },
  { after: 4400, text: "Interrogating stocks and flows…" },
  { after: 6000, text: "Consulting the differential equations…" },
  { after: 7600, text: "Calibrating feedback dynamics…" },
  { after: 9200, text: "Running mental simulations…" },
  { after: 11000, text: "Almost there — drafting proposals…" },
  { after: 13000, text: "Checking coherence with existing variables…" },
  { after: 15000, text: "Still thinking… this one's complex." },
];

function AgentThinking() {
  const [phaseIdx, setPhaseIdx] = useState(0);
  const [visible, setVisible] = useState(true);
  const startRef = useRef(Date.now());

  useEffect(() => {
    const tick = setInterval(() => {
      const elapsed = Date.now() - startRef.current;
      const next = THINKING_PHASES.findLastIndex((p) => elapsed >= p.after);
      if (next !== phaseIdx) {
        setVisible(false);
        setTimeout(() => {
          setPhaseIdx(next);
          setVisible(true);
        }, 200);
      }
    }, 400);
    return () => clearInterval(tick);
  }, [phaseIdx]);

  return (
    <div className="flex items-start gap-2.5 max-w-[88%]">
      <div
        className="flex-shrink-0 h-6 w-6 rounded-full flex items-center justify-center text-[11px]"
        style={{ background: "rgba(212,168,67,0.15)", border: "1px solid rgba(212,168,67,0.3)", color: "var(--accent)" }}
      >
        ✦
      </div>
      <div
        className="rounded-lg px-3 py-2.5 flex flex-col gap-1.5"
        style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)" }}
      >
        {/* Animated dots */}
        <div className="flex items-center gap-1">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="inline-block h-1.5 w-1.5 rounded-full"
              style={{
                background: "var(--accent)",
                animation: `agentDot 1.2s ease-in-out ${i * 0.2}s infinite`,
              }}
            />
          ))}
        </div>
        {/* Phase message */}
        <p
          className="text-[11px] leading-relaxed transition-opacity duration-200"
          style={{ color: "rgba(255,255,255,0.55)", opacity: visible ? 1 : 0 }}
        >
          {THINKING_PHASES[phaseIdx].text}
        </p>
      </div>
      <style>{`
        @keyframes agentDot {
          0%, 80%, 100% { transform: scale(0.6); opacity: 0.3; }
          40% { transform: scale(1); opacity: 1; }
        }
      `}</style>
    </div>
  );
}

function AssistantBubble({ content, createdAt }: { content: string; createdAt: string }) {
  const isTask = content.toLowerCase().startsWith("task executed:");
  return (
    <div
      className="max-w-[92%] rounded-lg px-3 py-2.5"
      style={{
        background: "rgba(255,255,255,0.022)",
        border: "1px solid rgba(255,255,255,0.08)",
        color: "white",
      }}
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <StatusPill text={isTask ? "Task" : "Assistant"} />
        </div>
        <MessageTimestamp iso={createdAt} />
      </div>
      {renderAssistantMessage(content)}
    </div>
  );
}

function buildAssistantReply(
  input: string,
  props: AIChatWidgetProps,
): string {
  const normalized = input.toLowerCase();

  if (normalized.includes("optimiz") || normalized.includes("adam")) {
    if (!props.optimizationSummary || props.optimizationSummary.length === 0) {
      return "I do not have optimization data in this session yet. Run Optimize and I will summarize stability, flat parameters, and next actions.";
    }
    return `Quick optimization read: ${props.optimizationSummary.join(", ")}. I can suggest concrete learning-rate and epoch adjustments to stabilize it.`;
  }

  if (normalized.includes("sindy") || normalized.includes("pattern") || normalized.includes("r2")) {
    if (props.patternsScore == null) {
      return "I do not have a SINDy score in this session yet. Run Analyze in Patterns and I will help you decide whether to approve or tune threshold/degree.";
    }
    if (props.patternsScore < 0) {
      return `Current R2 (${props.patternsScore.toFixed(4)}) is negative. I recommend lowering threshold (for example 0.001) and starting with degree 2 for a robust first pass.`;
    }
    if (props.patternsScore < 0.8) {
      return `Current R2 (${props.patternsScore.toFixed(4)}) is below a safe approval range. Review editable equations before saving.`;
    }
    return `R2 (${props.patternsScore.toFixed(4)}) looks reasonable. If equations make business sense, you can approve and save.`;
  }

  if (normalized.includes("target") || normalized.includes("objetivo")) {
    if (!props.targetLabel || !props.targetValue) {
      return "I do not have a recent target in this session yet. Run Simulate or Optimize and I will interpret it.";
    }
    return `Current target: ${props.targetLabel} = ${props.targetValue}. I can propose a setup to maximize or stabilize this variable.`;
  }

  if (props.latestSuggestion?.findings && props.latestSuggestion.findings.length > 0) {
    const findings = props.latestSuggestion.findings.slice(0, 2).join(" | ");
    const actions = (props.latestSuggestion.actions ?? []).slice(0, 2).join(" | ");
    return `AI summary: ${findings}. Next actions: ${actions || "adjust parameters and run again."}`;
  }

  return "I can help modeling your system.";
}

export function AIChatWidget(props: AIChatWidgetProps) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingActions, setPendingActions] = useState<AgentAction[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: "assistant",
      content:
        "I am your modeling copilot. I can analyze optimize, get patterns from data, and recommend practical next steps in your simulations",
      createdAt: new Date().toISOString(),
    },
  ]);

  const statusColor = useMemo(() => {
    if (props.latestSuggestion?.status === "critical") return "var(--error)";
    if (props.latestSuggestion?.status === "warning") return "var(--accent)";
    return "var(--success)";
  }, [props.latestSuggestion?.status]);

  async function onSend(e: FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) return;

    const userMsg: ChatMessage = { role: "user", content: trimmed, createdAt: new Date().toISOString() };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setBusy(true);

    try {
      const token = getAccessToken();
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1:8000";
      const response = await fetch(`${baseUrl}/api/v1/agent/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          state_id: props.stateId,
          session_id: props.sessionId,
          message: trimmed,
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        const detail = typeof payload?.detail === "string" ? payload.detail : "Agent unavailable.";
        throw new Error(toUserFriendlyChatError(detail));
      }

      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: payload.answer ?? "No response.", createdAt: new Date().toISOString() },
      ]);
      setPendingActions(Array.isArray(payload.proposed_actions) ? payload.proposed_actions : []);
    } catch (err) {
      const friendlyError = toUserFriendlyChatError(err);
      setNotice(friendlyError);
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: `${friendlyError}\n\n${buildAssistantReply(trimmed, props)}`, createdAt: new Date().toISOString() },
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function submitControlAction(kind: "confirm" | "cancel") {
    if (pendingActions.length === 0) return;
    setBusy(true);
    try {
      const token = getAccessToken();
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1:8000";
      const response = await fetch(`${baseUrl}/api/v1/agent/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          state_id: props.stateId,
          session_id: props.sessionId,
          message: kind === "confirm" ? "confirm" : "cancel",
          confirm_action_ids: kind === "confirm" ? pendingActions.map((a) => a.action_id) : undefined,
          cancel_pending: kind === "cancel",
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(typeof payload?.detail === "string" ? payload.detail : "Action failed.");
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: payload.answer ?? "No response.", createdAt: new Date().toISOString() },
      ]);
      setPendingActions(Array.isArray(payload.proposed_actions) ? payload.proposed_actions : []);
    } catch (err) {
      setNotice(toUserFriendlyChatError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <NoticeToast message={notice} onClose={() => setNotice(null)} tone="warning" />
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-6 right-6 z-[70] h-12 w-12 rounded-full text-[18px] shadow-lg transition-transform duration-200 hover:scale-105"
        style={{ background: "var(--accent)", color: "var(--bg-base)" }}
        title="Chat IA"
      >
        ✦
      </button>

      {open && (
        <div className="fixed inset-0 z-[90] flex items-end justify-end p-4 sm:p-6">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <div
            className="relative w-full max-w-md rounded-2xl overflow-hidden"
            style={{
              background: "rgba(17, 24, 39, 0.88)",
              border: "1px solid rgba(255,255,255,0.10)",
              backdropFilter: "blur(12px)",
              boxShadow: "0 16px 44px rgba(0,0,0,0.35)",
            }}
          >
            <div className="px-3 py-2.5 flex items-center justify-between" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
              <div className="flex items-center gap-2">
                <span className="inline-block h-2 w-2 rounded-full" style={{ background: statusColor }} />
                <p className="text-[12px] font-medium tracking-[0.01em]" style={{ color: "white", opacity: 0.92 }}>Assistant <span style={{ opacity: 0.45, fontWeight: 400 }}>(Beta)</span></p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-[12px] transition-opacity"
                style={{ color: "white", opacity: 0.62 }}
              >
                ✕
              </button>
                <div> 
                  <span>Be aware that, for now, AI session restarts every time the page is refreshed.</span>
              </div>
            </div>

            <div className="h-[300px] overflow-y-auto px-3 py-2.5 space-y-2.5" ref={(el) => { if (el) el.scrollTop = el.scrollHeight; }}>
              {messages.map((message, idx) => (
                message.role === "assistant" ? (
                  <AssistantBubble
                    key={`${message.role}-${idx}`}
                    content={message.content}
                    createdAt={message.createdAt}
                  />
                ) : (
                  <div
                    key={`${message.role}-${idx}`}
                    className="ml-auto max-w-[88%] rounded-lg px-3 py-2.5"
                    style={{
                      background: "rgba(212,168,67,0.12)",
                      border: "1px solid rgba(212,168,67,0.35)",
                      color: "rgba(255,255,255,0.96)",
                    }}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <StatusPill text="You" />
                      <MessageTimestamp iso={message.createdAt} />
                    </div>
                    <p className="whitespace-pre-wrap text-[11px] leading-relaxed">{message.content}</p>
                  </div>
                )
              ))}
              {busy && <AgentThinking />}
            </div>

            {pendingActions.length > 0 && (
              <div className="px-3 pb-2 space-y-2">
                <div
                  className="rounded-lg px-3 py-2"
                  style={{ background: "rgba(245,158,11,0.12)", border: "1px solid rgba(245,158,11,0.35)", color: "white" }}
                >
                  <p className="text-[11px] font-semibold uppercase tracking-[0.08em]">Pending confirmation</p>
                  <ul className="mt-1.5 space-y-0.5">
                    {pendingActions.map((action) => (
                      <li key={action.action_id} className="flex items-center gap-1.5 text-[11px] opacity-85">
                        <span style={{ color: "rgba(245,158,11,0.9)" }}>›</span>
                        {formatActionLabel(action)}
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => { void submitControlAction("cancel"); }}
                    className="h-[32px] rounded-lg px-3 text-[11px] font-semibold"
                    style={{ background: "rgba(255,255,255,0.04)", color: "white", border: "1px solid rgba(255,255,255,0.14)" }}
                  >
                    Cancel
                  </button>
                  <GoldBtn type="button" onClick={() => { void submitControlAction("confirm"); }} disabled={busy}>
                    Confirm
                  </GoldBtn>
                </div>
              </div>
            )}

            <form onSubmit={onSend} className="px-3 pb-2.5 pt-2 flex items-end gap-2" style={{ borderTop: "1px solid var(--border-subtle)" }}>
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                placeholder="Ask about DotVector and your models."
                className="flex-1 min-h-[62px] rounded-lg px-2.5 py-2 text-[11px] transition-colors"
                style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.10)", color: "white" }}
              />
              <button
                type="submit"
                disabled={busy}
                className="h-9 w-9 flex-shrink-0 flex items-center justify-center rounded-lg transition-all duration-200 disabled:opacity-40"
                style={{ background: "var(--accent)", color: "var(--bg-base)" }}
              >
                {busy ? (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 0.7 }}>
                    <circle cx="12" cy="12" r="10" strokeDasharray="40" strokeDashoffset="10" />
                  </svg>
                ) : (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="22" y1="2" x2="11" y2="13" />
                    <polygon points="22 2 15 22 11 13 2 9 22 2" />
                  </svg>
                )}
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
