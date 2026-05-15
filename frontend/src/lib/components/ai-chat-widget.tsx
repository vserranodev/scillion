"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  AssistantRuntimeProvider,
  ThreadPrimitive,
  MessagePrimitive,
  TextMessagePartProvider,
  useExternalStoreRuntime,
  useMessage,
  type ExternalStoreAdapter,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import { makeMarkdownText, CodeHeader } from "@assistant-ui/react-ui";
import type { CodeHeaderProps } from "@assistant-ui/react-markdown";
import {
  agentChat,
  agentChatStream,
  getCommandSchemas,
  getStocks,
  getAuxiliaryVariables,
  getFlows, getState,
  getAgentChat,
  type AgentAction,
  type StockRead,
  type AuxiliaryVariableRead,
  type FlowRead,
  type StateRead,
  type ChatRead,
} from "@/lib/api";
import { GoldBtn } from "./ui";
import { RichBlockRenderer, type RichBlock } from "./rich-block-renderer";
import { NoticeToast } from "./notice-toast";
import { CommandList } from "./command-list";
import { ChatManager } from "./chat-manager";
import { EditStateModal } from "./edit-state-modal";
import { EditStockModal } from "./edit-stock-modal";
import { EditVariableModal } from "./edit-parameter-modal";
import { EditFlowModal } from "./edit-flow-modal";

type ChatRole = "user" | "assistant";

type ChatMessage = {
  role: ChatRole;
  content: string;
  createdAt: string;
  thinking?: string[];
  blocks?: RichBlock[];
};

type ActionLocalStatus = "pending" | "accepted" | "rejected";

const ENTITY_LABELS: Record<string, string> = {
  create_state: "Model",
  update_state: "Model",
  create_stock: "Stock",
  update_stock: "Stock",
  create_auxiliary_variable: "Parameter",
  update_auxiliary_variable: "Parameter",
  create_auxiliary_variable_operand: "Param operand",
  update_auxiliary_variable_operand: "Param operand",
  create_flow: "Flow",
  update_flow: "Flow",
  create_flow_operand: "Flow operand",
  update_flow_operand: "Flow operand",
};

const EDITABLE_TOOLS = new Set(["create_stock","update_stock","create_auxiliary_variable","update_auxiliary_variable","create_flow","update_flow"]);

function getActionParams(
  action: AgentAction,
  stocks: Array<{id: number; name: string}>,
  auxVars: Array<{id: number; name: string}>,
  flows: Array<{id: number; name: string}>,
  allPendingActions?: AgentAction[],
): Array<{label: string; value: string; code?: boolean}> {
  const p = action.parameters ?? {};
  const result: Array<{label: string; value: string; code?: boolean}> = [];
  const t = action.tool_name;
  if ((t === "create_stock" || t === "update_stock")) {
    if (p.initial_value != null) result.push({ label: "value", value: String(p.initial_value) });
    if (p.description) result.push({ label: "description", value: String(p.description) });
  } else if (t === "create_auxiliary_variable" || t === "update_auxiliary_variable") {
    if (p.value != null) result.push({ label: "value", value: String(p.value) });
    if (p.operation) result.push({ label: "formula", value: String(p.operation), code: true });
    if (p.description) result.push({ label: "description", value: String(p.description) });
  } else if (t === "create_flow" || t === "update_flow") {
    if (p.stock_ids && Array.isArray(p.stock_ids) && p.stock_ids.length > 0) {
      const names = p.stock_ids.map(sid => stocks.find((s) => s.id === sid)?.name ?? `#${sid}`).join(", ");
      result.push({ label: "stocks", value: names });
    }
    if (p.operation && allPendingActions) {
      // Try to resolve operand names from pending flow operand actions
      const flowId = p.flow_id || action.action_id;
      const relatedOperands = allPendingActions.filter(
        (a) => a.tool_name === "create_flow_operand" &&
        (a.parameters?.flow_id === flowId || a.parameters?.flow_id === p.name)
      );

      if (relatedOperands.length > 0) {
        let resolved = String(p.operation);
        relatedOperands.forEach((op) => {
          const pos = op.parameters?.position;
          let entityName = "";
          if (op.parameters?.operand_stock_id) {
            const s = stocks.find((s) => s.id === (op.parameters?.operand_stock_id as number));
            entityName = s?.name ?? `stock#${op.parameters.operand_stock_id}`;
          } else if (op.parameters?.operand_auxiliary_variable_id) {
            const a = auxVars.find((a) => a.id === (op.parameters?.operand_auxiliary_variable_id as number));
            entityName = a?.name ?? `aux#${op.parameters.operand_auxiliary_variable_id}`;
          }
          if (pos != null && entityName) {
            resolved = resolved.replace(new RegExp(`\\bx${pos}\\b`, 'g'), entityName);
          }
        });
        result.push({ label: "formula", value: resolved, code: true });
      } else {
        result.push({ label: "formula", value: String(p.operation), code: true });
      }
    }
    if (p.description) result.push({ label: "description", value: String(p.description) });
  } else if (t === "create_flow_operand" || t === "update_flow_operand") {
    if (p.flow_id) {
      const f = typeof p.flow_id === "string" ? p.flow_id : flows.find((f) => f.id === p.flow_id)?.name ?? `#${p.flow_id}`;
      result.push({ label: "flow", value: f });
    }
    result.push({ label: "pos", value: `x${p.position ?? 0}` });
    if (p.operand_stock_id) { const s = stocks.find((s) => s.id === p.operand_stock_id); result.push({ label: "→", value: s?.name ?? `stock #${p.operand_stock_id}` }); }
    if (p.operand_auxiliary_variable_id) { const a = auxVars.find((a) => a.id === p.operand_auxiliary_variable_id); result.push({ label: "→", value: a?.name ?? `aux #${p.operand_auxiliary_variable_id}` }); }
  } else if (t === "create_auxiliary_variable_operand" || t === "update_auxiliary_variable_operand") {
    if (p.auxiliary_variable_id) {
      const a = typeof p.auxiliary_variable_id === "string" ? p.auxiliary_variable_id : auxVars.find((a) => a.id === p.auxiliary_variable_id)?.name ?? `#${p.auxiliary_variable_id}`;
      result.push({ label: "var", value: a });
    }
    result.push({ label: "pos", value: `x${p.position ?? 0}` });
    if (p.operand_stock_id) { const s = stocks.find((s) => s.id === p.operand_stock_id); result.push({ label: "→", value: s?.name ?? `stock #${p.operand_stock_id}` }); }
    if (p.operand_auxiliary_variable_id) { const a = auxVars.find((a) => a.id === p.operand_auxiliary_variable_id); result.push({ label: "→", value: a?.name ?? `aux #${p.operand_auxiliary_variable_id}` }); }
  }
  return result;
}

