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
  const hasCompletedQuiz = state.quiz.score !== null;
  const hasHighlight = state.highlightedCoordinate !== undefined;
  const hasContent = hasEquations || hasHighlight;

  return (
    <div className="relative h-full w-full">
      <div className="flex h-full w-full flex-col gap-6 overflow-y-auto p-6">
        {hasContent ? (
          <EquationsPanel
            equations={state.equations}
            xRange={state.xRange}
            yRange={state.yRange}
          />
        ) : !hasQuiz ? (
          <EmptyState />
        ) : null}
      </div>

      {hasQuiz && (
        <QuizOverlay
          key={state.quiz.isActive ? `${state.quiz.title}::q${state.quiz.questions.length}` : "inactive"}
          state={state}
          setState={setState}
        />
      )}

      {!hasQuiz && hasCompletedQuiz && (
        <div className="absolute bottom-6 right-6">
          <button
            type="button"
            onClick={() => setState((prev) => ({ ...prev, quiz: { ...prev.quiz, isActive: true } }))}
            className="flex items-center gap-2 rounded-full bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-lg transition hover:bg-indigo-500"
          >
            Review Quiz
          </button>
        </div>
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

      {/* Desmos Graph — replaces the "plug in here" placeholder. */}
      <DesmosGraph
        equations={equations}
        xRange={xRange}
        yRange={yRange}
      />
    </div>
  );
}

function formatRange(range: GraphRange): string {
  return `${range.min}, ${range.max}`;
}

// Desmos API types (not in @types — typed by known shape).
declare global {
  interface Window {
    Desmos: {
      GraphingCalculator: (
        elt: HTMLElement,
        opts?: Record<string, unknown>
      ) => DesmosCalculator;
    };
  }
}

interface DesmosCalculator {
  setExpressions: (expressions: { latex: string; color?: string }[]) => void;
  setMathBounds: (bounds: {
    left: number;
    right: number;
    bottom: number;
    top: number;
  }) => void;
  destroy: () => void;
}

// ============================================================================
// DesmosGraph
// ============================================================================
// Loads the Desmos Graphing Calculator API, renders the given equations,
// and keeps the viewport in sync with the canvas state.

function DesmosGraph({
  equations,
  xRange,
  yRange,
}: {
  equations: GraphEquation[];
  xRange: GraphRange;
  yRange: GraphRange;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const calculatorRef = useRef<DesmosCalculator | null>(null);

  // Load the Desmos script once, then initialize the calculator.
  useEffect(() => {
    if (typeof window === "undefined") return;

    const scriptId = "desmos-script";
    if (document.getElementById(scriptId)) {
      // Already loading or loaded — just init when ready.
      initIfReady();
    } else {
      const script = document.createElement("script");
      script.id = scriptId;
      const desmosKey = process.env.NEXT_PUBLIC_DESMOS_API_KEY;
      const base = "https://www.desmos.com/api/v1.10/calculator.js";
      script.src = desmosKey ? `${base}?apiKey=${desmosKey}` : base;
      script.async = true;
      script.onload = initIfReady;
      document.head.appendChild(script);
    }

    function initIfReady() {
      const Desmos = window.Desmos;
      const container = containerRef.current;
      if (!Desmos || !container) return;

      // Destroy old calculator if we're re-initializing (e.g., after a
      // route change or StrictMode double-render).
      if (calculatorRef.current) {
        calculatorRef.current.destroy();
        calculatorRef.current = null;
      }

      const calc = Desmos.GraphingCalculator(container, {
        // Show only the graph paper — we supply our own equation legend.
        expressions: false,
        // Default Desmos styling (white background, dark text/lines).
        // Override individual keys here if you want to theme it later.
        fontSize: 14,
        // Disable chrome to keep focus on the math.
        settingsMenu: false,
        expressionsTopbar: false,
        showResetButtonOnGraphpaper: true,
      });

      calculatorRef.current = calc;
      syncExpressions();
      syncBounds();
    }

    function syncExpressions() {
      const calc = calculatorRef.current;
      if (!calc || equations.length === 0) return;
      const expressions: { latex: string; color?: string }[] = equations.map((eq) => ({
        latex: eq.expression,
        color: eq.color,
      }));
      calc.setExpressions(expressions);
    }

    function syncBounds() {
      const calc = calculatorRef.current;
      if (!calc) return;
      calc.setMathBounds({
        left: xRange.min,
        right: xRange.max,
        bottom: yRange.min,
        top: yRange.max,
      });
    }

    // Sync whenever equations or viewport change.
    syncExpressions();
    syncBounds();

    return () => {
      calculatorRef.current?.destroy();
      calculatorRef.current = null;
    };
    // xRange and yRange are objects — compare by value to avoid stale closures.
  }, [xRange.min, xRange.max, yRange.min, yRange.max]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync expressions separately when just the equation list changes
  // (without re-creating the whole calculator).
  useEffect(() => {
    if (calculatorRef.current && equations.length > 0) {
      calculatorRef.current.setExpressions(
        equations.map((eq) => ({ latex: eq.expression, color: eq.color }))
      );
    }
  }, [equations]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="relative h-80 min-h-[300px] w-full overflow-hidden rounded-lg border border-slate-800 bg-slate-900">
      {/* The Desmos iframe/canvas mounts into this div. */}
      <div ref={containerRef} className="absolute inset-0 h-full w-full" />
      {equations.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-500">
          No equations to plot
        </div>
      )}
    </div>
  );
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
// Multi-question quiz overlay with navigation and accuracy analysis.
// Supports both the new `questions[]` format (preferred, 5 questions) and the
// legacy single-question fallback.
//
// Flow:
//   1. User sees one question at a time with Prev/Next navigation.
//   2. Answers are recorded in canvas state as the user navigates.
//   3. After the last question is answered, a summary screen shows the
//      score and per-question correct/incorrect breakdown.
//   4. Pressing "Close" dismisses and flips isActive to false.

import LatexText from "@/lib/latex";

function QuizOverlay({ state, setState }: Props) {
  const { quiz } = state;

  const isMulti = quiz.questions.length > 0;
  const totalQuestions = isMulti
    ? quiz.questions.length
    : quiz.question
      ? 1
      : 0;

  const currentIndex = quiz.currentIndex;

  // Current question data — works for both formats.
  const currentQ = isMulti ? quiz.questions[currentIndex] : null;
  const currentQuestion = isMulti
    ? currentQ?.question ?? ""
    : quiz.question ?? "";
  const currentOptions = isMulti
    ? currentQ?.options ?? []
    : quiz.options ?? [];
  const currentCorrect = isMulti
    ? currentQ?.correctIndex ?? 0
    : quiz.correctIndex ?? 0;
  const currentAnswer = isMulti
    ? quiz.answers[currentIndex]
    : quiz.selectedIndex;

  // Has the user submitted the CURRENT question?
  // For single-question: hasSubmitted means they're on the results screen.
  // For multi-question: each question is "submitted" when they click Next/Finish.
  const [localSubmitted, setLocalSubmitted] = useState(false);

  // Score is set once all questions are answered.
  const isFinished = quiz.score !== null;
  const score = quiz.score;

  const dialogRef = useRef<HTMLDivElement>(null);
  const firstFocusRef = useRef<HTMLInputElement>(null);

  // Push focus into the dialog on mount.
  useEffect(() => {
    firstFocusRef.current?.focus();
  }, []);

  function dismissQuiz() {
    setState((prev) => ({ ...prev, quiz: { ...prev.quiz, isActive: false } }));
    document.getElementById("chat-input")?.focus();
  }

  function handleKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") {
      dismissQuiz();
    }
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

  function selectOption(index: number) {
    if (localSubmitted || isFinished) return;
    // Record the answer in canvas state immediately.
    if (isMulti) {
      setState((prev) => {
        const answers = [...prev.quiz.answers];
        answers[currentIndex] = index;
        return { ...prev, quiz: { ...prev.quiz, answers } };
      });
    } else {
      setState((prev) => ({
        ...prev,
        quiz: { ...prev.quiz, selectedIndex: index },
      }));
    }
  }

  function handleNext() {
    if (currentAnswer === undefined) return;
    setLocalSubmitted(false);
    if (currentIndex < totalQuestions - 1) {
      setState((prev) => ({
        ...prev,
        quiz: { ...prev.quiz, currentIndex: currentIndex + 1 },
      }));
    }
  }

  function handlePrev() {
    setLocalSubmitted(false);
    if (currentIndex > 0) {
      setState((prev) => ({
        ...prev,
        quiz: { ...prev.quiz, currentIndex: currentIndex - 1 },
      }));
    }
  }

  function handleFinish() {
    if (currentAnswer !== undefined && isMulti) {
      // Save final answer.
      const answers = [...quiz.answers];
      answers[currentIndex] = currentAnswer;
      // Calculate score.
      const correctCount = quiz.questions.reduce((acc, q, i) => {
        return acc + (answers[i] === q.correctIndex ? 1 : 0);
      }, 0);
      setState((prev) => ({
        ...prev,
        quiz: { ...prev.quiz, answers, score: correctCount },
      }));
    }
    setLocalSubmitted(true);
  }

  // Build the per-question results for the summary screen.
  function buildResults() {
    if (!isMulti) {
      const correct = quiz.selectedIndex === quiz.correctIndex;
      return [
        {
          question: quiz.question ?? "",
          options: quiz.options ?? [],
          yourAnswer: quiz.selectedIndex,
          correctIndex: quiz.correctIndex ?? 0,
          correct: quiz.selectedIndex === quiz.correctIndex,
        },
      ];
    }
    return quiz.questions.map((q, i) => ({
      question: q.question,
      options: q.options,
      yourAnswer: quiz.answers[i],
      correctIndex: q.correctIndex,
      correct: quiz.answers[i] === q.correctIndex,
    }));
  }

  const pickedIndex = currentAnswer ?? null;
  const isCorrect = pickedIndex === currentCorrect;

  // Show accuracy analysis once all questions are done.
  if (isFinished || (isMulti && localSubmitted && score !== null)) {
    const results = buildResults();
    const pct = totalQuestions > 0 ? Math.round(((score ?? 0) / totalQuestions) * 100) : 0;

    return (
      <div
        className="absolute inset-0 z-10 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm"
        onKeyDown={handleKeyDown}
        aria-modal="true"
        role="dialog"
        aria-labelledby="quiz-title"
      >
        <div
          ref={dialogRef}
          className="flex w-full max-w-lg flex-col gap-5 rounded-xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
        >
          <header>
            <p className="text-xs font-medium uppercase tracking-wide text-indigo-400">
              {quiz.title || "Quiz Results"}
            </p>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-5xl font-bold text-slate-100">{pct}%</span>
              <span className="text-base text-slate-400">
                {score ?? 0} / {totalQuestions} correct
              </span>
            </div>
            {/* Score bar */}
            <div className="mt-2 h-2 w-full rounded-full bg-slate-800">
              <div
                className="h-2 rounded-full transition-all"
                style={{
                  width: `${pct}%`,
                  backgroundColor: pct >= 80 ? "#34d399" : pct >= 60 ? "#fbbf24" : "#f87171",
                }}
              />
            </div>
          </header>

          {/* Per-question breakdown */}
          <ul className="flex flex-col gap-2">
            {results.map((r, i) => (
              <li
                key={i}
                className={`flex items-start gap-3 rounded-md border px-3 py-2 text-sm ${
                  r.correct
                    ? "border-emerald-500/30 bg-emerald-500/5"
                    : "border-rose-500/30 bg-rose-500/5"
                }`}
              >
                <span className="mt-0.5 text-base">{r.correct ? "✓" : "✗"}</span>
                <div className="flex-1">
                  <p className="text-slate-200">
                    <LatexText text={`${i + 1}. ${r.question}`} />
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Your answer:{" "}
                    {r.yourAnswer !== undefined ? (
                      <LatexText text={r.options[r.yourAnswer] ?? ""} />
                    ) : (
                      "skipped"
                    )}
                  </p>
                  {!r.correct && (
                    <p className="mt-0.5 text-xs text-emerald-400">
                      Correct: <LatexText text={r.options[r.correctIndex] ?? ""} />
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={dismissQuiz}
              className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Normal question view.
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
        className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
      >
        {/* Header row: title + progress */}
        <div className="flex items-center justify-between">
          <p className="text-xs font-medium uppercase tracking-wide text-indigo-400">
            {quiz.title || "Checkpoint"}
          </p>
          {isMulti && (
            <span className="text-xs text-slate-400">
              {currentIndex + 1} / {totalQuestions}
            </span>
          )}
        </div>

        {/* Progress bar for multi-question */}
        {isMulti && (
          <div className="h-1 w-full rounded-full bg-slate-800">
            <div
              className="h-1 rounded-full bg-indigo-500 transition-all"
              style={{
                width: `${((currentIndex + 1) / totalQuestions) * 100}%`,
              }}
            />
          </div>
        )}

        {/* Question — render LaTeX if present */}
        <p
          id="quiz-question"
          className="text-base font-semibold text-slate-100"
        >
          <LatexText text={`${isMulti ? currentIndex + 1 + ". " : ""}${currentQuestion}`} />
        </p>

        {/* Options */}
        <ul className="flex flex-col gap-2">
          {currentOptions.map((option, index) => {
            const isPicked = pickedIndex === index;
            const isCorrectOption = index === currentCorrect;
            const showResult = localSubmitted;

            const ringColor = showResult
              ? isCorrectOption
                ? "border-emerald-500 bg-emerald-500/10"
                : isPicked
                  ? "border-rose-500 bg-rose-500/10"
                  : "border-slate-700 bg-slate-800 opacity-50"
              : isPicked
                ? "border-indigo-500 bg-indigo-500/10"
                : "border-slate-700 bg-slate-800 hover:border-slate-600";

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
                    disabled={showResult}
                    onChange={() => selectOption(index)}
                    className="h-4 w-4 accent-indigo-500"
                  />
                  <LatexText text={option} />
                </label>
              </li>
            );
          })}
        </ul>

        {/* Feedback for single-question legacy path */}
        {localSubmitted && !isMulti && (
          <div
            className={`rounded-md border px-3 py-2 text-sm ${
              isCorrect
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                : "border-rose-500/40 bg-rose-500/10 text-rose-300"
            }`}
          >
            {isCorrect
              ? "Correct!"
              : `Incorrect — the right answer was: ${currentOptions[currentCorrect] ?? "?"}`}
          </div>
        )}

        {/* Action buttons */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex gap-2">
            {isMulti && currentIndex > 0 && (
              <button
                type="button"
                onClick={handlePrev}
                className="rounded-md border border-slate-700 px-3 py-1.5 text-sm text-slate-300 transition hover:border-slate-600 hover:text-slate-100"
              >
                ← Prev
              </button>
            )}
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={dismissQuiz}
              className="rounded-md border border-slate-700 px-3 py-1.5 text-sm text-slate-300 transition hover:border-slate-600 hover:text-slate-100"
            >
              Skip
            </button>

            {isMulti ? (
              currentIndex < totalQuestions - 1 ? (
                <button
                  type="button"
                  onClick={handleNext}
                  disabled={currentAnswer === undefined}
                  className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Next →
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleFinish}
                  disabled={currentAnswer === undefined}
                  className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Finish Quiz
                </button>
              )
            ) : (
              <button
                type="button"
                onClick={() => {
                  selectOption(pickedIndex ?? 0);
                  setLocalSubmitted(true);
                }}
                disabled={pickedIndex === null || localSubmitted}
                className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {localSubmitted ? "Done" : "Submit"}
              </button>
            )}
          </div>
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