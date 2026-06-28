"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  AssistantRuntimeProvider,
  ThreadPrimitive,
  MessagePrimitive,
  TextMessagePartProvider,
  ChainOfThoughtPrimitive,
  useExternalStoreRuntime,
  useMessage,
  type ExternalStoreAdapter,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import { makeMarkdownText, CodeHeader } from "@assistant-ui/react-ui";
import { useAuiState } from "@assistant-ui/store";
import type { CodeHeaderProps } from "@assistant-ui/react-markdown";
import {
  agentChat,
  agentChatStream,
  agentHermesResult,
  saveHermesDialogue,
  getCurrentUser,
  getParameters,
  getAgentChat,
  type AgentAction,
  type ParameterRead,
  type StateRead,
  type ChatRead,
  type ActionRead,
  type ReasoningStep as ApiReasoningStep,
  type HermesDialogueRecord,
} from "@/lib/api";
import { GoldBtn } from "./ui";
import { ScillionMark } from "./scillion-mark";
import { RichBlockRenderer, type RichBlock } from "./rich-block-renderer";
import { NoticeToast } from "./notice-toast";
import { CommandList } from "./command-list";
import { ChatManager } from "./chat-manager";
import { EditStateModal } from "./edit-state-modal";
import { EditVariableModal } from "./edit-parameter-modal";
import { ActionModal } from "./action-modal";

type ChatRole = "user" | "assistant";

type SessionLogEntry = { action: AgentAction; timestamp: string };

// @assistant-ui native content part types
type ReasoningPart = { readonly type: "reasoning"; readonly text: string };
type ToolCallPart  = { readonly type: "tool-call"; readonly toolCallId: string; readonly toolName: string; readonly args: Readonly<Record<string, unknown>>; readonly argsText: string; readonly result?: unknown; readonly isError?: boolean };
type TextPart      = { readonly type: "text"; readonly text: string };
type ContentPart   = ReasoningPart | ToolCallPart | TextPart;

type HermesDialogue = {
  task: string;
  response: string;
};

const SuperuserContext = createContext(false);

type ChatMessage = {
  role: ChatRole;
  content: string;            // persisted — final answer text
  createdAt: string;
  blocks?: RichBlock[];       // persisted — simulation charts / metric cards
  appliedActions?: AgentAction[]; // persisted — executed write actions table
  parts?: ContentPart[];      // live only — reasoning + tool-call + text during streaming
  hermesDialogue?: HermesDialogue; // Hermes subagent exchange for this response
};

type ActionLocalStatus = "pending" | "accepted" | "rejected";

const ENTITY_LABELS: Record<string, string> = {
  create_state: "Model",
  update_state: "Model",
  create_parameter: "Parameter",
  update_parameter: "Parameter",
  schedule_operation: "Operation",
  create_action: "Action",
};

const EDITABLE_TOOLS = new Set(["create_parameter", "update_parameter", "create_action"]);

function getActionParams(
  action: AgentAction,
  parameters: Array<{id: number; name: string}>,
  _allPendingActions?: AgentAction[],
): Array<{label: string; value: string; code?: boolean}> {
  const p = action.parameters ?? {};
  const result: Array<{label: string; value: string; code?: boolean}> = [];
  const t = action.tool_name;

  if (t === "create_action") {
    if (p.method) result.push({ label: "method", value: String(p.method) });
    if (p.url) result.push({ label: "url", value: String(p.url) });
    if (p.trigger_condition && typeof p.trigger_condition === "object") {
      const tc = p.trigger_condition as Record<string, unknown>;
      result.push({ label: "trigger", value: `${tc.parameter} ${tc.operator} ${tc.value}` });
    }
    if (p.description) result.push({ label: "description", value: String(p.description) });
    return result;
  }
  if (p.kind) result.push({ label: "kind", value: String(p.kind) });
  const displayValue = p.value;
  if (displayValue != null) result.push({ label: "value", value: String(displayValue) });
  if (p.operation) result.push({ label: "operation", value: String(p.operation), code: true });
  if (p.description) result.push({ label: "description", value: String(p.description) });

  // Show target parameter
  if (p.parameter_id) {
    const param = parameters.find(p2 => p2.id === p.parameter_id);
    if (param) result.push({ label: "parameter", value: param.name });
  }

  void t; // tool_name used for ENTITY_LABELS lookup, not needed here
  return result;
}

function ActionCard({
  action,
  localStatus,
  parameters,
  onAccept,
  onReject,
  onEdit,
  allPendingActions,
}: {
  action: AgentAction;
  localStatus: "pending" | "accepted" | "rejected";
  parameters: Array<{id: number; name: string}>;
  onAccept: () => void;
  onReject: () => void;
  onEdit: () => void;
  allPendingActions?: AgentAction[];
}) {
  const isCreate = action.tool_name.startsWith("create_");
  const entityLabel = ENTITY_LABELS[action.tool_name] ?? action.tool_name.replace(/_/g, " ");
  const name = typeof action.parameters?.name === "string" ? action.parameters.name : null;
  const params = getActionParams(action, parameters, allPendingActions);
  const canEdit = EDITABLE_TOOLS.has(action.tool_name);

  const isRejected = localStatus === "rejected";

  const statusStripe =
    localStatus === "accepted" ? "rgba(var(--c-pos-rgb),0.65)" :
    localStatus === "rejected" ? "rgba(var(--fg-rgb),0.07)" :
    "linear-gradient(90deg,rgba(var(--accent-rgb),0.7),rgba(var(--accent-rgb),0.2))";

  // For update actions show current → new value inline if value param exists
  const valueParam = params.find(p => p.label.toLowerCase() === "value" || p.label.toLowerCase() === "initial value");
  const otherParams = params.filter(p => p !== valueParam);

  return (
    <div
      className="rounded-xl overflow-hidden transition-all"
      style={{
        background: localStatus === "accepted"
          ? "rgba(var(--c-pos-rgb),0.035)"
          : localStatus === "rejected"
            ? "rgba(var(--fg-rgb),0.02)"
            : "rgba(var(--fg-rgb),0.025)",
        border: `1px solid ${
          localStatus === "accepted"
            ? "rgba(var(--c-pos-rgb),0.14)"
            : localStatus === "rejected"
              ? "rgba(var(--fg-rgb),0.04)"
              : "rgba(var(--fg-rgb),0.07)"}`,
        opacity: isRejected ? 0.35 : 1,
        transition: "opacity 0.2s, border-color 0.2s, background 0.2s",
      }}
    >
      {/* Left accent bar */}
      <div className="flex">
        <div className="w-[3px] flex-shrink-0 rounded-l-xl"
          style={{ background: statusStripe, minHeight: "100%" }} />

        <div className="flex-1 px-3.5 pt-3 pb-3">
          {/* Type label + name row */}
          <div className="flex items-start justify-between gap-2 mb-2">
            <div className="min-w-0 flex-1">
              <div className="text-[8px] font-semibold uppercase tracking-[0.13em] mb-1"
                style={{ color: isCreate ? "rgba(var(--accent-rgb),0.6)" : "rgba(var(--fg-rgb),0.38)" }}>
                {isCreate ? "+" : "↗"} {entityLabel}
              </div>
              <div className="text-[13px] font-semibold leading-tight truncate font-mono"
                style={{
                  color: isRejected ? "rgba(var(--fg-rgb),0.4)" : "rgba(var(--fg-rgb),0.88)",
                  textDecoration: isRejected ? "line-through" : "none",
                }}>
                {name ?? action.tool_name.replace(/_/g, " ")}
              </div>
            </div>
            {localStatus === "accepted" && (
              <div className="flex-shrink-0 h-5 w-5 rounded-full flex items-center justify-center"
                style={{ background: "rgba(var(--c-pos-rgb),0.12)", color: "rgba(var(--c-pos-rgb),0.9)" }}>
                <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </div>
            )}
          </div>

          {/* Value highlight for updates */}
          {!isRejected && valueParam && !isCreate && (
            <div className="flex items-center gap-1.5 mb-2.5 px-2.5 py-1.5 rounded-lg"
              style={{ background: "rgba(var(--fg-rgb),0.03)", border: "1px solid rgba(var(--fg-rgb),0.05)" }}>
              <span className="text-[11px] font-mono" style={{ color: "rgba(var(--fg-rgb),0.45)" }}>
                {/* show old value if available, else just new */}
                {valueParam.value}
              </span>
            </div>
          )}

          {/* Other parameters */}
          {!isRejected && otherParams.length > 0 && (
            <div className="space-y-1.5 mb-2.5">
              {otherParams.map((param, i) => (
                <div key={i} className="flex items-start gap-2">
                  <span className="text-[8px] font-semibold uppercase tracking-[0.1em] flex-shrink-0 pt-0.5 min-w-[48px]"
                    style={{ color: "rgba(var(--fg-rgb),0.38)" }}>
                    {param.label}
                  </span>
                  {param.code ? (
                    <code className="text-[10px] font-mono rounded-md px-2 py-0.5 leading-snug flex-1 min-w-0 break-all"
                      style={{ background: "rgba(var(--accent-rgb),0.07)", color: "rgba(var(--accent-rgb),0.85)", border: "1px solid rgba(var(--accent-rgb),0.12)" }}>
                      {param.value}
                    </code>
                  ) : (
                    <span className="text-[11px] leading-snug flex-1 font-mono" style={{ color: "rgba(var(--fg-rgb),0.72)" }}>
                      {param.value}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Action buttons */}
          <div className="flex items-center gap-1.5">
            {localStatus !== "rejected" ? (
              <>
                <button type="button" onClick={onAccept}
                  className="flex-1 h-[24px] rounded-lg text-[10px] font-medium transition-all duration-150"
                  style={{
                    background: localStatus === "accepted" ? "rgba(var(--c-pos-rgb),0.12)" : "rgba(var(--c-pos-rgb),0.06)",
                    color: localStatus === "accepted" ? "rgba(var(--c-pos-rgb),1)" : "rgba(var(--c-pos-rgb),0.6)",
                    border: `1px solid ${localStatus === "accepted" ? "rgba(var(--c-pos-rgb),0.28)" : "rgba(var(--c-pos-rgb),0.12)"}`,
                  }}
                  onMouseEnter={e => { if (localStatus !== "accepted") { e.currentTarget.style.background = "rgba(var(--c-pos-rgb),0.1)"; e.currentTarget.style.color = "rgba(var(--c-pos-rgb),0.9)"; } }}
                  onMouseLeave={e => { if (localStatus !== "accepted") { e.currentTarget.style.background = "rgba(var(--c-pos-rgb),0.06)"; e.currentTarget.style.color = "rgba(var(--c-pos-rgb),0.6)"; } }}>
                  {localStatus === "accepted" ? "Accepted" : "Accept"}
                </button>
                <button type="button" onClick={onReject}
                  className="h-[24px] px-3 rounded-lg text-[10px] transition-all duration-150"
                  style={{ color: "rgba(var(--fg-rgb),0.28)", border: "1px solid rgba(var(--fg-rgb),0.07)", background: "transparent" }}
                  onMouseEnter={e => { e.currentTarget.style.color = "rgba(255,80,80,0.65)"; e.currentTarget.style.borderColor = "rgba(255,80,80,0.2)"; }}
                  onMouseLeave={e => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.28)"; e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.07)"; }}>
                  Reject
                </button>
                {canEdit && (
                  <button type="button" onClick={onEdit}
                    className="h-[24px] w-[24px] flex-shrink-0 rounded-lg flex items-center justify-center transition-all duration-150"
                    style={{ color: "rgba(var(--fg-rgb),0.35)", border: "1px solid rgba(var(--fg-rgb),0.06)" }}
                    onMouseEnter={e => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.6)"; e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.12)"; }}
                    onMouseLeave={e => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.35)"; e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.06)"; }}
                    title="Edit">
                    <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                    </svg>
                  </button>
                )}
              </>
            ) : (
              <button type="button" onClick={onAccept}
                className="h-[24px] px-3 rounded-lg text-[9.5px] font-medium transition-all duration-150"
                style={{ color: "rgba(var(--fg-rgb),0.45)", border: "1px solid rgba(var(--fg-rgb),0.07)" }}
                onMouseEnter={e => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.7)"; e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.14)"; }}
                onMouseLeave={e => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.45)"; e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.07)"; }}>
                Undo
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}


type AgentSuggestion = {
  status?: "ok" | "warning" | "critical";
  findings?: string[];
  actions?: string[];
  confidence?: number;
} | null;

export type AIChatWidgetProps = {
  stateId: number | null;
  sessionId: string;
  chatId?: number;
  chatName?: string;
  targetLabel?: string;
  targetValue?: string;
  optimizationSummary?: string[];
  patternsScore?: number | null;
  latestSuggestion?: AgentSuggestion;
  onDataChanged?: () => void | Promise<void>;
  showChatManager?: boolean;
  initialMessage?: string;
  initialOpen?: boolean;
  zIndex?: number;
  operationId?: number;
  onActionSaved?: (action: ActionRead) => void;
  onClose?: () => void;
  onMinimize?: (minimized: boolean) => void;
  forceExpanded?: boolean;
  openTrigger?: number;
  openMessage?: string;
};

