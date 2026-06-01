"use client";

// VisualCanvas is the right-side workspace. It receives the shared canvas
// state from page.tsx and renders two things:
//
//   1. The "equations" panel — a placeholder list of formulas the AI has
//      asked us to plot. The real graphing engine plugs in here later.
//   2. The "quiz" overlay — a centered card that pops up when the AI
//      wants to run a knowledge check.

import { useEffect, useRef, useState } from "react";
import type { CanvasState, GraphEquation, GraphRange } from "@/types/canvas-state";

type Props = {
  state: CanvasState;
  setState: React.Dispatch<React.SetStateAction<CanvasState>>;
};

export default function VisualCanvas({ state, setState }: Props) {
  const hasEquations = state.equations.length > 0;
  const hasQuiz = state.quiz.isActive;

  return (
    <div className="relative h-full w-full">
      <div className="flex h-full w-full flex-col gap-6 overflow-y-auto p-6">
        {hasEquations ? (
          <EquationsPanel
            equations={state.equations}
            xRange={state.xRange}
            yRange={state.yRange}
          />
        ) : (
          <EmptyState />
        )}
      </div>

      {hasQuiz && (
        <QuizOverlay
          key={`${state.quiz.title}::${state.quiz.question}`}
          state={state}
          setState={setState}
        />
      )}
    </div>
  );
}

// ============================================================================
// EquationsPanel
// ============================================================================

function EquationsPanel({
  equations,
  xRange,
  yRange,
}: {
  equations: GraphEquation[];
  xRange: GraphRange;
  yRange: GraphRange;
}) {
  return (
    <div className="flex w-full max-w-2xl flex-col gap-4">
      <header>
        <h2 className="text-base font-semibold text-slate-100">
          Active Equations
        </h2>
        <p className="text-xs text-slate-400">
          {equations.length} formula{equations.length === 1 ? "" : "s"} ready to
          plot
        </p>
      </header>

      <ul className="space-y-2">
        {equations.map((equation, index) => (
          <li
            key={equation.id}
            className="flex items-center gap-3 rounded-md border border-slate-800 bg-slate-900 px-4 py-3"
          >
            <span
              className="h-3 w-3 rounded-full"
              style={{ backgroundColor: equation.color ?? "#818cf8" }}
              aria-hidden="true"
            />
            <code className="font-mono text-sm text-slate-100">
              {equation.expression}
            </code>
            <span className="ml-auto text-xs text-slate-500">#{index + 1}</span>
          </li>
        ))}
      </ul>

      <div className="rounded-md border border-dashed border-slate-800 bg-slate-900/40 px-4 py-3 text-xs text-slate-400">
        Viewport — x: [{formatRange(xRange)}], y: [{formatRange(yRange)}]
      </div>

      <div className="rounded-md border border-slate-800 bg-slate-900 px-4 py-3 text-xs text-slate-500">
        Graph rendering will plug in here once the graphing engine is wired
        up.
      </div>
    </div>
  );
}

function formatRange(range: GraphRange): string {
  return `${range.min}, ${range.max}`;
}

// ============================================================================
// EmptyState
// ============================================================================

function EmptyState() {
  return (
    <div className="flex h-full w-full items-center justify-center">
      <div className="max-w-md rounded-lg border border-dashed border-slate-800 bg-slate-900/40 p-6 text-center">
        <h2 className="text-base font-semibold text-slate-200">
          Canvas is ready
        </h2>
        <p className="mt-2 text-sm text-slate-400">
          Ask a question on the left. When the tutor needs to show a graph or
          run a checkpoint quiz, it will appear here.
        </p>
      </div>
    </div>
  );
}

// ============================================================================
// QuizOverlay
// ============================================================================
// Centered card that fades in over the canvas. Keyboard-accessible: Tab
// cycles within the card, Escape dismisses it. The selection is recorded
// into the shared canvas state so the parent component can react if needed.

