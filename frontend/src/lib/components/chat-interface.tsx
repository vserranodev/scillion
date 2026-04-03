"use client";

import { useState, useEffect } from "react";
import { ChatManager } from "./chat-manager";
import { AIChatWidget, type AIChatWidgetProps } from "./ai-chat-widget";
import { type ChatRead } from "@/lib/api";

type ChatInterfaceProps = Omit<AIChatWidgetProps, 'chatId'> & {
  initialChatId?: number;
  onChatChange?: (chat: ChatRead | null) => void;
};

export function ChatInterface(props: ChatInterfaceProps) {
  // 1. Store the whole object instead of just the ID
  const [selectedChat, setSelectedChat] = useState<ChatRead | null>(null);

  const handleChatSelect = (chat: ChatRead | null) => {
    setSelectedChat(chat);
    if (props.onChatChange) {
      props.onChatChange(chat);
    }
  };

  const { initialChatId, onChatChange, ...widgetProps } = props;
  
  return (
    // bg-[#0f172a] ensures the background matches the dark theme of the widget
    <div className="flex h-full bg-[#0f172a] text-slate-200 overflow-hidden shadow-2xl border border-white/5">
      
      {/* SIDEBAR: Chat List */}
      <div className="w-[280px] flex-shrink-0 border-r border-white/5 bg-[#0f172a]/50 backdrop-blur-xl">
        <ChatManager
          onChatSelect={handleChatSelect}
          selectedChatId={selectedChat?.id} // Pass ID for the border highlight
        />
      </div>

      {/* MAIN: AI Widget */}
      <div className="flex-1 bg-slate-900/30 relative">
        {selectedChat ? (
          <AIChatWidget
            {...widgetProps}
            chatId={selectedChat.id}
            chatName={selectedChat.name??""}
          />
        ) : (
          <div className="h-full flex flex-col items-center justify-center text-slate-500 gap-4">
             <div className="p-4 rounded-full bg-amber-400/5 border border-amber-400/10 text-amber-500/30">
                <span className="text-5xl">+</span>
             </div>
             <p className="text-sm font-medium">Select a conversation or start a new one</p>
          </div>
        )}
      </div>
    </div>
  );
}