function UserFriendlyChatError(rawError: unknown): string {
  const text = rawError instanceof Error ? rawError.message : String(rawError ?? "");
  const lower = text.toLowerCase();

  if (lower.includes("401") || lower.includes("not authenticated") || lower.includes("forbidden")) {
    return "Your session expired. Please log in again to continue.";
  }
  if (lower.includes("failed to fetch") || lower.includes("networkerror") || lower.includes("network")) {
    return "Can't reach the server right now. Check your connection and try again.";
  }
  if (lower.includes("500") || lower.includes("timeout") || lower.includes("unavailable")) {
    return "The server is temporarily unavailable. Please retry in a moment.";
  }
  if (lower.includes("foreign key") || lower.includes("integrity") || lower.includes("constraint")) {
    return "This item is still being used elsewhere and can't be removed. Remove dependent items first.";
  }
  if (lower.includes("not found") || lower.includes("404")) {
    return "The item you're trying to change no longer exists. Refresh the page and try again.";
  }
  if (lower.includes("unique") || lower.includes("duplicate") || lower.includes("already exists")) {
    return "Something with that name already exists. Please choose a different name.";
  }
  if (lower.includes("operand") || lower.includes("operation")) {
    return "The model structure is incomplete — a formula is missing a required input. Please review and try again.";
  }
  if (lower.includes("recursion") || lower.includes("graph")) {
    return "The request was too complex to process. Try breaking it into smaller steps.";
  }

  return "Something went wrong. Please try again or rephrase your request.";
}

function getAuthHeaders(): Record<string, string> {
  const token = localStorage.getItem("scillion_access_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function agentChatApi(body: {
  chat_id?: number;
  state_id: number | null;
  session_id: string;
  message: string;
  confirm_action_ids?: string[];
  cancel_pending?: boolean;
}) {
  return agentChat({ body: { ...body, state_id: body.state_id as number }, headers: getAuthHeaders() });
}

// ── Entity colour tokens injected by the LLM (§stateful: §stateless: §param:) ─
const ENTITY_COLOURS: Record<string, string> = {
  stateful:  "rgba(var(--c-amber-rgb),0.95)",
  stateless: "rgba(96,165,250,0.95)",
  param:     "rgba(96,165,250,0.95)",
};

function EntityCode({ children, node: _node, ...rest }: React.ComponentPropsWithoutRef<"code"> & { node?: unknown }) {
  const raw = typeof children === "string" ? children : "";
  const match = raw.match(/^§(stateful|stateless|param):(.+)$/);
  if (match) {
    const textColor = ENTITY_COLOURS[match[1]];
    const borderColor = textColor.replace(",0.95)", ",0.30)");
    return (
      <span
        style={{
          color: textColor,
          fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace",
          fontWeight: 600,
          fontSize: "0.875em",
          background: "rgba(var(--fg-rgb),0.08)",
          border: `1px solid ${borderColor}`,
          borderRadius: "4px",
          padding: "1px 5px 2px",
          whiteSpace: "nowrap",
          display: "inline",
          letterSpacing: "0.01em",
        }}
      >
        {match[2]}
      </span>
    );
  }
  // Fall through — preserve all props so fenced code blocks render correctly
  return <code {...rest}>{children}</code>;
}

// ── Markdown renderer via @assistant-ui/react-ui ──────────────────────────────
const MarkdownText = makeMarkdownText({
  className: "text-[12.5px] leading-relaxed",
  components: {
    // Hide the language label on unlabelled fences — assistant-ui defaults to "unknown"
    CodeHeader: (props: CodeHeaderProps) => (
      <CodeHeader {...props} language={props.language === "unknown" ? "" : props.language} />
    ),
    code: EntityCode,
    table: (p: React.HTMLAttributes<HTMLTableElement>) => <table {...p} className="w-full text-[11.5px] font-mono border-collapse my-2" />,
    thead: (p: React.HTMLAttributes<HTMLTableSectionElement>) => <thead {...p} style={{ borderBottom: "1px solid rgba(var(--fg-rgb),0.12)" }} />,
    th: (p: React.ThHTMLAttributes<HTMLTableCellElement>) => <th {...p} className="text-left px-3 py-1 font-semibold" style={{ color: "rgba(var(--fg-rgb),0.55)" }} />,
    td: (p: React.TdHTMLAttributes<HTMLTableCellElement>) => <td {...p} className="px-3 py-1" style={{ color: "rgba(var(--fg-rgb),0.8)", borderBottom: "1px solid rgba(var(--fg-rgb),0.05)" }} />,
  },
});

const MSG_TIMESTAMP_FMT = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });

// ── Quick actions: shown in the welcome state and as chips below the composer ─

type QuickAction = {
  id: string;
  icon: ReactNode;
  label: string;
  description: string;
  prompt?: string;
  cmd?: string;
  immediate?: boolean;
};

const QUICK_ACTIONS: QuickAction[] = [
  {
    id: "build",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <line x1="12" y1="12" x2="4" y2="5"/><line x1="12" y1="12" x2="20" y2="5"/>
        <line x1="12" y1="12" x2="21" y2="13"/><line x1="12" y1="12" x2="6" y2="20"/>
        <line x1="4" y1="5" x2="20" y2="5"/><line x1="20" y1="5" x2="21" y2="13"/>
        <circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none"/>
        <circle cx="4" cy="5" r="1.8" fill="currentColor" stroke="none"/>
        <circle cx="20" cy="5" r="1.8" fill="currentColor" stroke="none"/>
        <circle cx="21" cy="13" r="1.8" fill="currentColor" stroke="none"/>
      </svg>
    ),
    label: "Build a model",
    description: "Design a system from scratch with AI guidance",
    prompt: "I want to build a new causal dynamics model from scratch. Start by asking me what kind of system I want to model — give me 4–5 concrete domain examples to choose from.",
    immediate: true,
  },
  {
    id: "simulate",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
      </svg>
    ),
    label: "Run simulation",
    description: "Execute and analyse your current model",
    prompt: "Run a simulation of my model and give me a concise analysis of the results.",
    immediate: true,
  },
  {
    id: "calibrate",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
        <circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>
        <line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/>
        <line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/>
      </svg>
    ),
    label: "Calibrate model",
    description: "Close the gap between simulation and reality",
    prompt: "I want to calibrate my model against real observed data. Ask me which variables I have measurements for and what values they show, then run a calibration and tell me which parameters to adjust and by how much.",
    immediate: true,
  },
  {
    id: "explain",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
      </svg>
    ),
    label: "Explain my model",
    description: "Get a plain-language summary of your structure",
    prompt: "Explain my current model: what each stateful parameter accumulates, what stateless functions compute, and how they connect. Keep it concise and accessible.",
    immediate: true,
  },
  {
    id: "operation",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="16" y="16" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="9" y="2" width="6" height="6" rx="1"/>
        <path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3"/><path d="M12 12V8"/>
      </svg>
    ),
    label: "Schedule operation",
    description: "Set up a recurring scheduled run",
    prompt: "I want to schedule a recurring operation for my model. Ask me when to start (date and time), the timestep unit (hour/day/week/month/quarter/year) and how many steps per run. Then set it up.",
    immediate: true,
  },
  {
    id: "parameter",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
      </svg>
    ),
    label: "Add parameter",
    description: "Stateful or stateless",
    cmd: "create_parameter",
  },
];

// ── Welcome screen (shown when chat has no real conversation yet) ─────────────

