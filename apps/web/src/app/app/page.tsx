"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Microphone,
  MicrophoneSlash,
  PaperPlaneRight,
  ShoppingCart,
  Sparkle,
  SpeakerHigh,
  SpeakerSlash,
  Wrench,
  X,
} from "@phosphor-icons/react";
import { Navbar } from "@/components/Navbar";

type ToolTrace = {
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  result?: unknown;
  isError?: boolean;
};

type MessageItem = {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolTrace[];
};

type CartState = {
  restaurant_id: string | null;
  restaurant_name?: string | null;
  items: Array<{
    dish_id: string;
    name: string;
    quantity: number;
    unit_price: number;
  }>;
  total: number;
};

type PreviewState = {
  confirmation_id: string;
  total: number;
  eta_minutes: number;
  address: string;
  over_default_budget?: boolean;
  requires_total_acknowledgement: boolean;
} | null;

type UsualItem = {
  dish_id: string;
  dish_name: string;
  restaurant_name: string;
  price: number;
};

type ContextSuggestionState = {
  timeOfDay: string;
  weatherLabel: string | null;
  temperatureC: number | null;
  prompts: Array<{ label: string; prompt: string }>;
} | null;

type SpeechRecognitionInstance = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

export default function GenieAppPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [cart, setCart] = useState<CartState>({
    restaurant_id: null,
    items: [],
    total: 0,
  });
  const [preview, setPreview] = useState<PreviewState>(null);
  const [confirming, setConfirming] = useState(false);
  const [awaitingSecondConfirm, setAwaitingSecondConfirm] = useState(false);
  const [usuals, setUsuals] = useState<UsualItem[]>([]);
  const [contextSuggestions, setContextSuggestions] =
    useState<ContextSuggestionState>(null);
  const [listening, setListening] = useState(false);
  const [voiceReplies, setVoiceReplies] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const voiceRepliesRef = useRef(false);

  useEffect(() => {
    voiceRepliesRef.current = voiceReplies;
    if (!voiceReplies && typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, [voiceReplies]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const w = window as unknown as {
        SpeechRecognition?: unknown;
        webkitSpeechRecognition?: unknown;
      };
      setSpeechSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
    }
    (async () => {
      try {
        const meRes = await fetch("/api/auth/me");
        if (meRes.status === 401) {
          router.push("/login");
          return;
        }
        const [cartRes, usualRes, ctxRes] = await Promise.all([
          fetch("/api/cart"),
          fetch("/api/suggestions/usual"),
          fetch("/api/suggestions/context"),
        ]);
        if (cartRes.ok) setCart(await cartRes.json());
        if (usualRes.ok) {
          const u = await usualRes.json();
          setUsuals(u.suggestions ?? []);
        }
        if (ctxRes.ok) {
          setContextSuggestions(await ctxRes.json());
        }
      } catch {
        setError("Failed to load workspace.");
      } finally {
        setLoading(false);
      }
    })();
  }, [router]);

  const speakReply = (text: string) => {
    if (
      !voiceRepliesRef.current ||
      typeof window === "undefined" ||
      !("speechSynthesis" in window) ||
      !text.trim()
    ) {
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "en-IN";
    window.speechSynthesis.speak(utter);
  };

  const toggleListening = () => {
    if (typeof window === "undefined") return;
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Rec = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Rec) {
      setError("Voice input is not supported in this browser.");
      return;
    }
    const rec = new Rec();
    rec.lang = "en-IN";
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (ev) => {
      let transcript = "";
      for (let i = 0; i < ev.results.length; i++) {
        transcript += ev.results[i]?.[0]?.transcript ?? "";
      }
      setInput(transcript.trim());
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || streaming) return;

    setError(null);
    if (!textOverride) setInput("");
    const userMsgId = `u-${Date.now()}`;
    const assistantMsgId = `a-${Date.now()}`;

    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: "user", content: text },
      { id: assistantMsgId, role: "assistant", content: "", toolCalls: [] },
    ]);
    setStreaming(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId, message: text }),
      });

      if (!res.ok || !res.body) {
        throw new Error("Could not reach Genie.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let assistantFullText = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const blocks = buffer.split("\n\n");
        buffer = blocks.pop() ?? "";

        for (const block of blocks) {
          const dataLine = block
            .split("\n")
            .find((l) => l.startsWith("data:"));
          if (!dataLine) continue;
          const payload = JSON.parse(dataLine.slice(5).trim());

          if (payload.type === "session") {
            setSessionId(payload.sessionId);
          } else if (payload.type === "text-delta") {
            assistantFullText += payload.delta;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, content: m.content + payload.delta }
                  : m,
              ),
            );
          } else if (payload.type === "tool-call") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      toolCalls: [
                        ...(m.toolCalls ?? []),
                        {
                          toolCallId: payload.toolCallId,
                          toolName: payload.toolName,
                          args: payload.args,
                        },
                      ],
                    }
                  : m,
              ),
            );
          } else if (payload.type === "tool-result") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      toolCalls: (m.toolCalls ?? []).map((t) =>
                        t.toolCallId === payload.toolCallId
                          ? {
                              ...t,
                              result: payload.result,
                              isError: payload.isError,
                            }
                          : t,
                      ),
                    }
                  : m,
              ),
            );
          } else if (payload.type === "cart-update") {
            setCart(payload.cart);
          } else if (payload.type === "preview") {
            setPreview(payload.preview);
            setAwaitingSecondConfirm(false);
          } else if (payload.type === "order-placed") {
            setPreview(null);
            setAwaitingSecondConfirm(false);
          } else if (payload.type === "done") {
            speakReply(assistantFullText);
          } else if (payload.type === "error") {
            setError(payload.message);
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Streaming failed.");
    } finally {
      setStreaming(false);
    }
  };

  const handleConfirm = async () => {
    if (!preview || confirming) return;
    if (preview.requires_total_acknowledgement && !awaitingSecondConfirm) {
      setAwaitingSecondConfirm(true);
      setMessages((prev) => [
        ...prev,
        {
          id: `sys-${Date.now()}`,
          role: "assistant",
          content: `Your order total is ₹${preview.total}, which is above ₹2,000. Click Confirm again to place this order.`,
        },
      ]);
      return;
    }

    setConfirming(true);
    setError(null);
    try {
      const res = await fetch("/api/chat/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId,
          acknowledgedTotal: preview.requires_total_acknowledgement
            ? preview.total
            : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? "Could not confirm order.");
        return;
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `conf-${Date.now()}`,
          role: "assistant",
          content: data.reply,
          toolCalls: data.toolCalls,
        },
      ]);
      setCart(data.cart);
      if (data.order) {
        setPreview(null);
        setAwaitingSecondConfirm(false);
      }
    } catch {
      setError("Network error while confirming order.");
    } finally {
      setConfirming(false);
    }
  };

  const cartPanel = (
    <div className="flex h-full flex-col justify-between gap-4">
      <div>
        <div className="flex items-center justify-between gap-2">
          <h2 className="title-2">Your cart</h2>
          <span className="caption-3 max-w-[180px] truncate text-[var(--text-muted)]">
            {cart.restaurant_name ?? cart.restaurant_id ?? "Empty"}
          </span>
        </div>

        {cart.items.length === 0 ? (
          <div className="mt-6 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] p-4">
            <p className="body-6 text-[var(--text-secondary)]">
              Ask Genie for a meal and safe items will appear here.
            </p>
          </div>
        ) : (
          <ul className="mt-4 space-y-3">
            {cart.items.map((item) => (
              <li
                key={item.dish_id}
                className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] px-3 py-2"
              >
                <div>
                  <p className="body-5">{item.name}</p>
                  <p className="caption-5 font-mono text-[var(--text-muted)]">
                    Qty {item.quantity} × ₹{item.unit_price}
                  </p>
                </div>
                <span className="body-4 font-mono">
                  ₹{item.quantity * item.unit_price}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
        <div className="flex items-center justify-between">
          <span className="title-4 text-[var(--text-secondary)]">Total</span>
          <span className="title-2 font-mono">₹{cart.total}</span>
        </div>

        {preview && (
          <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
            <p className="caption-3">Ready to place</p>
            {preview.over_default_budget && (
              <p role="status" className="caption-4 text-amber-400">
                Above your default budget
              </p>
            )}
            <p className="caption-5 text-[var(--text-secondary)]">
              ETA {preview.eta_minutes} min to {preview.address}
            </p>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={confirming}
              className="button-sm w-full rounded-lg bg-[var(--bg-accent)] px-3 py-2 text-[var(--text-on-accent)] transition-transform duration-300 ease-genie active:scale-[0.98] disabled:opacity-60"
            >
              {confirming
                ? "Placing order..."
                : awaitingSecondConfirm
                  ? `Confirm ₹${preview.total} again`
                  : "Confirm order"}
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[var(--bg-page)] text-[var(--text-primary)]">
      <Navbar authenticated={true} />

      <main
        id="main-content"
        className="mx-auto grid min-h-0 w-full max-w-6xl flex-1 gap-4 px-3 py-3 sm:gap-6 sm:px-4 sm:py-4 lg:grid-cols-[1fr_340px]"
      >
        {/* Chat Column */}
        <section className="flex min-h-0 flex-col rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 sm:p-4">
          <div className="mb-2 flex items-center justify-between border-b border-[var(--border-subtle)] pb-2 lg:hidden">
            <span className="title-4 text-[var(--text-secondary)]">Genie Chat</span>
            <button
              type="button"
              onClick={() => setMobileCartOpen(true)}
              className="button-sm inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-accent)] px-3 py-1.5 text-[var(--text-on-accent)]"
            >
              <ShoppingCart size={15} />
              <span>Cart · ₹{cart.total}</span>
            </button>
          </div>
          {loading ? (
            <div className="space-y-3 p-4">
              <div className="h-6 w-48 animate-pulse rounded-lg bg-[var(--bg-muted)]" />
              <div className="h-20 w-full animate-pulse rounded-xl bg-[var(--bg-muted)]" />
            </div>
          ) : (
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
              {messages.length === 0 && (
                <div className="space-y-4 py-8">
                  <div className="flex items-center gap-2">
                    <Sparkle size={20} />
                    <h1 className="heading-5">Ask Genie to build your order</h1>
                  </div>
                  <p className="body-6 max-w-lg text-[var(--text-secondary)]">
                    Try: &ldquo;Order something spicy under ₹300 that arrives
                    in 30 minutes, no peanuts.&rdquo;
                  </p>
                  {contextSuggestions && contextSuggestions.prompts.length > 0 && (
                    <div className="pt-1">
                      <p className="caption-3 text-[var(--text-muted)]">
                        {contextSuggestions.weatherLabel
                          ? `${contextSuggestions.weatherLabel}${contextSuggestions.temperatureC !== null ? ` · ${contextSuggestions.temperatureC}°C` : ""} suggestions`
                          : "Suggested right now"}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {contextSuggestions.prompts.map((item) => (
                          <button
                            key={item.label}
                            type="button"
                            onClick={() => sendMessage(item.prompt)}
                            className="button-sm rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] px-3 py-1.5 text-left transition-colors hover:border-[var(--border-strong)]"
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {usuals.length > 0 && (
                    <div className="pt-2">
                      <p className="caption-3 text-[var(--text-muted)]">
                        Your usual
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {usuals.map((u) => (
                          <button
                            key={u.dish_id}
                            type="button"
                            onClick={() =>
                              sendMessage(
                                `Order ${u.dish_name} from ${u.restaurant_name}`,
                              )
                            }
                            className="caption-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] px-3 py-1.5 hover:bg-[var(--bg-elevated)]"
                          >
                            {u.dish_name} · ₹{u.price}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-2xl border border-[var(--border-subtle)] p-4 ${
                    m.role === "user"
                      ? "ml-auto max-w-[85%] bg-[var(--bg-elevated)]"
                      : "max-w-[92%] bg-[var(--bg-page)]"
                  }`}
                >
                  <p className="caption-3 text-[var(--text-muted)]">
                    {m.role === "user" ? "You" : "Genie"}
                  </p>

                  {m.toolCalls && m.toolCalls.length > 0 && (
                    <div className="mt-2 space-y-1.5">
                      {m.toolCalls.map((t) => (
                        <details
                          key={t.toolCallId}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                        >
                          <summary className="caption-4 flex cursor-pointer items-center gap-2 font-mono text-[var(--text-secondary)]">
                            <Wrench size={14} />
                            <span>{t.toolName}</span>
                            {t.isError && (
                              <span className="text-red-400">(error)</span>
                            )}
                          </summary>
                          <pre className="mt-2 overflow-x-auto text-xs font-mono text-[var(--text-muted)]">
                            {JSON.stringify({ args: t.args, result: t.result }, null, 2)}
                          </pre>
                        </details>
                      ))}
                    </div>
                  )}

                  <p className="body-6 mt-2 whitespace-pre-wrap">
                    {m.content || (streaming ? "Thinking..." : "")}
                  </p>
                </div>
              ))}
              <div ref={bottomRef} />
            </div>
          )}

          {error && (
            <p role="alert" className="body-6 mt-2 text-red-400">
              {error}
            </p>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage();
            }}
            className="mt-4 flex items-center gap-2 border-t border-[var(--border-subtle)] pt-3"
          >
            {speechSupported && (
              <button
                type="button"
                onClick={toggleListening}
                disabled={streaming}
                aria-label={listening ? "Stop voice input" : "Start voice input"}
                title={listening ? "Stop listening" : "Speak your order"}
                className={`rounded-xl border border-[var(--border-subtle)] p-2 transition-colors ${
                  listening
                    ? "bg-red-500/15 text-red-400"
                    : "bg-[var(--bg-page)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {listening ? <MicrophoneSlash size={18} /> : <Microphone size={18} />}
              </button>
            )}
            <button
              type="button"
              onClick={() => setVoiceReplies((v) => !v)}
              aria-label={voiceReplies ? "Mute voice replies" : "Speak Genie replies"}
              title={voiceReplies ? "Voice replies on" : "Voice replies off"}
              className={`rounded-xl border border-[var(--border-subtle)] p-2 transition-colors ${
                voiceReplies
                  ? "bg-[var(--bg-accent)]/15 text-[var(--text-primary)]"
                  : "bg-[var(--bg-page)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {voiceReplies ? <SpeakerHigh size={18} /> : <SpeakerSlash size={18} />}
            </button>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                listening
                  ? "Listening..."
                  : "Tell Genie what you want to eat..."
              }
              disabled={streaming}
              className="body-6 min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] px-3 py-2"
            />
            <button
              type="submit"
              disabled={streaming || !input.trim()}
              aria-label="Send message"
              className="button-sm inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--bg-accent)] px-3 py-2 text-[var(--text-on-accent)] transition-transform duration-300 ease-genie active:scale-95 disabled:opacity-50"
            >
              <PaperPlaneRight size={16} />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        </section>

        {/* Desktop Cart Panel */}
        <aside className="hidden min-h-0 overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 lg:block">
          {cartPanel}
        </aside>
      </main>

      {mobileCartOpen && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/60 lg:hidden">
          <div className="max-h-[80vh] w-full overflow-y-auto rounded-t-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
            <div className="mb-3 flex justify-end">
              <button
                type="button"
                onClick={() => setMobileCartOpen(false)}
                aria-label="Close cart"
                className="rounded-lg border border-[var(--border-subtle)] p-1.5"
              >
                <X size={16} />
              </button>
            </div>
            {cartPanel}
          </div>
        </div>
      )}
    </div>
  );
}
