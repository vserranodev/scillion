"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { agentChat, getCommandSchemas, getStocks, getAuxiliaryVariables, getFlows, getState, type StockRead, type AuxiliaryVariableRead, type FlowRead, type StateRead } from "@/lib/api";
import { GoldBtn } from "./ui";
import { NoticeToast } from "./notice-toast";
import { CommandList } from "./command-list";
import { EditStateModal } from "./edit-state-modal";
import { EditStockModal } from "./edit-stock-modal";
import { EditVariableModal } from "./edit-variable-modal";
import { EditFlowModal } from "./edit-flow-modal";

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
  onDataChanged?: () => void | Promise<void>;
};

function UserFriendlyChatError(rawError: unknown): string {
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
  { after: 17000, text: "Appreciate your patience. Finalizing insights…" },
  
];

function AgentThinking() {
  const [phaseIdx, setPhaseIdx] = useState(0);
  const startRef = useRef(Date.now());
  const phaseIdxRef = useRef(0);

  useEffect(() => {
    const tick = setInterval(() => {
      const elapsed = Date.now() - startRef.current;
      const next = THINKING_PHASES.findLastIndex((p) => elapsed >= p.after);
      if (next !== phaseIdxRef.current) {
        phaseIdxRef.current = next;
        setPhaseIdx(next);
      }
    }, 300);
    return () => clearInterval(tick);
  }, []);

  return (
    <div className="flex items-start gap-2.5 max-w-[92%]">
      <div
        className="flex-shrink-0 h-5 w-5 rounded-full flex items-center justify-center text-[10px] mt-0.5 animate-pulse"
        style={{ background: "rgba(212,168,67,0.2)", color: "var(--accent)" }}
      >
        ✦
      </div>
      <div
        className="rounded-xl px-3.5 py-2.5 flex flex-col gap-1"
        style={{ background: "rgba(255,255,255,0.02)", minWidth: "220px" }}
      >
        {THINKING_PHASES.slice(0, phaseIdx + 1).map((phase, i) => {
          const isDone = i < phaseIdx;
          const isActive = i === phaseIdx;
          return (
            <div key={phase.after} className="dv-chain-step flex items-center gap-2">
              {isDone ? (
                <svg
                  width="10" height="10" viewBox="0 0 24 24" fill="none"
                  stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"
                  style={{ color: "rgba(255,255,255,0.3)", flexShrink: 0 }}
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              ) : (
                <span
                  className="inline-block h-1.5 w-1.5 rounded-full flex-shrink-0"
                  style={{
                    background: isActive ? "var(--accent)" : "transparent",
                    animation: isActive ? "agentPulse 1.5s ease-in-out infinite" : "none",
                  }}
                />
              )}
              <p
                className="text-[10px] leading-snug font-light"
                style={{
                  color: isDone ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.68)",
                  transition: "color 0.3s ease",
                }}
              >
                {phase.text}
              </p>
            </div>
          );
        })}
      </div>
      <style>{`
        @keyframes agentPulse {
          0%, 100% { opacity: 0.4; transform: scale(0.8); }
          50% { opacity: 1; transform: scale(1.2); }
        }
        @keyframes chainStepIn {
          from { opacity: 0; transform: translateY(4px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        .dv-chain-step {
          animation: chainStepIn 0.24s cubic-bezier(0.23, 1, 0.320, 1) forwards;
        }
      `}</style>
    </div>
  );
}

