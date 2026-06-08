"use client";

// VisualCanvas is the right-side workspace. It receives the shared canvas
// state from page.tsx and renders two things:
//
//   1. The "equations" panel — a placeholder list of formulas the AI has
//      asked us to plot. The real graphing engine plugs in here later.
//   2. The "quiz" overlay — a centered card that pops up when the AI
//      wants to run a knowledge check.

import { useEffect, useRef, useState } from "react";
import type { CanvasState, GraphEquation, GraphRange, SimulationState } from "@/types/canvas-state";
import LatexText from "@/lib/latex";

type QuizResult = {
  topic: string;
  score: number;
  total: number;
  timestamp?: number;
  difficulty?: string;
};

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  imageData?: string;
};

type Props = {
  state: CanvasState;
  setState: React.Dispatch<React.SetStateAction<CanvasState>>;
  quizHistory: QuizResult[];
  formulaSheet: GraphEquation[];
  onExplainMistakes: (prompt: string) => void;
  messages: ChatMessage[];
};

export default function VisualCanvas({ state, setState, quizHistory, formulaSheet, onExplainMistakes, messages }: Props) {
  const hasEquations = state.equations.length > 0;
  const hasQuiz = state.quiz.isActive;
  const hasCompletedQuiz = state.quiz.score !== null;
  const hasHighlight = state.highlightedCoordinate !== undefined;
  const hasContent = hasEquations || hasHighlight;
  const hasProgress = quizHistory.length > 0;
  const hasSimulation = !!state.simulation;

  function exportSession() {
    const lines: string[] = ["# MathGraph Session Export\n"];

    lines.push("## Chat Transcript\n");
    for (const m of messages) {
      const role = m.role === "user" ? "**You**" : "**MathGraph**";
      lines.push(`${role}: ${m.content}\n`);
    }

    if (formulaSheet.length > 0) {
      lines.push("\n## Formula Sheet\n");
      for (const eq of formulaSheet) {
        lines.push(`- $${eq.expression}$`);
      }
      lines.push("");
    }

    if (quizHistory.length > 0) {
      lines.push("\n## Quiz History\n");
      for (const q of quizHistory) {
        const pct = q.total > 0 ? Math.round((q.score / q.total) * 100) : 0;
        lines.push(`- **${q.topic}**: ${q.score}/${q.total} (${pct}%)`);
      }
    }

    const blob = new Blob([lines.join("\n")], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "mathgraph-session.md";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="relative h-full w-full">
      <div className="flex h-full w-full flex-col gap-5 overflow-y-auto p-6">
        {/* Export button — shown once there's content */}
        {(messages.length > 0) && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={exportSession}
              className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/60 px-3 py-1.5 text-xs text-slate-400 transition hover:border-slate-600 hover:text-slate-200"
            >
              ↓ Export session
            </button>
          </div>
        )}
        {hasProgress && !hasQuiz && (
          <SessionProgress quizHistory={quizHistory} />
        )}
        {hasSimulation && !hasQuiz && (
          <SimulationPanel simulation={state.simulation!} />
        )}
        {hasContent ? (
          <EquationsPanel
            equations={state.equations}
            xRange={state.xRange}
            yRange={state.yRange}
          />
        ) : !hasQuiz && !hasSimulation ? (
          <EmptyState hasProgress={hasProgress} />
        ) : null}
        {formulaSheet.length > 0 && !hasQuiz && (
          <FormulaSheet formulas={formulaSheet} />
        )}
      </div>

      {hasQuiz && (
        <QuizOverlay
          key={state.quiz.isActive ? `${state.quiz.title}::q${state.quiz.questions.length}` : "inactive"}
          state={state}
          setState={setState}
          onExplainMistakes={onExplainMistakes}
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
        <h2 className="text-base font-semibold text-slate-100">Active Equations</h2>
        <p className="text-xs text-slate-400">
          {equations.length} formula{equations.length === 1 ? "" : "s"} ready to plot
        </p>
      </header>

      <ul className="space-y-2">
        {equations.map((equation, index) => (
          <li
            key={equation.id}
            className="flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-900 px-4 py-3"
          >
            <span
              className="h-3 w-3 flex-shrink-0 rounded-full"
              style={{ backgroundColor: equation.color ?? "#818cf8" }}
              aria-hidden="true"
            />
            <span className="flex-1 min-w-0 text-sm text-slate-100">
              <LatexText text={`$${equation.expression}$`} />
            </span>
            <span className="flex-shrink-0 text-xs text-slate-600">#{index + 1}</span>
          </li>
        ))}
      </ul>

      <div className="rounded-md border border-dashed border-slate-800 bg-slate-900/40 px-4 py-2.5 text-xs text-slate-500">
        x: [{formatRange(xRange)}] · y: [{formatRange(yRange)}]
      </div>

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
    <div className="relative h-96 min-h-[360px] w-full overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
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
// SessionProgress
// ============================================================================

function SessionProgress({ quizHistory }: { quizHistory: QuizResult[] }) {
  const totalCorrect = quizHistory.reduce((sum, q) => sum + q.score, 0);
  const totalQuestions = quizHistory.reduce((sum, q) => sum + q.total, 0);
  const pct = totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;
  const grade = pct >= 90 ? "Excellent" : pct >= 75 ? "Good" : pct >= 60 ? "Developing" : "Keep practicing";
  const gradeColor = pct >= 90 ? "text-emerald-400" : pct >= 75 ? "text-indigo-400" : pct >= 60 ? "text-amber-400" : "text-rose-400";

  return (
    <div className="w-full max-w-2xl rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-100">📚 Session Progress</h3>
        <div className="flex items-center gap-2">
          <span className={`text-xs font-medium ${gradeColor}`}>{grade}</span>
          <span className="text-xs text-slate-500">
            {totalCorrect}/{totalQuestions} correct ({pct}%)
          </span>
        </div>
      </div>

      {/* Overall score bar */}
      <div className="mb-4 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
        <div
          className="h-full rounded-full transition-all duration-700"
          style={{
            width: `${pct}%`,
            backgroundColor: pct >= 75 ? "#34d399" : pct >= 60 ? "#fbbf24" : "#f87171",
          }}
        />
      </div>

      {/* Per-quiz rows */}
      <ul className="flex flex-col gap-2">
        {quizHistory.map((q, i) => {
          const qPct = q.total > 0 ? q.score / q.total : 0;
          return (
            <li key={i} className="flex items-center gap-3">
              <span className="w-36 truncate text-xs text-slate-400">{q.topic}</span>
              <div className="flex-1 h-1 rounded-full bg-slate-800">
                <div
                  className="h-1 rounded-full transition-all"
                  style={{
                    width: `${qPct * 100}%`,
                    backgroundColor: qPct >= 0.75 ? "#34d399" : qPct >= 0.6 ? "#fbbf24" : "#f87171",
                  }}
                />
              </div>
              <span className="w-10 text-right text-xs text-slate-500">
                {q.score}/{q.total}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ============================================================================
// EmptyState
// ============================================================================

function EmptyState({ hasProgress }: { hasProgress: boolean }) {
  return (
    <div className={`flex w-full flex-col items-center justify-center gap-5 px-8 ${hasProgress ? "py-4" : "h-full"}`}>
      <div className="max-w-xs text-center">
        <div className="mb-3 text-4xl">📈</div>
        <h2 className="text-base font-semibold text-slate-200">Canvas ready</h2>
        <p className="mt-1.5 text-sm text-slate-500">
          Visualizations appear here as you learn — graphs, coordinate highlights, and quiz results.
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {[
          { icon: "📊", label: "Live graphs" },
          { icon: "❓", label: "Adaptive quizzes" },
          { icon: "🐍", label: "Python compute" },
          { icon: "📍", label: "Coordinate highlights" },
        ].map((f) => (
          <span
            key={f.label}
            className="flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900/60 px-3 py-1 text-xs text-slate-500"
          >
            {f.icon} {f.label}
          </span>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// SimulationPanel
// ============================================================================

function SimulationPanel({ simulation }: { simulation: SimulationState }) {
  return (
    <div className="w-full max-w-2xl rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <h3 className="mb-3 text-sm font-semibold text-slate-100">
        🎬 {simulation.type === "projectile" ? "Projectile Motion" : "Pendulum"} Simulation
      </h3>
      {simulation.type === "projectile" ? (
        <ProjectileCanvas
          angle={simulation.params.angle ?? 45}
          velocity={simulation.params.velocity ?? 20}
          gravity={simulation.params.gravity ?? 9.8}
        />
      ) : (
        <PendulumCanvas
          length={simulation.params.length ?? 1.0}
          damping={simulation.params.damping ?? 0.05}
          gravity={simulation.params.gravity ?? 9.8}
        />
      )}
    </div>
  );
}

function ProjectileCanvas({
  angle,
  velocity,
  gravity,
}: {
  angle: number;
  velocity: number;
  gravity: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animRef = useRef<number>(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    const pad = 36;

    const rad = (angle * Math.PI) / 180;
    const vx = velocity * Math.cos(rad);
    const vy = velocity * Math.sin(rad);
    const totalTime = (2 * vy) / gravity;
    const maxX = vx * totalTime;
    const maxY = (vy * vy) / (2 * gravity);

    const scaleX = (W - 2 * pad) / (maxX * 1.05);
    const scaleY = (H - 2 * pad) / (maxY * 1.5 + 1);

    function toCanvas(wx: number, wy: number): [number, number] {
      return [pad + wx * scaleX, H - pad - wy * scaleY];
    }

    let t = 0;
    const dt = totalTime / 90;
    const trail: { x: number; y: number }[] = [];

    function draw() {
      ctx!.clearRect(0, 0, W, H);

      // Axes
      ctx!.strokeStyle = "#334155";
      ctx!.lineWidth = 1;
      ctx!.beginPath();
      ctx!.moveTo(pad, pad / 2);
      ctx!.lineTo(pad, H - pad);
      ctx!.lineTo(W - pad / 2, H - pad);
      ctx!.stroke();

      // Full arc (faded guide)
      ctx!.strokeStyle = "rgba(99,102,241,0.25)";
      ctx!.lineWidth = 1;
      ctx!.setLineDash([4, 4]);
      ctx!.beginPath();
      for (let i = 0; i <= 80; i++) {
        const ti = (i / 80) * totalTime;
        const [cx, cy] = toCanvas(vx * ti, Math.max(0, vy * ti - 0.5 * gravity * ti * ti));
        i === 0 ? ctx!.moveTo(cx, cy) : ctx!.lineTo(cx, cy);
      }
      ctx!.stroke();
      ctx!.setLineDash([]);

      // Trail
      if (trail.length > 1) {
        ctx!.strokeStyle = "#818cf8";
        ctx!.lineWidth = 2;
        ctx!.beginPath();
        trail.forEach(({ x, y }, i) => {
          const [cx, cy] = toCanvas(x, y);
          i === 0 ? ctx!.moveTo(cx, cy) : ctx!.lineTo(cx, cy);
        });
        ctx!.stroke();
      }

      // Ball
      if (t <= totalTime) {
        const wx = vx * t;
        const wy = Math.max(0, vy * t - 0.5 * gravity * t * t);
        trail.push({ x: wx, y: wy });
        if (trail.length > 50) trail.shift();
        const [cx, cy] = toCanvas(wx, wy);
        ctx!.fillStyle = "#f59e0b";
        ctx!.beginPath();
        ctx!.arc(cx, cy, 6, 0, Math.PI * 2);
        ctx!.fill();
      }

      // Labels
      ctx!.fillStyle = "#64748b";
      ctx!.font = "10px monospace";
      ctx!.fillText(`v₀ = ${velocity} m/s  θ = ${angle}°  g = ${gravity} m/s²`, pad, 14);
      ctx!.fillText(`Range: ${maxX.toFixed(1)} m   Max height: ${maxY.toFixed(1)} m`, pad, H - 8);
    }

    function tick() {
      if (t > totalTime + 0.5) {
        t = 0;
        trail.length = 0;
      }
      draw();
      t += dt;
      animRef.current = requestAnimationFrame(tick);
    }

    animRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animRef.current);
  }, [angle, velocity, gravity]);

  return (
    <canvas
      ref={canvasRef}
      width={560}
      height={260}
      className="w-full rounded-lg"
      style={{ background: "#0f172a" }}
    />
  );
}

function PendulumCanvas({
  length,
  damping,
  gravity,
}: {
  length: number;
  damping: number;
  gravity: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animRef = useRef<number>(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;

    const pivotX = W / 2;
    const pivotY = 55;
    const armPx = Math.min(H - pivotY - 50, 160);

    let theta = Math.PI / 4;
    let omega = 0;
    const dt = 1 / 60;
    const trail: { x: number; y: number }[] = [];

    function draw() {
      ctx!.clearRect(0, 0, W, H);

      // Ceiling
      ctx!.strokeStyle = "#334155";
      ctx!.lineWidth = 2;
      ctx!.beginPath();
      ctx!.moveTo(pivotX - 30, pivotY);
      ctx!.lineTo(pivotX + 30, pivotY);
      ctx!.stroke();

      const bobX = pivotX + armPx * Math.sin(theta);
      const bobY = pivotY + armPx * Math.cos(theta);

      trail.push({ x: bobX, y: bobY });
      if (trail.length > 90) trail.shift();

      // Trail
      if (trail.length > 1) {
        ctx!.strokeStyle = "rgba(99,102,241,0.5)";
        ctx!.lineWidth = 1.5;
        ctx!.beginPath();
        trail.forEach(({ x, y }, i) => {
          i === 0 ? ctx!.moveTo(x, y) : ctx!.lineTo(x, y);
        });
        ctx!.stroke();
      }

      // Arm
      ctx!.strokeStyle = "#94a3b8";
      ctx!.lineWidth = 2;
      ctx!.beginPath();
      ctx!.moveTo(pivotX, pivotY);
      ctx!.lineTo(bobX, bobY);
      ctx!.stroke();

      // Pivot
      ctx!.fillStyle = "#475569";
      ctx!.beginPath();
      ctx!.arc(pivotX, pivotY, 5, 0, Math.PI * 2);
      ctx!.fill();

      // Bob
      ctx!.fillStyle = "#f59e0b";
      ctx!.beginPath();
      ctx!.arc(bobX, bobY, 10, 0, Math.PI * 2);
      ctx!.fill();

      // Labels
      ctx!.fillStyle = "#64748b";
      ctx!.font = "10px monospace";
      const period = 2 * Math.PI * Math.sqrt(length / gravity);
      ctx!.fillText(`L = ${length} m   g = ${gravity} m/s²   T ≈ ${period.toFixed(2)} s`, 12, 14);
      ctx!.fillText(`θ = ${((theta * 180) / Math.PI).toFixed(1)}°`, 12, H - 8);
    }

    function tick() {
      const alpha = -(gravity / length) * Math.sin(theta) - damping * omega;
      omega += alpha * dt;
      theta += omega * dt;
      draw();
      animRef.current = requestAnimationFrame(tick);
    }

    animRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animRef.current);
  }, [length, damping, gravity]);

  return (
    <canvas
      ref={canvasRef}
      width={560}
      height={280}
      className="w-full rounded-lg"
      style={{ background: "#0f172a" }}
    />
  );
}

// ============================================================================
// FormulaSheet
// ============================================================================

function FormulaSheet({ formulas }: { formulas: GraphEquation[] }) {
  return (
    <div className="w-full max-w-2xl rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <h3 className="mb-3 text-sm font-semibold text-slate-100">📋 Formula Sheet</h3>
      <ul className="grid grid-cols-2 gap-2">
        {formulas.map((eq) => (
          <li
            key={eq.id}
            className="flex min-w-0 items-center gap-2 rounded-md border border-slate-800 bg-slate-900 px-3 py-2"
          >
            <span
              className="h-2 w-2 flex-shrink-0 rounded-full"
              style={{ backgroundColor: eq.color ?? "#818cf8" }}
            />
            <span className="min-w-0 text-sm text-slate-100">
              <LatexText text={`$${eq.expression}$`} />
            </span>
          </li>
        ))}
      </ul>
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

function QuizOverlay({ state, setState, onExplainMistakes }: { state: CanvasState; setState: React.Dispatch<React.SetStateAction<CanvasState>>; onExplainMistakes: (prompt: string) => void }) {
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

          <div className="flex justify-between gap-3">
            {results.some((r) => !r.correct) && (
              <button
                type="button"
                onClick={() => {
                  const wrong = results.filter((r) => !r.correct);
                  const lines = wrong
                    .map(
                      (r, i) =>
                        `${i + 1}. "${r.question}" — I answered "${r.options[r.yourAnswer ?? -1] ?? "skipped"}", correct was "${r.options[r.correctIndex] ?? "?"}"`
                    )
                    .join("\n");
                  onExplainMistakes(
                    `I just finished a quiz and got these questions wrong:\n${lines}\n\nPlease explain why each of my answers was wrong and walk me through the correct reasoning.`
                  );
                  dismissQuiz();
                }}
                className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm font-medium text-amber-300 transition hover:border-amber-400 hover:bg-amber-500/20"
              >
                Explain my mistakes
              </button>
            )}
            <button
              type="button"
              onClick={dismissQuiz}
              className="ml-auto rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500"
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