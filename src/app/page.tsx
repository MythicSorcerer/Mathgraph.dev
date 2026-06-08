"use client";

// The main workspace page. Holds the chat history and the shared
// canvas state, and talks to /api/chat. The SSE parser and tool
// dispatch live in pure modules under src/lib so they can be unit
// tested without spinning up a React tree.

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import VisualCanvas from "@/components/VisualCanvas";
import LatexText from "@/lib/latex";
import { readSseEvents, type StreamEvent } from "@/lib/sse-parser";
import { applyToolCall } from "@/lib/tool-dispatch";
import type { CanvasState, GraphEquation } from "@/types/canvas-state";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  imageData?: string;
  isStreaming?: boolean;
  wasAborted?: boolean;
  responseTimeMs?: number;
  calledTools?: ("render_graph" | "trigger_checkpoint_quiz" | "highlight_graph_coordinate" | "execute_python" | "run_simulation")[];
};

type Difficulty = "middle" | "high" | "college";

type QuizResult = {
  topic: string;
  score: number;
  total: number;
  timestamp: number;
  difficulty: Difficulty;
};

const TOPIC_CARDS: {
  icon: string;
  label: string;
  subject: string;
  prompts: string[];
}[] = [
  {
    icon: "📐",
    label: "Algebra",
    subject: "algebra",
    prompts: [
      "Solve x² − 5x + 6 = 0 step by step",
      "Graph y = 2x + 3 and explain slope",
    ],
  },
  {
    icon: "∫",
    label: "Calculus",
    subject: "calculus",
    prompts: [
      "Explain derivatives visually with a graph",
      "What does the integral of x² equal?",
    ],
  },
  {
    icon: "⚛️",
    label: "Physics",
    subject: "physics",
    prompts: [
      "Explain Newton's second law F = ma with a graph",
      "Visualize projectile motion",
    ],
  },
  {
    icon: "⚗️",
    label: "Chemistry",
    subject: "chemistry",
    prompts: [
      "How do I calculate molarity?",
      "Explain electron orbitals and energy levels",
    ],
  },
  {
    icon: "📊",
    label: "Statistics",
    subject: "statistics",
    prompts: [
      "Show me a normal distribution curve",
      "What is standard deviation and why does it matter?",
    ],
  },
  {
    icon: "💻",
    label: "Computer Science",
    subject: "cs",
    prompts: [
      "Visualize how binary search works",
      "Explain Big O notation with a graph",
    ],
  },
];

// Default canvas state. `quiz` always exists so the type stays
// simple — the `isActive` flag controls whether the overlay is shown.
const initialCanvasState: CanvasState = {
  equations: [],
  gridCoordinates: [],
  xRange: { min: -10, max: 10 },
  yRange: { min: -10, max: 10 },
  quiz: {
    isActive: false,
    title: "",
    question: "",
    options: [],
    correctIndex: 0,
    questions: [],
    currentIndex: 0,
    answers: [],
    score: null,
  },
};

// Maximum input length. Generous but not unlimited, so a runaway
// paste can't blow up the request payload.
const MAX_INPUT_LENGTH = 1000;

// How close to the bottom (in px) the user has to be for the chat
// to auto-scroll on new messages. If they're reading history further
// up, we leave them alone.
const SCROLL_NEAR_BOTTOM_PX = 100;

