"use client";

import { Fragment, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { getAccessToken } from "@/lib/utils";
import { GoldBtn } from "./ui";

type ChatRole = "user" | "assistant";

type ChatMessage = {
  role: ChatRole;
  content: string;
  createdAt: string;
};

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

  return "I can help interpret simulation, optimization (Adam), and SINDy patterns. Ask about stability, flat parameters, R2, or approval criteria.";
}

export function AIChatWidget(props: AIChatWidgetProps) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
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
        throw new Error(detail);
      }

      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: payload.answer ?? "No response.", createdAt: new Date().toISOString() },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: buildAssistantReply(trimmed, props), createdAt: new Date().toISOString() },
      ]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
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
                <p className="text-[12px] font-medium tracking-[0.01em]" style={{ color: "white", opacity: 0.92 }}>Assistant</p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-[12px] transition-opacity"
                style={{ color: "white", opacity: 0.62 }}
              >
                ✕
              </button>
            </div>

            <div className="h-[300px] overflow-y-auto px-3 py-2.5 space-y-2.5">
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
            </div>

            <form onSubmit={onSend} className="px-3 pb-2.5 pt-2 flex items-end gap-2" style={{ borderTop: "1px solid var(--border-subtle)" }}>
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask about R2, optimize, target, variables..."
                className="flex-1 min-h-[62px] rounded-lg px-2.5 py-2 text-[11px] transition-colors"
                style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.10)", color: "white" }}
              />
              <GoldBtn type="submit" disabled={busy}>{busy ? "..." : "Send"}</GoldBtn>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
