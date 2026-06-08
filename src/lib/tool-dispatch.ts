// Pure reducer for tool-call events.
//
// `applyToolCall` takes the current canvas state plus a tool name and
// its arguments, and returns the next canvas state. It never touches
// the network, the DOM, or any other side effect — which makes it
// trivial to unit test.

import type {
  CanvasState,
  GraphEquation,
  GraphRange,
  HighlightedCoordinate,
  SimulationType,
} from "@/types/canvas-state";

// Names of tools the client knows how to react to. Server-side tools
// (e.g. `execute_python`) are intentionally not in this list.
export type ClientToolName =
  | "render_graph"
  | "trigger_checkpoint_quiz"
  | "highlight_graph_coordinate"
  | "run_simulation";

// Narrow an `unknown` value to a string array, returning a fallback if
// the shape doesn't match. This keeps the reducer safe when the model
// hands us malformed arguments.
function asStringArray(value: unknown, fallback: string[]): string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string")
    ? (value as string[])
    : fallback;
}

function asRange(
  value: unknown,
  fallback: GraphRange
): GraphRange {
  if (
    value &&
    typeof value === "object" &&
    typeof (value as { min?: unknown }).min === "number" &&
    typeof (value as { max?: unknown }).max === "number"
  ) {
    const v = value as { min: number; max: number };
    return { min: v.min, max: v.max };
  }
  return fallback;
}

function asGridCoordinates(
  value: unknown
): { x: number; y: number }[] | null {
  if (!Array.isArray(value)) return null;
  const out: { x: number; y: number }[] = [];
  for (const item of value) {
    if (
      item &&
      typeof item === "object" &&
      typeof (item as { x?: unknown }).x === "number" &&
      typeof (item as { y?: unknown }).y === "number"
    ) {
      out.push({ x: (item as { x: number }).x, y: (item as { y: number }).y });
    }
  }
  return out;
}

function asAnimation(
  value: unknown
): HighlightedCoordinate["animation"] | undefined {
  return value === "pulse" || value === "drop" || value === "blink"
    ? value
    : undefined;
}

// Pure reducer. Returns a new state — never mutates the input.
export function applyToolCall(
  prev: CanvasState,
  name: string,
  args: Record<string, unknown>
): CanvasState {
  switch (name) {
    case "render_graph": {
      const formulas = asStringArray(args.formulas, []);
      const equations: GraphEquation[] = formulas.map((expression, index) => ({
        id: `eq-${Date.now()}-${index}`,
        expression,
      }));
      const grid = asGridCoordinates(args.gridCoordinates);
      return {
        ...prev,
        equations,
        gridCoordinates: grid ?? prev.gridCoordinates,
        xRange: asRange(args.xRange, prev.xRange),
        yRange: asRange(args.yRange, prev.yRange),
      };
    }

    case "trigger_checkpoint_quiz": {
      // Prefer the new multi-question format; fall back to legacy single-question.
      const rawQuestions = args.questions;
      if (Array.isArray(rawQuestions) && rawQuestions.length > 0) {
        const questions: import("@/types/canvas-state").QuizQuestion[] = rawQuestions.map(
          (q: unknown, i: number) => {
            if (q && typeof q === "object") {
              const obj = q as Record<string, unknown>;
              return {
                question: typeof obj.question === "string" ? obj.question : "",
                options: asStringArray(obj.options, []),
                correctIndex:
                  typeof obj.correctIndex === "number" ? obj.correctIndex : 0,
              };
            }
            return { question: "", options: [], correctIndex: 0 };
          }
        );
        return {
          ...prev,
          quiz: {
            isActive: true,
            title: typeof args.title === "string" ? args.title : "Checkpoint",
            questions,
            currentIndex: 0,
            answers: new Array(questions.length).fill(undefined),
            score: null,
          },
        };
      }
      // Legacy single-question fallback.
      const options = asStringArray(args.options, []);
      const correctIndex =
        typeof args.correctIndex === "number" ? args.correctIndex : 0;
      return {
        ...prev,
        quiz: {
          isActive: true,
          title: typeof args.title === "string" ? args.title : "Checkpoint",
          question: typeof args.question === "string" ? args.question : "",
          options,
          correctIndex,
          // Legacy fields still needed for single-question path.
          questions: [],
          currentIndex: 0,
          answers: [undefined],
          score: null,
        },
      };
    }

    case "highlight_graph_coordinate": {
      const x = typeof args.x === "number" ? args.x : 0;
      const y = typeof args.y === "number" ? args.y : 0;
      return {
        ...prev,
        highlightedCoordinate: { x, y, animation: asAnimation(args.animation) },
      };
    }

    case "run_simulation": {
      const type: SimulationType =
        args.type === "projectile" || args.type === "pendulum"
          ? (args.type as SimulationType)
          : "projectile";
      const raw =
        args.params && typeof args.params === "object"
          ? (args.params as Record<string, unknown>)
          : {};
      return {
        ...prev,
        simulation: {
          type,
          params: {
            angle: typeof raw.angle === "number" ? raw.angle : undefined,
            velocity: typeof raw.velocity === "number" ? raw.velocity : undefined,
            gravity: typeof raw.gravity === "number" ? raw.gravity : 9.8,
            length: typeof raw.length === "number" ? raw.length : undefined,
            damping: typeof raw.damping === "number" ? raw.damping : undefined,
          },
        },
      };
    }

    // Unknown tool (e.g. `execute_python`) — no client-side state change.
    default:
      return prev;
  }
}
