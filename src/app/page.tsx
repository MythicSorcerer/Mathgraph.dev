"use client";

// The main workspace page. Holds the chat history and the shared
// canvas state, and talks to /api/chat. The SSE parser and tool
// dispatch live in pure modules under src/lib so they can be unit
// tested without spinning up a React tree.

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";

import VisualCanvas from "@/components/VisualCanvas";
import LatexText from "@/lib/latex";
import { readSseEvents, type StreamEvent } from "@/lib/sse-parser";
import { applyToolCall } from "@/lib/tool-dispatch";
import type { CanvasState } from "@/types/canvas-state";

// One row in the chat transcript. `content` grows as the assistant
// streams text into it; `isStreaming` flips off when the SSE `done`
// event arrives (or when the user aborts the request).
type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  isStreaming?: boolean;
  wasAborted?: boolean;
  responseTimeMs?: number;
  // Tools called during this message. Used to show "View on canvas" buttons.
  calledTools?: ("render_graph" | "trigger_checkpoint_quiz" | "highlight_graph_coordinate" | "execute_python")[];
};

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
  // Chat history shown in the left column.
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // What's currently typed into the input box.
  const [draft, setDraft] = useState("");
  // True while a request to /api/chat is in flight.
const [isSending, setIsSending] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  // The single source of truth shared with the right-side canvas.
  const [canvasState, setCanvasState] = useState<CanvasState>(initialCanvasState);
  // Current AI provider (switchable at runtime).
  const [provider, setProvider] = useState<"featherless" | "cerebras">("cerebras");
  // Dual-pass mode: "auto" (Cerebras default) or "single"
  const [passMode, setPassMode] = useState<"single" | "dual">("single");
  // Feature toggles
  const [enableGraph, setEnableGraph] = useState(true);
  const [enableQuiz, setEnableQuiz] = useState(true);
  const [enablePython, setEnablePython] = useState(true);

  // Refs let us scroll the chat to the newest message and abort an
  // in-flight request without re-rendering the component.
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);

  // Highlight a freshly-updated tool on the canvas so the user's eye
  // is drawn to it.
  const [highlightTool, setHighlightTool] = useState<string | null>(null);
  function focusCanvas(toolName: string) {
    setHighlightTool(toolName);
    canvasRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    // Clear the highlight after a moment so the visual cue fades.
    window.setTimeout(() => setHighlightTool(null), 1500);
  }

  // Send the chat history to /api/chat and stream the response back,
  // appending text to the in-flight assistant message and dispatching
  // any tool calls to the canvas state.
  const sendMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || isSending) return;

      const userMessage: ChatMessage = {
        id: `msg-${Date.now()}-user`,
        role: "user",
        content: trimmed,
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
      }));

      setMessages((prev) => [...prev, userMessage, assistantMessage]);
      setDraft("");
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
          body: JSON.stringify({ messages: historyForWire, provider, dualPass: passMode === "dual", enableGraph, enableQuiz, enablePython }),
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
    [messages, isSending, provider, passMode]
  );

  // Stop an in-flight request. Safe to call when nothing is in flight.
  const stopRequest = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  // Form submit handler — pulls the value out of the input and sends it.
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage(draft);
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

  return (
    <main className="flex h-screen w-screen overflow-hidden bg-slate-950 text-slate-100">
      {/* ============ LEFT COLUMN: chat thread + composer ============ */}
      <section
        aria-label="Chat with the math tutor"
        className="flex h-full w-[35%] min-w-[360px] flex-col border-r border-slate-800 bg-slate-900"
      >
        <header className="flex flex-col gap-2 border-b border-slate-800 px-5 py-3">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-base font-semibold text-slate-100">MathGraph Tutor</h1>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500">API:</span>
              <select
                value={provider}
                onChange={(e) => {
                  const val = e.target.value as "featherless" | "cerebras";
                  setProvider(val);
                }}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-300"
              >
                <option value="cerebras">Cerebras</option>
                <option value="featherless">Featherless</option>
              </select>
              <span className="text-xs text-slate-500">Pass:</span>
              <select
                value={passMode}
                onChange={(e) => setPassMode(e.target.value as "single" | "dual")}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-300"
              >
                <option value="single">Single (fast)</option>
                <option value="dual">Dual (accurate)</option>
              </select>
            </div>
          </div>
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-1 text-xs text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={enableGraph}
                onChange={(e) => setEnableGraph(e.target.checked)}
                className="rounded border-slate-600 bg-slate-800 text-indigo-500"
              />
              Graph
            </label>
            <label className="flex items-center gap-1 text-xs text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={enableQuiz}
                onChange={(e) => setEnableQuiz(e.target.checked)}
                className="rounded border-slate-600 bg-slate-800 text-indigo-500"
              />
              Quiz
            </label>
            <label className="flex items-center gap-1 text-xs text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={enablePython}
                onChange={(e) => setEnablePython(e.target.checked)}
                className="rounded border-slate-600 bg-slate-800 text-indigo-500"
              />
              Python
            </label>
          </div>
        </header>

        <div
          ref={chatScrollRef}
          className="flex-1 space-y-4 overflow-y-auto px-5 py-4"
        >
          {messages.length === 0 && (
            <div className="rounded-lg border border-dashed border-slate-700 bg-slate-900/40 p-4 text-sm text-slate-400">
              Start the conversation by asking about a concept, like
              &ldquo;What does y = x&sup2; look like?&rdquo;
            </div>
          )}

          {messages.map((message) => (
            <ChatBubble key={message.id} message={message} isThinking={isThinking && message.isStreaming && !message.content} onViewCanvas={focusCanvas} />
          ))}
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex gap-2 border-t border-slate-800 bg-slate-900 px-5 py-3"
        >
          <label htmlFor="chat-input" className="sr-only">
            Your question
          </label>
          <input
            id="chat-input"
            ref={inputRef}
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Ask a math question..."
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
              disabled={draft.trim().length === 0}
              aria-label="Send message"
              className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Send
            </button>
          )}
        </form>
      </section>

      {/* ============ RIGHT COLUMN: visualization canvas ============ */}
      <section
        ref={canvasRef}
        aria-label="Math visualization"
        className={`relative h-full flex-1 bg-slate-950 transition-all duration-500 ${
          highlightTool ? "ring-2 ring-indigo-400" : ""
        }`}
      >
        <VisualCanvas state={canvasState} setState={setCanvasState} />
      </section>
    </main>
  );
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
  const viewTools = (message.calledTools ?? []).filter(
    (t) => t === "render_graph" || t === "trigger_checkpoint_quiz" || t === "highlight_graph_coordinate"
  );

  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[85%] overflow-x-auto overflow-y-hidden whitespace-normal break-words rounded-lg px-3 py-2 text-sm leading-relaxed ${
          isUser ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-100"
        }`}
      >
        {isUser ? (
          <span>{message.content || (message.isStreaming ? <LoadingDots /> : "")}</span>
        ) : (
          <LatexText
            text={message.content || (message.isStreaming ? "" : "")}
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
        {!isUser && !message.isStreaming && viewTools.length > 0 && onViewCanvas && (
          <div className="mt-2 flex flex-wrap gap-2">
            {viewTools.map((tool) => (
              <button
                key={tool}
                type="button"
                onClick={() => onViewCanvas(tool)}
                className="rounded-md border border-indigo-500/40 bg-indigo-500/10 px-2.5 py-1 text-xs text-indigo-200 transition hover:border-indigo-400 hover:bg-indigo-500/20"
              >
                {tool === "render_graph" && "📊 Open graph"}
                {tool === "trigger_checkpoint_quiz" && "❓ Open quiz"}
                {tool === "highlight_graph_coordinate" && "📍 View point"}
              </button>
            ))}
          </div>
        )}
        {!isUser && message.responseTimeMs !== undefined && !message.isStreaming && (
          <span className="mt-1 block text-xs text-slate-500">
            Responded in {message.responseTimeMs / 1000 < 1 ? `${message.responseTimeMs}ms` : `${(message.responseTimeMs / 1000).toFixed(1)}s`}
          </span>
        )}
      </div>
    </div>
  );
}
