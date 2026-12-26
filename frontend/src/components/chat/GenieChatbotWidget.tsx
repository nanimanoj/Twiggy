import { useEffect, useRef, useState, type FormEvent } from "react";
import { Maximize2, Send, Sparkles, X } from "lucide-react";
import { Link, useLocation } from "react-router-dom";

import { useCart } from "../../contexts/CartContext";
import { ApiError, apiRequest } from "../../lib/apiClient";
import type { ChatResponse } from "../../types/api";

interface WidgetMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

const QUICK_PROMPTS = [
  "Find top rated biryani near me",
  "Show my cart",
  "Track my latest order",
];

export function GenieChatbotWidget() {
  const location = useLocation();
  const { refreshCart } = useCart();
  const [open, setOpen] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<WidgetMessage[]>([]);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, open]);

  if (location.pathname === "/chat") {
    return null;
  }

  const sendMessage = async (text: string) => {
    const cleaned = text.trim();
    if (!cleaned || isSending) return;

    setInput("");
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: "user", content: cleaned },
    ]);
    setIsSending(true);
    try {
      const res = await apiRequest<ChatResponse>("/api/chat", {
        method: "POST",
        body: {
          message: cleaned,
          session_id: sessionId,
        },
      });
      setSessionId(res.session_id);
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: "assistant", content: res.reply },
      ]);
      await refreshCart();
    } catch (err) {
      const errMsg =
        err instanceof ApiError
          ? err.message
          : "Ask to Genie is unavailable right now. Please try again.";
      setMessages((prev) => [
        ...prev,
        { id: `e-${Date.now()}`, role: "assistant", content: errMsg },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  return (
    <div className="fixed bottom-24 right-5 z-40 md:bottom-16 md:right-6">
      {open ? (
        <div className="flex h-[440px] w-[330px] flex-col overflow-hidden rounded-3xl border border-ink-200 bg-white shadow-2xl shadow-ink/20 sm:w-[370px]">
          <div className="flex items-center justify-between border-b border-ink-200 bg-brand-500 px-4 py-3 text-white">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4" />
              <span className="text-sm font-extrabold">Ask to Genie</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Link
                to="/chat"
                onClick={() => setOpen(false)}
                title="Open full Ask to Genie page"
                aria-label="Open full Ask to Genie page"
                className="rounded-lg p-1 text-white/90 transition hover:bg-white/20 hover:text-white"
              >
                <Maximize2 className="h-4 w-4" />
              </Link>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close Ask to Genie chatbot"
                className="rounded-lg p-1 text-white/90 transition hover:bg-white/20 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto bg-cream/60 p-3.5 text-sm">
            {messages.length === 0 ? (
              <div className="space-y-3 pt-2">
                <p className="text-xs leading-relaxed text-ink-600">
                  Hi! Ask me to find dishes matching your diet, add items to your cart, or track your order.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void sendMessage(prompt)}
                      className="rounded-full border border-brand-200 bg-white px-3 py-1.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${
                      msg.role === "user"
                        ? "bg-brand-500 text-white"
                        : "border border-ink-200 bg-white text-ink-800"
                    }`}
                  >
                    {msg.content}
                  </div>
                </div>
              ))
            )}
            {isSending ? (
              <div className="flex justify-start">
                <div className="rounded-2xl border border-ink-200 bg-white px-3.5 py-2 text-xs text-ink-500">
                  Thinking...
                </div>
              </div>
            ) : null}
            <div ref={bottomRef} />
          </div>

          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-2 border-t border-ink-200 bg-white p-2.5"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask to Genie..."
              className="flex-1 rounded-xl border border-ink-200 bg-cream px-3 py-2 text-xs text-ink focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-200"
            />
            <button
              type="submit"
              disabled={isSending || !input.trim()}
              aria-label="Send message to Genie"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-brand-500 text-white transition hover:bg-brand-600 disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open Ask to Genie chatbot"
          className="inline-flex items-center gap-2 rounded-full bg-brand-500 px-4 py-3 text-sm font-bold text-white shadow-xl shadow-brand-500/35 transition hover:-translate-y-0.5 hover:bg-brand-600"
        >
          <Sparkles className="h-4 w-4" />
          <span>Ask to Genie</span>
        </button>
      )}
    </div>
  );
}
