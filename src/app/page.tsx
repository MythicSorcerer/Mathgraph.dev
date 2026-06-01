"use client";

// This is the main workspace page. It's a client component because we hold
// the chat history and the shared canvas state in React state, and we call
// the chat API from the browser.

import { FormEvent, useEffect, useRef, useState } from "react";

import VisualCanvas from "@/components/VisualCanvas";
import type { CanvasState, GraphEquation } from "@/types/canvas-state";

// One row in the chat transcript. `content` grows as the assistant streams
// text into it; `isStreaming` flips off when the SSE `done` event arrives.
type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  isStreaming?: boolean;
};

// The shape of one Server-Sent Event from /api/chat. Must match the
// StreamEvent union declared in the route handler.
type StreamEvent =
  | { type: "text"; content: string }
  | { type: "tool_call"; name: string; arguments: Record<string, unknown> }
  | { type: "tool_result"; name: string; status: string }
  | { type: "done" }
  | { type: "error"; message: string };

// Default canvas state. `quiz` always exists so the type stays simple —
// the `isActive` flag controls whether the overlay is shown.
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
  },
};

export default function WorkspacePage() {
  // Chat history shown in the left column.
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // What's currently typed into the input box.
  const [draft, setDraft] = useState("");
  // True while a request to /api/chat is in flight.
  const [isSending, setIsSending] = useState(false);
  // The single source of truth shared with the right-side canvas.
  const [canvasState, setCanvasState] = useState<CanvasState>(initialCanvasState);

  // Refs let us scroll the chat to the newest message and focus the input
  // without re-rendering the component when they change.
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Apply a `tool_call` SSE event from the backend to the canvas state.
  // Each branch builds a new CanvasState by spreading the previous one and
  // overwriting only the fields the tool cares about.
  function applyToolCall(name: string, args: Record<string, unknown>) {
    if (name === "render_graph") {
      const formulas = Array.isArray(args.formulas) ? (args.formulas as string[]) : [];
      const nextEquations: GraphEquation[] = formulas.map((expression, index) => ({
        id: `eq-${Date.now()}-${index}`,
        expression,
      }));
      setCanvasState((prev) => ({
        ...prev,
        equations: nextEquations,
        gridCoordinates: Array.isArray(args.gridCoordinates)
          ? (args.gridCoordinates as { x: number; y: number }[])
          : prev.gridCoordinates,
        xRange:
          args.xRange && typeof args.xRange === "object"
            ? (args.xRange as { min: number; max: number })
            : prev.xRange,
        yRange:
          args.yRange && typeof args.yRange === "object"
            ? (args.yRange as { min: number; max: number })
            : prev.yRange,
      }));
      return;
    }

    if (name === "trigger_checkpoint_quiz") {
      const options = Array.isArray(args.options) ? (args.options as string[]) : [];
      const correctIndex =
        typeof args.correctIndex === "number" ? args.correctIndex : 0;
      setCanvasState((prev) => ({
        ...prev,
        quiz: {
          isActive: true,
          title: typeof args.title === "string" ? args.title : "Checkpoint",
          question: typeof args.question === "string" ? args.question : "",
          options,
          correctIndex,
          // Clear any previous selection so the new quiz starts fresh.
          selectedIndex: undefined,
        },
      }));
      return;
    }

    if (name === "highlight_graph_coordinate") {
      const x = typeof args.x === "number" ? args.x : 0;
      const y = typeof args.y === "number" ? args.y : 0;
      const animation =
        args.animation === "pulse" || args.animation === "drop" || args.animation === "blink"
          ? args.animation
          : undefined;
      setCanvasState((prev) => ({
        ...prev,
        highlightedCoordinate: { x, y, animation },
      }));
      return;
    }

    // execute_python (and anything else) is handled server-side only;
    // the client just ignores it.
  }

  // Parse the SSE response body one event at a time. Chunks from the
  // network don't line up with event boundaries, so we buffer and split
  // on the blank line that separates SSE events.
  async function* readSseEvents(response: Response): AsyncGenerator<StreamEvent> {
    const reader = response.body?.getReader();
    if (!reader) return;

    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // SSE events are separated by a blank line. Split, keep the last
      // fragment in the buffer (it may be incomplete), and yield the rest.
      const parts = buffer.split("\n\n");
      buffer = parts.pop() ?? "";

      for (const part of parts) {
        const line = part.trim();
        if (!line.startsWith("data:")) continue;
        const json = line.slice(5).trim();
        if (!json) continue;
        try {
          yield JSON.parse(json) as StreamEvent;
        } catch {
          // Skip malformed lines rather than crashing the whole stream.
        }
      }
    }

    // Flush whatever's left in the buffer after the stream closes.
    const tail = buffer.trim();
    if (tail.startsWith("data:")) {
      const json = tail.slice(5).trim();
      if (json) {
        try {
          yield JSON.parse(json) as StreamEvent;
        } catch {
          // ignore
        }
      }
    }
  }

  // Send the chat history to /api/chat and stream the response back,
  // appending text to the in-flight assistant message and dispatching
  // any tool calls to the canvas state.
  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || isSending) return;

    // Build the next message list. We keep our local shape (with id and
    // isStreaming) AND a parallel `wireMessages` array in the exact shape
    // the OpenAI Chat API expects, so we can send it straight through.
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

    const historyForWire = [...messages, userMessage].map((m) => ({
      role: m.role,
      content: m.content,
    }));

    setMessages((prev) => [...prev, userMessage, assistantMessage]);
    setDraft("");
    setIsSending(true);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: historyForWire }),
      });

      if (!response.ok || !response.body) {
        throw new Error(`Request failed with status ${response.status}`);
      }

      // Walk the SSE event stream, mutating local state as we go.
      for await (const event of readSseEvents(response)) {
        if (event.type === "text") {
          // Append this chunk to the streaming assistant message.
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMessage.id
                ? { ...m, content: m.content + event.content }
                : m
            )
          );
        } else if (event.type === "tool_call") {
          // Hand the tool call off to the canvas state updater.
          applyToolCall(event.name, event.arguments);
        } else if (event.type === "error") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMessage.id
                ? {
                    ...m,
                    content:
                      m.content +
                      (m.content ? "\n\n" : "") +
                      `[error: ${event.message}]`,
                    isStreaming: false,
                  }
                : m
            )
          );
        } else if (event.type === "done") {
          // Stop the streaming indicator on the assistant bubble.
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMessage.id ? { ...m, isStreaming: false } : m
            )
          );
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMessage.id
            ? {
                ...m,
                content: `[error: ${message}]`,
                isStreaming: false,
              }
            : m
        )
      );
    } finally {
      setIsSending(false);
      // Keep the input focused so the user can fire off the next message.
      inputRef.current?.focus();
    }
  }

  // Form submit handler — pulls the value out of the input and sends it.
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage(draft);
  }

  // Whenever the message list changes, scroll the chat to the bottom so
  // the newest message is always visible.
  function scrollToBottom() {
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }
  // Use a microtask so we scroll after React has committed the new messages.
  if (typeof window !== "undefined") {
    queueMicrotask(scrollToBottom);
  }

  return (
    <main className="flex h-screen w-screen overflow-hidden bg-slate-950 text-slate-100">
      {/* ============ LEFT COLUMN: chat thread + composer ============ */}
      <section className="flex h-full w-[35%] min-w-[360px] flex-col border-r border-slate-800 bg-slate-900">
        {/* Header bar so the column has a clear title. */}
        <header className="border-b border-slate-800 px-5 py-4">
          <h1 className="text-lg font-semibold text-slate-100">MathGraph Tutor</h1>
          <p className="text-xs text-slate-400">
            Ask a question — the canvas on the right will react as I teach.
          </p>
        </header>

        {/* Scrollable list of chat bubbles. */}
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
            <ChatBubble key={message.id} message={message} />
          ))}
        </div>

        {/* Composer pinned to the bottom of the left column. */}
        <form
          onSubmit={handleSubmit}
          className="flex gap-2 border-t border-slate-800 bg-slate-900 px-5 py-3"
        >
          <input
            ref={inputRef}
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Ask a math question..."
            disabled={isSending}
            className="flex-1 rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={isSending || draft.trim().length === 0}
            className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSending ? "Sending..." : "Send"}
          </button>
        </form>
      </section>

      {/* ============ RIGHT COLUMN: visualization canvas ============ */}
      <section className="relative h-full flex-1 bg-slate-950">
        <VisualCanvas state={canvasState} setState={setCanvasState} />
      </section>
    </main>
  );
}

// A single chat bubble. Kept in this file for now because it's the only
// place we render messages; if the chat gets richer we can split it out.
function ChatBubble({ message }: { message: ChatMessage }) {
  const isUser = message.role === "user";

  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm leading-relaxed ${
          isUser
            ? "bg-indigo-600 text-white"
            : "bg-slate-800 text-slate-100"
        }`}
      >
        {message.content || (message.isStreaming ? "..." : "")}
        {message.isStreaming && message.content && (
          <span className="ml-1 inline-block h-3 w-1.5 animate-pulse bg-slate-400 align-middle" />
        )}
      </div>
    </div>
  );
}