function AssistantBubble({ content, createdAt }: { content: string; createdAt: string }) {
  const isTask = content.toLowerCase().startsWith("task executed:");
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
        "Hey there!",
      createdAt: new Date().toISOString(),
    },
  ]);
  const [commandSchemas, setCommandSchemas] = useState<Record<string, any> | null>(null);
  const [stocks, setStocks] = useState<StockRead[]>([]);
  const [auxVars, setAuxVars] = useState<AuxiliaryVariableRead[]>([]);
  const [flows, setFlows] = useState<FlowRead[]>([]);

  // Modal states for slash commands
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

      const res = await agentChat({
        body: {
          state_id: props.stateId,
          session_id: props.sessionId,
          message: prompt,
        },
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

  async function onSend(e: FormEvent) {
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
          // Will be handled by showing a simple create state form or use agent
          const userMsg: ChatMessage = { role: "user", content: trimmed, createdAt: new Date().toISOString() };
          setMessages((prev) => [...prev, userMsg]);
          setInput("");
          setBusy(true);
          try {
            const res = await agentChat({
              body: { state_id: props.stateId, session_id: props.sessionId, message: trimmed },
            });
            if (res.error) throw new Error(UserFriendlyChatError(res.error));
            setMessages((prev) => [...prev, { role: "assistant", content: res.data?.answer ?? "No response.", createdAt: new Date().toISOString() }]);
            props.onDataChanged?.();
          } catch (err) {
            setNotice(UserFriendlyChatError(err));
          } finally {
            setBusy(false);
          }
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

    try {
      const res = await agentChat({
        body: {
          state_id: props.stateId,
          session_id: props.sessionId,
          message: trimmed,
        },
      });

      if (res.error) {
        const errAny = res.error as unknown as { detail?: unknown };
        const detail = typeof errAny?.detail === "string" ? errAny.detail : "Agent unavailable.";
        throw new Error(UserFriendlyChatError(detail));
      }

      const payload = res.data;
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: payload?.answer ?? "No response.", createdAt: new Date().toISOString() },
      ]);
      setPendingActions(Array.isArray(payload?.proposed_actions) ? (payload.proposed_actions as AgentAction[]) : []);
    } catch (err) {
      const friendlyError = UserFriendlyChatError(err);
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
      const res = await agentChat({
        body: {
          state_id: props.stateId,
          session_id: props.sessionId,
          message: kind === "confirm" ? "confirm" : "cancel",
          confirm_action_ids: kind === "confirm" ? pendingActions.map((a) => a.action_id) : undefined,
          cancel_pending: kind === "cancel",
        },
      });

      if (res.error) {
        const errAny = res.error as unknown as { detail?: unknown };
        throw new Error(typeof errAny?.detail === "string" ? errAny.detail : "Action failed.");
      }

      const payload = res.data;
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: payload?.answer ?? "No response.", createdAt: new Date().toISOString() },
      ]);
      setPendingActions(Array.isArray(payload?.proposed_actions) ? (payload.proposed_actions as AgentAction[]) : []);
    } catch (err) {
      setNotice(UserFriendlyChatError(err));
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
            className="relative w-full max-w-md rounded-2xl overflow-hidden animate-slideUp"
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
            `}</style>
            <div style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
              <div className="px-3.5 py-3 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="inline-block h-2 w-2 rounded-full" style={{ background: statusColor }} />
                  <p className="text-[13px] font-light tracking-[0.02em]" style={{ color: "white", opacity: 0.88 }}>AI Assistant</p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="flex h-7 w-7 items-center justify-center rounded text-[12px] transition-all duration-150"
                  style={{ color: "rgba(255,255,255,0.45)", border: "1px solid transparent" }}
                  onMouseEnter={(e) => { e.currentTarget.style.color = "rgba(255,255,255,0.8)"; e.currentTarget.style.background = "rgba(255,255,255,0.04)"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.color = "rgba(255,255,255,0.45)"; e.currentTarget.style.background = "transparent"; }}
                >
                  ✕
                </button>
              </div>
              <div className="px-3.5 pb-2.5">
                <p className="text-[9px] leading-relaxed tracking-[0.02em]" style={{ color: "rgba(255,255,255,0.35)" }}>
                  Sessions restart on page refresh
                </p>
              </div>
            </div>

            <div className="h-[300px] overflow-y-auto px-3.5 py-3 space-y-3" ref={(el) => { if (el) el.scrollTop = el.scrollHeight; }}>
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
              {busy && <AgentThinking />}
            </div>

            {pendingActions.length > 0 && (
              <div className="px-3.5 pb-2.5 space-y-2.5">
                <div
                  className="rounded-xl px-3.5 py-2.5 text-[11px] leading-relaxed"
                  style={{ background: "rgba(245,158,11,0.1)", border: "1px solid rgba(245,158,11,0.2)" }}
                >
                  <p className="font-medium uppercase tracking-[0.06em] text-[9px]" style={{ color: "rgba(245,158,11,0.85)", marginBottom: "0.75rem" }}>Pending confirmation</p>
                  <ul className="space-y-1">
                    {pendingActions.map((action) => (
                      <li key={action.action_id} className="flex items-center gap-1.5 text-[10px]" style={{ color: "rgba(255,255,255,0.78)" }}>
                        <span style={{ color: "rgba(245,158,11,0.7)" }}>◆</span>
                        {formatActionLabel(action)}
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => { void submitControlAction("cancel"); }}
                    className="h-8 rounded-lg px-3 text-[11px] font-medium transition-all"
                    style={{ background: "rgba(255,255,255,0.03)", color: "rgba(255,255,255,0.7)", border: "1px solid rgba(255,255,255,0.1)" }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(255,255,255,0.06)"; e.currentTarget.style.color = "rgba(255,255,255,0.85)"; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = "rgba(255,255,255,0.03)"; e.currentTarget.style.color = "rgba(255,255,255,0.7)"; }}
                  >
                    Cancel
                  </button>
                  <GoldBtn type="button" onClick={() => { void submitControlAction("confirm"); }} disabled={busy}>
                    Confirm
                  </GoldBtn>
                </div>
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
                onClose={() => { setCreatingStock(false); setParsedContext(null); }}
                onSaved={() => { setCreatingStock(false); setParsedContext(null); setNotice("✓ Stock created"); loadEntityData(); props.onDataChanged?.(); }}
                suggestedName={parsedContext?.suggestedName}
                suggestedValue={parsedContext?.suggestedValue}
              />
            )}
            {creatingVar && (
              <EditVariableModal
                mode="create"
                stateId={props.stateId}
                stocks={stocks}
                auxVars={auxVars}
                onClose={() => { setCreatingVar(false); setParsedContext(null); }}
                onSaved={() => { setCreatingVar(false); setParsedContext(null); setNotice("✓ Variable created"); loadEntityData(); props.onDataChanged?.(); }}
                suggestedOperation={parsedContext?.suggestedOperation}
                suggestedName={parsedContext?.suggestedName}
                suggestedOperands={parsedContext?.suggestedOperands}
              />
            )}
            {creatingFlow && (
              <EditFlowModal
                mode="create"
                stateId={props.stateId}
                stocks={stocks}
                auxVars={auxVars}
                onClose={() => { setCreatingFlow(false); setParsedContext(null); }}
                onSaved={() => { setCreatingFlow(false); setParsedContext(null); setNotice("✓ Flow created"); loadEntityData(); props.onDataChanged?.(); }}
                suggestedName={parsedContext?.suggestedName}
                suggestedOperation={parsedContext?.suggestedOperation}
                suggestedStockId={parsedContext?.suggestedStockId}
                suggestedOperands={parsedContext?.suggestedOperands}
              />
            )}

            {editingStock && (
              <EditStockModal
                mode="edit"
                stock={editingStock}
                onClose={() => { setEditingStock(null); setParsedContext(null); }}
                onSaved={() => { setEditingStock(null); setParsedContext(null); setNotice("✓ Stock updated"); loadEntityData(); props.onDataChanged?.(); }}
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
                onClose={() => { setEditingVar(null); setParsedContext(null); }}
                onSaved={() => { setEditingVar(null); setParsedContext(null); setNotice("✓ Variable updated"); loadEntityData(); props.onDataChanged?.(); }}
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
                onClose={() => { setEditingFlow(null); setParsedContext(null); }}
                onSaved={() => { setEditingFlow(null); setParsedContext(null); setNotice("✓ Flow updated"); loadEntityData(); props.onDataChanged?.(); }}
                suggestedName={parsedContext?.suggestedName}
                suggestedOperation={parsedContext?.suggestedOperation}
                suggestedStockId={parsedContext?.suggestedStockId}
                suggestedOperands={parsedContext?.suggestedOperands}
              />
            )}

            <form onSubmit={onSend} className="px-3.5 pb-3 pt-2.5 flex items-end gap-2" style={{ borderTop: "1px solid rgba(255,255,255,0.05)" }}>
              <div style={{ position: "relative", flex: "1 1 auto", minWidth: 0, display: "flex", alignItems: "flex-end" }}>
                <CommandList input={input} schemas={commandSchemas} onSelect={(cmd) => setInput(`/${cmd} `)} />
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
      )}
    </>
  );
}