function QuizOverlay({ state, setState }: Props) {
  const { quiz } = state;

  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [pickedIndex, setPickedIndex] = useState<number | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstFocusRef = useRef<HTMLInputElement>(null);

  // When the overlay mounts, push focus into it so screen readers land
  // on the first radio immediately.
  useEffect(() => {
    firstFocusRef.current?.focus();
  }, []);

  // Close the quiz when the user presses Escape.
  function handleKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") {
      dismissQuiz();
    }

    // Basic focus trap: intercept Tab / Shift+Tab within the dialog.
    if (event.key === "Tab") {
      const focusable = getFocusableElements(dialogRef.current);
      if (focusable.length === 0) return;

      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;

      if (event.shiftKey) {
        if (document.activeElement === first) {
          event.preventDefault();
          last.focus();
        }
      } else {
        if (document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }
  }

  function dismissQuiz() {
    setState((prev) => ({ ...prev, quiz: { ...prev.quiz, isActive: false } }));
    // Return focus to the chat input so the user can keep typing.
    document.getElementById("chat-input")?.focus();
  }

  const isCorrect = pickedIndex === quiz.correctIndex;

  function handleSelect(index: number) {
    setPickedIndex(index);
    setState((prev) => ({
      ...prev,
      quiz: { ...prev.quiz, selectedIndex: index },
    }));
  }

  function handleSubmit() {
    if (pickedIndex === null) return;
    setHasSubmitted(true);
  }

  return (
    <div
      className="absolute inset-0 z-10 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm"
      onKeyDown={handleKeyDown}
      aria-modal="true"
      role="dialog"
      aria-labelledby="quiz-title"
      aria-describedby="quiz-question"
    >
      <div
        ref={dialogRef}
        className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
      >
        <h3
          id="quiz-title"
          className="text-xs font-medium uppercase tracking-wide text-indigo-400"
        >
          {quiz.title || "Checkpoint"}
        </h3>
        <p
          id="quiz-question"
          className="mt-2 text-base font-semibold text-slate-100"
        >
          {quiz.question}
        </p>

        <ul className="mt-5 space-y-2">
          {quiz.options.map((option, index) => {
            const isPicked = pickedIndex === index;
            const isCorrectOption = index === quiz.correctIndex;

            const ringColor = !hasSubmitted
              ? isPicked
                ? "border-indigo-500 bg-indigo-500/10"
                : "border-slate-700 bg-slate-800 hover:border-slate-600"
              : isCorrectOption
                ? "border-emerald-500 bg-emerald-500/10"
                : isPicked
                  ? "border-rose-500 bg-rose-500/10"
                  : "border-slate-700 bg-slate-800 opacity-60";

            return (
              <li key={`${option}-${index}`}>
                <label
                  className={`flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm text-slate-100 transition ${ringColor}`}
                >
                  <input
                    ref={index === 0 ? firstFocusRef : undefined}
                    type="radio"
                    name="quiz-option"
                    checked={isPicked}
                    disabled={hasSubmitted}
                    onChange={() => handleSelect(index)}
                    className="h-4 w-4 accent-indigo-500"
                  />
                  <span>{option}</span>
                </label>
              </li>
            );
          })}
        </ul>

        {hasSubmitted && (
          <div
            className={`mt-4 rounded-md border px-3 py-2 text-sm ${
              isCorrect
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                : "border-rose-500/40 bg-rose-500/10 text-rose-300"
            }`}
          >
            {isCorrect
              ? "Nice — that's the right answer."
              : `Not quite. The correct answer is: ${
                  quiz.options[quiz.correctIndex] ?? "(missing)"
                }`}
          </div>
        )}

        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            onClick={dismissQuiz}
            className="rounded-md border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 transition hover:border-slate-600 hover:text-slate-100"
          >
            {hasSubmitted ? "Close" : "Skip"}
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={pickedIndex === null || hasSubmitted}
            className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {hasSubmitted ? "Submitted" : "Submit answer"}
          </button>
        </div>
      </div>
    </div>
  );
}

// Collect all focusable elements within a container, in DOM order.
function getFocusableElements(
  container: HTMLDivElement | null
): HTMLElement[] {
  if (!container) return [];
  const selector = [
    "a[href]",
    "button:not([disabled])",
    "input:not([disabled])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    '[tabindex]:not([tabindex="-1"])',
  ].join(", ");
  return Array.from(container.querySelectorAll<HTMLElement>(selector));
}