export default function WorkspacePage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [canvasState, setCanvasState] = useState<CanvasState>(initialCanvasState);
  const [provider, setProvider] = useState<"featherless" | "cerebras">("cerebras");
  const [passMode, setPassMode] = useState<"single" | "dual">("single");
  const [enableGraph, setEnableGraph] = useState(true);
  const [enableQuiz, setEnableQuiz] = useState(true);
  const [enablePython, setEnablePython] = useState(true);
  const [difficulty, setDifficulty] = useState<Difficulty>("high");
  const [showSettings, setShowSettings] = useState(false);
  const [quizHistory, setQuizHistory] = useState<QuizResult[]>([]);
  const [formulaSheet, setFormulaSheet] = useState<GraphEquation[]>([]);
  const [pendingImage, setPendingImage] = useState<string | null>(null);
  const [weakTopics, setWeakTopics] = useState<string[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const prevQuizScoreRef = useRef<number | null>(null);

  const [highlightTool, setHighlightTool] = useState<string | null>(null);
  function focusCanvas(toolName: string) {
    setHighlightTool(toolName);
    canvasRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => setHighlightTool(null), 1500);
  }

  // Send the chat history to /api/chat and stream the response back,
  // appending text to the in-flight assistant message and dispatching
  // any tool calls to the canvas state.
  const sendMessage = useCallback(
    async (text: string, imageData?: string) => {
      const trimmed = text.trim();
      if (!trimmed && !imageData) return;
      if (isSending) return;

      const userMessage: ChatMessage = {
        id: `msg-${Date.now()}-user`,
        role: "user",
        content: trimmed,
        imageData,
      };
      const assistantMessage: ChatMessage = {
        id: `msg-${Date.now()}-assistant`,
        role: "assistant",
        content: "",
        isStreaming: true,
      };

      // The wire format is exactly what the OpenAI Chat API expects:
      // a list of { role, content } messages.
      const historyForWire = [...messages, userMessage].map((m) => ({
        role: m.role,
        content: m.content,
        imageData: m.imageData,
      }));

      setMessages((prev) => [...prev, userMessage, assistantMessage]);
      setDraft("");
      setPendingImage(null);
      setIsSending(true);
      setIsThinking(true);
      const requestStart = Date.now();

      // Set up an AbortController so the user can stop the request
      // mid-stream.
      const controller = new AbortController();
      abortRef.current = controller;

      // Capture the raw SSE bytes as they arrive. We hold this in a
      // closure-level variable so the catch block below can dump it
      // to disk when something goes wrong.
      let rawStream = "";
      let responseStatus: number | undefined;
      const captureChunk = (chunk: string) => {
        rawStream += chunk;
      };

      // Fire-and-forget helper: POST the captured raw stream to the
      // debug endpoint so the file lands in ./logs/. We don't await
      // it (we want to fail fast on user-facing errors), but we do
      // .catch the network failure so a busted logger can't crash
      // the page.
      function sendDebugLog(errorMessage?: string) {
        void fetch("/api/debug-log", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userPrompt: trimmed,
            provider,
            dualPass: passMode === "dual",
            rawStream,
            errorMessage,
            statusCode: responseStatus,
          }),
        }).catch((logErr) => {
          console.warn("Failed to write debug log:", logErr);
        });
      }

      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: historyForWire, provider, dualPass: passMode === "dual", enableGraph, enableQuiz, enablePython, difficulty }),
          signal: controller.signal,
        });

        responseStatus = response.status;

        if (!response.ok || !response.body) {
          // Capture whatever body came back so it's in the debug log.
          try {
            const bodyText = await response.text();
            rawStream += bodyText;
          } catch { /* ignore */ }
          sendDebugLog(`Request failed with status ${response.status}`);
          throw new Error(`Request failed with status ${response.status}`);
        }

        // Walk the SSE event stream, mutating local state as we go.
        for await (const event of readSseEvents(response.body, captureChunk)) {
          // `text` events append to the streaming assistant bubble.
          if (event.type === "text") {
            setIsThinking(false);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMessage.id
                  ? { ...m, content: m.content + event.content }
                  : m
              )
            );
          }
          // `tool_call` events update the canvas state via the pure
          // reducer. We pass a function so we always see the latest
          // state, even if multiple tool calls fire in quick
          // succession. We also track which tools were called so we
          // can show a "View on canvas" button after.
          else if (event.type === "tool_call") {
            // Suppress auto-triggered quizzes early in a conversation,
            // but always allow them when the user explicitly asked for one.
            if (event.name === "trigger_checkpoint_quiz") {
              const userAskedForQuiz = /quiz|test me|practice|questions?|check my understanding/i.test(trimmed);
              const priorAssistantCount = messages.filter((m) => m.role === "assistant").length;
              if (!userAskedForQuiz && priorAssistantCount < 2) {
                continue;
              }
            }
            setCanvasState((prev) => applyToolCall(prev, event.name, event.arguments));
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMessage.id
                  ? {
                      ...m,
                      calledTools: [
                        ...(m.calledTools ?? []),
                        event.name as ChatMessage["calledTools"] extends (infer T)[] ? T : never,
                      ],
                    }
                  : m
              )
            );
          }