function ActionCard({
  action,
  localStatus,
  stocks,
  auxVars,
  flows,
  onAccept,
  onReject,
  onEdit,
  allPendingActions,
}: {
  action: AgentAction;
  localStatus: "pending" | "accepted" | "rejected";
  stocks: Array<{id: number; name: string}>;
  auxVars: Array<{id: number; name: string}>;
  flows: Array<{id: number; name: string}>;
  onAccept: () => void;
  onReject: () => void;
  onEdit: () => void;
  allPendingActions?: AgentAction[];
}) {
  const isCreate = action.tool_name.startsWith("create_");
  const entityLabel = ENTITY_LABELS[action.tool_name] ?? action.tool_name.replace(/_/g, " ");
  const name = typeof action.parameters?.name === "string" ? action.parameters.name : null;
  const params = getActionParams(action, stocks, auxVars, flows, allPendingActions);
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

const CMD_ITEMS = [
  { cmd: "/simulate",         label: "Run a simulation",        color: "rgba(var(--accent-rgb),0.85)" },
  { cmd: "/create_stock",     label: "Add a new Stock (e.g. population)", color: "rgba(10,80,38,0.97)" },
  { cmd: "/create_flow",      label: "Add a new Flow",      color: "rgba(10,80,38,0.97)" },
  { cmd: "/create_parameter", label: "Add a new Parameter",  color: "rgba(10,80,38,0.97)" },
  { cmd: "/update_stock",     label: "Rename or change the initial value",   color: "rgba(var(--fg-rgb),0.6)" },
  { cmd: "/update_flow",      label: "Change its name, formula or target stocks",   color: "rgba(var(--fg-rgb),0.6)" },
  { cmd: "/update_parameter", label: "Change its name, value or formula",          color: "rgba(var(--fg-rgb),0.6)" },
];

function CommandLegendInline() {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        className="flex items-center gap-1.5 h-6 px-2 rounded-md text-[10px] transition-all duration-150"
        style={{
          color: show ? "var(--accent)" : "rgba(var(--fg-rgb),0.60)",
          background: show ? "rgba(var(--accent-rgb),0.08)" : "transparent",
          border: `1px solid ${show ? "rgba(var(--accent-rgb),0.18)" : "rgba(var(--fg-rgb),0.06)"}`,
        }}
        title="Available commands"
      >
        <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
          <polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>
        </svg>
        <span className="text-[9px] font-medium tracking-[0.04em]">commands</span>
      </button>
      {show && (
        <div
          className="absolute right-0 top-full mt-1.5 rounded-xl z-50 overflow-hidden"
          style={{
            width: "280px",
            background: "var(--bg-overlay)",
            border: "1px solid rgba(var(--fg-rgb),0.09)",
            boxShadow: "0 12px 40px rgba(0,0,0,0.25), 0 0 0 1px rgba(var(--accent-rgb),0.06)",
          }}
        >
          <div className="px-3 pt-2.5 pb-1">
            <p className="text-[8px] uppercase tracking-[0.18em] font-medium" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>
              slash commands
            </p>
          </div>
          <div className="p-1.5 space-y-0.5">
            {CMD_ITEMS.map((c) => (
              <div
                key={c.cmd}
                className="flex items-center gap-3 px-2.5 py-1.5 rounded-lg"
                style={{ background: "rgba(var(--fg-rgb),0.08)" }}
              >
                <span className="text-[10px] font-mono min-w-[110px]" style={{ color: c.color }}>{c.cmd}</span>
                <span className="text-[9px] leading-tight" style={{ color: "rgba(var(--fg-rgb),0.65)" }}>{c.label}</span>
              </div>
            ))}
          </div>
        </div>
      )}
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
  if (lower.includes("stock_id") || lower.includes("operand") || lower.includes("operation")) {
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

// ── Entity colour tokens injected by the LLM (§stock: §flow: §param:) ────────
const ENTITY_COLOURS: Record<string, string> = {
  stock: "rgba(var(--accent-rgb),0.95)",
  flow:  "rgba(var(--c-pos-rgb),0.95)",
  param: "rgba(96,165,250,0.95)",
};

function EntityCode({ children, node: _node, ...rest }: React.ComponentPropsWithoutRef<"code"> & { node?: unknown }) {
  const raw = typeof children === "string" ? children : "";
  const match = raw.match(/^§(stock|flow|param):(.+)$/);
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

const COMMANDS_MAP = {
  "Strategy": [
    { cmd: "/create_state",            desc: "new model"       }
  ],
  "Structure": [
    { cmd: "/create_stock",            desc: "add stock"       },
    { cmd: "/create_flow",             desc: "add flow"        },
    { cmd: "/create_parameter",         desc: "add parameter" }
  ],
  "Editing": [
    { cmd: "/update_stock",            desc: "edit stock"      },
    { cmd: "/update_flow",             desc: "edit flow"       },
    { cmd: "/update_parameter",        desc: "edit parameter"  }
  ],
  "Analysis": [
    { cmd: "/simulate",                desc: "run simulation"  },
    { cmd: "/optimize",                desc: "optimize values" }
  ]
};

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
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/>
      </svg>
    ),
    label: "Build a model",
    description: "Design a system from scratch with AI guidance",
    prompt: "I want to build a new system dynamics model from scratch. Start by asking me what kind of system I want to model — give me 4–5 concrete domain examples to choose from.",
    immediate: true,
  },
  {
    id: "simulate",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
        <path d="M8 5v14l11-7z"/>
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
    prompt: "Explain my current model: what each stock represents, how the flows connect them, and what the key parameters drive. Keep it concise and accessible.",
    immediate: true,
  },
  {
    id: "stock",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="7" width="20" height="14" rx="2" ry="2"/>
        <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/>
        <line x1="12" y1="12" x2="12" y2="17"/>
        <line x1="9" y1="14.5" x2="15" y2="14.5"/>
      </svg>
    ),
    label: "Add stock",
    description: "New accumulator variable",
    cmd: "create_stock",
  },
  {
    id: "flow",
    icon: <span style={{ fontSize: 15, lineHeight: 1 }}>⇄</span>,
    label: "Add flow",
    description: "New rate of change",
    cmd: "create_flow",
  },
  {
    id: "param",
    icon: <span style={{ fontSize: 15, lineHeight: 1, fontStyle: "italic" }}>ƒ</span>,
    label: "Add parameter",
    description: "Constant or formula",
    cmd: "create_parameter",
  },
];

