import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Mic,
  MicOff,
  Plus,
  Send,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  Wrench,
  XCircle,
} from "lucide-react";
import { Link } from "react-router-dom";

import { Badge } from "../components/common/Badge";
import { Button } from "../components/common/Button";
import { DishThumbnail } from "../components/common/DishThumbnail";
import { useAuth } from "../contexts/AuthContext";
import { useCart } from "../contexts/CartContext";
import { useToast } from "../contexts/ToastContext";
import { ApiError, apiRequest } from "../lib/apiClient";
import { formatPaiseToINR } from "../lib/format";
import type {
  ChatResponse,
  ChatSessionDetailResponse,
  ChatSessionSummary,
  ToolTraceEntry,
} from "../types/api";

interface LocalChatBubble {
  id: string;
  role: "user" | "assistant";
  content: string;
  cards?: ChatResponse["cards"];
  toolTrace?: ToolTraceEntry[];
  confirmationStep?: ChatResponse["confirmation_step"];
}

const SUGGESTED_PROMPTS = [
  "Order something spicy under ₹300",
  "Mujhe ₹300 ke andar veg food chahiye, no peanuts",
  "Show Jain options near me",
  "Track my latest order",
];

const TOOL_LABELS: Record<string, string> = {
  search_restaurants: "Searching restaurants & checking dietary fit",
  get_menu: "Checking menu & validating allergens",
  add_to_cart: "Adding safe item to cart",
  update_cart_item: "Updating cart quantity",
  remove_cart_item: "Removing item from cart",
  clear_cart: "Clearing cart",
  view_cart: "Reviewing cart & budget",
  preview_order: "Generating order preview",
  place_order: "Placing verified order",
  track_order: "Checking order status & ETA",
  cancel_order: "Cancelling order",
};

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

function getSpeechRecognitionCtor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as Record<string, unknown>;
  const ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  return typeof ctor === "function" ? (ctor as new () => BrowserSpeechRecognition) : null;
}

