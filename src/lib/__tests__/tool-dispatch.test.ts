// Tests for src/lib/tool-dispatch.ts
//
// applyToolCall is a pure reducer: given the current canvas state and a
// tool name + arguments, it returns the next canvas state. No side effects.

import { describe, it, expect, vi } from "vitest";
import { applyToolCall } from "../tool-dispatch";
import type { CanvasState } from "@/types/canvas-state";

// A minimal default state we reuse across tests. Fields not under test
// stay as their "empty" defaults so the test surface is small.
const emptyState: CanvasState = {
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

describe("applyToolCall", () => {
  describe("render_graph", () => {
    it("sets equations from formulas array", () => {
      const result = applyToolCall(emptyState, "render_graph", {
        formulas: ["y = x^2", "y = sin(x)"],
      });
      expect(result.equations).toHaveLength(2);
      expect(result.equations[0]?.expression).toBe("y = x^2");
      expect(result.equations[1]?.expression).toBe("y = sin(x)");
    });

    it("preserves other state fields", () => {
      const state: CanvasState = {
        ...emptyState,
        xRange: { min: -5, max: 5 },
        yRange: { min: -2, max: 2 },
        highlightedCoordinate: { x: 1, y: 1 },
      };
      const result = applyToolCall(state, "render_graph", {
        formulas: ["y = x"],
      });
      expect(result.xRange).toEqual({ min: -5, max: 5 });
      expect(result.yRange).toEqual({ min: -2, max: 2 });
      expect(result.highlightedCoordinate).toEqual({ x: 1, y: 1 });
    });

    it("uses xRange and yRange when provided", () => {
      const result = applyToolCall(emptyState, "render_graph", {
        formulas: ["y = x"],
        xRange: { min: 0, max: 100 },
        yRange: { min: -10, max: 10 },
      });
      expect(result.xRange).toEqual({ min: 0, max: 100 });
      expect(result.yRange).toEqual({ min: -10, max: 10 });
    });

    it("sets gridCoordinates when provided", () => {
      const result = applyToolCall(emptyState, "render_graph", {
        formulas: ["y = x"],
        gridCoordinates: [{ x: 1, y: 1 }, { x: 2, y: 4 }],
      });
      expect(result.gridCoordinates).toEqual([
        { x: 1, y: 1 },
        { x: 2, y: 4 },
      ]);
    });

    it("falls back to previous values for missing optional fields", () => {
      const prev = {
        ...emptyState,
        gridCoordinates: [{ x: 0, y: 0 }],
        xRange: { min: -1, max: 1 },
      };
      const result = applyToolCall(prev, "render_graph", {
        formulas: ["y = x"],
        // xRange, yRange, and gridCoordinates omitted
      });
      expect(result.gridCoordinates).toEqual([{ x: 0, y: 0 }]);
      expect(result.xRange).toEqual({ min: -1, max: 1 });
    });

    it("ignores non-array gridCoordinates gracefully", () => {
      const result = applyToolCall(emptyState, "render_graph", {
        formulas: ["y = x"],
        gridCoordinates: "not an array",
      });
      // Should fall back to the previous (empty) gridCoordinates.
      expect(result.gridCoordinates).toEqual([]);
    });

    it("generates unique ids for each equation", () => {
      // Use fake timers so Date.now() is deterministic and advanceable.
      vi.useFakeTimers();
      const t1 = applyToolCall(emptyState, "render_graph", {
        formulas: ["y = x"],
      });
      // Advance past the minimum timer resolution so Date.now() differs.
      vi.advanceTimersByTime(1);
      const t2 = applyToolCall(t1, "render_graph", {
        formulas: ["y = x^2"],
      });
      expect(t1.equations[0]?.id).not.toBe(t2.equations[0]?.id);
      vi.useRealTimers();
    });
  });

  describe("trigger_checkpoint_quiz", () => {
    it("activates the quiz with all provided fields", () => {
      const result = applyToolCall(emptyState, "trigger_checkpoint_quiz", {
        title: "Mid-lesson check",
        question: "What is the derivative of x^2?",
        options: ["x", "2x", "2", "1"],
        correctIndex: 1,
      });
      expect(result.quiz).toEqual({
        isActive: true,
        title: "Mid-lesson check",
        question: "What is the derivative of x^2?",
        options: ["x", "2x", "2", "1"],
        correctIndex: 1,
        selectedIndex: undefined,
      });
    });

    it("uses defaults for missing optional fields", () => {
      const result = applyToolCall(emptyState, "trigger_checkpoint_quiz", {
        // title, options, correctIndex all missing
        question: "What is pi to two decimal places?",
      });
      expect(result.quiz.title).toBe("Checkpoint"); // default
      expect(result.quiz.options).toEqual([]);
      expect(result.quiz.correctIndex).toBe(0); // default
    });

    it("clears previous selectedIndex", () => {
      const stateWithQuiz = {
        ...emptyState,
        quiz: {
          isActive: true,
          title: "Old quiz",
          question: "Old?",
          options: ["a", "b"],
          correctIndex: 0,
          selectedIndex: 1, // previously selected
        },
      };
      const result = applyToolCall(stateWithQuiz, "trigger_checkpoint_quiz", {
        question: "New question?",
        options: ["yes", "no"],
        correctIndex: 0,
      });
      expect(result.quiz.selectedIndex).toBeUndefined();
    });

    it("works even when a previous quiz was active", () => {
      const stateWithQuiz = {
        ...emptyState,
        quiz: {
          isActive: true,
          title: "Old",
          question: "Old question",
          options: ["a"],
          correctIndex: 0,
          selectedIndex: 0,
        },
      };
      const result = applyToolCall(stateWithQuiz, "trigger_checkpoint_quiz", {
        question: "New question",
        options: ["x", "y"],
        correctIndex: 1,
      });
      expect(result.quiz.isActive).toBe(true);
      expect(result.quiz.question).toBe("New question");
    });
  });

  describe("highlight_graph_coordinate", () => {
    it("sets highlightedCoordinate with x and y", () => {
      const result = applyToolCall(emptyState, "highlight_graph_coordinate", {
        x: 3.14,
        y: 2.71,
      });
      expect(result.highlightedCoordinate).toEqual({ x: 3.14, y: 2.71 });
    });

    it("sets animation when provided", () => {
      const result = applyToolCall(emptyState, "highlight_graph_coordinate", {
        x: 1,
        y: 1,
        animation: "pulse",
      });
      expect(result.highlightedCoordinate?.animation).toBe("pulse");
    });

    it("defaults animation to undefined for invalid values", () => {
      const result = applyToolCall(emptyState, "highlight_graph_coordinate", {
        x: 0,
        y: 0,
        animation: "not-a-real-animation",
      });
      expect(result.highlightedCoordinate?.animation).toBeUndefined();
    });

    it("overrides a previous highlightedCoordinate", () => {
      const stateWithHighlight = {
        ...emptyState,
        highlightedCoordinate: { x: 0, y: 0 },
      };
      const result = applyToolCall(stateWithHighlight, "highlight_graph_coordinate", {
        x: 99,
        y: -1,
      });
      expect(result.highlightedCoordinate).toEqual({ x: 99, y: -1 });
    });
  });

  describe("unknown tool (no-op)", () => {
    it("returns the previous state unchanged", () => {
      const prev = {
        ...emptyState,
        equations: [{ id: "eq-1", expression: "y = x" }],
        highlightedCoordinate: { x: 1, y: 1 },
      };
      const result = applyToolCall(prev, "execute_python", {
        code: "print('hello')",
      });
      expect(result).toBe(prev); // referentially equal — no change at all
    });

    it("works with completely unknown tool names", () => {
      const result = applyToolCall(emptyState, "does_not_exist", {});
      expect(result).toEqual(emptyState);
    });
  });
});