function WelcomeScreen({ onAction }: { onAction: (a: QuickAction) => void }) {
  const featured = QUICK_ACTIONS.slice(0, 4);
  return (
    <div className="w-full px-6 py-10 select-none text-center">

      {/* brand crest */}
      <div className="flex justify-center mb-3">
        <div className="relative">
          <div className="absolute inset-0 blur-xl" aria-hidden
            style={{ background: "radial-gradient(circle, rgba(var(--accent-rgb),0.28), transparent 70%)" }} />
          <div className="relative" style={{ color: "var(--accent)" }}>
            <ScillionMark variant="crest" size={46} strokeWidth={1.05} />
          </div>
        </div>
      </div>

      <h2 className="text-[14px] font-semibold mb-1" style={{ color: "rgba(var(--fg-rgb),0.9)", letterSpacing: "-0.01em" }}>
        Prometheus
      </h2>
      <p className="text-[10.5px] mb-7" style={{ color: "rgba(var(--fg-rgb),0.55)", maxWidth: 220, margin: "0 auto 28px" }}>
        Design, simulate and understand your dynamics model
      </p>

      {/* Action cards grid — mx-auto in block context is the reliable center */}
      <div className="grid grid-cols-2 gap-2" style={{ maxWidth: 320, margin: "0 auto" }}>
        {featured.map((action) => (
          <button
            key={action.id}
            type="button"
            onClick={() => onAction(action)}
            className="text-left rounded-2xl px-3.5 py-3 transition-all duration-200 group"
            style={{
              background: "rgba(var(--fg-rgb),0.025)",
              border: "1px solid rgba(var(--fg-rgb),0.07)",
            }}
            onMouseEnter={e => {
              e.currentTarget.style.background = "rgba(var(--accent-rgb),0.06)";
              e.currentTarget.style.borderColor = "rgba(var(--accent-rgb),0.22)";
              e.currentTarget.style.boxShadow = "0 0 20px rgba(var(--accent-rgb),0.06)";
            }}
            onMouseLeave={e => {
              e.currentTarget.style.background = "rgba(var(--fg-rgb),0.025)";
              e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.07)";
              e.currentTarget.style.boxShadow = "none";
            }}
          >
            <div className="mb-2 flex items-center" style={{ color: "var(--accent)", opacity: 0.8, height: 20 }}>
              {action.icon}
            </div>
            <div className="text-[11px] font-semibold mb-0.5" style={{ color: "rgba(var(--fg-rgb),0.85)" }}>
              {action.label}
            </div>
            <div className="text-[9.5px] leading-snug" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>
              {action.description}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

// ── Quick-chip strip (shown below composer when conversation is short) ─────────

function QuickChips({ onAction }: { onAction: (a: QuickAction) => void }) {
  return (
    <div className="flex items-center gap-1.5 pb-2 overflow-x-auto" style={{ scrollbarWidth: "none" }}>
      {QUICK_ACTIONS.map((action) => (
        <div key={action.id} className="relative flex-shrink-0 group">
          {/* Tooltip */}
          <div
            className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2 py-1 rounded-lg text-[10px] whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-150 z-10"
            style={{
              background: "var(--bg-overlay)",
              border: "1px solid var(--border-default)",
              color: "rgba(var(--fg-rgb),0.70)",
            }}
          >
            {action.description}
          </div>
          <button
            type="button"
            onClick={() => onAction(action)}
            className="inline-flex items-center gap-1.5 h-[26px] px-2.5 rounded-full text-[10px] font-medium transition-all duration-150 whitespace-nowrap"
            style={{
              background: "rgba(var(--fg-rgb),0.04)",
              border: "1px solid rgba(var(--fg-rgb),0.08)",
              color: "rgba(var(--fg-rgb),0.5)",
            }}
            onMouseEnter={e => {
              e.currentTarget.style.background = "rgba(var(--accent-rgb),0.08)";
              e.currentTarget.style.borderColor = "rgba(var(--accent-rgb),0.25)";
              e.currentTarget.style.color = "rgba(var(--accent-rgb),0.9)";
            }}
            onMouseLeave={e => {
              e.currentTarget.style.background = "rgba(var(--fg-rgb),0.04)";
              e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.08)";
              e.currentTarget.style.color = "rgba(var(--fg-rgb),0.5)";
            }}
          >
            <span className="flex items-center flex-shrink-0" style={{ opacity: 0.75 }}>{action.icon}</span>
            {action.label}
          </button>
        </div>
      ))}
    </div>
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
    <span className="text-[10px]" style={{ color: "var(--fg)", opacity: 0.45 }}>
      {label}
    </span>
  );
}

/** Shared animation styles used across message components */
const MSG_STYLES = `
  @keyframes dvThinkPulse { 0%,100%{opacity:.2} 50%{opacity:1} }
  @keyframes dvThinkIn { from{opacity:0;transform:translateX(-4px)} to{opacity:1;transform:translateX(0)} }
  @keyframes dvMsgIn { from{opacity:0;transform:translateY(7px)} to{opacity:1;transform:translateY(0)} }
  @keyframes dvScan { 0%{transform:translateX(-100%)} 100%{transform:translateX(350%)} }
  @keyframes dvUserIn { from{opacity:0;transform:translateY(6px) scale(0.98)} to{opacity:1;transform:translateY(0) scale(1)} }
  @keyframes dvAssistIn { from{opacity:0;transform:translateY(8px)} to{opacity:1;transform:translateY(0)} }
  .dv-think-line { animation: dvThinkIn 0.15s ease-out forwards; }
  .dv-msg-in { animation: dvMsgIn 0.28s cubic-bezier(0.16,1,0.3,1) both; }
  .dv-user-in { animation: dvUserIn 0.22s cubic-bezier(0.16,1,0.3,1) both; }
  .dv-assist-in { animation: dvAssistIn 0.28s cubic-bezier(0.16,1,0.3,1) both; }
  .aui-text-running::after { font-size: 6px; vertical-align: middle; margin-left: 2px; }
`;

function parseToolBlocks(text: string): { cleanText: string; toolBlocks: string[] } {
  const toolBlocks: string[] = [];
  const cleanText = text
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/g, (m) => { toolBlocks.push(m); return ""; })
    .replace(/<tool_response>[\s\S]*?<\/tool_response>/g, (m) => { toolBlocks.push(m); return ""; })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { cleanText, toolBlocks };
}

function ToolCallSteps({ blocks }: { blocks: string[] }) {
  const [expanded, setExpanded] = useState(false);
  if (!blocks.length) return null;
  return (
    <div className="mb-2.5">
      <button type="button" onClick={() => setExpanded(v => !v)}
        className="flex items-center gap-1.5 transition-opacity hover:opacity-70">
        <span className="text-[9px] uppercase tracking-[0.1em]" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>
          {blocks.length} tool {blocks.length === 1 ? "call" : "calls"}
        </span>
        <svg width="7" height="7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
          style={{ color: "rgba(var(--fg-rgb),0.15)", transform: expanded ? "rotate(90deg)" : "none", transition: "transform 0.15s" }}>
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </button>
      {expanded && (
        <div className="mt-1.5 pl-3 space-y-2" style={{ borderLeft: "1px solid rgba(var(--fg-rgb),0.05)" }}>
          {blocks.map((block, i) => (
            <pre key={i} className="text-[9px] font-mono whitespace-pre-wrap break-all leading-relaxed"
              style={{ color: "rgba(var(--fg-rgb),0.25)" }}>{block}</pre>
          ))}
        </div>
      )}
    </div>
  );
}


// Own accordion — reads content parts directly, no @assistant-ui scope dependency.
// Defined outside AssistantMessageInner for stable reference.
type AuiPart = { type: string; text?: string; argsText?: string };
function ChainOfThoughtInline({ parts, isRunning, liveText }: { parts: AuiPart[]; isRunning: boolean; liveText?: string }) {
  const [expanded, setExpanded] = useState(false);
  const cotParts = parts.filter((p: AuiPart) => p.type === "reasoning" || p.type === "tool-call");
  const isDelegating = isRunning && cotParts.some(p => p.type === "tool-call" && (p as ToolCallPart).toolName === "delegate_to_subagent");
  // Show while running (always) or when done if there are tool/reasoning steps
  if (!cotParts.length && !isRunning) return null;

  return (
    <div className="mb-2">
      <button type="button" onClick={() => setExpanded(v => !v)}
        className="flex items-center gap-1.5 transition-opacity hover:opacity-70">
        <div className="flex-shrink-0 w-1 h-1 rounded-full" style={{
          background: isDelegating ? "var(--status-notification)" : isRunning ? "var(--accent)" : "rgba(var(--fg-rgb),0.25)",
          animation: isRunning ? "dvThinkPulse 0.85s ease-in-out infinite" : "none",
        }} />
        <span className="text-[10px]" style={{ color: isRunning ? "rgba(var(--fg-rgb),0.4)" : "rgba(var(--fg-rgb),0.25)" }}>
          {isDelegating ? "Consulting subagent…" : isRunning ? "Thinking…" : (expanded ? "Hide reasoning" : `${cotParts.length} step${cotParts.length === 1 ? "" : "s"}`)}
        </span>
        <svg width="5" height="5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
          style={{ color: "rgba(var(--fg-rgb),0.15)", transform: expanded ? "rotate(90deg)" : "none", transition: "transform 0.15s" }}>
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </button>
      {expanded && (
        <div className="mt-1.5 ml-3 py-0.5 space-y-0.5" style={{ borderLeft: "1px solid rgba(var(--fg-rgb),0.05)" }}>
          {cotParts.map((p: AuiPart, i: number) => (
            p.type === "reasoning" ? (
              <p key={i} className="text-[10.5px] leading-relaxed px-2.5 py-0.5" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>
                {(p as { type: "reasoning"; text: string }).text}
              </p>
            ) : p.type === "tool-call" ? (
              <div key={i} className="flex items-center gap-1.5 px-2.5 py-0.5">
                <div className="w-0.5 h-0.5 rounded-full flex-shrink-0" style={{ background: "rgba(var(--accent-rgb),0.45)" }} />
                <code className="text-[10px] font-mono" style={{ color: "rgba(var(--fg-rgb),0.45)" }}>
                  {(p as { type: "tool-call"; argsText: string }).argsText}
                </code>
              </div>
            ) : null
          ))}
          {/* Live text preview when streaming with no tool steps yet */}
          {isRunning && !cotParts.length && liveText && (
            <p className="text-[10.5px] leading-relaxed px-2.5 py-0.5" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>
              {liveText}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function HermesDialogueBlock({ dialogue }: { dialogue: HermesDialogue }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={() => setExpanded(v => !v)}
        className="flex items-center gap-1.5 transition-opacity hover:opacity-80"
        style={{ color: "rgba(var(--fg-rgb),0.4)", fontSize: "11px" }}
      >
        <svg
          width="10" height="10" viewBox="0 0 10 10" fill="none"
          style={{ transform: expanded ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s ease", flexShrink: 0 }}
        >
          <path d="M2 3.5L5 6.5L8 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
        Hermes dialogue
      </button>
      {expanded && (
        <div
          className="mt-1.5 rounded-lg overflow-hidden"
          style={{ border: "1px solid rgba(var(--fg-rgb),0.08)", background: "rgba(var(--fg-rgb),0.025)" }}
        >
          <div className="px-3 py-2" style={{ borderBottom: "1px solid rgba(var(--fg-rgb),0.07)" }}>
            <span className="block text-[9px] uppercase tracking-wider mb-1" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>
              Prometheus asked
            </span>
            <p className="text-[11.5px] leading-relaxed" style={{ color: "rgba(var(--fg-rgb),0.65)" }}>
              {dialogue.task}
            </p>
          </div>
          <div className="px-3 py-2">
            <span className="block text-[9px] uppercase tracking-wider mb-1" style={{ color: "rgba(var(--fg-rgb),0.35)" }}>
              Hermes replied
            </span>
            <p className="text-[11.5px] leading-relaxed whitespace-pre-wrap" style={{ color: "rgba(var(--fg-rgb),0.65)" }}>
              {dialogue.response}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

// Stable component — defined outside AssistantMessageInner so its reference never changes.
// Must be stable because MessagePrimitive.Content wraps it in ChainOfThoughtByIndicesProvider;
// a new component reference on each render would remount the provider and reset scope state.
function ChainOfThoughtBlock() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const collapsed = useAuiState((s: any) => s?.chainOfThought?.collapsed ?? true);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const status = useAuiState((s: any) => s?.chainOfThought?.status);
  const isRunning = status?.type === "running";

  return (
    <ChainOfThoughtPrimitive.Root className="mb-3">
      <ChainOfThoughtPrimitive.AccordionTrigger className="flex items-center gap-1.5 cursor-pointer transition-opacity hover:opacity-70">
        <div className="flex-shrink-0 w-1.5 h-1.5 rounded-full" style={{
          background: isRunning ? "var(--accent)" : "rgba(var(--fg-rgb),0.2)",
          animation: isRunning ? "dvThinkPulse 0.85s ease-in-out infinite" : "none",
        }} />
        <span className="text-[10px]" style={{ color: isRunning ? "rgba(var(--fg-rgb),0.45)" : "rgba(var(--fg-rgb),0.28)" }}>
          {isRunning ? "Thinking…" : (collapsed ? "View reasoning" : "Hide reasoning")}
        </span>
        <svg width="5" height="5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
          style={{ color: "rgba(var(--fg-rgb),0.15)", transform: collapsed ? "none" : "rotate(90deg)", transition: "transform 0.15s", flexShrink: 0 }}>
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </ChainOfThoughtPrimitive.AccordionTrigger>
      <ChainOfThoughtPrimitive.Parts
        components={{
          Reasoning: ({ text }) => (
            <p className="text-[10.5px] leading-relaxed py-0.5 px-2.5" style={{ color: "rgba(var(--fg-rgb),0.38)" }}>{text}</p>
          ),
          tools: {
            Fallback: ({ argsText }) => (
              <div className="flex items-center gap-1.5 py-0.5 px-2.5">
                <div className="w-1 h-1 rounded-full flex-shrink-0" style={{ background: "rgba(var(--accent-rgb),0.45)" }} />
                <code className="text-[10px] font-mono" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>{argsText}</code>
              </div>
            ),
          },
          Layout: ({ children }) => (
            <div className="mt-1.5 ml-3 py-1 space-y-0.5" style={{ borderLeft: "1px solid rgba(var(--fg-rgb),0.05)" }}>
              {children}
            </div>
          ),
        }}
      />
    </ChainOfThoughtPrimitive.Root>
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

// ── Module-level message components (must be outside AIChatWidget for hooks) ──

function UserMessageInner() {
  const message = useMessage();
  const text = message.content
    .filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text).join("");
  return (
    <MessagePrimitive.Root className="flex justify-end mb-4 group dv-user-in">
      <div style={{ maxWidth: "78%" }}>
        <div
          className="rounded-[18px] rounded-tr-[4px] px-4 py-2.5 text-[12.5px] leading-relaxed whitespace-pre-wrap break-words"
          style={{
            background: "linear-gradient(135deg, rgba(var(--accent-rgb),0.22) 0%, rgba(var(--accent-rgb),0.11) 100%)",
            border: "1px solid rgba(var(--accent-rgb),0.30)",
            color: "rgba(var(--fg-rgb),0.93)",
            overflowWrap: "anywhere",
            boxShadow: "0 2px 16px rgba(var(--accent-rgb),0.10), inset 0 1px 0 rgba(var(--fg-rgb),0.06)",
          }}
        >
          {text}
        </div>
        <div className="mt-1 flex justify-end pr-0.5">
          <span className="text-[9px] opacity-0 group-hover:opacity-40 transition-opacity duration-200" style={{ color: "rgba(var(--fg-rgb),0.6)" }}>
            {MSG_TIMESTAMP_FMT.format(new Date(message.createdAt))}
          </span>
        </div>
      </div>
    </MessagePrimitive.Root>
  );
}

function AppliedActionsLog({ actions }: { actions: AgentAction[] }) {
  const writes = actions.filter(a => a.write_action);
  if (!writes.length) return null;
  function describe(a: AgentAction): string {
    const pl = (a.payload ?? {}) as Record<string, unknown>;
    if (typeof pl.human_summary === "string") return pl.human_summary;
    const p = a.parameters ?? {};
    const label = ENTITY_LABELS[a.tool_name] ?? a.tool_name.replace(/_/g, " ");
    return `${label}${typeof p.name === "string" ? ` ${p.name}` : ""}`;
  }
  const failed = writes.filter(a => a.status === "failed").length;
  return (
    <div className="mt-1 rounded-xl overflow-hidden" style={{ border: "1px solid rgba(var(--fg-rgb),0.08)" }}>
      <div className="flex items-center justify-between px-3 py-1.5" style={{ background: "rgba(var(--fg-rgb),0.04)", borderBottom: "1px solid rgba(var(--fg-rgb),0.06)" }}>
        <span className="text-[9.5px] font-semibold tracking-wider uppercase" style={{ color: "rgba(var(--fg-rgb),0.45)" }}>
          {failed === 0 ? `${writes.length} change${writes.length === 1 ? "" : "s"} applied` : `${writes.length - failed} applied · ${failed} failed`}
        </span>
      </div>
      <div className="divide-y" style={{ ["--tw-divide-opacity" as string]: "1", borderColor: "rgba(var(--fg-rgb),0.05)" }}>
        {writes.map((a, i) => (
          <div key={i} className="flex items-center gap-2 px-3 py-1.5">
            <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: a.status === "failed" ? "var(--error, #ef4444)" : "var(--success, #22c55e)" }} />
            <span className="text-[10.5px] flex-1 min-w-0 truncate" style={{ color: "rgba(var(--fg-rgb),0.75)" }}>{describe(a)}</span>
            {a.status === "failed" && <span className="text-[9px] flex-shrink-0" style={{ color: "var(--error, #ef4444)" }}>{a.result_message ?? "failed"}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

function AssistantMessageInner() {
  const message = useMessage();
  const blocks = message.metadata?.custom?.blocks as RichBlock[] | undefined;
  const appliedActions = message.metadata?.custom?.appliedActions as AgentAction[] | undefined;
  const hermesDialogue = message.metadata?.custom?.hermesDialogue as HermesDialogue | undefined;
  const isSuperuser = useContext(SuperuserContext);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const isRunning = (message as any).status?.type === "running";
  const rawText = message.content
    .filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text).join("");
  const { cleanText: text, toolBlocks } = parseToolBlocks(rawText);

  // ChainOfThoughtInline handles the "Thinking…" state — no separate dots needed
  const isThinkingOnly = false;

  const [copied, setCopied] = useState(false);
  function copyText() {
    if (!text) return;
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  }

  return (
    <MessagePrimitive.Root className="flex items-start gap-2.5 mb-5 group dv-assist-in">
      {/* Small crest avatar */}
      <div
        className="flex-shrink-0 mt-0.5 flex items-center justify-center"
        style={{
          height: "22px", width: "22px", borderRadius: "50%",
          background: isRunning ? "rgba(var(--accent-rgb),0.18)" : "rgba(var(--accent-rgb),0.09)",
          border: `1px solid ${isRunning ? "rgba(var(--accent-rgb),0.35)" : "rgba(var(--accent-rgb),0.2)"}`,
          color: "var(--accent)",
          boxShadow: isRunning ? "0 0 12px rgba(var(--accent-rgb),0.22)" : "none",
          transition: "all 0.3s ease",
          flexShrink: 0,
        }}
      >
        <ScillionMark variant="crest" size={12} strokeWidth={1.5} />
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0">
        {/* Tool calls from XML blocks (legacy) */}
        <ToolCallSteps blocks={toolBlocks} />

        {/* Applied actions log (replaces text bubble for confirm responses) */}
        {!!appliedActions?.length && <AppliedActionsLog actions={appliedActions} />}

        {!appliedActions?.length && (
          <>
            {/* Chain-of-thought: reasoning + tool calls — our own stable accordion */}
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <ChainOfThoughtInline parts={message.content as any} isRunning={isRunning} liveText={isRunning ? text : undefined} />

            {/* Hermes dialogue — collapsible view of the subagent exchange, superusers only */}
            {isSuperuser && !!hermesDialogue && !isRunning && (
              <HermesDialogueBlock dialogue={hermesDialogue} />
            )}

            {/* Text answer — streamed directly via TextMessagePartProvider */}
            {text ? (
              <div
                className="rounded-[18px] rounded-tl-[4px] px-4 py-3"
                style={{
                  background: "linear-gradient(160deg, rgba(var(--fg-rgb),0.065) 0%, rgba(var(--fg-rgb),0.04) 100%), var(--bg-raised)",
                  border: "1px solid rgba(var(--fg-rgb),0.09)",
                  boxShadow: "0 2px 16px rgba(0,0,0,0.14)",
                }}
              >
                <TextMessagePartProvider text={text} isRunning={isRunning}>
                  <MarkdownText />
                </TextMessagePartProvider>
              </div>
            ) : isThinkingOnly ? (
              <div
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-[18px] rounded-tl-[4px]"
                style={{ background: "rgba(var(--fg-rgb),0.04)", border: "1px solid rgba(var(--fg-rgb),0.08)" }}
              >
                {[0, 1, 2].map((i) => (
                  <span key={i} className="inline-block h-1.5 w-1.5 rounded-full"
                    style={{ background: "rgba(var(--accent-rgb),0.5)", animation: `dvThinkPulse 1.2s ease-in-out ${i * 0.2}s infinite` }} />
                ))}
              </div>
            ) : null}
          </>
        )}

        {/* Rich blocks (simulation chart, metric cards) */}
        {!!blocks?.length && !isRunning && <RichBlockRenderer blocks={blocks} />}

        {/* Bottom row: timestamp + copy */}
        {text && (
          <div className="mt-1.5 pl-0.5 flex items-center justify-between">
            <span className="text-[9px] opacity-0 group-hover:opacity-30 transition-opacity duration-200"
              style={{ color: "rgba(var(--fg-rgb),0.55)" }}>
              {MSG_TIMESTAMP_FMT.format(new Date(message.createdAt))}
            </span>
            <button
              type="button"
              onClick={copyText}
              title="Copy"
              className="opacity-0 group-hover:opacity-40 hover:!opacity-80 transition-opacity duration-200 flex items-center gap-1"
              style={{ color: "rgba(var(--fg-rgb),0.7)" }}
            >
              {copied ? (
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
              ) : (
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
              )}
            </button>
          </div>
        )}
      </div>
      <style>{MSG_STYLES}</style>
    </MessagePrimitive.Root>
  );
}

// ── Proposal panel — collapsible widget showing AI-proposed actions ──────────

function ProposalPanel({
  pendingActions,
  actionStatuses,
  parameters,
  busy,
  onAcceptAll,
  onToggleAccept,
  onReject,
  onEdit,
  onExecute,
  onCancel,
}: {
  pendingActions: AgentAction[];
  actionStatuses: Record<string, ActionLocalStatus>;
  parameters: Array<{ id: number; name: string }>;
  busy: boolean;
  onAcceptAll: () => void;
  onToggleAccept: (id: string) => void;
  onReject: (id: string) => void;
  onEdit: (a: AgentAction) => void;
  onExecute: () => void;
  onCancel: () => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setRevealed(true), 1400);
    return () => clearTimeout(t);
  }, []);
  const visibleActions = pendingActions;
  const acceptedCount = pendingActions.filter(a => actionStatuses[a.action_id] === "accepted").length;
  const allAccepted = visibleActions.every(a => actionStatuses[a.action_id] === "accepted");
  const hasNonRejected = pendingActions.some(a => actionStatuses[a.action_id] !== "rejected");

  if (!revealed) {
    return (
      <div
        className="flex-shrink-0 mx-3 mb-2 rounded-xl overflow-hidden"
        style={{ background: "rgba(var(--fg-rgb),0.025)", border: "1px solid rgba(var(--fg-rgb),0.08)" }}
      >
        <div className="flex items-center gap-2 px-3 py-2">
          <div className="h-[10px] w-[52px] rounded-md" style={{ background: "rgba(var(--fg-rgb),0.06)", animation: "dvBlockShimmer 1.6s ease-in-out infinite", backgroundSize: "200% 100%", backgroundImage: "linear-gradient(90deg,rgba(var(--fg-rgb),0.04) 0%,rgba(var(--fg-rgb),0.09) 50%,rgba(var(--fg-rgb),0.04) 100%)" }} />
          <div className="h-[14px] w-[18px] rounded-md" style={{ background: "rgba(var(--fg-rgb),0.05)" }} />
        </div>
        <div className="px-2.5 pb-2.5 space-y-1.5" style={{ borderTop: "1px solid rgba(var(--fg-rgb),0.05)" }}>
          {visibleActions.map((_, i) => (
            <div key={i} className="rounded-xl px-3 py-3 mt-2" style={{ background: "rgba(var(--fg-rgb),0.03)", border: "1px solid rgba(var(--fg-rgb),0.05)", minHeight: 64 }}>
              <div className="h-[8px] w-[40px] rounded mb-2" style={{ background: "rgba(var(--fg-rgb),0.06)", animation: "dvBlockShimmer 1.6s ease-in-out infinite", backgroundSize: "200% 100%", backgroundImage: "linear-gradient(90deg,rgba(var(--fg-rgb),0.04) 0%,rgba(var(--fg-rgb),0.09) 50%,rgba(var(--fg-rgb),0.04) 100%)" }} />
              <div className="h-[11px] w-[70%] rounded" style={{ background: "rgba(var(--fg-rgb),0.06)", animation: "dvBlockShimmer 1.6s ease-in-out infinite", backgroundSize: "200% 100%", backgroundImage: "linear-gradient(90deg,rgba(var(--fg-rgb),0.04) 0%,rgba(var(--fg-rgb),0.09) 50%,rgba(var(--fg-rgb),0.04) 100%)" }} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex-shrink-0 mx-3 mb-2 rounded-xl overflow-hidden"
      style={{
        background: "rgba(var(--fg-rgb),0.025)",
        border: "1px solid rgba(var(--fg-rgb),0.08)",
        animation: "dvBlockFadeIn 0.4s ease both",
      }}
    >
      {/* Header row */}
      <div className="flex items-center gap-2 px-3 py-2">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <span className="text-[9px] font-semibold uppercase tracking-[0.14em] flex-shrink-0"
            style={{ color: "rgba(var(--fg-rgb),0.35)" }}>
            Proposed
          </span>
          <span className="h-[14px] px-1.5 rounded-md text-[9px] font-semibold font-mono flex items-center flex-shrink-0"
            style={{ background: "rgba(var(--fg-rgb),0.06)", color: "rgba(var(--fg-rgb),0.55)" }}>
            {visibleActions.length}
          </span>
          {!collapsed && acceptedCount > 0 && (
            <span className="text-[9px] flex-shrink-0" style={{ color: "rgba(var(--c-pos-rgb),0.6)" }}>
              {acceptedCount} accepted
            </span>
          )}
        </div>

        {/* Accept all */}
        {!collapsed && !allAccepted && visibleActions.length > 1 && (
          <button
            type="button"
            onClick={onAcceptAll}
            className="flex-shrink-0 text-[9px] font-medium transition-colors duration-150"
            style={{ color: "rgba(var(--c-pos-rgb),0.5)" }}
            onMouseEnter={e => { e.currentTarget.style.color = "rgba(var(--c-pos-rgb),0.85)"; }}
            onMouseLeave={e => { e.currentTarget.style.color = "rgba(var(--c-pos-rgb),0.5)"; }}
          >
            Accept all
          </button>
        )}

        {/* Collapse chevron */}
        <button
          type="button"
          onClick={() => setCollapsed(v => !v)}
          className="flex-shrink-0 w-5 h-5 rounded-md flex items-center justify-center transition-colors duration-150"
          style={{ color: "rgba(var(--fg-rgb),0.3)" }}
          onMouseEnter={e => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.6)"; }}
          onMouseLeave={e => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.3)"; }}
          title={collapsed ? "Expand" : "Collapse"}
        >
          <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
            style={{ transform: collapsed ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s" }}>
            <polyline points="18 15 12 9 6 15" />
          </svg>
        </button>
      </div>

      {/* Expandable body */}
      {!collapsed && (
        <>
          {/* Cards */}
          <div className="px-2.5 space-y-1.5 max-h-56 overflow-y-auto custom-scrollbar pb-2.5"
            style={{ borderTop: "1px solid rgba(var(--fg-rgb),0.05)" }}>
            <div className="pt-2">
              {visibleActions.map(action => (
                <div key={action.action_id} className="mb-1.5 last:mb-0">
                  <ActionCard
                    action={action}
                    localStatus={actionStatuses[action.action_id] ?? "pending"}
                    parameters={parameters}
                    allPendingActions={pendingActions}
                    onAccept={() => onToggleAccept(action.action_id)}
                    onReject={() => onReject(action.action_id)}
                    onEdit={() => onEdit(action)}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Footer */}
          {hasNonRejected && (
            <div
              className="flex items-center gap-2 px-2.5 py-2"
              style={{ borderTop: "1px solid rgba(var(--fg-rgb),0.05)" }}
            >
              <button
                type="button"
                onClick={onCancel}
                className="h-7 px-3 rounded-lg text-[10px] transition-colors duration-150 flex-shrink-0"
                style={{ color: "rgba(var(--fg-rgb),0.3)", border: "1px solid rgba(var(--fg-rgb),0.07)" }}
                onMouseEnter={e => { e.currentTarget.style.color = "rgba(255,80,80,0.65)"; e.currentTarget.style.borderColor = "rgba(255,80,80,0.18)"; }}
                onMouseLeave={e => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.3)"; e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.07)"; }}
              >
                Reject all
              </button>

              <button
                type="button"
                onClick={onExecute}
                disabled={busy || acceptedCount === 0}
                className="flex-1 h-7 rounded-lg text-[10px] font-medium transition-all duration-150"
                style={{
                  background: acceptedCount > 0 && !busy ? "rgba(var(--fg-rgb),0.08)" : "rgba(var(--fg-rgb),0.03)",
                  color: acceptedCount > 0 && !busy ? "rgba(var(--fg-rgb),0.75)" : "rgba(var(--fg-rgb),0.25)",
                  border: `1px solid ${acceptedCount > 0 && !busy ? "rgba(var(--fg-rgb),0.12)" : "rgba(var(--fg-rgb),0.06)"}`,
                  cursor: acceptedCount === 0 || busy ? "not-allowed" : "pointer",
                }}
                onMouseEnter={e => { if (acceptedCount > 0 && !busy) { e.currentTarget.style.background = "rgba(var(--fg-rgb),0.13)"; e.currentTarget.style.color = "rgba(var(--fg-rgb),0.9)"; } }}
                onMouseLeave={e => { if (acceptedCount > 0 && !busy) { e.currentTarget.style.background = "rgba(var(--fg-rgb),0.08)"; e.currentTarget.style.color = "rgba(var(--fg-rgb),0.75)"; } }}
              >
                {busy
                  ? "Applying…"
                  : acceptedCount === 0
                    ? "Accept to apply"
                    : `Apply ${acceptedCount === visibleActions.length ? "all" : acceptedCount} change${acceptedCount !== 1 ? "s" : ""}`}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── Composer input box (textarea + send button unified) ──────────────────────

function ComposerBox({
  input,
  busy,
  onChange,
  onStop,
}: {
  input: string;
  busy: boolean;
  onChange: (v: string) => void;
  onStop: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Resize whenever input changes (including external clear after send)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 160) + "px";
  }, [input]);

  return (
    <div
      className="relative flex items-end rounded-2xl transition-all duration-200"
      style={{
        background: focused ? "rgba(var(--fg-rgb),0.055)" : "rgba(var(--fg-rgb),0.04)",
        border: `1px solid ${focused ? "rgba(var(--accent-rgb),0.38)" : "rgba(var(--fg-rgb),0.09)"}`,
        boxShadow: focused
          ? "0 0 0 3px rgba(var(--accent-rgb),0.07)"
          : "none",
      }}
    >
      {/* Textarea */}
      <textarea
        ref={textareaRef}
        value={input}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            (e.currentTarget.form as HTMLFormElement | null)?.requestSubmit();
          }
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder="Ask about your models…"
        rows={1}
        className="flex-1 resize-none bg-transparent outline-none text-[12px] leading-5 py-2.5 pl-3.5 pr-12"
        style={{
          color: "rgba(var(--fg-rgb),0.9)",
          minHeight: "38px",
          maxHeight: "160px",
          overflowY: "auto",
          fontFamily: "inherit",
          caretColor: "var(--accent)",
        }}
      />

      {/* Send / Stop button — floats inside bottom-right of container */}
      {busy ? (
        <button
          type="button"
          onClick={onStop}
          className="absolute right-1.5 bottom-1.5 flex items-center justify-center rounded-xl select-none transition-all duration-150"
          style={{
            height: "30px",
            width: "30px",
            background: "rgba(255,80,80,0.15)",
            border: "1px solid rgba(255,80,80,0.35)",
            color: "rgba(255,110,110,0.95)",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = "rgba(255,80,80,0.28)";
            e.currentTarget.style.borderColor = "rgba(255,80,80,0.6)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = "rgba(255,80,80,0.15)";
            e.currentTarget.style.borderColor = "rgba(255,80,80,0.35)";
          }}
          onMouseDown={(e) => { e.currentTarget.style.transform = "scale(0.88)"; }}
          onMouseUp={(e) => { e.currentTarget.style.transform = "scale(1)"; }}
          title="Stop"
        >
          {/* Filled stop square */}
          <svg width="10" height="10" viewBox="0 0 10 10">
            <rect x="1" y="1" width="8" height="8" rx="1.5" fill="currentColor" />
          </svg>
        </button>
      ) : (
        <button
          type="submit"
          className="absolute right-1.5 bottom-1.5 flex items-center justify-center rounded-xl select-none transition-all duration-150"
          style={{
            height: "30px",
            width: "30px",
            background: input.trim() ? "var(--accent)" : "rgba(var(--accent-rgb),0.18)",
            color: input.trim() ? "rgba(0,0,0,0.8)" : "rgba(var(--accent-rgb),0.4)",
            boxShadow: input.trim() ? "0 2px 10px rgba(var(--accent-rgb),0.3)" : "none",
            transition: "all 0.15s ease",
          }}
          onMouseEnter={(e) => {
            if (input.trim()) {
              e.currentTarget.style.transform = "scale(1.08)";
              e.currentTarget.style.boxShadow = "0 4px 16px rgba(var(--accent-rgb),0.45)";
            }
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.transform = "scale(1)";
            e.currentTarget.style.boxShadow = input.trim() ? "0 2px 10px rgba(var(--accent-rgb),0.3)" : "none";
          }}
          onMouseDown={(e) => {
            if (input.trim()) {
              e.currentTarget.style.transform = "scale(0.88)";
              e.currentTarget.style.boxShadow = "0 1px 5px rgba(var(--accent-rgb),0.15)";
            }
          }}
          onMouseUp={(e) => { e.currentTarget.style.transform = "scale(1)"; }}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
        </button>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function SessionLogPanel({ entries, onClear, onClose }: { entries: SessionLogEntry[]; onClear: () => void; onClose: () => void }) {
  function describe(a: AgentAction): string {
    const pl = (a.payload ?? {}) as Record<string, unknown>;
    if (typeof pl.human_summary === "string") return pl.human_summary;
    const p = a.parameters ?? {};
    const label = ENTITY_LABELS[a.tool_name] ?? a.tool_name.replace(/_/g, " ");
    const name = typeof p.name === "string" ? ` ${p.name}` : "";
    return `${label}${name}`;
  }
  function relTime(iso: string): string {
    const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return `${m}m ago`;
    return `${Math.floor(m / 60)}h ago`;
  }
  return (
    <div className="flex flex-col h-full" style={{ borderLeft: "1px solid rgba(var(--fg-rgb),0.06)", background: "var(--bg-surface)" }}>
      <div className="flex items-center justify-between px-3 py-2.5 flex-shrink-0" style={{ borderBottom: "1px solid rgba(var(--fg-rgb),0.06)" }}>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-5 w-5 flex items-center justify-center rounded-md transition-colors duration-150"
            style={{ color: "rgba(var(--fg-rgb),0.4)", border: "1px solid rgba(var(--fg-rgb),0.08)" }}
            onMouseEnter={e => { (e.currentTarget as HTMLElement).style.color = "rgba(var(--fg-rgb),0.8)"; (e.currentTarget as HTMLElement).style.borderColor = "rgba(var(--fg-rgb),0.2)"; }}
            onMouseLeave={e => { (e.currentTarget as HTMLElement).style.color = "rgba(var(--fg-rgb),0.4)"; (e.currentTarget as HTMLElement).style.borderColor = "rgba(var(--fg-rgb),0.08)"; }}
            title="Close log panel"
          >
            <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M15 18l-6-6 6-6"/></svg>
          </button>
          <span className="text-[10px] font-semibold tracking-wider uppercase" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>Session Log</span>
        </div>
        {entries.length > 0 && (
          <button type="button" onClick={onClear} className="text-[9px] transition-colors" style={{ color: "rgba(var(--fg-rgb),0.3)" }}
            onMouseEnter={e => { (e.currentTarget as HTMLElement).style.color = "rgba(var(--fg-rgb),0.6)"; }}
            onMouseLeave={e => { (e.currentTarget as HTMLElement).style.color = "rgba(var(--fg-rgb),0.3)"; }}>
            Clear
          </button>
        )}
      </div>
      <div className="flex-1 overflow-y-auto custom-scrollbar px-2 py-2 space-y-1">
        {entries.length === 0 ? (
          <p className="text-[10px] text-center mt-8 px-3 leading-relaxed" style={{ color: "rgba(var(--fg-rgb),0.28)" }}>No changes applied yet this session</p>
        ) : entries.map((e, i) => (
          <div key={i} className="flex items-start gap-2 px-2 py-1.5 rounded-lg" style={{ background: "rgba(var(--fg-rgb),0.03)" }}>
            <span className="mt-[3px] w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: e.action.status === "failed" ? "var(--error, #ef4444)" : "var(--success, #22c55e)" }} />
            <div className="flex-1 min-w-0">
              <p className="text-[10.5px] leading-snug" style={{ color: "rgba(var(--fg-rgb),0.82)" }}>{describe(e.action)}</p>
              <p className="text-[9px] mt-0.5" style={{ color: "rgba(var(--fg-rgb),0.3)" }}>{relTime(e.timestamp)}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

export function AIChatWidget(props: AIChatWidgetProps) {

  const [isSuperuser, setIsSuperuser] = useState(false);
  useEffect(() => {
    getCurrentUser().then(({ data }) => {
      setIsSuperuser(!!(data as any)?.is_superuser);
    }).catch(() => {});
  }, []);

  const [open, setOpen] = useState(props.initialOpen ?? false);
  const [minimized, setMinimized] = useState(false);
  useEffect(() => { if (props.forceExpanded === true) setMinimized(false); }, [props.forceExpanded]);
  const [extraWidgets, setExtraWidgets] = useState<number[]>([]);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [interacting, setInteracting] = useState(false);
  const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" && window.innerWidth < 640);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const resizeRef = useRef<{ dir: string; startX: number; startY: number; origX: number; origY: number; origW: number; origH: number } | null>(null);

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const NAVBAR_H = 52;
  const PANEL_W = 580;
  const HEADER_H = 44;
  const MIN_W = 300;
  const MIN_H = 44;

  const resolvePos = (w: number, h: number) => {
    if (pos) return pos;
    if (typeof window === "undefined") return { x: 0, y: NAVBAR_H };
    return {
      x: Math.max(0, (window.innerWidth - w) / 2),
      y: Math.max(NAVBAR_H, NAVBAR_H + (window.innerHeight - NAVBAR_H - h) / 2),
    };
  };

  const mobileDefaultSize = () => typeof window !== "undefined"
    ? {
        w: Math.min(window.innerWidth - 24, 380),
        h: Math.min(window.innerHeight - NAVBAR_H - 48, 560),
      }
    : { w: 360, h: 520 };

  const onDragStart = (e: React.MouseEvent<HTMLDivElement> | React.TouchEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const isTouch = "touches" in e;
    if (!isTouch) (e as React.MouseEvent).preventDefault();
    const startX = isTouch ? (e as React.TouchEvent).touches[0].clientX : (e as React.MouseEvent).clientX;
    const startY = isTouch ? (e as React.TouchEvent).touches[0].clientY : (e as React.MouseEvent).clientY;
    const defSize = isMobile ? mobileDefaultSize() : { w: PANEL_W, h: 620 };
    const currentW = size?.w ?? defSize.w;
    const currentH = size?.h ?? defSize.h;
    const resolved = resolvePos(currentW, currentH);
    dragRef.current = { startX, startY, origX: resolved.x, origY: resolved.y };
    setInteracting(true);
    const onMove = (ev: MouseEvent | TouchEvent) => {
      if (!dragRef.current) return;
      const clientX = "touches" in ev ? (ev as TouchEvent).touches[0].clientX : (ev as MouseEvent).clientX;
      const clientY = "touches" in ev ? (ev as TouchEvent).touches[0].clientY : (ev as MouseEvent).clientY;
      const newX = dragRef.current.origX + clientX - dragRef.current.startX;
      const newY = dragRef.current.origY + clientY - dragRef.current.startY;
      setPos({
        x: Math.max(0, Math.min(newX, window.innerWidth - (size?.w ?? currentW))),
        y: Math.max(NAVBAR_H, Math.min(newY, window.innerHeight - HEADER_H)),
      });
    };
    const onUp = () => {
      dragRef.current = null;
      setInteracting(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onUp);
  };

  const onResizeStart = (dir: string) => (e: React.MouseEvent | React.TouchEvent) => {
    e.stopPropagation();
    const isTouch = "touches" in e;
    if (!isTouch) (e as React.MouseEvent).preventDefault();
    const startX = isTouch ? (e as React.TouchEvent).touches[0].clientX : (e as React.MouseEvent).clientX;
    const startY = isTouch ? (e as React.TouchEvent).touches[0].clientY : (e as React.MouseEvent).clientY;
    const defSize = isMobile ? mobileDefaultSize() : { w: PANEL_W, h: 620 };
    const currentW = size?.w ?? defSize.w;
    const currentH = minimized ? HEADER_H : (size?.h ?? defSize.h);
    const resolved = resolvePos(currentW, currentH);
    resizeRef.current = { dir, startX, startY, origX: resolved.x, origY: resolved.y, origW: currentW, origH: currentH };
    setInteracting(true);
    const onMove = (ev: MouseEvent | TouchEvent) => {
      if (!resizeRef.current) return;
      const clientX = "touches" in ev ? (ev as TouchEvent).touches[0].clientX : (ev as MouseEvent).clientX;
      const clientY = "touches" in ev ? (ev as TouchEvent).touches[0].clientY : (ev as MouseEvent).clientY;
      const { dir: d, startX: sx, startY: sy, origX, origY, origW, origH } = resizeRef.current;
      const dx = clientX - sx;
      const dy = clientY - sy;
      let newX = origX, newY = origY, newW = origW, newH = origH;
      if (d.includes("e")) newW = Math.max(MIN_W, origW + dx);
      if (d.includes("w")) { newW = Math.max(MIN_W, origW - dx); newX = origX + origW - newW; }
      if (d.includes("s")) newH = Math.max(MIN_H, origH + dy);
      if (d.includes("n")) {
        const tentY = origY + dy;
        newY = Math.max(NAVBAR_H, tentY);
        newH = Math.max(MIN_H, origH + origY - newY);
      }
      newX = Math.max(0, Math.min(newX, window.innerWidth - newW));
      if (minimized && newH > HEADER_H) setMinimized(false);
      setPos({ x: newX, y: newY });
      setSize({ w: newW, h: newH });
    };
    const onUp = () => {
      resizeRef.current = null;
      setInteracting(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onUp);
  };
  const { chatId, chatName, stateId, sessionId } = props;
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);

  // Seed from ?ask= query param or initialMessage prop — open widget and pre-fill
  useEffect(() => {
    if (typeof window === "undefined") return;
    const seed = props.initialMessage
      ?? new URLSearchParams(window.location.search).get("ask")
      ?? null;
    if (!seed) return;
    setOpen(true);
    setInput(seed);
    // Strip the ?ask= param without navigation so it doesn't re-trigger on re-renders
    const url = new URL(window.location.href);
    url.searchParams.delete("ask");
    window.history.replaceState({}, "", url.toString());
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!props.openTrigger) return;
    setOpen(true);
    setMinimized(false);
    if (isMobile) setPos(null); // re-center on mobile so it doesn't open at a stale off-screen position
    if (props.openMessage) setInput(props.openMessage);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.openTrigger]);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeAction, setNoticeAction] = useState<{ label: string; onClick: () => void } | undefined>(undefined);
  const [pendingActions, setPendingActions] = useState<AgentAction[]>([]);
  const [actionStatuses, setActionStatuses] = useState<Record<string, ActionLocalStatus>>({});
  const [sessionLog, setSessionLog] = useState<SessionLogEntry[]>([]);
  const [showLogPanel, setShowLogPanel] = useState(false);
  const [unreadLogCount, setUnreadLogCount] = useState(0);
  const [editingFromActionId, setEditingFromActionId] = useState<string | null>(null);
  const [selectedChatId, setSelectedChatId] = useState<number | undefined>(props.chatId);
  const [selectedChatName, setSelectedChatName] = useState<string | undefined>(props.chatName);
  const [showChatManagerPanel, setShowChatManagerPanel] = useState<boolean>(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hermesJobId, setHermesJobId] = useState<string | null>(null);
  const [hermesTask, setHermesTask] = useState<string | null>(null);
  const [pendingHermesResult, setPendingHermesResult] = useState<string | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  // Chat id created locally on the first message of a fresh session. Selecting it must NOT
  // refetch from the server (the messages are already in local state) — the refetch races the
  // backend persist and wipes the just-streamed exchange. One-shot: cleared once consumed.
  const skipFetchForChatRef = useRef<number | undefined>(undefined);

  // showChatManager prop enables the chat history button but doesn't pre-open the panel
  const [parameters, setParameters] = useState<ParameterRead[]>([]);

  // Modal states for slash commands
  const [creatingState, setCreatingState] = useState(false);
  const [creatingParameter, setCreatingParameter] = useState(false);
  const [editingState, setEditingState] = useState<StateRead | null>(null);
  const [editingParameter, setEditingParameter] = useState<ParameterRead | null>(null);
  const [parsedContext, setParsedContext] = useState<any>(null);
  const [creatingAction, setCreatingAction] = useState(false);
  const [actionPrefill, setActionPrefill] = useState<{
    operationId: number;
    name?: string; url?: string; method?: string;
    bodyTemplate?: Record<string, unknown>;
    triggerCondition?: { parameter: string; operator: string; value: number | string };
    description?: string;
  } | null>(null);
  const parsingContext = false;

  const statusColor = useMemo(() => {
    if (props.latestSuggestion?.status === "critical") return "var(--error)";
    if (props.latestSuggestion?.status === "warning") return "var(--accent)";
    return "var(--success)";
  }, [props.latestSuggestion?.status]);

  // ── assistant-ui ExternalStoreRuntime ────────────────────────────────────
  const runtime = useExternalStoreRuntime<ChatMessage>({
    messages,
    isRunning: busy,
    convertMessage: (msg, idx): ThreadMessageLike => {
      const isRunning = busy && idx === messages.length - 1;
      const status = msg.role === "assistant"
        ? (isRunning ? { type: "running" as const } : { type: "complete" as const, reason: "stop" as const })
        : undefined;

      // Use structured content parts when available (live streaming), otherwise plain string
      const content: string | ContentPart[] =
        (msg.role === "assistant" && msg.parts && msg.parts.length > 0)
          ? msg.parts
          : (typeof msg.content === "string" ? msg.content : "");

      return {
        role: msg.role,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        content: content as any,
        id: `msg-${idx}`,
        createdAt: new Date(msg.createdAt),
        ...(status ? { status } : {}),
        metadata: { custom: { blocks: msg.blocks, appliedActions: msg.appliedActions, hermesDialogue: msg.hermesDialogue } },
      };
    },
    onNew: async () => { /* managed by our own SSE handler */ },
  });
  // ────────────────────────────────────────────────────────────────────────


  useEffect(() => {
    // Chat just created from the first message of this session: its messages are already in
    // local state, so skip the refetch (and don't abort the just-finished stream) to avoid
    // overwriting the freshly-streamed exchange with a racing server read.
    if (selectedChatId && skipFetchForChatRef.current === selectedChatId) {
      skipFetchForChatRef.current = undefined;
      return;
    }
    // Abort any in-flight stream from the previous chat
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    setBusy(false);

    if (!selectedChatId) {
      setMessages([]);
      return;
    }
    const chatId = selectedChatId;
    getAgentChat({ path: { chat_id: chatId } })
      .then((res) => {
        if (chatId !== selectedChatId) return; // switched chat before fetch completed
        if (res.data?.messages && res.data.messages.length > 0) {
          const filtered = res.data.messages.filter(
            (m: any) => !(m.role === "assistant" && m.content?.trim() === "Hey there!")
          );
          setMessages(filtered.map((m: any) => ({
            role: m.role,
            content: m.content,
            createdAt: new Date().toISOString(),
            blocks: Array.isArray(m.blocks) && m.blocks.length > 0 ? (m.blocks as RichBlock[]) : undefined,
            appliedActions: Array.isArray(m.executed_actions) && m.executed_actions.length > 0 ? (m.executed_actions as AgentAction[]) : undefined,
            // Rebuild parts exactly like live streaming: the reasoning steps followed by the
            // final answer as a text part. convertMessage renders `parts` over `content`, so
            // without the text part the saved answer would vanish on reload (only reasoning shows).
            parts: Array.isArray(m.reasoning) && m.reasoning.length > 0
              ? [
                  ...(m.reasoning as ApiReasoningStep[]).map((step) => ({ type: "reasoning" as const, text: step.text })),
                  ...(typeof m.content === "string" && m.content.trim() ? [{ type: "text" as const, text: m.content }] : []),
                ]
              : undefined,
            hermesDialogue: (m.hermes_dialogue as HermesDialogueRecord | null | undefined) ?? undefined,
          })));
        } else {
          setMessages([]);
        }
      })
      .catch(console.error);
  }, [selectedChatId]);

  // Poll until Hermes result is ready, then store it — injection happens separately
  useEffect(() => {
    if (!hermesJobId) return;
    const intervalId = setInterval(async () => {
      try {
        const res = await agentHermesResult({ path: { job_id: hermesJobId } });
        const payload = res.data as { status: string; result?: string; message?: string } | undefined;
        if (!payload || payload.status === "pending") return;
        clearInterval(intervalId);
        setHermesJobId(null);
        if (payload.status === "ready" && payload.result) {
          setPendingHermesResult(payload.result);
        } else if (payload.status === "error") {
          setPendingHermesResult(`Hermes encountered an error: ${payload.message ?? "unknown"}`);
        }
        // not_found: job expired or server restarted — stop silently
      } catch {
        // network hiccup — keep polling
      }
    }, 3000);
    return () => clearInterval(intervalId);
  }, [hermesJobId]);

  // Inject once the agent is free — avoids stale closure capturing busy=true
  useEffect(() => {
    if (!pendingHermesResult || busy) return;
    const result = pendingHermesResult;
    const task = hermesTask;
    setPendingHermesResult(null);
    setHermesTask(null);
    void sendHermesResult(result, task);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingHermesResult, busy, hermesTask]);

  async function sendHermesResult(result: string, task: string | null) {
    setBusy(true);
    const injectedContent = `[Hermes response]: ${result}`;
    const dialogue: HermesDialogue | undefined = task ? { task, response: result } : undefined;
    setMessages((prev) => [...prev, { role: "assistant", content: "", createdAt: new Date().toISOString(), parts: [], hermesDialogue: dialogue }]);
    const abortCtrl = new AbortController();
    streamAbortRef.current = abortCtrl;
    const chatIdAtSend = selectedChatId;
    try {
      const res = await agentChatStream({
        body: { chat_id: selectedChatId ?? undefined, state_id: props.stateId, session_id: props.sessionId, message: injectedContent },
        parseAs: "stream",
        signal: abortCtrl.signal,
      });
      if (!res.data) throw new Error("No stream");
      const reader = (res.data as ReadableStream<Uint8Array>).getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          let data: Record<string, unknown>;
          try { data = JSON.parse(line.slice(6)); } catch { continue; }
          if (data.type === "answer_delta") {
            setMessages((prev) => {
              const msgs = [...prev];
              const last = msgs[msgs.length - 1];
              if (last.role !== "assistant") return msgs;
              const parts = [...(last.parts ?? [])];
              const lastPart = parts[parts.length - 1];
              const delta = (data.content as string) ?? "";
              if (lastPart?.type === "text") {
                parts[parts.length - 1] = { type: "text", text: lastPart.text + delta };
              } else {
                parts.push({ type: "text", text: delta });
              }
              msgs[msgs.length - 1] = { ...last, content: (last.content ?? "") + delta, parts };
              return msgs;
            });
          } else if (data.type === "done") {
            const finalAnswer = (data.answer as string) ?? "";
            setMessages((prev) => {
              const msgs = [...prev];
              const last = msgs[msgs.length - 1];
              const nonTextParts = (last.parts ?? []).filter(p => p.type !== "text");
              const finalParts: ContentPart[] = [
                ...nonTextParts,
                ...(finalAnswer ? [{ type: "text" as const, text: finalAnswer }] : []),
              ];
              msgs[msgs.length - 1] = {
                role: "assistant",
                content: finalAnswer || "No response.",
                createdAt: new Date().toISOString(),
                parts: finalParts.length > 0 ? finalParts : undefined,
                blocks: Array.isArray(data.blocks) ? (data.blocks as RichBlock[]) : undefined,
                hermesDialogue: last.hermesDialogue,
              };
              return msgs;
            });
            const resolvedChatId = (data.chat_id as number | undefined) ?? chatIdAtSend;
            if (data.chat_id && !chatIdAtSend) {
              skipFetchForChatRef.current = data.chat_id as number;  // messages already local — don't refetch on select
              setSelectedChatId(data.chat_id as number);
              setSelectedChatName("New chat");
            }
            if (dialogue && resolvedChatId) {
              saveHermesDialogue({
                path: { chat_id: resolvedChatId },
                body: { task: dialogue.task, response: dialogue.response },
              }).catch(() => {});
            }
          }
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        // Remove the empty bubble we added — user aborted before any content arrived
        setMessages((prev) => {
          const msgs = [...prev];
          if (msgs.length > 0 && msgs[msgs.length - 1].content === "") msgs.pop();
          return msgs;
        });
      } else {
        setMessages((prev) => {
          const msgs = [...prev];
          msgs[msgs.length - 1] = { role: "assistant", content: "Failed to process Hermes response.", createdAt: new Date().toISOString() };
          return msgs;
        });
      }
    } finally {
      setBusy(false);
    }
  }

  async function loadEntityData() {
    try {
      const paramsRes = await getParameters({ query: { state_id: props.stateId as number } });
      if (paramsRes.data) setParameters(paramsRes.data);
    } catch (err) {
      console.error("Failed to load entity data:", err);
    }
  }

  async function onSend(e: { preventDefault(): void }) {
    e.preventDefault();
    if (busy) return;
    const trimmed = input.trim();
    if (!trimmed) return;

    const userMsg: ChatMessage = { role: "user", content: trimmed, createdAt: new Date().toISOString() };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setBusy(true);

    // Insert empty assistant bubble with structured content parts
    setMessages((prev) => [...prev, { role: "assistant", content: "", createdAt: new Date().toISOString(), parts: [] }]);

    const abortCtrl = new AbortController();
    streamAbortRef.current = abortCtrl;
    // Capture at request time — used to guard stale done events after chat switch
    const chatIdAtSend = selectedChatId;

    try {
      const res = await agentChatStream({
        body: { chat_id: selectedChatId ?? undefined, state_id: props.stateId, session_id: props.sessionId, message: trimmed },
        parseAs: "stream",
        signal: abortCtrl.signal,
      });
      if (!res.data) throw new Error("No stream");

      const reader  = (res.data as ReadableStream<Uint8Array>).getReader();
      const decoder = new TextDecoder();
      let buffer    = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          let data: Record<string, unknown>;
          try { data = JSON.parse(line.slice(6)); } catch { continue; }

          if (data.type === "thinking") {
            const kind = data.kind as string;
            const text = data.text as string;
            setMessages((prev) => {
              const msgs = [...prev];
              const last = msgs[msgs.length - 1];
              if (last.role !== "assistant") return msgs;
              const parts = [...(last.parts ?? [])];
              if (kind === "reasoning") {
                parts.push({ type: "reasoning", text } as ReasoningPart);
              } else {
                // tool_call → tool-call part
                const toolName = (data.toolName as string) || text;
                parts.push({
                  type: "tool-call",
                  toolCallId: `tc-${Date.now()}-${parts.length}`,
                  toolName,
                  args: {},
                  argsText: text,
                  result: undefined,
                } as ToolCallPart);
              }
              msgs[msgs.length - 1] = { ...last, parts };
              return msgs;
            });
          } else if (data.type === "answer_clear") {
            // Pre-tool-call text retracted — remove text parts added before the tool call
            setMessages((prev) => {
              const msgs = [...prev];
              const last = msgs[msgs.length - 1];
              if (last.role !== "assistant") return msgs;
              msgs[msgs.length - 1] = { ...last, content: "", parts: (last.parts ?? []).filter(p => p.type !== "text") };
              return msgs;
            });
          } else if (data.type === "answer_delta") {
            setMessages((prev) => {
              const msgs = [...prev];
              const last = msgs[msgs.length - 1];
              if (last.role !== "assistant") return msgs;
              const parts = [...(last.parts ?? [])];
              const lastPart = parts[parts.length - 1];
              const delta = (data.content as string) ?? "";
              if (lastPart?.type === "text") {
                parts[parts.length - 1] = { type: "text", text: lastPart.text + delta };
              } else {
                parts.push({ type: "text", text: delta });
              }
              msgs[msgs.length - 1] = { ...last, content: (last.content ?? "") + delta, parts };
              return msgs;
            });
          } else if (data.type === "hermes_delegated") {
            setHermesJobId(data.job_id as string);
            setHermesTask((data.task as string) || null);
          } else if (data.type === "done") {
            setMessages((prev) => {
              const msgs = [...prev];
              const last = msgs[msgs.length - 1];
              const finalAnswer = (data.answer as string) ?? "";
              const existingParts = last.parts ?? [];
              // Ensure there's a text part with the final answer
              const nonTextParts = existingParts.filter(p => p.type !== "text");
              const finalParts: ContentPart[] = [
                ...nonTextParts,
                ...(finalAnswer ? [{ type: "text" as const, text: finalAnswer }] : []),
              ];
              msgs[msgs.length - 1] = {
                role: "assistant",
                content: finalAnswer || "No response.",
                createdAt: new Date().toISOString(),
                parts: finalParts.length > 0 ? finalParts : undefined,
                blocks: Array.isArray(data.blocks) ? (data.blocks as RichBlock[]) : undefined,
              };
              return msgs;
            });
            // Only update chat ID if we're still in the same chat context that started this request
            if (data.chat_id && !chatIdAtSend) {
              skipFetchForChatRef.current = data.chat_id as number;  // messages already local — don't refetch on select
              setSelectedChatId(data.chat_id as number);
              setSelectedChatName("New chat");
            }
            const newActions = Array.isArray(data.proposed_actions) ? (data.proposed_actions as AgentAction[]) : [];
            setPendingActions(newActions);
            const initStatuses: Record<string, ActionLocalStatus> = {};
            newActions.forEach((a) => { initStatuses[a.action_id] = "pending"; });
            setActionStatuses(initStatuses);
            // If create_state was just executed, persist the new state id so the next
            // chat turn (and the dashboard page) automatically targets the right model
            const executedActions = Array.isArray(data.executed_actions) ? (data.executed_actions as AgentAction[]) : [];
            const writeExecuted = executedActions.filter(a => a.write_action && a.status !== "cancelled");
            if (writeExecuted.length) {
              const ts = new Date().toISOString();
              setSessionLog(prev => [...writeExecuted.map(a => ({ action: a, timestamp: ts })), ...prev]);
              if (!showLogPanel) setUnreadLogCount(c => c + writeExecuted.length);
            }
            const createdStateAction = executedActions.find(
              (a) => a.tool_name === "create_state" && a.status === "executed"
            );
            if (createdStateAction) {
              const newStateId = (createdStateAction.payload as { id?: number } | null)?.id;
              if (typeof newStateId === "number") {
                localStorage.setItem("lastAgentStateId", String(newStateId));
              }
            }
          } else if (data.type === "error") {
            setMessages((prev) => {
              const msgs = [...prev];
              const last = msgs[msgs.length - 1];
              if (last.role === "assistant")
                msgs[msgs.length - 1] = { ...last, content: "Something went wrong. Please try again." };
              return msgs;
            });
          }
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      const friendlyError = UserFriendlyChatError(err);
      setNotice(friendlyError);
      setMessages((prev) => {
        const msgs = [...prev];
        const last = msgs[msgs.length - 1];
        if (last.role === "assistant" && !last.content)
          msgs[msgs.length - 1] = { ...last, content: `${friendlyError}\n\n${buildAssistantReply(trimmed, props)}` };
        return msgs;
      });
    } finally {
      setBusy(false);
    }
  }

  async function submitControlAction(kind: "execute" | "cancel") {
    setBusy(true);
    try {
      const acceptedIds = pendingActions
        .filter((a) => actionStatuses[a.action_id] === "accepted")
        .map((a) => a.action_id);

      const res = await agentChatApi({
        chat_id: selectedChatId,
        state_id: props.stateId,
        session_id: props.sessionId,
        message: kind === "execute" ? "confirm" : "cancel",
        confirm_action_ids: kind === "execute" ? acceptedIds : undefined,
        cancel_pending: kind === "cancel",
      });

      if (res.error) {
        const errAny = res.error as unknown as { detail?: unknown };
        throw new Error(typeof errAny?.detail === "string" ? errAny.detail : "Action failed.");
      }

      const payload = res.data;
      const executed = Array.isArray(payload?.executed_actions) ? (payload.executed_actions as AgentAction[]) : [];
      const writeConfirmed = executed.filter(a => a.write_action && a.status !== "cancelled");
      if (writeConfirmed.length) {
        const ts = new Date().toISOString();
        setSessionLog(prev => [...writeConfirmed.map(a => ({ action: a, timestamp: ts })), ...prev]);
      }

      const writeActions = executed.filter((a) => a.write_action);
      if (kind === "cancel") {
        setMessages((prev) => [...prev, { role: "assistant", content: "Changes cancelled.", createdAt: new Date().toISOString() }]);
      } else if (writeActions.length > 0) {
        setMessages((prev) => [...prev, { role: "assistant", content: "", createdAt: new Date().toISOString(), appliedActions: writeActions }]);
        if (!showLogPanel) setUnreadLogCount(c => c + writeActions.length);
      } else {
        setMessages((prev) => [...prev, { role: "assistant", content: payload?.answer ?? "No response.", createdAt: new Date().toISOString() }]);
      }
      const remaining = kind === "cancel" ? [] : Array.isArray(payload?.proposed_actions) ? (payload.proposed_actions as AgentAction[]) : [];
      setPendingActions(remaining);
      const initStatuses: Record<string, ActionLocalStatus> = {};
      remaining.forEach((a) => { initStatuses[a.action_id] = "pending"; });
      setActionStatuses(initStatuses);
      if (kind === "execute") props.onDataChanged?.();
    } catch (err) {
      setNotice(UserFriendlyChatError(err));
    } finally {
      setBusy(false);
    }
  }

  function handleEditAction(action: AgentAction) {
    const p = action.parameters ?? {};
    setEditingFromActionId(action.action_id);
    loadEntityData();

    switch (action.tool_name) {
      case "create_parameter":
        setParsedContext({
          suggestedName: p.name,
          suggestedValue: p.value != null ? String(p.value) : undefined,
          suggestedOperation: p.operation as string | null,
          suggestedDescription: p.description,
        });
        setCreatingParameter(true);
        break;
      case "update_parameter": {
        const paramId = p.parameter_id as number;
        const base = parameters.find((param) => param.id === paramId);
        if (base) setEditingParameter({ ...base, name: (p.name as string) ?? base.name, operation: (p.operation as string | null) ?? base.operation, description: (p.description as string | null) ?? base.description });
        break;
      }
      case "create_action": {
        const targetOperationId = (p.operation_id as number) ?? props.operationId;
        if (targetOperationId) {
          setActionPrefill({
            operationId: targetOperationId,
            name: p.name as string | undefined,
            url: p.url as string | undefined,
            method: p.method as string | undefined,
            bodyTemplate: p.body_template as Record<string, unknown> | undefined,
            triggerCondition: p.trigger_condition as { parameter: string; operator: string; value: number | string } | undefined,
            description: p.description as string | undefined,
          });
          setCreatingAction(true);
        }
        break;
      }
    }
  }

  function onEditActionSaved(notice: string) {
    if (editingFromActionId) {
      setPendingActions((prev) => prev.filter((a) => a.action_id !== editingFromActionId));
      setActionStatuses((prev) => { const next = { ...prev }; delete next[editingFromActionId]; return next; });
      setEditingFromActionId(null);
    }
    setNotice(notice);
    setParsedContext(null);
    void loadEntityData();
    props.onDataChanged?.();
  }

  function handleQuickAction(action: QuickAction) {
    if (action.cmd && !action.immediate) {
      if (action.cmd === "create_parameter") { setCreatingParameter(true); return; }
      return;
    }
    if (action.prompt && action.immediate) {
      if (busy) return;
      // Send directly without putting in the textarea
      const userMsg: ChatMessage = { role: "user", content: action.prompt, createdAt: new Date().toISOString() };
      setMessages((prev) => [...prev, userMsg]);
      setBusy(true);
      setMessages((prev) => [...prev, { role: "assistant", content: "", createdAt: new Date().toISOString(), parts: [] }]);
      const qaAbortCtrl = new AbortController();
      streamAbortRef.current = qaAbortCtrl;
      const qaChatIdAtSend = selectedChatId;
      void (async () => {
        try {
          const qaRes = await agentChatStream({
            body: { chat_id: selectedChatId ?? undefined, state_id: props.stateId, session_id: props.sessionId, message: action.prompt ?? "" },
            parseAs: "stream",
            signal: qaAbortCtrl.signal,
          });
          if (!qaRes.data) throw new Error("No stream");
          const reader = (qaRes.data as ReadableStream<Uint8Array>).getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";
            for (const line of lines) {
              if (!line.startsWith("data: ")) continue;
              let data: Record<string, unknown>;
              try { data = JSON.parse(line.slice(6)); } catch { continue; }
              if (data.type === "thinking") {
                const kind = data.kind as string;
                const text = data.text as string;
                setMessages((prev) => {
                  const msgs = [...prev]; const last = msgs[msgs.length - 1];
                  if (last.role !== "assistant") return msgs;
                  const parts = [...(last.parts ?? [])];
                  if (kind === "reasoning") parts.push({ type: "reasoning", text } as ReasoningPart);
                  else parts.push({ type: "tool-call", toolCallId: `tc-${Date.now()}`, toolName: (data.toolName as string) || text, args: {}, argsText: text } as ToolCallPart);
                  msgs[msgs.length - 1] = { ...last, parts };
                  return msgs;
                });
              } else if (data.type === "answer_clear") {
                setMessages((prev) => {
                  const msgs = [...prev]; const last = msgs[msgs.length - 1];
                  if (last.role !== "assistant") return msgs;
                  msgs[msgs.length - 1] = { ...last, content: "", parts: (last.parts ?? []).filter(p => p.type !== "text") };
                  return msgs;
                });
              } else if (data.type === "answer_delta") {
                setMessages((prev) => {
                  const msgs = [...prev]; const last = msgs[msgs.length - 1];
                  if (last.role !== "assistant") return msgs;
                  const parts = [...(last.parts ?? [])];
                  const lastPart = parts[parts.length - 1];
                  const delta = (data.content as string) ?? "";
                  if (lastPart?.type === "text") parts[parts.length - 1] = { type: "text", text: lastPart.text + delta };
                  else parts.push({ type: "text", text: delta });
                  msgs[msgs.length - 1] = { ...last, content: (last.content ?? "") + delta, parts };
                  return msgs;
                });
              } else if (data.type === "done") {
                setMessages((prev) => {
                  const msgs = [...prev]; const last = msgs[msgs.length - 1];
                  const finalAnswer = (data.answer as string) ?? "";
                  const nonTextParts = (last.parts ?? []).filter(p => p.type !== "text");
                  const finalParts: ContentPart[] = [...nonTextParts, ...(finalAnswer ? [{ type: "text" as const, text: finalAnswer }] : [])];
                  msgs[msgs.length - 1] = { role: "assistant", content: finalAnswer || "No response.", createdAt: new Date().toISOString(), parts: finalParts.length > 0 ? finalParts : undefined, blocks: Array.isArray(data.blocks) ? (data.blocks as RichBlock[]) : undefined };
                  return msgs;
                });
                if (data.chat_id && !qaChatIdAtSend) { setSelectedChatId(data.chat_id as number); setSelectedChatName("New chat"); }
              } else if (data.type === "error") {
                setMessages((prev) => { const msgs = [...prev]; msgs[msgs.length - 1] = { role: "assistant", content: "Something went wrong. Please try again.", createdAt: new Date().toISOString() }; return msgs; });
              }
            }
          }
        } catch (err) {
          if (err instanceof Error && err.name === "AbortError") return;
          setMessages((prev) => {
            const msgs = [...prev];
            msgs[msgs.length - 1] = { role: "assistant", content: "Something went wrong. Please try again.", createdAt: new Date().toISOString() };
            return msgs;
          });
        } finally { setBusy(false); }
      })();
      return;
    }
    if (action.prompt) {
      setInput(action.prompt);
    }
  }

return (
    <SuperuserContext.Provider value={isSuperuser}>
    <AssistantRuntimeProvider runtime={runtime}>
    <>
      <NoticeToast
        message={notice}
        onClose={() => { setNotice(null); setNoticeAction(undefined); }}
        tone={noticeAction ? "success" : "warning"}
        action={noticeAction}
      />
      {!open && (
        <>
          <style>{`
            @keyframes scillion-ring-spin {
              from { transform: rotate(0deg); }
              to   { transform: rotate(360deg); }
            }
            @keyframes scillion-ring-breathe {
              0%, 100% { opacity: 0.75; }
              50%       { opacity: 1; }
            }
          `}</style>
          <div
            style={{
              position: "fixed", bottom: "1.5rem", right: "1.5rem",
              width: 52, height: 52, borderRadius: "50%",
              zIndex: props.zIndex ?? 70,
              padding: 3,
              background: "conic-gradient(from 0deg, transparent 0% 15%, var(--accent) 15% 35%, transparent 35% 65%, var(--accent) 65% 85%, transparent 85% 100%)",
              animation: "scillion-ring-spin 4s linear infinite, scillion-ring-breathe 2.5s ease-in-out infinite",
              boxShadow: "0 8px 32px rgba(0,0,0,0.3), 0 0 18px rgba(var(--accent-rgb),0.25)",
            }}
          >
            <button
              type="button"
              onClick={() => setOpen(true)}
              title="Chat with AI"
              style={{
                width: "100%", height: "100%", borderRadius: "50%",
                background: "var(--accent)", color: "var(--bg-base)",
                border: "none", cursor: "pointer",
                display: "flex", alignItems: "center", justifyContent: "center",
                transition: "transform 0.25s, filter 0.25s",
              }}
              onMouseEnter={e => { e.currentTarget.style.transform = "scale(1.08)"; e.currentTarget.style.filter = "brightness(1.12)"; }}
              onMouseLeave={e => { e.currentTarget.style.transform = "scale(1)"; e.currentTarget.style.filter = "brightness(1)"; }}
              onMouseDown={e => { e.currentTarget.style.transform = "scale(0.94)"; }}
              onMouseUp={e => { e.currentTarget.style.transform = "scale(1.08)"; }}
            >
              <ScillionMark variant="crest" size={22} strokeWidth={1.4} />
            </button>
          </div>
        </>
      )}

      {extraWidgets.map((id) => (
        <AIChatWidget key={id} {...props} initialOpen />
      ))}

      {open && typeof document !== "undefined" && createPortal(
        <div
          className="flex flex-col overflow-hidden"
          style={(() => {
            const defSize = isMobile ? mobileDefaultSize() : { w: 580, h: 620 };
            const resolved = resolvePos(defSize.w, defSize.h);
            return {
              position: "fixed" as const,
              left: pos ? pos.x : resolved.x,
              top: pos ? pos.y : resolved.y,
              zIndex: props.zIndex ?? 90,
              width: size?.w ?? defSize.w,
              height: minimized ? HEADER_H : (size?.h ?? defSize.h),
              maxHeight: minimized ? HEADER_H : `calc(100vh - ${NAVBAR_H}px)`,
              borderRadius: 16,
              background: "var(--bg-raised)",
              border: "1px solid rgba(var(--fg-rgb),0.09)",
              boxShadow: "0 24px 80px rgba(0,0,0,0.35)",
              animation: "widgetFadeIn 0.18s cubic-bezier(0.16,1,0.3,1) both",
              transition: interacting ? "none" : "height 0.2s cubic-bezier(0.16,1,0.3,1)",
            };
          })()}
        >
            {/* Resize handles — edges and corners, larger hit-areas on mobile */}
            {(() => {
              const edge = isMobile ? 10 : 5;
              const corner = isMobile ? 20 : 10;
              const h = <T extends string>(dir: T, style: React.CSSProperties) => (
                <div
                  key={dir}
                  style={{ position: "absolute", zIndex: 201, touchAction: "none", ...style }}
                  onMouseDown={onResizeStart(dir)}
                  onTouchStart={onResizeStart(dir)}
                />
              );
              return (
                <>
                  {h("n",  { top:0,    left:corner,  right:corner, height:edge,   cursor:"n-resize"  })}
                  {h("s",  { bottom:0, left:corner,  right:corner, height:edge,   cursor:"s-resize"  })}
                  {h("w",  { left:0,   top:corner,   bottom:corner, width:edge,   cursor:"w-resize"  })}
                  {h("e",  { right:0,  top:corner,   bottom:corner, width:edge,   cursor:"e-resize"  })}
                  {h("nw", { top:0,    left:0,  width:corner, height:corner, cursor:"nw-resize" })}
                  {h("ne", { top:0,    right:0, width:corner, height:corner, cursor:"ne-resize" })}
                  {h("sw", { bottom:0, left:0,  width:corner, height:corner, cursor:"sw-resize" })}
                  {h("se", { bottom:0, right:0, width:corner, height:corner, cursor:"se-resize" })}
                </>
              );
            })()}

            <style>{`
              @keyframes widgetFadeIn { from{opacity:0} to{opacity:1} }
              .custom-scrollbar::-webkit-scrollbar { width: 3px; }
              .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(var(--fg-rgb),0.10); border-radius: 10px; }
              @keyframes spin { from{transform:rotate(0deg)} to{transform:rotate(360deg)} }
            `}</style>

            <div className="flex h-full min-h-0 w-full" style={{ minWidth: 0 }}>
              {/* Chat history side panel */}
              {!minimized && showChatManagerPanel && (
                <div
                  className="w-[28%] min-w-[200px] max-w-[280px] flex-shrink-0 overflow-y-auto"
                  style={{ borderRight: "1px solid rgba(var(--fg-rgb),0.06)", background: "var(--bg-surface)" }}
                >
                  <ChatManager
                    onChatSelect={(chat: ChatRead | null) => { setSelectedChatId(chat?.id); setSelectedChatName(chat?.name); }}
                    selectedChatId={selectedChatId}
                    onClose={() => setShowChatManagerPanel(false)}
                  />
                </div>
              )}

              {/* Session log side panel */}
              {!minimized && showLogPanel && (
                <div className="w-[32%] min-w-[180px] max-w-[240px] flex-shrink-0 overflow-hidden flex flex-col">
                  <SessionLogPanel entries={sessionLog} onClear={() => setSessionLog([])} onClose={() => setShowLogPanel(false)} />
                </div>
              )}

              {/* Main thread panel — flex col, fills remaining width */}
              <div className="flex-1 flex flex-col min-h-0 min-w-0 relative" style={(showLogPanel || showChatManagerPanel) ? { filter: 'blur(3px)', opacity: 0.45, pointerEvents: 'none', userSelect: 'none' } : undefined}>

                {/* Header bar — drag handle */}
                <div
                  className="relative flex items-center px-3 h-11 flex-shrink-0"
                  style={{ borderBottom: "1px solid rgba(var(--fg-rgb),0.05)", cursor: isMobile ? "default" : "grab" }}
                  onMouseDown={onDragStart}
                  onTouchStart={onDragStart}
                >
                  {/* Left — hamburger + log toggle */}
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() => { setShowChatManagerPanel((prev) => !prev); setShowLogPanel(false); }}
                      className="h-7 w-7 rounded-lg flex items-center justify-center flex-shrink-0 transition-colors duration-150"
                      style={{ color: "rgba(var(--fg-rgb),0.58)", border: "1px solid rgba(var(--fg-rgb),0.06)" }}
                      onMouseEnter={(e) => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.65)"; e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.12)"; }}
                      onMouseLeave={(e) => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.58)"; e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.06)"; }}
                      aria-label="Toggle chat list"
                    >
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
                      </svg>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setShowLogPanel(v => !v); setShowChatManagerPanel(false); setUnreadLogCount(0); }}
                      className="relative h-7 w-7 flex-shrink-0 flex items-center justify-center rounded-lg transition-colors duration-150"
                      style={{ color: showLogPanel ? "rgba(var(--fg-rgb),0.85)" : "rgba(var(--fg-rgb),0.45)", border: `1px solid ${showLogPanel ? "rgba(var(--fg-rgb),0.25)" : "rgba(var(--fg-rgb),0.08)"}`, background: showLogPanel ? "rgba(var(--fg-rgb),0.06)" : "transparent" }}
                      onMouseEnter={(e) => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.85)"; e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.25)"; }}
                      onMouseLeave={(e) => { if (!showLogPanel) { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.45)"; e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.08)"; e.currentTarget.style.background = "transparent"; } }}
                      title="Session log"
                    >
                      {unreadLogCount > 0 && !showLogPanel && (
                        <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-[3px] rounded-full text-[8px] font-bold flex items-center justify-center" style={{ background: "var(--accent)", color: "var(--bg-base)" }}>
                          {unreadLogCount > 99 ? "99+" : unreadLogCount}
                        </span>
                      )}
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>
                      </svg>
                    </button>
                  </div>

                  {/* Center — chat name, absolutely positioned so it's always truly centred */}
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="inline-block h-1.5 w-1.5 rounded-full flex-shrink-0" style={{ background: statusColor }} />
                      <span className="text-[12px] font-light truncate" style={{ color: "rgba(var(--fg-rgb),0.8)", maxWidth: "220px" }}>
                        {selectedChatName ?? "Prometheus"}
                      </span>
                    </div>
                  </div>

                  {/* Right — duplicate + minimize + close */}
                  <div className="flex items-center gap-1.5 flex-shrink-0 ml-auto">
                    <button
                      type="button"
                      onClick={() => setExtraWidgets((ids) => [...ids, Date.now()])}
                      className="h-7 w-7 flex-shrink-0 flex items-center justify-center rounded-lg transition-colors duration-150"
                      style={{ color: "rgba(var(--fg-rgb),0.45)", border: "1px solid rgba(var(--fg-rgb),0.08)" }}
                      onMouseEnter={(e) => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.8)"; e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.2)"; }}
                      onMouseLeave={(e) => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.45)"; e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.08)"; }}
                      title="Open new chat window"
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                      </svg>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setMinimized(m => !m); props.onMinimize?.(!minimized); }}
                      className="h-7 w-7 flex-shrink-0 flex items-center justify-center rounded-lg transition-colors duration-150"
                      style={{ color: "rgba(var(--fg-rgb),0.45)", border: "1px solid rgba(var(--fg-rgb),0.08)" }}
                      onMouseEnter={(e) => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.8)"; e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.2)"; }}
                      onMouseLeave={(e) => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.45)"; e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.08)"; }}
                      title={minimized ? "Expand" : "Minimise"}
                    >
                      {minimized
                        ? <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="18 15 12 9 6 15"/></svg>
                        : <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="6 9 12 15 18 9"/></svg>
                      }
                    </button>
                    <button
                      type="button"
                      onClick={() => { setOpen(false); props.onClose?.(); }}
                      className="h-7 w-7 flex-shrink-0 flex items-center justify-center rounded-lg text-[11px] transition-colors duration-150"
                      style={{ color: "rgba(var(--fg-rgb),0.55)", border: "1px solid rgba(var(--fg-rgb),0.12)" }}
                      onMouseEnter={(e) => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.9)"; e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.55)"; }}
                      onMouseLeave={(e) => { e.currentTarget.style.color = "rgba(var(--fg-rgb),0.55)"; e.currentTarget.style.borderColor = "rgba(var(--fg-rgb),0.12)"; }}
                      title="Close"
                    >
                      ✕
                    </button>
                  </div>
                </div>

                {/* Thread context + scrolling viewport — hidden when minimised */}
                <ThreadPrimitive.Root className="flex-1 min-h-0 min-w-0 relative" style={{ display: minimized ? "none" : undefined }}>
                  <ThreadPrimitive.Viewport
                    className="h-full overflow-y-auto overflow-x-hidden custom-scrollbar"
                    style={{ scrollBehavior: "smooth" }}
                  >
                    {messages.length === 0 && !busy && (
                      <WelcomeScreen onAction={handleQuickAction} />
                    )}
                    <div className="px-4 pt-2 pb-4">
                      <ThreadPrimitive.Messages
                        components={{
                          UserMessage: UserMessageInner,
                          AssistantMessage: AssistantMessageInner,
                        }}
                      />
                    </div>
                  </ThreadPrimitive.Viewport>
                  {/* Scroll-to-bottom pill */}
                  <ThreadPrimitive.ScrollToBottom
                    className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-3 h-7 rounded-full text-[10px] font-medium transition-all duration-200 disabled:opacity-0 disabled:pointer-events-none"
                    style={{
                      background: "var(--bg-raised)",
                      border: "1px solid rgba(var(--accent-rgb),0.28)",
                      color: "rgba(var(--accent-rgb),0.9)",
                      boxShadow: "0 4px 16px rgba(0,0,0,0.4)",
                    }}
                  >
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                    scroll down
                  </ThreadPrimitive.ScrollToBottom>
                </ThreadPrimitive.Root>

                {/* Agent proposal panel */}
                {!minimized && pendingActions.length > 0 && (
                  <ProposalPanel
                    pendingActions={pendingActions}
                    actionStatuses={actionStatuses}
                    parameters={parameters}
                    busy={busy}
                    onAcceptAll={() => {
                      const all: Record<string, ActionLocalStatus> = {};
                      pendingActions.forEach(a => { all[a.action_id] = "accepted"; });
                      setActionStatuses(all);
                    }}
                    onToggleAccept={(id) => setActionStatuses(prev => ({ ...prev, [id]: prev[id] === "accepted" ? "pending" : "accepted" }))}
                    onReject={(id) => setActionStatuses(prev => ({ ...prev, [id]: "rejected" }))}
                    onEdit={handleEditAction}
                    onExecute={() => { void submitControlAction("execute"); }}
                    onCancel={() => { void submitControlAction("cancel"); }}
                  />
                )}

                {/* Context parsing overlay */}
                {parsingContext && (
                  <div className="absolute inset-0 z-[88] flex items-center justify-center" style={{ pointerEvents: "none", background: "rgba(var(--fg-rgb),0.06)" }}>
                    <div className="flex flex-col items-center gap-2.5">
                      <div style={{ width: "36px", height: "36px", border: "2px solid rgba(var(--accent-rgb),0.15)", borderTop: "2px solid var(--accent)", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
                      <p className="text-[11px]" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>Processing…</p>
                    </div>
                  </div>
                )}

                {/* Modals */}
                {creatingState && (
                  <EditStateModal mode="create"
                    onClose={() => { setCreatingState(false); setParsedContext(null); }}
                    onSaved={() => { setCreatingState(false); setParsedContext(null); setNotice("✓ Model created"); props.onDataChanged?.(); }}
                    suggestedName={parsedContext?.suggestedName} suggestedDescription={parsedContext?.suggestedDescription} />
                )}
                {editingState && (
                  <EditStateModal mode="edit" state={editingState}
                    onClose={() => setEditingState(null)}
                    onSaved={() => { setEditingState(null); setNotice("✓ Model updated"); loadEntityData(); props.onDataChanged?.(); }}
                    suggestedName={parsedContext?.suggestedName} suggestedDescription={parsedContext?.suggestedDescription} />
                )}
                {creatingParameter && props.stateId !== null && (
                  <EditVariableModal mode="create" stateId={props.stateId} stateful_parameters={parameters.filter(p => p.kind === "stateful")} stateless_parameters={parameters.filter(p => p.kind === "stateless")}
                    onClose={() => { setCreatingParameter(false); setParsedContext(null); if (editingFromActionId) setEditingFromActionId(null); }}
                    onSaved={() => { setCreatingParameter(false); editingFromActionId ? onEditActionSaved("✓ Parameter created") : (setParsedContext(null), setNotice("✓ Parameter created"), void loadEntityData(), props.onDataChanged?.()); }}
                    suggestedOperation={parsedContext?.suggestedOperation} suggestedName={parsedContext?.suggestedName} suggestedValue={parsedContext?.suggestedValue} suggestedOperands={parsedContext?.suggestedOperands} suggestedDescription={parsedContext?.suggestedDescription} />
                )}
                {editingParameter && (
                  <EditVariableModal mode="edit" variable={editingParameter} stateful_parameters={parameters.filter(p => p.kind === "stateful")} stateless_parameters={parameters.filter(p => p.kind === "stateless")}
                    onClose={() => { setEditingParameter(null); setParsedContext(null); if (editingFromActionId) setEditingFromActionId(null); }}
                    onSaved={() => { setEditingParameter(null); editingFromActionId ? onEditActionSaved("✓ Parameter updated") : (setParsedContext(null), setNotice("✓ Parameter updated"), void loadEntityData(), props.onDataChanged?.()); }}
                    suggestedOperation={parsedContext?.suggestedOperation} suggestedName={parsedContext?.suggestedName} suggestedOperands={parsedContext?.suggestedOperands} />
                )}
                {creatingAction && actionPrefill && (
                  <ActionModal
                    operationId={actionPrefill.operationId}
                    operationName=""
                    stateId={props.stateId ?? undefined}
                    suggestedName={actionPrefill.name}
                    suggestedUrl={actionPrefill.url}
                    suggestedMethod={actionPrefill.method}
                    suggestedBodyTemplate={actionPrefill.bodyTemplate}
                    suggestedTriggerCondition={actionPrefill.triggerCondition}
                    suggestedDescription={actionPrefill.description}
                    onSaved={(action) => {
                      setCreatingAction(false);
                      setActionPrefill(null);
                      onEditActionSaved("✓ Action created");
                      props.onActionSaved?.(action);
                    }}
                    onClose={() => { setCreatingAction(false); setActionPrefill(null); if (editingFromActionId) setEditingFromActionId(null); }}
                  />
                )}

                {/* Input composer */}
                <form onSubmit={onSend} className="px-3 pb-3 pt-1.5 flex-shrink-0" style={{ borderTop: "1px solid rgba(var(--fg-rgb),0.05)", display: minimized ? "none" : undefined }}>
                  {/* Quick chips — always visible above the input */}
                  {!busy && <QuickChips onAction={handleQuickAction} />}
                  <ComposerBox
                    input={input}
                    busy={busy}
                    onChange={(v) => setInput(v)}
                    onStop={() => { streamAbortRef.current?.abort(); }}
                  />
                </form>

              </div>
            </div>
        </div>,
        document.body
      )}
    </>
    </AssistantRuntimeProvider>
    </SuperuserContext.Provider>
  );
}
