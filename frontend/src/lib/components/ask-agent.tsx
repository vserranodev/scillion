"use client";

import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { AIChatWidget, type AIChatWidgetProps } from "./ai-chat-widget";

export function useAskAgent() {
  const [open, setOpen] = useState(false);
  return {
    open,
    activate: () => setOpen(true),
    deactivate: () => setOpen(false),
  };
}

type AskAgentPopupProps = {
  stateId: number;
  sessionId: string;
  message: string;
  onClose: () => void;
  zIndex?: number;
} & Pick<AIChatWidgetProps, "operationId" | "onActionSaved">;

export function AskAgentPopup({ stateId, sessionId, message, onClose, zIndex = 600, operationId, onActionSaved }: AskAgentPopupProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex }} />
      <AIChatWidget
        stateId={stateId}
        sessionId={sessionId}
        initialMessage={message}
        initialOpen
        zIndex={zIndex + 1}
        operationId={operationId}
        onActionSaved={onActionSaved}
        onClose={onClose}
      />
    </>,
    document.body,
  );
}

export function AskAgentButton({ onClick, title }: { onClick: () => void; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title ?? "Ask agent"}
      className="flex items-center gap-1 px-2 py-0.5 rounded-md transition-all"
      style={{
        color: "var(--status-notification)",
        background: "color-mix(in srgb, var(--status-notification) 10%, transparent)",
        border: "1px solid color-mix(in srgb, var(--status-notification) 25%, transparent)",
        fontSize: 9, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase",
      }}
      onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = "color-mix(in srgb, var(--status-notification) 20%, transparent)"; }}
      onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = "color-mix(in srgb, var(--status-notification) 10%, transparent)"; }}
    >
      <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>
      </svg>
      Ask agent
    </button>
  );
}