// `error` events are surfaced as a visible error message in
            // the assistant bubble.
          else if (event.type === "error") {
            setIsThinking(false);
            const elapsed = Date.now() - requestStart;
            sendDebugLog(event.message);
            // If we already have content, just log to console and
            // finalize the message silently — don't clobber a good
            // partial answer.
            console.warn("Stream error after partial content:", event.message);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMessage.id
                  ? {
                      ...m,
                      content: m.content || `[error: ${event.message}]`,
                      isStreaming: false,
                      responseTimeMs: elapsed,
                    }
                  : m
              )
            );
          }
          // `done` ends the stream — flip off the streaming indicator.
          else if (event.type === "done") {
            setIsThinking(false);
            const elapsed = Date.now() - requestStart;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMessage.id
                  ? { ...m, isStreaming: false, responseTimeMs: elapsed }
                  : m
              )
            );
          }
          // `tool_result` is informational and intentionally ignored
          // on the client — the canvas update already happened.
        }
      } catch (err) {
        setIsThinking(false);
        const elapsed = Date.now() - requestStart;
        // AbortError means the user clicked Stop — show that nicely
        // instead of an "error" bubble.
        if (err instanceof DOMException && err.name === "AbortError") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMessage.id
                ? { ...m, isStreaming: false, wasAborted: true, responseTimeMs: elapsed }
                : m
            )
          );
        } else {
          const message = err instanceof Error ? err.message : "Unknown error";
          sendDebugLog(message);
          console.warn("Stream error after partial content:", message);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMessage.id
                ? {
                    ...m,
                    content: m.content || `[error: ${message}]`,
                    isStreaming: false,
                    responseTimeMs: elapsed,
                  }
                : m
            )
          );
        }
      } finally {
        setIsSending(false);
        setIsThinking(false);
        abortRef.current = null;
        // Keep the input focused so the user can fire off the next message.
        inputRef.current?.focus();
      }
    },
    [messages, isSending, provider, passMode, enableGraph, enableQuiz, enablePython]
  );

  // Stop an in-flight request. Safe to call when nothing is in flight.
  const stopRequest = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  // Form submit handler — pulls the value out of the input and sends it.
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage(draft, pendingImage ?? undefined);
  }

  // Auto-scroll behavior. We only yank the viewport to the bottom if
  // the user is already near the bottom — otherwise we'd interrupt
  // them reading history. We track a ref instead of state to avoid
  // an extra re-render per scroll event.
  const isNearBottomRef = useRef(true);

  // After every render, check whether the scroll position is still
  // "near the bottom". This runs on every render but is cheap (two
  // property reads on a single DOM node).
  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    isNearBottomRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < SCROLL_NEAR_BOTTOM_PX;
  });

  // When the message list changes, snap to the bottom — but only if
  // the user was already near the bottom.
  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el || !isNearBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages]);

  // Load spaced repetition history from localStorage on mount.
  useEffect(() => {
    try {
      const raw = localStorage.getItem("mathgraph_quiz_history");
      if (raw) {
        const stored: QuizResult[] = JSON.parse(raw);
        const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
        const recent = stored.filter((r) => r.timestamp > sevenDaysAgo);
        const weak = recent
          .filter((r) => r.total > 0 && r.score / r.total < 0.6)
          .map((r) => r.topic);
        setWeakTopics([...new Set(weak)]);
      }
    } catch { /* localStorage unavailable */ }
  }, []);

  // Record completed quizzes to the progress tracker.
  useEffect(() => {
    const { quiz } = canvasState;
    if (quiz.score !== null && prevQuizScoreRef.current === null) {
      const newResult: QuizResult = {
        topic: quiz.title || "Checkpoint",
        score: quiz.score!,
        total: quiz.questions.length || 1,
        timestamp: Date.now(),
        difficulty,
      };
      setQuizHistory((prev) => {
        const updated = [...prev, newResult];
        try {
          const existing: QuizResult[] = JSON.parse(localStorage.getItem("mathgraph_quiz_history") ?? "[]");
          const merged = [...existing, newResult].slice(-200);
          localStorage.setItem("mathgraph_quiz_history", JSON.stringify(merged));
        } catch { /* ignore */ }
        return updated;
      });
    }
    prevQuizScoreRef.current = quiz.score;
  }, [canvasState.quiz.score, canvasState.quiz.title, canvasState.quiz.questions.length, difficulty]);

  // Accumulate every unique equation the AI has ever rendered into the formula sheet.
  useEffect(() => {
    if (canvasState.equations.length === 0) return;
    setFormulaSheet((prev) => {
      const existing = new Set(prev.map((f) => f.expression));
      const fresh = canvasState.equations.filter((eq) => !existing.has(eq.expression));
      if (fresh.length === 0) return prev;
      return [...prev, ...fresh];
    });
  }, [canvasState.equations]);

  const handleExplainMistakes = useCallback(
    (prompt: string) => { void sendMessage(prompt); },
    [sendMessage]
  );

  function handleImageFile(file: File) {
    const reader = new FileReader();
    reader.onload = (e) => {
      const result = e.target?.result;
      if (typeof result === "string") setPendingImage(result);
    };
    reader.readAsDataURL(file);
  }

  return (
    <main className="flex h-screen w-screen overflow-hidden bg-slate-950 text-slate-100">
      {/* ── LEFT COLUMN: chat ── */}
      <section
        aria-label="Chat with the STEM tutor"
        className="flex h-full w-[38%] min-w-[380px] flex-col border-r border-slate-800 bg-slate-900"
      >
        {/* Header */}
        <header className="flex-shrink-0 border-b border-slate-800 px-5 py-3">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-100">
                MathGraph
                <span className="ml-2 text-xs font-normal text-indigo-400">AI STEM Tutor</span>
              </h1>
              <p className="text-[10px] text-slate-500">Algebra · Calculus · Physics · Chemistry · Stats · CS</p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as Difficulty)}
                aria-label="Grade level"
                className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
              >
                <option value="middle">Middle School</option>
                <option value="high">High School</option>
                <option value="college">College</option>
              </select>
              <button
                type="button"
                onClick={() => setShowSettings((v) => !v)}
                aria-label="Toggle settings"
                title="Settings"
                className={`rounded-md border px-2 py-1 text-sm transition ${
                  showSettings
                    ? "border-indigo-600 bg-indigo-600/20 text-indigo-300"
                    : "border-slate-700 bg-slate-800 text-slate-400 hover:text-slate-200"
                }`}
              >
                ⚙
              </button>
            </div>
          </div>

          {showSettings && (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-800 pt-3">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-slate-500">API</span>
                <select
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as "featherless" | "cerebras")}
                  className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-300"
                >
                  <option value="cerebras">Cerebras</option>
                  <option value="featherless">Featherless</option>
                </select>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-slate-500">Mode</span>
                <select
                  value={passMode}
                  onChange={(e) => setPassMode(e.target.value as "single" | "dual")}
                  className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-xs text-slate-300"
                >
                  <option value="single">Fast</option>
                  <option value="dual">Accurate</option>
                </select>
              </div>
              <div className="flex items-center gap-3">
                {([["Graph", enableGraph, setEnableGraph], ["Quiz", enableQuiz, setEnableQuiz], ["Python", enablePython, setEnablePython]] as const).map(
                  ([label, val, setter]) => (
                    <label key={label} className="flex cursor-pointer items-center gap-1 text-[10px] text-slate-400">
                      <input
                        type="checkbox"
                        checked={val}
                        onChange={(e) => setter(e.target.checked)}
                        className="accent-indigo-500"
                      />
                      {label}
                    </label>
                  )
                )}
              </div>
            </div>
          )}
        </header>

        {/* Chat messages */}
        <div ref={chatScrollRef} className="flex-1 overflow-y-auto px-4 py-4">
          {messages.length === 0 ? (
            <WelcomeScreen
              difficulty={difficulty}
              weakTopics={weakTopics}
              onSelectPrompt={(prompt) => void sendMessage(prompt)}
            />
          ) : (
            <div className="flex flex-col gap-3">
              {messages.map((message) => (
                <ChatBubble
                  key={message.id}
                  message={message}
                  isThinking={isThinking && message.isStreaming === true && !message.content}
                  onViewCanvas={focusCanvas}
                />
              ))}
            </div>
          )}
        </div>

        {/* Composer */}
        <form
          onSubmit={handleSubmit}
          className="flex-shrink-0 flex flex-col gap-2 border-t border-slate-800 bg-slate-900 px-4 py-3"
        >
          {/* Image preview */}
          {pendingImage && (
            <div className="relative w-fit">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={pendingImage} alt="Attached" className="h-20 rounded-lg border border-slate-700 object-cover" />
              <button
                type="button"
                onClick={() => setPendingImage(null)}
                className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-rose-600 text-[10px] text-white hover:bg-rose-500"
                aria-label="Remove image"
              >
                ×
              </button>
            </div>
          )}
          <div className="flex gap-2">
            {/* Hidden file input */}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleImageFile(file);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isSending}
              aria-label="Attach image"
              title="Attach image"
              className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-2 text-sm text-slate-400 transition hover:border-slate-600 hover:text-slate-200 disabled:opacity-50"
            >
              📷
            </button>
            <label htmlFor="chat-input" className="sr-only">Your question</label>
            <input
              id="chat-input"
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={pendingImage ? "Add a question about this image…" : "Ask any STEM question…"}
              disabled={isSending}
              maxLength={MAX_INPUT_LENGTH}
              aria-label="Your question"
              className="flex-1 rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
            />
            {isSending ? (
              <button
                type="button"
                onClick={stopRequest}
                aria-label="Stop generating"
                className="rounded-md bg-rose-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-rose-500"
              >
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={draft.trim().length === 0 && !pendingImage}
                aria-label="Send message"
                className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Send
              </button>
            )}
          </div>
        </form>
      </section>

      {/* ── RIGHT COLUMN: canvas ── */}
      <section
        ref={canvasRef}
        aria-label="STEM visualization canvas"
        className={`relative h-full flex-1 bg-slate-950 transition-all duration-500 ${
          highlightTool ? "ring-2 ring-inset ring-indigo-400" : ""
        }`}
      >
        <VisualCanvas state={canvasState} setState={setCanvasState} quizHistory={quizHistory} formulaSheet={formulaSheet} onExplainMistakes={handleExplainMistakes} messages={messages} />
      </section>
    </main>
  );
}

