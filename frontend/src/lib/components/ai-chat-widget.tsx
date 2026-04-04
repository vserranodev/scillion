"use client";

import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { agentChat, getCommandSchemas, getStocks, getAuxiliaryVariables, getFlows, getState, getAgentChat, type AgentAction, type StockRead, type AuxiliaryVariableRead, type FlowRead, type StateRead, type ChatRead } from "@/lib/api";
import { GoldBtn } from "./ui";
import { NoticeToast } from "./notice-toast";
import { CommandList } from "./command-list";
import { ChatManager } from "./chat-manager";
import { EditStateModal } from "./edit-state-modal";
import { EditStockModal } from "./edit-stock-modal";
import { EditVariableModal } from "./edit-variable-modal";
import { EditFlowModal } from "./edit-flow-modal";
import { BlueprintPickerModal } from "./blueprint-picker-modal";
import { getApiBaseUrl } from "@/lib/utils";

type ChatRole = "user" | "assistant";

type ChatMessage = {
  role: ChatRole;
  content: string;
  createdAt: string;
  thinking?: string[];
};

type ActionLocalStatus = "pending" | "accepted" | "rejected";

const ENTITY_LABELS: Record<string, string> = {
  create_state: "Model",
  update_state: "Model",
  create_stock: "Stock",
  update_stock: "Stock",
  create_auxiliary_variable: "Variable",
  update_auxiliary_variable: "Variable",
  create_auxiliary_variable_operand: "Var operand",
  update_auxiliary_variable_operand: "Var operand",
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
    if (p.stock_id) {
      const s = stocks.find((s) => s.id === p.stock_id);
      result.push({ label: "stock", value: s?.name ?? `#${p.stock_id}` });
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

  const statusColors = {
    pending:  { border: "rgba(255,255,255,0.1)",  bg: "rgba(255,255,255,0.04)" },
    accepted: { border: "rgba(74,222,128,0.35)",  bg: "rgba(74,222,128,0.07)" },
    rejected: { border: "rgba(255,255,255,0.05)", bg: "rgba(255,255,255,0.01)" },
  };

  const sc = statusColors[localStatus];

  return (
    <div
      className="rounded-xl p-3 transition-all duration-200"
      style={{ border: `1px solid ${sc.border}`, background: sc.bg }}
    >
      {/* 1. Entity Type Badge */}
      <div className="flex items-center gap-2 mb-1.5">
        <span 
          className="text-[8px] uppercase tracking-[0.05em] px-1.5 py-0.5 rounded-md font-bold"
          style={{ 
            background: isCreate ? "rgba(212,168,67,0.15)" : "rgba(255,255,255,0.05)",
            color: isCreate ? "var(--accent)" : "rgba(255,255,255,0.7)",
            border: `1px solid ${isCreate ? "rgba(212,168,67,0.2)" : "rgba(255,255,255,0.1)"}`
          }}
        >
          {isCreate ? "+" : "Δ"} {entityLabel}
        </span>
      </div>

      {/* 2. Entity Name */}
      {name && (
        <p
          className="text-[13px] font-semibold mb-2 leading-snug"
          style={{
            color: localStatus === "rejected" ? "rgba(255,255,255,0.3)" : "rgba(255,255,255,0.95)",
            textDecoration: localStatus === "rejected" ? "line-through" : "none",
          }}
        >
          {name}
        </p>
      )}

      {/* 3. Parameters / Values */}
      {params.length > 0 && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 mb-2.5">
          {params.map((param, i) => (
            <div key={i} className="flex items-baseline gap-1">
              <span className="text-[9px] uppercase tracking-widest" style={{ color: "rgba(255,255,255,0.5)" }}>
                {param.label}
              </span>
              {param.code ? (
                <code className="text-[10px] font-mono" style={{ color: "var(--accent)" }}>
                  {param.value}
                </code>
              ) : (
                <span className="text-[11px]" style={{ color: "rgba(255,255,255,0.88)" }}>
                  {param.value}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* 4. Action buttons */}
      {localStatus !== "rejected" ? (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onAccept}
            className="h-6 rounded px-2 text-[10px] font-medium transition-all"
            style={{
              background: localStatus === "accepted" ? "rgba(74,222,128,0.2)" : "rgba(74,222,128,0.08)",
              color: localStatus === "accepted" ? "rgba(74,222,128,1)" : "rgba(74,222,128,0.7)",
              border: `1px solid ${localStatus === "accepted" ? "rgba(74,222,128,0.35)" : "rgba(74,222,128,0.15)"}`,
            }}
          >
            {localStatus === "accepted" ? "✓ Accepted" : "✓ Accept"}
          </button>
          
          <button
            type="button"
            onClick={onReject}
            className="h-6 rounded px-2 text-[10px] font-medium transition-all hover:bg-white/5"
            style={{ 
              background: "rgba(255,255,255,0.03)", 
              color: "rgba(255,100,100,0.6)", 
              border: "1px solid rgba(255,100,100,0.12)" 
            }}
          >
            ✗ Reject
          </button>

          {canEdit && (
            <button
              type="button"
              onClick={onEdit}
              className="ml-auto h-6 rounded px-2 text-[10px] font-medium transition-all flex items-center gap-1"
              style={{ 
                background: "rgba(255,255,255,0.03)", 
                color: "rgba(255,255,255,0.45)", 
                border: "1px solid rgba(255,255,255,0.08)" 
              }}
              onMouseEnter={(e) => { 
                e.currentTarget.style.color = "rgba(255,255,255,0.75)"; 
                e.currentTarget.style.background = "rgba(255,255,255,0.06)"; 
              }}
              onMouseLeave={(e) => { 
                e.currentTarget.style.color = "rgba(255,255,255,0.45)"; 
                e.currentTarget.style.background = "rgba(255,255,255,0.03)"; 
              }}
            >
              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
              </svg>
              Edit
            </button>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={onAccept}
          className="h-6 rounded px-2.5 text-[10px] font-medium transition-all"
          style={{
            background: "rgba(255,255,255,0.06)",
            color: "rgba(255,255,255,0.55)",
            border: "1px solid rgba(255,255,255,0.12)",
          }}
          onMouseEnter={(e) => { e.currentTarget.style.color = "rgba(255,255,255,0.85)"; e.currentTarget.style.background = "rgba(255,255,255,0.1)"; }}
          onMouseLeave={(e) => { e.currentTarget.style.color = "rgba(255,255,255,0.55)"; e.currentTarget.style.background = "rgba(255,255,255,0.06)"; }}
        >
          ↩ Undo
        </button>
      )}
    </div>
  );
}

const CMD_ITEMS = [
  { cmd: "/blueprint", label: "template", color: "rgba(212,168,67,0.85)" },
  { cmd: "/simulate",  label: "run",      color: "rgba(212,168,67,0.85)" },
  { cmd: "/optimize",  label: "optimize", color: "rgba(212,168,67,0.85)" },
  { cmd: "/create_stock",              label: "stock",    color: "rgba(74,222,128,0.85)" },
  { cmd: "/create_flow",               label: "flow",     color: "rgba(74,222,128,0.85)" },
  { cmd: "/create_auxiliary_variable", label: "variable", color: "rgba(74,222,128,0.85)" },
  { cmd: "/update_stock",    label: "edit stock",    color: "rgba(255,255,255,0.6)" },
  { cmd: "/update_flow",     label: "edit flow",     color: "rgba(255,255,255,0.6)" },
  { cmd: "/update_variable", label: "edit variable", color: "rgba(255,255,255,0.6)" },
];

function CommandLegendInline() {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        className="flex items-center gap-1 h-7 px-2 rounded text-[10px] transition-all"
        style={{
          color: show ? "var(--accent)" : "rgba(255,255,255,0.4)",
          background: show ? "rgba(212,168,67,0.1)" : "transparent",
          border: `1px solid ${show ? "rgba(212,168,67,0.2)" : "transparent"}`,
        }}
        title="Commands"
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M8 6l4-4 4 4"/><path d="M8 18l4 4 4-4"/><line x1="12" y1="2" x2="12" y2="22"/>
        </svg>
        <span className="text-[9px] tracking-wide">Commands</span>
      </button>
      {show && (
        <div
          className="absolute right-0 top-full mt-2 rounded-xl p-2.5 z-50 w-75 animate-in fade-in duration-150"
          style={{
            background: "rgba(10,16,30,0.97)",
            border: "1px solid rgba(212,168,67,0.2)",
            boxShadow: "0 8px 32px rgba(0,0,0,0.5)",
          }}
        >
          <p className="text-[8px] uppercase tracking-[0.15em] mb-2 px-0.5" style={{ color: "rgba(255,255,255,0.3)" }}>Available commands</p>
          <div className="flex flex-col gap-0.5">
            {CMD_ITEMS.map((c) => (
              <div
                key={c.cmd}
                className="flex items-center justify-between px-2 py-1 rounded-lg"
                style={{ background: "rgba(255,255,255,0.03)" }}
              >
                <span className="text-[10px] font-mono" style={{ color: c.color }}>{c.cmd}</span>
                <span className="text-[9px]" style={{ color: "rgba(255,255,255,0.35)" }}>{c.label}</span>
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
  stateId: number;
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
  const token = localStorage.getItem("dotvector_access_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function agentChatApi(body: {
  chat_id?: number;
  state_id: number;
  session_id: string;
  message: string;
  confirm_action_ids?: string[];
  cancel_pending?: boolean;
}) {
  return agentChat({ body, headers: getAuthHeaders() });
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
  const blocks = content.split(/(```[\s\S]*?```)/);

  return (
    <div className="space-y-2">
      {blocks.map((block, i) => {
        if (block.startsWith("```") && block.endsWith("```")) {
          return (
            <pre key={i} className="rounded px-3 py-2 text-[10px] font-mono overflow-x-auto" style={{ background: "rgba(0,0,0,0.4)", border: "1px solid rgba(255,255,255,0.08)" }}>
              <code style={{ color: "rgba(255,255,255,0.9)" }}>{block.slice(3, -3).trim()}</code>
            </pre>
          );
        }

        if (!block.trim()) return null;

        const lines = block.split(/\r?\n/).map((l) => l.trimEnd());
        const hasNumberedLines = lines.some((line) => /^\d+\.\s/.test(line.trim()));
        if (!hasNumberedLines) {
          return <p key={i} className="whitespace-pre-wrap">{renderInline(block)}</p>;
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
          <div key={i} className="space-y-2">
            {intro.length > 0 && (
              <p className="whitespace-pre-wrap text-[11px] leading-relaxed">{renderInline(intro.join("\n"))}</p>
            )}
            {items.length > 0 && (
              <ol className="space-y-1 pl-4 list-decimal marker:text-white/40 text-[11px] leading-relaxed">
                {items.map((item, idx) => (
                  <li key={`${idx}-${item.slice(0, 24)}`}>
                    {renderInline(item)}
                  </li>
                ))}
              </ol>
            )}
          </div>
        );
      })}
    </div>
  );
}

function StatusPill({ text }: { text: string }) {
  return (
    <span
      className="inline-flex items-center text-[10px] font-medium tracking-[0.06em]"
      style={{ color: "rgba(255,255,255,0.55)" }}
    >
      {text}
    </span>
  );
}



const COMMANDS_MAP = {
  "Strategy": [
    { cmd: "/blueprint",               desc: "load a template" },
    { cmd: "/create_state",            desc: "new model"       }
  ],
  "Structure": [
    { cmd: "/create_stock",            desc: "add stock"       },
    { cmd: "/create_flow",             desc: "add flow"        },
    { cmd: "/create_auxiliary_variable",desc: "add variable"  }
  ],
  "Editing": [
    { cmd: "/update_stock",            desc: "edit stock"      },
    { cmd: "/update_flow",             desc: "edit flow"       },
    { cmd: "/update_variable",         desc: "edit variable"   }
  ],
  "Analysis": [
    { cmd: "/simulate",                desc: "run simulation"  },
    { cmd: "/optimize",                desc: "optimize values" }
  ]
};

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

function AssistantBubble({ content, createdAt, thinking }: { content: string; createdAt: string; thinking?: string[] }) {
  const isTask = content.toLowerCase().startsWith("task executed:");
  const isStreaming = !content && thinking && thinking.length > 0;
  return (
    <div
      className="max-w-[92%] rounded-xl px-3.5 py-2.5 text-[11px] leading-relaxed transition-all"
      style={{
        background: "rgba(255,255,255,0.03)",
        border: "1px solid rgba(255,255,255,0.06)",
        color: "rgba(255,255,255,0.92)",
      }}
    >
      <div className="flex items-baseline justify-between gap-2 mb-1.5 opacity-75">
        <StatusPill text={isTask ? "task" : "assistant"} />
        {!isStreaming && <MessageTimestamp iso={createdAt} />}
      </div>

      {thinking && thinking.length > 0 && (
        <div className="mb-2 pl-2 space-y-0.5" style={{ borderLeft: "1px solid rgba(255,255,255,0.07)" }}>
          {thinking.map((line, i) => {
            const isLast = i === thinking.length - 1;
            return (
              <div key={i} className="dv-think-line flex items-center gap-1.5">
                {isStreaming && isLast ? (
                  <span className="inline-block h-1 w-1 rounded-full flex-shrink-0" style={{ background: "var(--accent)", animation: "dvThinkPulse 1.2s ease-in-out infinite" }} />
                ) : (
                  <span className="inline-block h-1 w-1 rounded-full flex-shrink-0" style={{ background: "rgba(255,255,255,0.12)" }} />
                )}
                <span
                  className="text-[9px] font-mono"
                  style={{ color: isStreaming && isLast ? "rgba(255,255,255,0.45)" : "rgba(255,255,255,0.22)" }}
                >
                  {line}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {content ? renderAssistantMessage(content) : (
        <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: "rgba(255,255,255,0.15)", animation: "dvThinkPulse 1.2s ease-in-out infinite" }} />
      )}

      <style>{`
        @keyframes dvThinkPulse {
          0%, 100% { opacity: 0.3; }
          50% { opacity: 1; }
        }
        .dv-think-line {
          animation: dvThinkIn 0.18s ease-out forwards;
        }
        @keyframes dvThinkIn {
          from { opacity: 0; transform: translateX(-4px); }
          to   { opacity: 1; transform: translateX(0); }
        }
      `}</style>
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
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { chatId, chatName, stateId, sessionId } = props;
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeAction, setNoticeAction] = useState<{ label: string; onClick: () => void } | undefined>(undefined);
  const [pendingActions, setPendingActions] = useState<AgentAction[]>([]);
  const [actionStatuses, setActionStatuses] = useState<Record<string, ActionLocalStatus>>({});
  const [editingFromActionId, setEditingFromActionId] = useState<string | null>(null);
  const [selectedChatId, setSelectedChatId] = useState<number | undefined>(props.chatId);
  const [selectedChatName, setSelectedChatName] = useState<string | undefined>(props.chatName);
  const [showChatManagerPanel, setShowChatManagerPanel] = useState<boolean>(props.showChatManager ?? false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: "assistant",
      content:
        "Hey there!",
      createdAt: new Date().toISOString(),
    },
  ]);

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
  const [blueprintPickerOpen, setBlueprintPickerOpen] = useState(false);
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

  useEffect(() => {
    getCommandSchemas().then((res) => setCommandSchemas(res.data as Record<string, any>)).catch(console.error);
  }, []);

  useEffect(() => {
    if (!selectedChatId) {
      setMessages([{ role: "assistant", content: "Hey there!", createdAt: new Date().toISOString() }]);
      return;
    }
    const chatId = selectedChatId;
    getAgentChat({ path: { chat_id: chatId } })
      .then((res) => {
        if (chatId !== selectedChatId) return; // switched chat before fetch completed
        if (res.data?.messages && res.data.messages.length > 0) {
          setMessages(res.data.messages.map((m: any) => ({
            role: m.role,
            content: m.content,
            createdAt: new Date().toISOString(),
          })));
        } else {
          setMessages([{ role: "assistant", content: "Hey there!", createdAt: new Date().toISOString() }]);
        }
      })
      .catch(console.error);
  }, [selectedChatId]);

  async function loadEntityData() {
    try {
      const [stocksRes, varsRes, flowsRes] = await Promise.all([
        getStocks({ query: { state_id: props.stateId } }),
        getAuxiliaryVariables({ query: { state_id: props.stateId } }),
        getFlows({ query: { state_id: props.stateId } }),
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
      if (context.trim()) {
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
        // BLUEPRINT
        case "blueprint":
          setBlueprintPickerOpen(true);
          return;

        // CREATE
        case "create_stock":
          setCreatingStock(true);
          return;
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
            const stateRes = await getState({ path: { state_id: props.stateId } });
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

    try {
      const resp = await fetch(`${getApiBaseUrl()}/api/v1/agent/chat/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ chat_id: selectedChatId, state_id: props.stateId, session_id: props.sessionId, message: trimmed }),
      });

      if (!resp.ok || !resp.body) throw new Error(String(resp.status));

      const reader  = resp.body.getReader();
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
          const data = JSON.parse(line.slice(6)) as Record<string, unknown>;

          if (data.type === "thinking") {
            setMessages((prev) => {
              const msgs = [...prev];
              const last = msgs[msgs.length - 1];
              if (last.role === "assistant")
                msgs[msgs.length - 1] = { ...last, thinking: [...(last.thinking ?? []), data.text as string] };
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
              };
              return msgs;
            });
            const newActions = Array.isArray(data.proposed_actions) ? (data.proposed_actions as AgentAction[]) : [];
            setPendingActions(newActions);
            const initStatuses: Record<string, ActionLocalStatus> = {};
            newActions.forEach((a) => { initStatuses[a.action_id] = "pending"; });
            setActionStatuses(initStatuses);
          }
        }
      }
    } catch (err) {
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
            const verb = a.tool_name.startsWith("create_") ? "Created" : "Updated";
            const failed = a.status === "failed";
            return `${failed ? "✗" : "✓"} ${verb} ${label}${name}${failed ? ` — ${a.result_message ?? "failed"}` : ""}`;
          });
        content = `Changes applied:\n\n${lines.join("\n")}`;
      } else {
        content = payload?.answer ?? "No response.";
      }

      setMessages((prev) => [...prev, { role: "assistant", content, createdAt: new Date().toISOString() }]);
      const remaining = Array.isArray(payload?.proposed_actions) ? (payload.proposed_actions as AgentAction[]) : [];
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
          suggestedStockId: p.stock_id,
          suggestedOperands: flowSuggestedOperands.length > 0 ? flowSuggestedOperands : undefined,
          suggestedDescription: p.description,
        });
        setCreatingFlow(true);
        break;
      }
      case "update_flow": {
        const base = flows.find((f) => f.id === (p.flow_id as number));
        if (base) setEditingFlow({ ...base, name: (p.name as string) ?? base.name, operation: (p.operation as string) ?? base.operation, stock_id: (p.stock_id as number) ?? base.stock_id, description: (p.description as string | null) ?? base.description });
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

return (
    <>
      <NoticeToast
        message={notice}
        onClose={() => { setNotice(null); setNoticeAction(undefined); }}
        tone={noticeAction ? "success" : "warning"}
        action={noticeAction}
      />
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-6 right-6 z-[70] h-12 w-12 rounded-full text-[16px] shadow-lg transition-all duration-300 hover:scale-110 active:scale-95"
        style={{
          background: "var(--accent)",
          color: "var(--bg-base)",
          boxShadow: "0 8px 24px rgba(212, 168, 67, 0.25)"
        }}
        title="Chat with AI"
      >
        ✦
      </button>

      {open && (
        <div className="fixed inset-0 z-[90] flex items-end justify-end p-4 sm:p-6">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <div
            className="relative w-full max-w-[95vw] sm:max-w-[560px] h-[min(640px,85vh)] flex flex-col rounded-2xl overflow-hidden animate-slideUp"
            style={{
              background: "rgba(15, 23, 42, 0.92)",
              border: "1px solid rgba(255,255,255,0.08)",
              backdropFilter: "blur(16px)",
              boxShadow: "0 20px 60px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.05)",
            }}
          >
            <style>{`
              @keyframes slideUp {
                from { opacity: 0; transform: translateY(20px); }
                to { opacity: 1; transform: translateY(0); }
              }
              .animate-slideUp {
                animation: slideUp 0.4s cubic-bezier(0.23, 1, 0.320, 1);
              }
              .custom-scrollbar::-webkit-scrollbar { width: 4px; }
              .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.1); border-radius: 10px; }
            `}</style>
            
            <div className="flex h-full">
              {showChatManagerPanel && (
                <div className="w-[30%] min-w-[220px] max-w-[320px] border-r border-white/10 bg-slate-900/60 p-2 overflow-y-auto">
                  <ChatManager
                    onChatSelect={(chat: ChatRead | null) => { setSelectedChatId(chat?.id); setSelectedChatName(chat?.name); }}
                    selectedChatId={selectedChatId}
                  />
                </div>
              )}
              <div className="flex-1 flex flex-col min-h-0">
                <div style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
              <div className="mt-1 p-1 flex items-center justify-between border-b border-white/10 h-10">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setShowChatManagerPanel((prev) => !prev)}
                    className="h-8 w-8 rounded-lg text-[12px] flex items-center justify-center border border-white/15 hover:bg-white/10"
                    style={{ color: "rgba(255,255,255,0.9)" }}
                    aria-label="Toggle chat list"
                  >
                    ☰
                  </button>
                  <span className="inline-block h-2 w-2 rounded-full" style={{ background: statusColor }} />
                  <p className="text-[13px] font-light tracking-[0.02em]" style={{ color: "white", opacity: 0.88 }}>{selectedChatName ?? "AI Assistant"}</p>
                </div>
                <div className="flex items-center gap-2">
                  <CommandLegendInline />
                  <div className="flex-1" />
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="flex h-7 w-7 items-center justify-center rounded text-[12px] transition-all duration-150"
                    style={{ color: "rgba(255,255,255,0.45)", border: "1px solid transparent" }}
                  >
                    ✕
                  </button>
                </div>
              </div>
            </div>

            {/* AREA DE MENSAJES CORREGIDA */}
            <div 
              className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 min-h-0 custom-scrollbar"
              ref={(el) => { 
                if (el) el.scrollTop = el.scrollHeight; 
              }}
            >
              {messages.map((message, idx) => (
                message.role === "assistant" ? (
                  <AssistantBubble
                    key={`asst-${idx}`}
                    content={message.content}
                    createdAt={message.createdAt}
                    thinking={message.thinking}
                  />
                ) : (
                  <div
                    key={`user-${idx}`}
                    className="ml-auto max-w-[88%] rounded-xl px-3.5 py-2.5 text-[11px] leading-relaxed"
                    style={{
                      background: "rgba(212,168,67,0.14)",
                      border: "1px solid rgba(212,168,67,0.25)",
                      color: "rgba(255,255,255,0.94)",
                    }}
                  >
                    <div className="flex items-baseline justify-between gap-2 mb-1.5 opacity-70">
                      <StatusPill text="you" />
                      <MessageTimestamp iso={message.createdAt} />
                    </div>
                    <p className="whitespace-pre-wrap">{message.content}</p>
                  </div>
                )
              ))}
            </div>

            {pendingActions.length > 0 && (
              <div
                className="px-3.5 pb-3"
                style={{
                  borderTop: "1px solid rgba(212,168,67,0.18)",
                  background: "rgba(212,168,67,0.04)",
                }}
              >
                {/* Header */}
                <div className="flex items-center py-2.5">
                  <span className="text-[9px] uppercase tracking-[0.12em] font-bold flex items-center gap-1.5" style={{ color: "rgba(245,158,11,0.9)" }}>
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
                    Agent proposal · {pendingActions.length} {pendingActions.length === 1 ? "action" : "actions"}
                  </span>
                </div>
                {/* Cards */}
                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                  {pendingActions.filter((a) => !a.tool_name.endsWith("_operand")).map((action) => (
                    <ActionCard
                      key={action.action_id}
                      action={action}
                      localStatus={actionStatuses[action.action_id] ?? "pending"}
                      stocks={stocks}
                      auxVars={auxVars}
                      flows={flows}
                      allPendingActions={pendingActions}
                      onAccept={() => setActionStatuses((prev) => ({ ...prev, [action.action_id]: prev[action.action_id] === "accepted" ? "pending" : "accepted" }))}
                      onReject={() => setActionStatuses((prev) => ({ ...prev, [action.action_id]: "rejected" }))}
                      onEdit={() => handleEditAction(action)}
                    />
                  ))}
                </div>
                {/* Footer */}
              {pendingActions.some((a) => actionStatuses[a.action_id] !== "rejected") && (
              <div className="flex items-center justify-between gap-2 pt-3 mt-1" style={{ borderTop: "1px solid rgba(255,255,255,0.03)" }}>
                <button
                  type="button"
                  onClick={() => { void submitControlAction("cancel"); }}
                  className="text-[10px] px-2 py-1 rounded transition-all duration-200"
                  style={{ 
                    color: "rgba(255,100,100,0.5)",
                    background: "rgba(255,100,100,0.05)" 
                  }}
                  onMouseEnter={(e) => { 
                    e.currentTarget.style.color = "rgba(255,100,100,0.9)";
                    e.currentTarget.style.background = "rgba(255,100,100,0.1)";
                  }}
                  onMouseLeave={(e) => { 
                    e.currentTarget.style.color = "rgba(255,100,100,0.5)";
                    e.currentTarget.style.background = "rgba(255,100,100,0.05)";
                  }}
                >
                  Discard Proposal
                </button>
                
                <GoldBtn
                  type="button"
                  onClick={() => { void submitControlAction("execute"); }}
                  disabled={busy || !pendingActions.some((a) => actionStatuses[a.action_id] === "accepted")}
                >
                  {(() => {
                    const selectedCount = pendingActions.filter((a) => actionStatuses[a.action_id] === "accepted").length;
                    if (busy) return "Applying...";
                    if (selectedCount === 0) return "Select Actions";
                    return selectedCount === pendingActions.length
                      ? `Apply all (${selectedCount})`
                      : `Apply ${selectedCount} ${selectedCount === 1 ? 'Change' : 'Changes'}`;
                  })()}
                </GoldBtn>
              </div>
              )}
              </div>
            )}

            {/* Loading indicator while parsing context */}
            {parsingContext && (
              <div className="fixed inset-0 z-[88] flex items-center justify-center" style={{ pointerEvents: "none", background: "rgba(0,0,0,0.3)" }}>
                <div className="flex flex-col items-center gap-3">
                  <div
                    style={{
                      width: "40px",
                      height: "40px",
                      border: "2px solid rgba(212,168,67,0.2)",
                      borderTop: "2px solid var(--accent)",
                      borderRadius: "50%",
                      animation: "spin 0.8s linear infinite",
                    }}
                  />
                  <p className="text-[12px]" style={{ color: "rgba(255,255,255,0.7)" }}>
                    Processing command…
                  </p>
                </div>
                <style>{`
                  @keyframes spin {
                    from { transform: rotate(0deg); }
                    to { transform: rotate(360deg); }
                  }
                `}</style>
              </div>
            )}

            {/* Modals for slash commands */}
            {blueprintPickerOpen && (
              <BlueprintPickerModal
                onClose={() => setBlueprintPickerOpen(false)}
                onApplied={(stateId, stateName) => {
                  setBlueprintPickerOpen(false);
                  setNotice(`"${stateName}" created`);
                  setNoticeAction({ label: "Go to template model", onClick: () => router.push(`/dashboard/${stateId}`) });
                  props.onDataChanged?.();
                }}
              />
            )}

            {creatingState && (
              <EditStateModal
                mode="create"
                onClose={() => { setCreatingState(false); setParsedContext(null); }}
                onSaved={() => { setCreatingState(false); setParsedContext(null); setNotice("✓ State created"); props.onDataChanged?.(); }}
                suggestedName={parsedContext?.suggestedName}
                suggestedDescription={parsedContext?.suggestedDescription}
              />
            )}

            {editingState && (
              <EditStateModal
                mode="edit"
                state={editingState}
                onClose={() => setEditingState(null)}
                onSaved={() => { setEditingState(null); setNotice("✓ State updated"); loadEntityData(); props.onDataChanged?.(); }}
                suggestedName={parsedContext?.suggestedName}
                suggestedDescription={parsedContext?.suggestedDescription}
              />
            )}

            {creatingStock && (
              <EditStockModal
                mode="create"
                stateId={props.stateId}
                onClose={() => { setCreatingStock(false); setParsedContext(null); if (editingFromActionId) setEditingFromActionId(null); }}
                onSaved={() => { setCreatingStock(false); editingFromActionId ? onEditActionSaved("✓ Stock created") : (setParsedContext(null), setNotice("✓ Stock created"), void loadEntityData(), props.onDataChanged?.()); }}
                suggestedName={parsedContext?.suggestedName}
                suggestedValue={parsedContext?.suggestedValue}
                suggestedDescription={parsedContext?.suggestedDescription}
              />
            )}
            {creatingVar && (
              <EditVariableModal
                mode="create"
                stateId={props.stateId}
                stocks={stocks}
                auxVars={auxVars}
                onClose={() => { setCreatingVar(false); setParsedContext(null); if (editingFromActionId) setEditingFromActionId(null); }}
                onSaved={() => { setCreatingVar(false); editingFromActionId ? onEditActionSaved("✓ Variable created") : (setParsedContext(null), setNotice("✓ Variable created"), void loadEntityData(), props.onDataChanged?.()); }}
                suggestedOperation={parsedContext?.suggestedOperation}
                suggestedName={parsedContext?.suggestedName}
                suggestedValue={parsedContext?.suggestedValue}
                suggestedOperands={parsedContext?.suggestedOperands}
                suggestedDescription={parsedContext?.suggestedDescription}
              />
            )}
            {creatingFlow && (
              <EditFlowModal
                mode="create"
                stateId={props.stateId}
                stocks={stocks}
                auxVars={auxVars}
                onClose={() => { setCreatingFlow(false); setParsedContext(null); if (editingFromActionId) setEditingFromActionId(null); }}
                onSaved={() => { setCreatingFlow(false); editingFromActionId ? onEditActionSaved("✓ Flow created") : (setParsedContext(null), setNotice("✓ Flow created"), void loadEntityData(), props.onDataChanged?.()); }}
                suggestedName={parsedContext?.suggestedName}
                suggestedOperation={parsedContext?.suggestedOperation}
                suggestedStockId={parsedContext?.suggestedStockId}
                suggestedOperands={parsedContext?.suggestedOperands}
                suggestedDescription={parsedContext?.suggestedDescription}
              />
            )}

            {editingStock && (
              <EditStockModal
                mode="edit"
                stock={editingStock}
                onClose={() => { setEditingStock(null); setParsedContext(null); if (editingFromActionId) setEditingFromActionId(null); }}
                onSaved={() => { setEditingStock(null); editingFromActionId ? onEditActionSaved("✓ Stock updated") : (setParsedContext(null), setNotice("✓ Stock updated"), void loadEntityData(), props.onDataChanged?.()); }}
                suggestedName={parsedContext?.suggestedName}
                suggestedValue={parsedContext?.suggestedValue}
              />
            )}

            {editingVar && (
              <EditVariableModal
                mode="edit"
                variable={editingVar}
                stocks={stocks}
                auxVars={auxVars}
                onClose={() => { setEditingVar(null); setParsedContext(null); if (editingFromActionId) setEditingFromActionId(null); }}
                onSaved={() => { setEditingVar(null); editingFromActionId ? onEditActionSaved("✓ Variable updated") : (setParsedContext(null), setNotice("✓ Variable updated"), void loadEntityData(), props.onDataChanged?.()); }}
                suggestedOperation={parsedContext?.suggestedOperation}
                suggestedName={parsedContext?.suggestedName}
                suggestedOperands={parsedContext?.suggestedOperands}
              />
            )}

            {editingFlow && (
              <EditFlowModal
                mode="edit"
                flow={editingFlow}
                stocks={stocks}
                auxVars={auxVars}
                onClose={() => { setEditingFlow(null); setParsedContext(null); if (editingFromActionId) setEditingFromActionId(null); }}
                onSaved={() => { setEditingFlow(null); editingFromActionId ? onEditActionSaved("✓ Flow updated") : (setParsedContext(null), setNotice("✓ Flow updated"), void loadEntityData(), props.onDataChanged?.()); }}
                suggestedName={parsedContext?.suggestedName}
                suggestedOperation={parsedContext?.suggestedOperation}
                suggestedStockId={parsedContext?.suggestedStockId}
                suggestedOperands={parsedContext?.suggestedOperands}
              />
            )}

            <form onSubmit={onSend} className="px-3.5 pb-3 pt-2.5 flex items-end gap-2" style={{ borderTop: "1px solid rgba(255,255,255,0.05)" }}>
              <div style={{ position: "relative", flex: "1 1 auto", minWidth: 0, display: "flex", alignItems: "flex-end" }}>
                <CommandList
                  input={input}
                  schemas={commandSchemas}
                  onSelect={(cmd) => {
                    if (cmd === "blueprint") {
                      setInput("");
                      setBlueprintPickerOpen(true);
                    } else {
                      setInput(`/${cmd} `);
                    }
                  }}
                />
                <textarea
                ref={(el) => {
                  if (el && input !== undefined) {
                    el.style.height = "auto";
                    const scrollHeight = el.scrollHeight;
                    el.style.height = Math.max(32, Math.min(scrollHeight, 120)) + "px";
                  }
                }}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                placeholder="Ask about your models…"
                rows={1}
                className="flex-1 rounded-lg px-3 py-2.5 text-[11px] transition-all resize-none placeholder:font-light leading-5"
                style={{
                  background: "rgba(255,255,255,0.02)",
                  border: "1px solid rgba(255,255,255,0.08)",
                  color: "white",
                  outline: "none",
                  minHeight: "32px",
                  maxHeight: "120px",
                  overflow: "auto",
                  fontFamily: "inherit",
                }}
                onFocus={(e) => { e.currentTarget.style.borderColor = "rgba(255,255,255,0.15)"; e.currentTarget.style.background = "rgba(255,255,255,0.03)"; }}
                onBlur={(e) => { e.currentTarget.style.borderColor = "rgba(255,255,255,0.08)"; e.currentTarget.style.background = "rgba(255,255,255,0.02)"; }}
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="h-8 w-8 flex-shrink-0 flex items-center justify-center rounded-lg transition-all duration-200 disabled:opacity-40"
                style={{ background: "var(--accent)", color: "var(--bg-base)" }}
                onMouseEnter={(e) => { if (!busy) e.currentTarget.style.transform = "scale(1.05)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.transform = "scale(1)"; }}
              >
                {busy ? (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 0.7, animation: "spin 1s linear infinite" }}>
                    <circle cx="12" cy="12" r="10" />
                  </svg>
                ) : (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="22" y1="2" x2="11" y2="13" />
                    <polygon points="22 2 15 22 11 13 2 9 22 2" />
                  </svg>
                )}
              </button>
              <style>{`
                @keyframes spin {
                  from { transform: rotate(0deg); }
                  to { transform: rotate(360deg); }
                }
              `}</style>
            </form>
          </div>
        </div>
      </div>
    </div>
      )}
    </>
  );
}