// ── Welcome screen (shown when chat has no real conversation yet) ─────────────

function WelcomeScreen({ onAction }: { onAction: (a: QuickAction) => void }) {
  const featured = QUICK_ACTIONS.slice(0, 4);
  return (
    <div className="w-full px-6 py-10 select-none text-center">

      <h2 className="text-[14px] font-semibold mb-1" style={{ color: "rgba(var(--fg-rgb),0.9)", letterSpacing: "-0.01em" }}>
        Scillion AI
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

function ThinkingSteps({ thinking, isStreaming }: { thinking: string[]; isStreaming: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const lastStep = thinking[thinking.length - 1] ?? "Thinking…";
  const doneSteps = isStreaming ? thinking.slice(0, -1) : thinking;

  return (
    <div className="mb-3">
      {/* Header row — always clickable to expand */}
      <button
        type="button"
        onClick={() => setExpanded(v => !v)}
        className="flex items-center gap-2 transition-opacity hover:opacity-80"
      >
        {isStreaming ? (
          <div className="relative flex-shrink-0 h-3 w-3">
            <div className="absolute inset-0 rounded-full" style={{ border: "1.5px solid rgba(var(--accent-rgb),0.2)" }} />
            <div className="absolute inset-[3px] rounded-full" style={{ background: "var(--accent)", animation: "dvThinkPulse 0.85s ease-in-out infinite" }} />
          </div>
        ) : (
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
            style={{ color: "rgba(var(--fg-rgb),0.25)", flexShrink: 0 }}>
            <polyline points="20 6 9 17 4 12" />
          </svg>
        )}
        <span className="text-[11px]" style={{ color: isStreaming ? "rgba(var(--fg-rgb),0.5)" : "rgba(var(--fg-rgb),0.3)" }}>
          {isStreaming ? lastStep : `${thinking.length} ${thinking.length === 1 ? "step" : "steps"}`}
        </span>
        <svg width="6" height="6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
          style={{ color: "rgba(var(--fg-rgb),0.15)", transform: expanded ? "rotate(90deg)" : "none", transition: "transform 0.15s", flexShrink: 0 }}>
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </button>

      {/* Expandable step list — works both during streaming and after */}
      {expanded && (
        <div className="mt-2 pl-3 space-y-1.5" style={{ borderLeft: "1px solid rgba(var(--fg-rgb),0.06)" }}>
          {doneSteps.map((step, i) => (
            <div key={i} className="flex items-center gap-2">
              <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
                style={{ color: "rgba(var(--fg-rgb),0.22)", flexShrink: 0 }}>
                <polyline points="20 6 9 17 4 12" />
              </svg>
              <span className="text-[10px]" style={{ color: "rgba(var(--fg-rgb),0.3)" }}>{step}</span>
            </div>
          ))}
          {isStreaming && (
            <div className="flex items-center gap-2">
              <div className="relative flex-shrink-0 h-2 w-2">
                <div className="absolute inset-0 rounded-full" style={{ border: "1px solid rgba(var(--accent-rgb),0.3)" }} />
                <div className="absolute inset-[2px] rounded-full" style={{ background: "var(--accent)", animation: "dvThinkPulse 0.85s ease-in-out infinite" }} />
              </div>
              <span className="text-[10px]" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>{lastStep}</span>
            </div>
          )}
        </div>
      )}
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

function AssistantMessageInner() {
  const message = useMessage();
  const thinking = message.metadata?.custom?.thinking as string[] | undefined;
  const blocks = message.metadata?.custom?.blocks as RichBlock[] | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const isRunning = (message as any).status?.type === "running";
  const rawText = message.content
    .filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text).join("");
  const { cleanText: text, toolBlocks } = parseToolBlocks(rawText);
  const isThinkingOnly = isRunning && !text;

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
      {/* Small ✱ avatar */}
      <div
        className="flex-shrink-0 mt-0.5 flex items-center justify-center text-[10px] font-bold"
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
        ✱
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0">
        {/* Thinking steps */}
        {!!thinking?.length && <ThinkingSteps thinking={thinking} isStreaming={isThinkingOnly} />}

        {/* Tool calls (collapsed by default) */}
        <ToolCallSteps blocks={toolBlocks} />

        {/* Answer bubble */}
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
        ) : isThinkingOnly ? null : (
          /* Empty state loading dots */
          <div
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-[18px] rounded-tl-[4px]"
            style={{ background: "rgba(var(--fg-rgb),0.04)", border: "1px solid rgba(var(--fg-rgb),0.08)" }}
          >
            {[0, 1, 2].map((i) => (
              <span key={i} className="inline-block h-1.5 w-1.5 rounded-full"
                style={{ background: "rgba(var(--accent-rgb),0.5)", animation: `dvThinkPulse 1.2s ease-in-out ${i * 0.2}s infinite` }} />
            ))}
          </div>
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
  stocks,
  auxVars,
  flows,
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
  stocks: Array<{ id: number; name: string }>;
  auxVars: Array<{ id: number; name: string }>;
  flows: Array<{ id: number; name: string }>;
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
  const visibleActions = pendingActions.filter(a => !a.tool_name.endsWith("_operand"));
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
                    stocks={stocks}
                    auxVars={auxVars}
                    flows={flows}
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
  commandSchemas,
  onChange,
  onSelectCommand,
  onStop,
}: {
  input: string;
  busy: boolean;
  commandSchemas: Record<string, unknown> | null;
  onChange: (v: string) => void;
  onSelectCommand: (cmd: string) => void;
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

export function AIChatWidget(props: AIChatWidgetProps) {

  const [open, setOpen] = useState(props.initialOpen ?? false);
  const [minimized, setMinimized] = useState(false);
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
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeAction, setNoticeAction] = useState<{ label: string; onClick: () => void } | undefined>(undefined);
  const [pendingActions, setPendingActions] = useState<AgentAction[]>([]);
  const [actionStatuses, setActionStatuses] = useState<Record<string, ActionLocalStatus>>({});
  const [editingFromActionId, setEditingFromActionId] = useState<string | null>(null);
  const [selectedChatId, setSelectedChatId] = useState<number | undefined>(props.chatId);
  const [selectedChatName, setSelectedChatName] = useState<string | undefined>(props.chatName);
  const [showChatManagerPanel, setShowChatManagerPanel] = useState<boolean>(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const streamAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (props.showChatManager !== undefined) {
      setShowChatManagerPanel(props.showChatManager);
    }
  }, [props.showChatManager]);
  const [commandSchemas, setCommandSchemas] = useState<Record<string, any> | null>(null);
  const [stocks, setStocks] = useState<StockRead[]>([]);
  const [auxVars, setAuxVars] = useState<AuxiliaryVariableRead[]>([]);
  const [flows, setFlows] = useState<FlowRead[]>([]);

  // Modal states for slash commands
  const [creatingState, setCreatingState] = useState(false);
  const [creatingStock, setCreatingStock] = useState(false);
  const [creatingVar, setCreatingVar] = useState(false);
  const [creatingFlow, setCreatingFlow] = useState(false);
  const [editingState, setEditingState] = useState<StateRead | null>(null);
  const [editingStock, setEditingStock] = useState<StockRead | null>(null);
  const [editingVar, setEditingVar] = useState<AuxiliaryVariableRead | null>(null);
  const [editingFlow, setEditingFlow] = useState<FlowRead | null>(null);
  const [parsedContext, setParsedContext] = useState<any>(null);
  const [parsingContext, setParsingContext] = useState(false);

  const statusColor = useMemo(() => {
    if (props.latestSuggestion?.status === "critical") return "var(--error)";
    if (props.latestSuggestion?.status === "warning") return "var(--accent)";
    return "var(--success)";
  }, [props.latestSuggestion?.status]);

  // ── assistant-ui ExternalStoreRuntime ────────────────────────────────────
  const runtime = useExternalStoreRuntime<ChatMessage>({
    messages,
    isRunning: busy,
    convertMessage: (msg, idx): ThreadMessageLike => ({
      role: msg.role,
      content: typeof msg.content === "string" ? msg.content : "",
      id: `msg-${idx}`,
      createdAt: new Date(msg.createdAt),
      ...(msg.role === "assistant" && {
        status: busy && idx === messages.length - 1
          ? { type: "running" as const }
          : { type: "complete" as const, reason: "stop" as const },
      }),
      metadata: { custom: { thinking: msg.thinking, blocks: msg.blocks } },
    }),
    onNew: async () => { /* managed by our own SSE handler */ },
  });
  // ────────────────────────────────────────────────────────────────────────

  useEffect(() => {
    getCommandSchemas().then((res) => setCommandSchemas(res.data as Record<string, any>)).catch(console.error);
  }, []);

  useEffect(() => {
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
          })));
        } else {
          setMessages([]);
        }
      })
      .catch(console.error);
  }, [selectedChatId]);

  async function loadEntityData() {
    try {
      const [stocksRes, varsRes, flowsRes] = await Promise.all([
        getStocks({ query: { state_id: props.stateId as number } }),
        getAuxiliaryVariables({ query: { state_id: props.stateId as number } }),
        getFlows({ query: { state_id: props.stateId as number } }),
      ]);
      if (stocksRes.data) setStocks(stocksRes.data as StockRead[]);
      if (varsRes.data) setAuxVars(varsRes.data as AuxiliaryVariableRead[]);
      if (flowsRes.data) setFlows(flowsRes.data as FlowRead[]);
    } catch (err) {
      console.error("Failed to load entity data:", err);
    }
  }

  async function parseCommandContext(context: string, entities: { stocks: StockRead[]; auxVars: AuxiliaryVariableRead[]; flows: FlowRead[] }) {
    if (!context.trim()) {
      return {};
    }

    try {
      const stockNames = entities.stocks.map((s) => s.name);
      const varNames = entities.auxVars.map((v) => v.name);
      const flowNames = entities.flows.map((f) => f.name);

      const prompt = `Parse this command context and extract structured data. The command could be for creating or updating a state, stock, flow, or auxiliary variable.

Available stocks: ${stockNames.join(", ")}
Available variables: ${varNames.join(", ")}
Available flows: ${flowNames.join(", ")}

User context: "${context}"

Return a JSON object with:
- name: inferred name for the entity or the exact name of an existing entity to update (string)
- operation: mathematical formula if applicable, using x0, x1, x2... (string, e.g., "x0 * x1", null if not applicable)
- entities: array of EXACT entity names from the available lists that should be operands (empty array if not applicable)
- stockName: if a flow is being created/updated, which stock should it operate on (string, null if not applicable)
- value: initial value for stocks (number, null if not applicable)
- description: brief description or update text for the entity (string, null if not applicable)
- targetEntityName: if updating an existing stock/variable/flow, the EXACT name of the entity to update from the available lists (string, null if not applicable)
- targetEntityType: if updating, the type: "state", "stock", "variable", or "flow" (string, null if not applicable)

Respond with ONLY valid JSON, no other text.`;

      const res = await agentChatApi({
        chat_id: selectedChatId,
        state_id: props.stateId,
        session_id: props.sessionId,
        message: prompt,
      });

      if (res.data?.answer) {
        try {
          const jsonMatch = res.data.answer.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const parsed = JSON.parse(jsonMatch[0]);

            // Match entity names to actual stocks/variables and build operand objects
            const suggestedOperands: Array<{ kind: "stock" | "aux"; id: number; name: string }> = [];

            if (Array.isArray(parsed.entities)) {
              for (const entityName of parsed.entities) {
                const stock = entities.stocks.find((s) => s.name.toLowerCase() === entityName.toLowerCase());
                if (stock) {
                  suggestedOperands.push({ kind: "stock", id: stock.id, name: stock.name });
                  continue;
                }

                const auxVar = entities.auxVars.find((v) => v.name.toLowerCase() === entityName.toLowerCase());
                if (auxVar) {
                  suggestedOperands.push({ kind: "aux", id: auxVar.id, name: auxVar.name });
                }
              }
            }

            // Match stock name for flows
            let suggestedStockId: number | undefined;
            if (parsed.stockName) {
              const matchedStock = entities.stocks.find((s) => s.name.toLowerCase() === parsed.stockName.toLowerCase());
              if (matchedStock) {
                suggestedStockId = matchedStock.id;
              }
            }

            return {
              suggestedName: parsed.name,
              suggestedOperation: parsed.operation,
              suggestedOperands: suggestedOperands.length > 0 ? suggestedOperands : undefined,
              suggestedStockId,
              suggestedValue: parsed.value ? String(parsed.value) : undefined,
              suggestedDescription: parsed.description,
              targetEntityName: parsed.targetEntityName,
              targetEntityType: parsed.targetEntityType,
            };
          }
        } catch (e) {
          console.warn("Failed to parse LLM response as JSON:", e);
        }
      }

      return {};
    } catch (err) {
      console.error("Failed to parse context with LLM:", err);
      return {};
    }
  }

  async function onSend(e: { preventDefault(): void }) {
    e.preventDefault();
    if (busy) return;
    const trimmed = input.trim();
    if (!trimmed) return;

    // Check for slash commands
    const cmdMatch = trimmed.match(/^\/(\w+)(?:\s+(.*))?$/);

    if (cmdMatch && commandSchemas?.[cmdMatch[1]]) {
      const cmd = cmdMatch[1];
      const context = cmdMatch[2] || "";
      setInput("");

      // Load entity data for modals
      await loadEntityData();

      // Parse context BEFORE opening modal if there is context
      // Skip for action commands that handle their own context (e.g. simulate just needs a step count)
      const SKIP_PARSE = new Set(["simulate"]);
      if (context.trim() && !SKIP_PARSE.has(cmd)) {
        setParsingContext(true);
        try {
          const parsed = await parseCommandContext(context, { stocks, auxVars, flows });
          setParsedContext(parsed);
        } finally {
          setParsingContext(false);
        }
      } else {
        setParsedContext(null);
      }

      // Open appropriate modal
      switch (cmd) {

        // ACTIONS
        case "simulate": {
          // Route through the agent — it handles steps, constraints, and context naturally
          const agentMsg = context.trim()
            ? `Run a simulation of my model — ${context.trim()}.`
            : "Run a simulation of my model and give me a concise analysis of the results.";
          const simUserMsg: ChatMessage = { role: "user", content: agentMsg, createdAt: new Date().toISOString() };
          setMessages((prev) => [...prev, simUserMsg]);
          setInput("");
          setBusy(true);
          setMessages((prev) => [...prev, { role: "assistant", content: "", createdAt: new Date().toISOString(), thinking: [] }]);
          const simAbortCtrl = new AbortController();
          streamAbortRef.current = simAbortCtrl;
          const simChatIdAtSend = selectedChatId;
          void (async () => {
            try {
              const res = await agentChatStream({
                body: { chat_id: selectedChatId ?? undefined, state_id: props.stateId as number, session_id: props.sessionId, message: agentMsg },
                parseAs: "stream",
                signal: simAbortCtrl.signal,
              });
              if (!res.data) throw new Error("No stream");
              const reader = (res.data as ReadableStream<Uint8Array>).getReader();
              const decoder = new TextDecoder();
              let buf = "";
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                buf += decoder.decode(value, { stream: true });
                const lines = buf.split("\n");
                buf = lines.pop() ?? "";
                for (const line of lines) {
                  if (!line.startsWith("data: ")) continue;
                  let data: Record<string, unknown>;
                  try { data = JSON.parse(line.slice(6)); } catch { continue; }
                  if (data.type === "thinking") {
                    setMessages((prev) => { const msgs = [...prev]; const last = msgs[msgs.length - 1]; if (last.role === "assistant") msgs[msgs.length - 1] = { ...last, thinking: [...(last.thinking ?? []), data.text as string] }; return msgs; });
                  } else if (data.type === "answer_delta") {
                    setMessages((prev) => { const msgs = [...prev]; const last = msgs[msgs.length - 1]; if (last.role === "assistant") msgs[msgs.length - 1] = { ...last, content: (data.content as string) ?? "" }; return msgs; });
                  } else if (data.type === "done") {
                    setMessages((prev) => { const msgs = [...prev]; const last = msgs[msgs.length - 1]; msgs[msgs.length - 1] = { role: "assistant", content: (data.answer as string) ?? "", createdAt: new Date().toISOString(), thinking: last.thinking, blocks: Array.isArray(data.blocks) ? (data.blocks as RichBlock[]) : undefined }; return msgs; });
                    if (data.chat_id && !simChatIdAtSend) { setSelectedChatId(data.chat_id as number); setSelectedChatName("New chat"); }
                  } else if (data.type === "error") {
                    setMessages((prev) => { const msgs = [...prev]; msgs[msgs.length - 1] = { role: "assistant", content: "Something went wrong. Please try again.", createdAt: new Date().toISOString() }; return msgs; });
                  }
                }
              }
            } catch (err) {
              if (err instanceof Error && err.name === "AbortError") return;
              setMessages((prev) => { const msgs = [...prev]; msgs[msgs.length - 1] = { role: "assistant", content: "Something went wrong. Please try again.", createdAt: new Date().toISOString() }; return msgs; });
            } finally { setBusy(false); }
          })();
          return;
        }

        // CREATE
        case "create_stock":
          setCreatingStock(true);
          return;
        case "create_parameter":
        case "create_auxiliary_variable":
          setCreatingVar(true);
          return;
        case "create_flow":
          setCreatingFlow(true);
          return;
        case "create_state":
          setCreatingState(true);
          return;

        // UPDATE - use parsed context to find and load the entity
        case "update_state":
          try {
            const stateRes = await getState({ path: { state_id: props.stateId as number } });
            if (stateRes.data) {
              setEditingState(stateRes.data as StateRead);
            }
          } catch (err) {
            console.error("Failed to fetch state:", err);
          }
          return;
        case "update_stock":
          if (parsedContext?.targetEntityType === "stock" && parsedContext?.targetEntityName) {
            const stock = stocks.find((s) => s.name.toLowerCase() === parsedContext.targetEntityName.toLowerCase());
            if (stock) {
              setEditingStock(stock);
              return;
            }
          }
          setNotice("Could not identify which stock to update. Please try again.");
          return;
        case "update_parameter":
        case "update_auxiliary_variable":
          if (parsedContext?.targetEntityType === "variable" && parsedContext?.targetEntityName) {
            const variable = auxVars.find((v) => v.name.toLowerCase() === parsedContext.targetEntityName.toLowerCase());
            if (variable) {
              setEditingVar(variable);
              return;
            }
          }
          setNotice("Could not identify which variable to update. Please try again.");
          return;
        case "update_flow":
          if (parsedContext?.targetEntityType === "flow" && parsedContext?.targetEntityName) {
            const flow = flows.find((f) => f.name.toLowerCase() === parsedContext.targetEntityName.toLowerCase());
            if (flow) {
              setEditingFlow(flow);
              return;
            }
          }
          setNotice("Could not identify which flow to update. Please try again.");
          return;
      }
    }

    const userMsg: ChatMessage = { role: "user", content: trimmed, createdAt: new Date().toISOString() };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setBusy(true);

    // Insert empty assistant bubble; we'll fill it as SSE events arrive
    setMessages((prev) => [...prev, { role: "assistant", content: "", createdAt: new Date().toISOString(), thinking: [] }]);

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
            setMessages((prev) => {
              const msgs = [...prev];
              const last = msgs[msgs.length - 1];
              if (last.role === "assistant")
                msgs[msgs.length - 1] = { ...last, thinking: [...(last.thinking ?? []), data.text as string] };
              return msgs;
            });
          } else if (data.type === "answer_delta") {
            setMessages((prev) => {
              const msgs = [...prev];
              const last = msgs[msgs.length - 1];
              if (last.role === "assistant")
                msgs[msgs.length - 1] = { ...last, content: (data.content as string) ?? "" };
              return msgs;
            });
          } else if (data.type === "done") {
            setMessages((prev) => {
              const msgs = [...prev];
              const last = msgs[msgs.length - 1];
              msgs[msgs.length - 1] = {
                role: "assistant",
                content: (data.answer as string) ?? "No response.",
                createdAt: new Date().toISOString(),
                thinking: last.thinking,
                blocks: Array.isArray(data.blocks) ? (data.blocks as RichBlock[]) : undefined,
              };
              return msgs;
            });
            // Only update chat ID if we're still in the same chat context that started this request
            if (data.chat_id && !chatIdAtSend) {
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
            const createdState = (Array.isArray(data.executed_actions) ? data.executed_actions as AgentAction[] : [])
              .find((a) => a.tool_name === "create_state" && a.status === "executed" && typeof (a.payload as Record<string, unknown>)?.id === "number");
            if (createdState) {
              localStorage.setItem("lastAgentStateId", String((createdState.payload as Record<string, unknown>).id));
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

      let content: string;
      if (kind === "cancel") {
        content = "Changes cancelled.";
      } else if (executed.length > 0) {
        const lines = executed
          .filter((a) => a.write_action)
          .map((a) => {
            const label = ENTITY_LABELS[a.tool_name] ?? a.tool_name.replace(/_/g, " ");
            const name = typeof a.parameters?.name === "string" ? ` **${a.parameters.name}**` : "";
            const failed = a.status === "failed";
            const verb = failed
              ? (a.tool_name.startsWith("create_") ? "Failed to create" : "Failed to update")
              : (a.tool_name.startsWith("create_") ? "Created" : "Updated");
            return `${failed ? "✗" : "✓"} ${verb} ${label}${name}${failed ? ` — ${a.result_message ?? "check values and retry"}` : ""}`;
          });
        content = `Changes applied:\n\n${lines.join("\n")}`;
      } else {
        content = payload?.answer ?? "No response.";
      }

      setMessages((prev) => [...prev, { role: "assistant", content, createdAt: new Date().toISOString() }]);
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
      case "create_stock":
        setParsedContext({
          suggestedName: p.name,
          suggestedValue: p.initial_value != null ? String(p.initial_value) : undefined,
          suggestedDescription: p.description,
        });
        setCreatingStock(true);
        break;
      case "update_stock": {
        const base = stocks.find((s) => s.id === (p.stock_id as number));
        if (base) setEditingStock({ ...base, name: (p.name as string) ?? base.name, initial_value: (p.initial_value as number) ?? base.initial_value, description: (p.description as string | null) ?? base.description });
        break;
      }
      case "create_auxiliary_variable": {
        const auxOperandActions = pendingActions.filter((a) => a.tool_name === "create_auxiliary_variable_operand");
        const auxSuggestedOperands = auxOperandActions.map((a) => {
          const ap = a.parameters ?? {};
          if (ap.operand_stock_id) { const s = stocks.find((s) => s.id === ap.operand_stock_id); return s ? { kind: "stock" as const, id: s.id, name: s.name } : null; }
          if (ap.operand_auxiliary_variable_id) { const v = auxVars.find((v) => v.id === ap.operand_auxiliary_variable_id); return v ? { kind: "aux" as const, id: v.id, name: v.name } : null; }
          return null;
        }).filter(Boolean) as Array<{ kind: "stock" | "aux"; id: number; name: string }>;
        setParsedContext({
          suggestedName: p.name,
          suggestedValue: p.value != null ? String(p.value) : undefined,
          suggestedOperation: p.operation,
          suggestedOperands: auxSuggestedOperands.length > 0 ? auxSuggestedOperands : undefined,
          suggestedDescription: p.description,
        });
        setCreatingVar(true);
        break;
      }
      case "update_auxiliary_variable": {
        const base = auxVars.find((v) => v.id === (p.variable_id as number));
        if (base) setEditingVar({ ...base, name: (p.name as string) ?? base.name, value: (p.value as number) ?? base.value, operation: (p.operation as string | null) ?? base.operation, description: (p.description as string | null) ?? base.description });
        break;
      }
      case "create_flow": {
        const flowOperandActions = pendingActions.filter((a) => a.tool_name === "create_flow_operand");
        const flowSuggestedOperands = flowOperandActions.map((a) => {
          const ap = a.parameters ?? {};
          if (ap.operand_stock_id) { const s = stocks.find((s) => s.id === ap.operand_stock_id); return s ? { kind: "stock" as const, id: s.id, name: s.name } : null; }
          if (ap.operand_auxiliary_variable_id) { const v = auxVars.find((v) => v.id === ap.operand_auxiliary_variable_id); return v ? { kind: "aux" as const, id: v.id, name: v.name } : null; }
          return null;
        }).filter(Boolean) as Array<{ kind: "stock" | "aux"; id: number; name: string }>;
        setParsedContext({
          suggestedName: p.name,
          suggestedOperation: p.operation,
          suggestedStockIds: p.stock_ids,
          suggestedOperands: flowSuggestedOperands.length > 0 ? flowSuggestedOperands : undefined,
          suggestedDescription: p.description,
        });
        setCreatingFlow(true);
        break;
      }
      case "update_flow": {
        const base = flows.find((f) => f.id === (p.flow_id as number));
        if (base) setEditingFlow({ ...base, name: (p.name as string) ?? base.name, operation: (p.operation as string) ?? base.operation, stock_ids: (p.stock_ids as number[]) ?? base.stock_ids, description: (p.description as string | null) ?? base.description });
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
      if (action.cmd === "create_stock") { setCreatingStock(true); return; }
      if (action.cmd === "create_flow") { setCreatingFlow(true); return; }
      if (action.cmd === "create_parameter") { setCreatingVar(true); return; }
      return;
    }
    if (action.prompt && action.immediate) {
      if (busy) return;
      // Send directly without putting in the textarea
      const userMsg: ChatMessage = { role: "user", content: action.prompt, createdAt: new Date().toISOString() };
      setMessages((prev) => [...prev, userMsg]);
      setBusy(true);
      setMessages((prev) => [...prev, { role: "assistant", content: "", createdAt: new Date().toISOString(), thinking: [] }]);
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
                setMessages((prev) => { const msgs = [...prev]; const last = msgs[msgs.length - 1]; if (last.role === "assistant") msgs[msgs.length - 1] = { ...last, thinking: [...(last.thinking ?? []), data.text as string] }; return msgs; });
              } else if (data.type === "answer_delta") {
                setMessages((prev) => { const msgs = [...prev]; const last = msgs[msgs.length - 1]; if (last.role === "assistant") msgs[msgs.length - 1] = { ...last, content: (data.content as string) ?? "" }; return msgs; });
              } else if (data.type === "done") {
                setMessages((prev) => { const msgs = [...prev]; const last = msgs[msgs.length - 1]; msgs[msgs.length - 1] = { role: "assistant", content: (data.answer as string) ?? "", createdAt: new Date().toISOString(), thinking: last.thinking, blocks: Array.isArray(data.blocks) ? (data.blocks as RichBlock[]) : undefined }; return msgs; });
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
    <AssistantRuntimeProvider runtime={runtime}>
    <>
      <NoticeToast
        message={notice}
        onClose={() => { setNotice(null); setNoticeAction(undefined); }}
        tone={noticeAction ? "success" : "warning"}
        action={noticeAction}
      />
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-6 right-6 h-12 w-12 rounded-full text-[16px] shadow-lg transition-all duration-300 hover:scale-110 active:scale-95"
          style={{ background: "var(--accent)", color: "var(--bg-base)", boxShadow: "0 8px 24px rgba(0,0,0,0.35)", zIndex: props.zIndex ?? 70 }}
          title="Chat with AI"
        >
          ✱
        </button>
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
                  />
                </div>
              )}

              {/* Main thread panel — flex col, fills remaining width */}
              <div className="flex-1 flex flex-col min-h-0 min-w-0">

                {/* Header bar — drag handle */}
                <div
                  className="relative flex items-center px-3 h-11 flex-shrink-0"
                  style={{ borderBottom: "1px solid rgba(var(--fg-rgb),0.05)", cursor: isMobile ? "default" : "grab" }}
                  onMouseDown={onDragStart}
                  onTouchStart={onDragStart}
                >
                  {/* Left — hamburger */}
                  <button
                    type="button"
                    onClick={() => setShowChatManagerPanel((prev) => !prev)}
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

                  {/* Center — chat name, absolutely positioned so it's always truly centred */}
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="inline-block h-1.5 w-1.5 rounded-full flex-shrink-0" style={{ background: statusColor }} />
                      <span className="text-[12px] font-light truncate" style={{ color: "rgba(var(--fg-rgb),0.8)", maxWidth: "220px" }}>
                        {selectedChatName ?? "Scillion AI"}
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
                      onClick={() => setMinimized(m => !m)}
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
                      onClick={() => setOpen(false)}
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
                    stocks={stocks}
                    auxVars={auxVars}
                    flows={flows}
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
                    onSaved={() => { setCreatingState(false); setParsedContext(null); setNotice("✓ State created"); props.onDataChanged?.(); }}
                    suggestedName={parsedContext?.suggestedName} suggestedDescription={parsedContext?.suggestedDescription} />
                )}
                {editingState && (
                  <EditStateModal mode="edit" state={editingState}
                    onClose={() => setEditingState(null)}
                    onSaved={() => { setEditingState(null); setNotice("✓ State updated"); loadEntityData(); props.onDataChanged?.(); }}
                    suggestedName={parsedContext?.suggestedName} suggestedDescription={parsedContext?.suggestedDescription} />
                )}
                {creatingStock && props.stateId !== null && (
                  <EditStockModal mode="create" stateId={props.stateId}
                    onClose={() => { setCreatingStock(false); setParsedContext(null); if (editingFromActionId) setEditingFromActionId(null); }}
                    onSaved={() => { setCreatingStock(false); editingFromActionId ? onEditActionSaved("✓ Stock created") : (setParsedContext(null), setNotice("✓ Stock created"), void loadEntityData(), props.onDataChanged?.()); }}
                    suggestedName={parsedContext?.suggestedName} suggestedValue={parsedContext?.suggestedValue} suggestedDescription={parsedContext?.suggestedDescription} />
                )}
                {creatingVar && props.stateId !== null && (
                  <EditVariableModal mode="create" stateId={props.stateId} stocks={stocks} auxVars={auxVars}
                    onClose={() => { setCreatingVar(false); setParsedContext(null); if (editingFromActionId) setEditingFromActionId(null); }}
                    onSaved={() => { setCreatingVar(false); editingFromActionId ? onEditActionSaved("✓ Variable created") : (setParsedContext(null), setNotice("✓ Variable created"), void loadEntityData(), props.onDataChanged?.()); }}
                    suggestedOperation={parsedContext?.suggestedOperation} suggestedName={parsedContext?.suggestedName} suggestedValue={parsedContext?.suggestedValue} suggestedOperands={parsedContext?.suggestedOperands} suggestedDescription={parsedContext?.suggestedDescription} />
                )}
                {creatingFlow && props.stateId !== null && (
                  <EditFlowModal mode="create" stateId={props.stateId} stocks={stocks} auxVars={auxVars}
                    onClose={() => { setCreatingFlow(false); setParsedContext(null); if (editingFromActionId) setEditingFromActionId(null); }}
                    onSaved={() => { setCreatingFlow(false); editingFromActionId ? onEditActionSaved("✓ Flow created") : (setParsedContext(null), setNotice("✓ Flow created"), void loadEntityData(), props.onDataChanged?.()); }}
                    suggestedName={parsedContext?.suggestedName} suggestedOperation={parsedContext?.suggestedOperation} suggestedStockIds={parsedContext?.suggestedStockIds} suggestedOperands={parsedContext?.suggestedOperands} suggestedDescription={parsedContext?.suggestedDescription} />
                )}
                {editingStock && (
                  <EditStockModal mode="edit" stock={editingStock}
                    onClose={() => { setEditingStock(null); setParsedContext(null); if (editingFromActionId) setEditingFromActionId(null); }}
                    onSaved={() => { setEditingStock(null); editingFromActionId ? onEditActionSaved("✓ Stock updated") : (setParsedContext(null), setNotice("✓ Stock updated"), void loadEntityData(), props.onDataChanged?.()); }}
                    suggestedName={parsedContext?.suggestedName} suggestedValue={parsedContext?.suggestedValue} />
                )}
                {editingVar && (
                  <EditVariableModal mode="edit" variable={editingVar} stocks={stocks} auxVars={auxVars}
                    onClose={() => { setEditingVar(null); setParsedContext(null); if (editingFromActionId) setEditingFromActionId(null); }}
                    onSaved={() => { setEditingVar(null); editingFromActionId ? onEditActionSaved("✓ Variable updated") : (setParsedContext(null), setNotice("✓ Variable updated"), void loadEntityData(), props.onDataChanged?.()); }}
                    suggestedOperation={parsedContext?.suggestedOperation} suggestedName={parsedContext?.suggestedName} suggestedOperands={parsedContext?.suggestedOperands} />
                )}
                {editingFlow && (
                  <EditFlowModal mode="edit" flow={editingFlow} stocks={stocks} auxVars={auxVars}
                    onClose={() => { setEditingFlow(null); setParsedContext(null); if (editingFromActionId) setEditingFromActionId(null); }}
                    onSaved={() => { setEditingFlow(null); editingFromActionId ? onEditActionSaved("✓ Flow updated") : (setParsedContext(null), setNotice("✓ Flow updated"), void loadEntityData(), props.onDataChanged?.()); }}
                    suggestedName={parsedContext?.suggestedName} suggestedOperation={parsedContext?.suggestedOperation} suggestedStockIds={parsedContext?.suggestedStockIds} suggestedOperands={parsedContext?.suggestedOperands} />
                )}

                {/* Input composer */}
                <form onSubmit={onSend} className="px-3 pb-3 pt-1.5 flex-shrink-0" style={{ borderTop: "1px solid rgba(var(--fg-rgb),0.05)", display: minimized ? "none" : undefined }}>
                  {/* Quick chips — always visible above the input */}
                  {!busy && <QuickChips onAction={handleQuickAction} />}
                  <ComposerBox
                    input={input}
                    busy={busy}
                    commandSchemas={commandSchemas}
                    onChange={(v) => setInput(v)}
                    onSelectCommand={(cmd) => { setInput(`/${cmd} `); }}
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
  );
}
