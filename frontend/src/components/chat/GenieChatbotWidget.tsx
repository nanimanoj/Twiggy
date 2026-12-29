import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  Maximize2,
  Mic,
  MicOff,
  Plus,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";

import { useCart } from "../../contexts/CartContext";
import { ApiError, apiRequest } from "../../lib/apiClient";
import type { ChatResponse, ToolTraceEntry } from "../../types/api";

interface WidgetMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolTrace?: ToolTraceEntry[];
}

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
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const QUICK_PROMPTS = [
  "Find biryani near me",
  "Show vegetarian restaurants",
  "Find food under ₹250",
  "Recommend Jain-friendly food",
  "Add two dosas to my cart",
];

interface GenieChatbotWidgetProps {
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
}

export function GenieChatbotWidget({
  open: controlledOpen,
  onOpenChange,
}: GenieChatbotWidgetProps = {}) {
  const location = useLocation();
  const { refreshCart } = useCart();
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    if (onOpenChange) {
      onOpenChange(next);
    } else {
      setInternalOpen(next);
    }
  };

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<WidgetMessage[]>([]);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [isListening, setIsListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const sendMessageRef = useRef<(text: string, autoSpeak?: boolean) => Promise<void>>(async () => {});
  const speechSupported = getSpeechRecognitionCtor() !== null;

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, open, isSending]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  if (location.pathname === "/chat") {
    return null;
  }

  const speakReply = (text: string, forceSpeak = false) => {
    if ((!ttsEnabled && !forceSpeak) || typeof window === "undefined" || !("speechSynthesis" in window)) {
      return;
    }
    window.speechSynthesis.cancel();
    // Clean markdown symbols so speech sounds natural
    const plainText = text.replace(/[*_`#•]+/g, " ").replace(/\s+/g, " ").trim();
    if (!plainText) return;
    const utterance = new SpeechSynthesisUtterance(plainText);
    utterance.lang = "en-IN";
    utterance.rate = 1.05;
    window.speechSynthesis.speak(utterance);
  };

  const toggleTrace = (msgId: string) => {
    setExpandedTraces((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  };

  const startNewChat = () => {
    setSessionId(null);
    setMessages([]);
    setExpandedTraces({});
    setInput("");
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  };

  const toggleVoice = () => {
    setVoiceError(null);
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceError("Voice input requires Chrome or Edge (Web Speech API).");
      return;
    }
    // Cancel any ongoing speech readout before listening
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    const recognition = new Ctor();
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      setIsListening(false);
      if (transcript) {
        setTtsEnabled(true);
        void sendMessageRef.current(transcript, true);
      }
    };
    recognition.onerror = () => {
      setIsListening(false);
      setVoiceError("Could not hear you. Check mic permission and try again.");
    };
    recognition.onend = () => setIsListening(false);
    recognitionRef.current = recognition;
    try {
      setIsListening(true);
      recognition.start();
    } catch {
      setIsListening(false);
      setVoiceError("Could not start microphone. Please try again.");
    }
  };

  const sendMessage = async (text: string, autoSpeak = false) => {
    const cleaned = text.trim();
    if (!cleaned || isSending) return;

    setVoiceError(null);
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
      const replyId = `a-${Date.now()}`;
      setMessages((prev) => [
        ...prev,
        {
          id: replyId,
          role: "assistant",
          content: res.reply,
          toolTrace: res.tool_trace,
        },
      ]);
      speakReply(res.reply, autoSpeak);
      await refreshCart();
    } catch (err) {
      const errMsg =
        err instanceof ApiError
          ? err.message
          : "Ask Genie is unavailable right now. Please try again.";
      setMessages((prev) => [
        ...prev,
        { id: `e-${Date.now()}`, role: "assistant", content: errMsg },
      ]);
    } finally {
      setIsSending(false);
    }
  };
  sendMessageRef.current = sendMessage;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  return (
    <div className="fixed bottom-20 right-4 z-40 sm:right-6 md:bottom-6 md:right-6">
      {open ? (
        <div
          role="dialog"
          aria-label="Twiggy Genie Assistant"
          className="tg-genie-open flex h-[540px] max-h-[82vh] w-[calc(100vw-2rem)] origin-bottom-right flex-col overflow-hidden rounded-3xl border border-brand-200/80 bg-white shadow-2xl shadow-brand-500/20 sm:w-[400px]"
        >
          {/* Dark Header matching reference */}
          <div className="tg-genie-header-shimmer flex items-center justify-between bg-slate-900 px-4 py-3 text-white">
            <div className="flex items-center gap-2.5">
              <div className="tg-genie-icon-pop flex h-8 w-8 items-center justify-center rounded-xl bg-brand-500/25 text-amber-300 ring-1 ring-amber-300/30">
                <Sparkles className="h-4 w-4" />
              </div>
              <div className="leading-tight">
                <div className="flex items-center gap-1.5 text-sm font-extrabold tracking-tight">
                  <span>Twiggy Genie</span>
                </div>
                <p className="text-[11px] font-medium text-slate-300">
                  MCP-Powered AI Ordering
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  const next = !ttsEnabled;
                  setTtsEnabled(next);
                  if (!next && typeof window !== "undefined" && "speechSynthesis" in window) {
                    window.speechSynthesis.cancel();
                  }
                }}
                title={ttsEnabled ? "Mute voice replies" : "Enable voice replies"}
                aria-label={ttsEnabled ? "Mute voice replies" : "Enable voice replies"}
                className="rounded-lg p-1.5 text-slate-300 transition hover:bg-white/10 hover:text-white"
              >
                {ttsEnabled ? (
                  <Volume2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <VolumeX className="h-4 w-4" />
                )}
              </button>
              <button
                type="button"
                onClick={startNewChat}
                title="New chat"
                aria-label="Start new chat"
                className="rounded-lg p-1.5 text-slate-300 transition hover:bg-white/10 hover:text-white"
              >
                <Plus className="h-4 w-4" />
              </button>
              <Link
                to="/chat"
                onClick={() => setOpen(false)}
                title="Open full Ask Genie page"
                aria-label="Open full Ask Genie page"
                className="rounded-lg p-1.5 text-slate-300 transition hover:bg-white/10 hover:text-white"
              >
                <Maximize2 className="h-4 w-4" />
              </Link>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close Ask Genie chatbot"
                className="rounded-lg p-1.5 text-slate-300 transition hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/90 p-3.5 text-sm">
            {messages.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
                <p className="text-xs font-semibold text-slate-900">
                  Namaste! I&apos;m Twiggy Genie.
                </p>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Tell me what you&apos;re craving. I respect your diet,
                  allergens, and budget using real MCP tools.
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const traceCount = msg.toolTrace?.length ?? 0;
                const isExpanded = Boolean(expandedTraces[msg.id]);

                if (msg.role === "user") {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-tr-sm bg-slate-900 px-3.5 py-2 text-xs leading-relaxed text-white shadow-sm">
                        {msg.content}
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={msg.id} className="flex flex-col items-start gap-1.5">
                    {traceCount > 0 ? (
                      <div className="w-full max-w-[92%]">
                        <button
                          type="button"
                          onClick={() => toggleTrace(msg.id)}
                          className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 shadow-sm transition hover:border-slate-300 hover:text-slate-900"
                        >
                          <Sparkles className="h-3 w-3 text-brand-500" />
                          <span>{traceCount} MCP tool call(s)</span>
                          {isExpanded ? (
                            <ChevronDown className="h-3 w-3" />
                          ) : (
                            <ChevronRight className="h-3 w-3" />
                          )}
                        </button>
                        {isExpanded ? (
                          <div className="mt-1.5 space-y-1.5 rounded-xl border border-slate-200 bg-white p-2.5 text-[11px] shadow-sm">
                            {msg.toolTrace?.map((t, idx) => (
                              <div
                                key={`${msg.id}-t-${idx}`}
                                className="rounded-lg bg-slate-50 px-2.5 py-1.5"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono font-semibold text-slate-800">
                                    {t.tool}
                                  </span>
                                  <span
                                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                                      t.ok
                                        ? "bg-emerald-50 text-emerald-700"
                                        : "bg-rose-50 text-rose-700"
                                    }`}
                                  >
                                    {t.ok ? "OK" : t.error_code || "ERR"}
                                  </span>
                                </div>
                                <pre className="mt-1 overflow-x-auto text-[10px] text-slate-500">
                                  {JSON.stringify(t.arguments)}
                                </pre>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    <div className="max-w-[92%] whitespace-pre-wrap rounded-2xl rounded-tl-sm border border-slate-200 bg-white px-3.5 py-2.5 text-xs leading-relaxed text-slate-800 shadow-sm">
                      {msg.content}
                    </div>
                  </div>
                );
              })
            )}
            {isSending ? (
              <div className="flex justify-start">
                <div className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-500 shadow-sm">
                  <Sparkles className="h-3.5 w-3.5 animate-pulse text-brand-500" />
                  <span>Thinking with MCP tools...</span>
                </div>
              </div>
            ) : null}
            <div ref={bottomRef} />
          </div>

          {/* Horizontal Quick Prompt Chips */}
          <div className="flex gap-1.5 overflow-x-auto border-t border-slate-100 bg-white px-3 py-2">
            {QUICK_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={isSending}
                onClick={() => void sendMessage(prompt)}
                className="shrink-0 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50/70 px-3 py-1 text-[11px] font-semibold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50"
              >
                {prompt}
              </button>
            ))}
          </div>

          {/* Listening / Voice status banner */}
          {isListening ? (
            <div className="flex items-center justify-between border-t border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] font-semibold text-rose-700">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
                Listening... speak your order now
              </span>
              <button
                type="button"
                onClick={toggleVoice}
                className="underline hover:text-rose-900"
              >
                Stop
              </button>
            </div>
          ) : voiceError ? (
            <div className="border-t border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-800">
              {voiceError}
            </div>
          ) : null}

          {/* Input Bar with Voice + Send */}
          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-1.5 border-t border-slate-200 bg-white p-2.5"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={isListening ? "Listening..." : "Type or tap mic to talk..."}
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-200"
            />
            <button
              type="button"
              onClick={toggleVoice}
              disabled={isSending}
              aria-label={isListening ? "Stop voice input" : "Start voice input"}
              title={
                speechSupported
                  ? isListening
                    ? "Stop listening"
                    : "Tap to talk to Genie"
                  : "Voice input (best in Chrome/Edge)"
              }
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition disabled:opacity-50 ${
                isListening
                  ? "animate-pulse border-rose-400 bg-rose-500 text-white shadow-sm"
                  : "border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100"
              }`}
            >
              {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>
            <button
              type="submit"
              disabled={isSending || !input.trim()}
              aria-label="Send message to Genie"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white transition hover:bg-brand-700 disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open Ask Genie chatbot"
          className="tg-genie-glow group inline-flex items-center gap-2 rounded-full border border-magic/40 bg-ink px-4 py-3 text-sm font-bold text-white shadow-xl shadow-ink/30 transition-all duration-300 hover:-translate-y-0.5 hover:bg-ink-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-cream"
        >
          <Sparkles className="h-4 w-4 text-magic transition-transform duration-300 group-hover:rotate-12 group-hover:scale-110" />
          <span>Ask Genie</span>
        </button>
      )}
    </div>
  );
}