// Splits an assistant message into individually-revealable steps by looking
// for **Step N** headings. Returns [] if the message has fewer than 2 steps.
function splitIntoSteps(content: string): string[] {
  const headings = content.match(/\n\*\*Step\s+\d+/gi) ?? [];
  if (headings.length < 2) return [];
  const parts = content.split(/(\n\*\*Step\s+\d+[^\n]*)/i);
  const steps: string[] = [];
  if (parts[0]?.trim()) steps.push(parts[0]);
  for (let i = 1; i < parts.length; i += 2) {
    steps.push((parts[i] ?? "") + (parts[i + 1] ?? ""));
  }
  return steps;
}

// One chat bubble. Kept in this file for now because it's the only
// place we render messages; if the chat gets richer we can split it out.
function LoadingDots() {
  return (
    <span className="inline-flex items-center gap-1" aria-label="Loading">
      <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
      <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse [animation-delay:0.2s]" />
      <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse [animation-delay:0.4s]" />
    </span>
  );
}

function ChatBubble({
  message,
  isThinking,
  onViewCanvas,
}: {
  message: ChatMessage;
  isThinking?: boolean;
  onViewCanvas?: (toolName: string) => void;
}) {
  const isUser = message.role === "user";
  const [stepsRevealed, setStepsRevealed] = useState<number | null>(null);

  const steps = useMemo(() => {
    if (isUser || message.isStreaming) return [];
    return splitIntoSteps(message.content);
  }, [message.content, isUser, message.isStreaming]);

  const displayContent =
    stepsRevealed !== null && steps.length >= 2
      ? steps.slice(0, stepsRevealed).join("")
      : message.content;

  const viewTools = (message.calledTools ?? []).filter(
    (t) => t === "render_graph" || t === "trigger_checkpoint_quiz" || t === "highlight_graph_coordinate" || t === "run_simulation"
  );

  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`overflow-x-auto overflow-y-hidden whitespace-normal break-words rounded-xl text-sm leading-relaxed ${
          isUser
            ? "max-w-[82%] bg-indigo-600 px-4 py-2.5 text-white"
            : "w-full bg-slate-800/70 px-5 py-4 text-slate-100"
        }`}
      >
        {isUser ? (
          <div className="flex flex-col gap-1">
            {message.imageData && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={message.imageData} alt="Attached" className="max-h-48 rounded-lg border border-indigo-500/30 object-contain" />
            )}
            {message.content && <span>{message.content}</span>}
            {message.isStreaming && !message.content && <LoadingDots />}
          </div>
        ) : (
          <LatexText
            text={displayContent || (message.isStreaming ? "" : "")}
            className="whitespace-pre-wrap"
          />
        )}
        {message.isStreaming && !message.content && (
          isThinking ? (
            <span className="text-slate-400">Thinking<span className="animate-pulse">...</span></span>
          ) : (
            <LoadingDots />
          )
        )}
        {message.wasAborted && (
          <span className="ml-2 text-xs text-slate-400">(stopped)</span>
        )}
        {/* Step-by-step reveal controls */}
        {!isUser && !message.isStreaming && steps.length >= 2 && (
          <div className="mt-3 flex items-center gap-2 border-t border-slate-700/50 pt-3">
            {stepsRevealed === null ? (
              <button
                type="button"
                onClick={() => setStepsRevealed(1)}
                className="rounded-md border border-slate-600 bg-slate-800 px-3 py-1 text-xs text-slate-300 transition hover:border-indigo-500 hover:text-indigo-300"
              >
                Step by step
              </button>
            ) : (
              <>
                {stepsRevealed < steps.length && (
                  <button
                    type="button"
                    onClick={() => setStepsRevealed((n) => (n ?? 1) + 1)}
                    className="rounded-md bg-indigo-600 px-3 py-1 text-xs font-medium text-white transition hover:bg-indigo-500"
                  >
                    Next step ({stepsRevealed}/{steps.length})
                  </button>
                )}
                {stepsRevealed >= steps.length && (
                  <span className="text-xs text-emerald-400">All steps shown</span>
                )}
                <button
                  type="button"
                  onClick={() => setStepsRevealed(null)}
                  className="rounded-md border border-slate-700 px-3 py-1 text-xs text-slate-400 transition hover:text-slate-200"
                >
                  Show all
                </button>
              </>
            )}
          </div>
        )}
        {!isUser && !message.isStreaming && viewTools.length > 0 && onViewCanvas && (
          <div className="mt-3 flex flex-wrap gap-2">
            {viewTools.map((tool) => (
              <button
                key={tool}
                type="button"
                onClick={() => onViewCanvas(tool)}
                className="rounded-md border border-indigo-500/40 bg-indigo-500/10 px-2.5 py-1 text-xs text-indigo-300 transition hover:border-indigo-400 hover:bg-indigo-500/20"
              >
                {tool === "render_graph" && "📊 View graph"}
                {tool === "trigger_checkpoint_quiz" && "❓ Take quiz"}
                {tool === "highlight_graph_coordinate" && "📍 View point"}
                {tool === "run_simulation" && "🎬 View simulation"}
              </button>
            ))}
          </div>
        )}
        {!isUser && message.responseTimeMs !== undefined && !message.isStreaming && (
          <p className="mt-2 text-[11px] text-slate-500">
            {message.responseTimeMs < 1000
              ? `${message.responseTimeMs}ms`
              : `${(message.responseTimeMs / 1000).toFixed(1)}s`}
          </p>
        )}
      </div>
    </div>
  );
}