export function ChatPage() {
  const { user } = useAuth();
  const { cart, refreshCart } = useCart();
  const { pushToast } = useToast();
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);

  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<LocalChatBubble[]>([]);
  const [input, setInput] = useState("");
  const [confirmationStep, setConfirmationStep] = useState<
    "none" | "awaiting_confirm" | "awaiting_high_value"
  >("none");
  const [llmUnavailable, setLlmUnavailable] = useState<{ title: string; message: string } | null>(
    null
  );
  const [isSending, setIsSending] = useState(false);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [isListening, setIsListening] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);

  const voiceSupported = getSpeechRecognitionCtor() !== null;

  const loadSessions = useCallback(async () => {
    try {
      const list = await apiRequest<ChatSessionSummary[]>("/api/chat/sessions");
      setSessions(list);
    } catch {
      // Ignore sidebar load errors
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ behavior: "smooth" });
  }, [messages, isSending]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  const speakText = (text: string) => {
    if (!ttsEnabled || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text.slice(0, 400));
      utterance.lang = "en-IN";
      window.speechSynthesis.speak(utterance);
    } catch {
      // Ignore speech synthesis errors
    }
  };

  const toggleVoiceInput = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      pushToast("info", "Voice input is not supported in this browser. Please type your request.");
      return;
    }
    const recognition = new Ctor();
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript;
      if (transcript) {
        setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    recognition.onerror = () => {
      setIsListening(false);
      pushToast("error", "Could not capture voice input. Try again or type your message.");
    };
    recognition.onend = () => {
      setIsListening(false);
    };
    recognitionRef.current = recognition;
    setIsListening(true);
    recognition.start();
  };

  const toggleTrace = (messageId: string) => {
    setExpandedTraces((prev) => ({ ...prev, [messageId]: !prev[messageId] }));
  };

  const openSession = async (sessionId: string) => {
    try {
      const detail = await apiRequest<ChatSessionDetailResponse>(
        `/api/chat/sessions/${encodeURIComponent(sessionId)}`
      );
      setActiveSessionId(detail.session_id);
      setConfirmationStep(
        detail.confirmation_step === "awaiting_confirm" ||
          detail.confirmation_step === "awaiting_high_value"
          ? detail.confirmation_step
          : "none"
      );
      setMessages(
        detail.messages
          .filter((m) => m.role === "user" || m.role === "assistant")
          .map((m) => ({
            id: m.id,
            role: m.role as "user" | "assistant",
            content: m.content,
            toolTrace: Array.isArray(m.tool_calls)
              ? (m.tool_calls as unknown as ToolTraceEntry[])
              : undefined,
          }))
      );
      setLlmUnavailable(null);
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Could not load chat session.");
    }
  };

  const startNewChat = () => {
    setActiveSessionId(null);
    setMessages([]);
    setConfirmationStep("none");
    setLlmUnavailable(null);
  };

  const handleDeleteSession = async (sessionId: string) => {
    try {
      await apiRequest(`/api/chat/sessions/${encodeURIComponent(sessionId)}`, {
        method: "DELETE",
      });
      if (activeSessionId === sessionId) startNewChat();
      await loadSessions();
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Could not delete session.");
    }
  };

  const sendMessage = async (text: string) => {
    const cleaned = text.trim();
    if (!cleaned || isSending) return;
    setInput("");
    setLlmUnavailable(null);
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
          session_id: activeSessionId,
        },
      });
      setActiveSessionId(res.session_id);
      setConfirmationStep(res.confirmation_step);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: res.reply,
          cards: res.cards,
          toolTrace: res.tool_trace,
          confirmationStep: res.confirmation_step,
        },
      ]);
      speakText(res.reply);
      await loadSessions();
      await refreshCart();
    } catch (err) {
      if (err instanceof ApiError && err.code === "LLM_NOT_CONFIGURED") {
        setLlmUnavailable({ title: "AI Provider Not Configured", message: err.message });
      } else if (
        err instanceof ApiError &&
        (err.code === "LLM_AUTH_ERROR" ||
          err.code === "LLM_RATE_LIMITED" ||
          err.code === "LLM_PROVIDER_ERROR")
      ) {
        setLlmUnavailable({ title: "AI Assistant Temporarily Unavailable", message: err.message });
      } else {
        pushToast("error", err instanceof ApiError ? err.message : "Chat request failed.");
      }
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const profile = user?.profile;

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      {/* Left Sidebar: Chat History & Safety Profile */}
      <aside className="hidden space-y-3 rounded-2xl border border-ink-200 bg-white p-4 shadow-sm lg:col-span-3 lg:flex lg:flex-col">
        <Button onClick={startNewChat} className="w-full" variant="secondary">
          <Plus className="h-4 w-4" />
          New Chat
        </Button>

        {profile ? (
          <div className="rounded-xl border border-brand-100 bg-brand-50/50 p-3 text-xs">
            <div className="flex items-center gap-1.5 font-bold text-ink-900">
              <ShieldCheck className="h-3.5 w-3.5 text-brand-600" />
              Active Safety Guardrails
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge variant={profile.diet === "nonveg" ? "danger" : "veg"}>
                {profile.diet.toUpperCase()}
              </Badge>
              <Badge variant="neutral">{profile.city}</Badge>
              {profile.budget_rupees ? (
                <Badge variant="brand">Max ₹{profile.budget_rupees}</Badge>
              ) : null}
            </div>
            {profile.allergens.length > 0 ? (
              <p className="mt-2 text-[11px] text-rose-700">
                Blocking allergens: {profile.allergens.join(", ")}
              </p>
            ) : (
              <p className="mt-2 text-[11px] text-ink-500">No allergens configured</p>
            )}
          </div>
        ) : null}

        <div className="flex-1 space-y-1.5 overflow-y-auto">
          {sessions.map((s) => (
            <div
              key={s.session_id}
              className={`group flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs transition ${
                activeSessionId === s.session_id
                  ? "bg-brand-50 font-semibold text-brand-700"
                  : "text-ink-700 hover:bg-cream"
              }`}
            >
              <button
                type="button"
                onClick={() => void openSession(s.session_id)}
                className="flex-1 truncate text-left"
              >
                {s.title}
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteSession(s.session_id)}
                className="opacity-0 transition hover:text-rose-600 group-hover:opacity-100"
                aria-label="Delete session"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </aside>

      {/* Center Panel: Genie AI Conversation */}
      <section className="flex h-[calc(100vh-11rem)] min-h-[480px] flex-col rounded-2xl border border-ink-200 bg-white shadow-sm lg:col-span-6">
        <div className="flex items-center justify-between border-b border-ink-100 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand-500 text-white">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h1 className="text-sm font-bold text-ink-900">Twiggy Assistant</h1>
              <p className="text-[11px] text-ink-500">
                Always requires explicit confirmation before placing orders
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTtsEnabled((v) => !v)}
              className={`rounded-lg border p-1.5 text-xs transition ${
                ttsEnabled
                  ? "border-brand-300 bg-brand-50 text-brand-700"
                  : "border-ink-200 text-ink-500 hover:bg-cream"
              }`}
              title={ttsEnabled ? "Disable voice readout" : "Enable voice readout"}
              aria-label={ttsEnabled ? "Disable voice readout" : "Enable voice readout"}
            >
              {ttsEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>
            <Button size="sm" variant="secondary" className="lg:hidden" onClick={startNewChat}>
              New
            </Button>
          </div>
        </div>

        {llmUnavailable ? (
          <div className="mx-4 mt-3 flex items-start gap-2 rounded-xl border border-magic-border bg-magic-soft p-3 text-xs text-ink">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
            <div>
              <p className="font-semibold">{llmUnavailable.title}</p>
              <p>{llmUnavailable.message} You can still browse, add to cart, and checkout normally.</p>
            </div>
          </div>
        ) : null}

        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <Sparkles className="mb-3 h-8 w-8 text-brand-400" />
              <p className="text-sm font-semibold text-ink-800">
                Tell Genie what you’re craving
              </p>
              <p className="mt-1 max-w-sm text-xs text-ink-500">
                Order in English, Hindi, or Hinglish using text or voice commands.
              </p>
              <div className="mt-5 flex max-w-md flex-wrap justify-center gap-2">
                {SUGGESTED_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendMessage(prompt)}
                    className="rounded-full border border-brand-200 bg-brand-50/70 px-3 py-1.5 text-xs font-medium text-brand-800 transition hover:bg-brand-100"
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
                className={`flex flex-col ${msg.role === "user" ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                    msg.role === "user"
                      ? "bg-brand-500 text-white"
                      : "border border-ink-200 bg-cream text-ink-900"
                  }`}
                >
                  {msg.content}
                </div>

                {msg.role === "assistant" && msg.toolTrace && msg.toolTrace.length > 0 ? (
                  <div className="mt-1.5 w-full max-w-md">
                    <button
                      type="button"
                      onClick={() => toggleTrace(msg.id)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-ink-500 transition hover:bg-cream hover:text-ink-800"
                    >
                      {expandedTraces[msg.id] ? (
                        <ChevronDown className="h-3 w-3" />
                      ) : (
                        <ChevronRight className="h-3 w-3" />
                      )}
                      <Wrench className="h-3 w-3" />
                      {msg.toolTrace.length} tool step{msg.toolTrace.length > 1 ? "s" : ""} executed
                    </button>
                    {expandedTraces[msg.id] ? (
                      <ul className="mt-1 space-y-1 rounded-xl border border-ink-200 bg-white p-2.5 text-[11px]">
                        {msg.toolTrace.map((trace, idx) => (
                          <li key={`${msg.id}-t-${idx}`} className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 text-ink-700">
                              {trace.ok ? (
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                              ) : (
                                <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                              )}
                              <span>{TOOL_LABELS[trace.tool] || trace.tool}</span>
                            </span>
                            {!trace.ok && trace.error_code ? (
                              <Badge variant="danger">{trace.error_code}</Badge>
                            ) : (
                              <Badge variant="veg">OK</Badge>
                            )}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}

                {msg.cards?.menu?.dishes?.length ? (
                  <div className="mt-2 w-full max-w-md space-y-1.5 rounded-xl border border-ink-200/80 bg-white p-3 text-xs shadow-sm">
                    <p className="font-bold text-ink-900">
                      Menu: {msg.cards.menu.restaurant.name}
                    </p>
                    <ul className="space-y-1.5">
                      {msg.cards.menu.dishes.slice(0, 5).map((d) => (
                        <li key={d.id} className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-2">
                            <DishThumbnail dishName={d.name} size="xs" />
                            <span className="truncate font-medium text-ink-800">{d.name}</span>
                          </span>
                          <span className="shrink-0 tabular-nums font-semibold text-ink-700">
                            {formatPaiseToINR(d.price_paise)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {msg.cards?.cart?.items?.length && !msg.cards?.preview ? (
                  <div className="mt-2 w-full max-w-md space-y-1.5 rounded-xl border border-ink-200/80 bg-white p-3 text-xs shadow-sm">
                    <div className="flex items-center justify-between font-bold text-ink-900">
                      <span>Cart ({msg.cards.cart.item_count} items)</span>
                      <span className="tabular-nums">
                        {formatPaiseToINR(msg.cards.cart.pricing.grand_total_paise)}
                      </span>
                    </div>
                    <ul className="space-y-1.5">
                      {msg.cards.cart.items.map((item) => (
                        <li key={item.item_id} className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-2">
                            <DishThumbnail dishName={item.name} size="xs" />
                            <span className="truncate text-ink-800">
                              {item.quantity}× {item.name}
                            </span>
                          </span>
                          <span className="shrink-0 tabular-nums text-ink-700">
                            {formatPaiseToINR(item.line_total_paise)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {msg.cards?.preview ? (
                  <div className="mt-2 w-full max-w-md rounded-xl border border-brand-200 bg-brand-50/50 p-3 text-xs">
                    <div className="flex items-center justify-between font-bold text-ink-900">
                      <span>Order Preview: {msg.cards.preview.restaurant.name}</span>
                      <span className="tabular-nums">
                        {formatPaiseToINR(msg.cards.preview.pricing.grand_total_paise)}
                      </span>
                    </div>
                    <ul className="mt-2 space-y-1.5">
                      {msg.cards.preview.items.map((i) => (
                        <li key={i.dish_id} className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-2">
                            <DishThumbnail dishName={i.name} size="xs" />
                            <span className="truncate text-ink-700">
                              {i.quantity}× {i.name}
                            </span>
                          </span>
                          <span className="shrink-0 tabular-nums text-ink-700">
                            {formatPaiseToINR(i.line_total_paise)}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {msg.cards.preview.requires_high_value_confirmation ? (
                      <Badge variant="warning" className="mt-2">
                        High-Value (&gt; ₹2,000) — 2 confirmations required
                      </Badge>
                    ) : null}
                  </div>
                ) : null}

                {msg.cards?.order ? (
                  <Link
                    to={`/orders/${encodeURIComponent(msg.cards.order.order_id)}`}
                    className="mt-2 inline-flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    {msg.cards.order.items[0] ? (
                      <DishThumbnail dishName={msg.cards.order.items[0].name} size="xs" />
                    ) : null}
                    <span>
                      Order {msg.cards.order.order_number} • {msg.cards.order.status} (Track →)
                    </span>
                  </Link>
                ) : null}
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>

        {confirmationStep !== "none" ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
            <span className="font-semibold">
              {confirmationStep === "awaiting_high_value"
                ? "Second explicit confirmation required (order above ₹2,000)"
                : "Awaiting your explicit confirmation to place this order"}
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => void sendMessage("Cancel")}>
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  void sendMessage(
                    confirmationStep === "awaiting_high_value"
                      ? "CONFIRM HIGH VALUE"
                      : "Yes, confirm"
                  )
                }
              >
                {confirmationStep === "awaiting_high_value"
                  ? "Confirm High Value"
                  : "Confirm Order"}
              </Button>
            </div>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="flex items-center gap-2 border-t border-ink-100 p-3">
          <button
            type="button"
            onClick={toggleVoiceInput}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition ${
              isListening
                ? "border-rose-400 bg-rose-50 text-rose-600"
                : voiceSupported
                ? "border-ink-300 bg-white text-ink-600 hover:bg-cream"
                : "border-ink-200 bg-ink-50 text-ink-400"
            }`}
            title={isListening ? "Stop listening" : "Speak your order"}
            aria-label={isListening ? "Stop voice input" : "Start voice input"}
          >
            {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              isListening
                ? "Listening..."
                : "Ask Twiggy to find food, modify cart, or track orders..."
            }
            className="flex-1 rounded-xl border border-ink-300 px-3.5 py-2.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
          />
          <Button type="submit" disabled={isSending || !input.trim()}>
            <Send className="h-4 w-4" />
            <span className="hidden sm:inline">{isSending ? "Sending..." : "Send"}</span>
          </Button>
        </form>
      </section>

      {/* Right Sidebar: Live Shopping Cart */}
      <aside className="hidden space-y-3 rounded-2xl border border-ink-200 bg-white p-4 shadow-sm lg:col-span-3 lg:flex lg:flex-col">
        <div className="flex items-center justify-between border-b border-ink-100 pb-2.5">
          <span className="flex items-center gap-1.5 text-sm font-bold text-ink-900">
            <ShoppingCart className="h-4 w-4 text-brand-500" />
            Live Cart
          </span>
          <Badge variant="brand">{cart?.item_count ?? 0} items</Badge>
        </div>

        {!cart || cart.items.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center py-8 text-center text-xs text-ink-500">
            <ShoppingCart className="mb-2 h-6 w-6 text-ink-300" />
            <p>Your cart is empty.</p>
            <p className="mt-1">Ask Genie to recommend a safe dish!</p>
          </div>
        ) : (
          <div className="flex flex-1 flex-col justify-between gap-3">
            <div className="space-y-2 overflow-y-auto">
              {cart.restaurant?.name ? (
                <p className="text-xs font-semibold text-ink-700">{cart.restaurant.name}</p>
              ) : null}
              <ul className="space-y-2 text-xs">
                {cart.items.map((item) => (
                  <li key={item.item_id} className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <DishThumbnail dishName={item.name} size="xs" />
                      <span className="truncate text-ink-800">
                        {item.quantity}× {item.name}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums font-semibold text-ink-700">
                      {formatPaiseToINR(item.line_total_paise)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2 border-t border-ink-100 pt-3 text-xs">
              <div className="flex items-center justify-between font-bold text-ink-900">
                <span>Grand Total</span>
                <span className="tabular-nums">
                  {formatPaiseToINR(cart.pricing.grand_total_paise)}
                </span>
              </div>
              <Link
                to="/cart"
                className="block w-full rounded-xl bg-brand-500 py-2 text-center text-xs font-bold text-white transition hover:bg-brand-600"
              >
                Review &amp; Checkout →
              </Link>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
