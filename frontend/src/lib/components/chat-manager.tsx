"use client";

import { useEffect, useState } from "react";
// 1. Corregimos los nombres de las funciones importadas
import { getAgentChats, createAgentChat, updateAgentChat, deleteAgentChat, type ChatRead, type ChatCreate } from "@/lib/api";
import { GoldBtn, ConfirmModal } from "./ui";
import { Pencil, Trash2, Check, Plus } from "lucide-react";

type ChatManagerProps = {
  onChatSelect: (chat: ChatRead | null) => void;
  selectedChatId?: number;
};

export function ChatManager({ onChatSelect, selectedChatId }: ChatManagerProps) {
  const [chats, setChats] = useState<ChatRead[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [deletingId, setDeletingId] = useState<number | null>(null);

  useEffect(() => { loadChats(); }, []);

  async function loadChats() {
    try {
      // 2. Usamos getAgentChats (Plural) para traer la lista
      const res = await getAgentChats();
      const fetched = res.data || [];
      setChats(fetched);
      if (!selectedChatId && fetched.length > 0) {
        onChatSelect(fetched[0]);
      }
    } catch (err) { console.error(err); } finally { setLoading(false); }
  }

  async function handleCreate() {
    setCreating(true);
    try {
      const payload: ChatCreate = { name: "New chat", description: null, status: "active" };
      // 3. Corregido el nombre de la función aquí (createAgentChat)
      const res = await createAgentChat({ body: payload });
      if (res.data) {
        setChats((prev) => [res.data!, ...prev]);
        onChatSelect(res.data);
      }
    } catch (err) { console.error(err); } finally { setCreating(false); }
  }

  async function handleSaveEdit(chatId: number) {
    try {
      const res = await updateAgentChat({
        path: { chat_id: chatId },
        // @ts-ignore - Asegúrate de que el backend acepte este body parcial o completo
        body: { name: editName, description: null, status: "active" }
      });
      if (res.data) {
        setChats((prev) => prev.map((c) => (c.id === chatId ? res.data! : c)));
        setEditingId(null);
        if (chatId === selectedChatId) {
          onChatSelect(res.data);
        }
      }
    } catch (err) { console.error(err); }
  }

  async function handleDelete(chatId: number) {
    try {
      await deleteAgentChat({ path: { chat_id: chatId } });
      setDeletingId(null);
      // 4. Volvemos a usar getAgentChats (Plural)
      const res = await getAgentChats();
      const remaining = res.data || [];
      setChats(remaining);
      if (chatId === selectedChatId) {
        onChatSelect(remaining[0] ?? null);
      }
    } catch (err) { console.error(err); }
  }

  const deletingChat = chats.find((c) => c.id === deletingId);

  if (loading) return <div className="p-4 text-slate-500 text-sm animate-pulse">Loading history...</div>;
  
  return (
    <div className="flex flex-col h-full bg-[#0f172a] text-slate-200">
      <ConfirmModal
        open={deletingId !== null}
        title="Delete conversation?"
        description={deletingChat?.name ? `"${deletingChat.name}" will be permanently removed.` : "This conversation will be permanently removed."}
        confirmLabel="Delete"
        onConfirm={() => deletingId !== null && handleDelete(deletingId)}
        onCancel={() => setDeletingId(null)}
      />
      {/* Header */}
      <div className="px-3 pt-3 pb-1 flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: "rgba(255,255,255,0.25)" }}>History</span>
        <button
          onClick={handleCreate}
          disabled={creating}
          title="New chat"
          className="flex items-center justify-center rounded-lg transition-all duration-150 disabled:opacity-40"
          style={{
            width: "22px", height: "22px",
            background: "rgba(212,168,67,0.1)",
            border: "1px solid rgba(212,168,67,0.22)",
            color: "var(--accent)",
          }}
          onMouseEnter={e => { e.currentTarget.style.background = "rgba(212,168,67,0.2)"; e.currentTarget.style.borderColor = "rgba(212,168,67,0.4)"; }}
          onMouseLeave={e => { e.currentTarget.style.background = "rgba(212,168,67,0.1)"; e.currentTarget.style.borderColor = "rgba(212,168,67,0.22)"; }}
        >
          <Plus size={12} strokeWidth={2.5} />
        </button>
      </div>

      {/* Chat List */}
      <div className="flex-1 overflow-y-auto px-3 pt-2 space-y-0.5 custom-scrollbar">
        {chats.map((chat) => (
          <div
            key={chat.id}
            onClick={() => onChatSelect(chat)}
            className={`group relative flex items-center gap-3 px-3 py-3 rounded-xl cursor-pointer transition-all duration-200 ${
              selectedChatId === chat.id
                ? "bg-amber-400/10 border border-amber-400/20 text-amber-100"
                : "hover:bg-white/5 border border-transparent text-slate-400 hover:text-slate-100"
            }`}
          >
            {editingId === chat.id ? (
              <div className="flex items-center gap-1 w-full">
                <input
                  autoFocus
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="bg-slate-800 border-none outline-none ring-1 ring-amber-500 rounded px-2 py-0.5 text-sm w-full"
                  onKeyDown={(e) => e.key === "Enter" && handleSaveEdit(chat.id)}
                />
                <button onClick={() => handleSaveEdit(chat.id)} className="text-amber-400 p-1"><Check size={14}/></button>
              </div>
            ) : (
              <>
                <div className="flex-1 truncate">
                  <p className="text-sm font-medium truncate">{chat.name || "Untitled Chat"}</p>
                  <p className="text-[10px] opacity-40">{new Date(chat.updated_at).toLocaleDateString()}</p>
                </div>
                
                {/* Hover Actions */}
                <div className="hidden group-hover:flex items-center gap-1">
                  <button 
                    onClick={(e) => { e.stopPropagation(); setEditingId(chat.id); setEditName(chat.name ?? ""); }}
                    className="p-1.5 hover:bg-white/10 rounded-lg text-slate-400 hover:text-amber-400 transition-colors"
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); setDeletingId(chat.id); }}
                    className="p-1.5 hover:bg-white/10 rounded-lg text-slate-400 hover:text-red-400 transition-colors"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}