const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  middle: "Middle School",
  high: "High School",
  college: "College",
};

function WelcomeScreen({
  difficulty,
  weakTopics,
  onSelectPrompt,
}: {
  difficulty: Difficulty;
  weakTopics: string[];
  onSelectPrompt: (prompt: string) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      {weakTopics.length > 0 && (
        <div className="rounded-xl border border-amber-700/40 bg-amber-500/10 p-4">
          <p className="text-xs font-semibold text-amber-300">📌 Topics to review</p>
          <p className="mt-1 text-xs text-amber-200/70">
            You scored below 60% on these recently:
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {weakTopics.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onSelectPrompt(`Can you review ${t} with me? I struggled with it last time.`)}
                className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-xs text-amber-300 transition hover:bg-amber-500/20"
              >
                {t}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="rounded-xl border border-indigo-900/50 bg-gradient-to-br from-indigo-950/60 to-slate-900/60 p-4">
        <p className="text-sm font-semibold text-slate-100">👋 Welcome to MathGraph</p>
        <p className="mt-1 text-xs leading-relaxed text-slate-400">
          Ask any STEM question and I&apos;ll explain it with live graphs, step-by-step
          reasoning, and adaptive checkpoint quizzes — calibrated for{" "}
          <span className="text-indigo-400">{DIFFICULTY_LABELS[difficulty]}</span>.
        </p>
      </div>

      <div>
        <p className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-slate-600">
          Pick a topic to get started
        </p>
        <div className="grid grid-cols-2 gap-2">
          {TOPIC_CARDS.map((card) => (
            <div
              key={card.label}
              className="rounded-lg border border-slate-800 bg-slate-900/50 p-3 transition hover:border-slate-700"
            >
              <div className="mb-2 flex items-center gap-1.5">
                <span className="text-base leading-none">{card.icon}</span>
                <span className="text-xs font-semibold text-slate-200">{card.label}</span>
              </div>
              <div className="flex flex-col gap-1">
                {card.prompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => onSelectPrompt(prompt)}
                    className="text-left text-[11px] text-slate-500 transition hover:text-indigo-300"
                  >
                    → {prompt}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
