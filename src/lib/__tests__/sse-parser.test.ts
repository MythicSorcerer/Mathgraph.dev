// Tests for src/lib/sse-parser.ts
//
// The SSE parser is a pure async generator. We test it by building a fake
// ReadableStream from strings and asserting the events that come out.

import { describe, it, expect } from "vitest";
import { consumeSseEvents, readSseEvents, type StreamEvent } from "../sse-parser";

// Build a ReadableStream from an array of string chunks. Used for the
// chunk-boundary tests where we simulate partial SSE delivery.
function makeStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

// Collect all events from an async generator into an array for assertion.
async function collect(
  gen: AsyncGenerator<StreamEvent>
): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const event of gen) {
    out.push(event);
  }
  return out;
}

describe("readSseEvents", () => {
  it("yields a text event from a single SSE line", async () => {
    const events = await consumeSseEvents(
      'data: {"type":"text","content":"hello"}\n\n'
    );
    expect(events).toEqual([{ type: "text", content: "hello" }]);
  });

  it("yields multiple events from multiple lines", async () => {
    const raw =
      'data: {"type":"text","content":"hi"}\n\n' +
      'data: {"type":"done"}\n\n';
    const events = await consumeSseEvents(raw);
    expect(events).toEqual([
      { type: "text", content: "hi" },
      { type: "done" },
    ]);
  });

  it("handles a tool_call event with arguments", async () => {
    const raw =
      'data: {"type":"tool_call","name":"render_graph","arguments":{"formulas":["y=x"]}}\n\n';
    const events = await consumeSseEvents(raw);
    expect(events).toEqual([
      {
        type: "tool_call",
        name: "render_graph",
        arguments: { formulas: ["y=x"] },
      },
    ]);
  });

  it("splits correctly when a chunk ends mid-event", async () => {
    // First chunk ends mid-string; second chunk completes the JSON.
    const events = await collect(
      readSseEvents(makeStream([
        'data: {"type":"text","content":"hel',
        'lo"}\n\n',
      ]))
    );
    expect(events).toEqual([{ type: "text", content: "hello" }]);
  });

  it("splits correctly when a chunk ends mid-delimiter", async () => {
    // The "\n\n" separator is split across two chunks.
    const events = await collect(
      readSseEvents(makeStream([
        'data: {"type":"text","content":"hi"}\n',
        '\ndata: {"type":"done"}\n\n',
      ]))
    );
    expect(events).toEqual([
      { type: "text", content: "hi" },
      { type: "done" },
    ]);
  });

  it("skips lines that don't start with 'data:'", async () => {
    // Each chunk separated by \n\n is one event. A line without the "data:" prefix
    // gets its own chunk (and is skipped). Here the garbage line has its
    // own \n\n terminator so the done event lands in its own chunk.
    const raw =
      'data: {"type":"text","content":"hi"}\n\n' +
      'garbage line\n\n' +
      'data: {"type":"done"}\n\n';
    const events = await consumeSseEvents(raw);
    expect(events).toEqual([
      { type: "text", content: "hi" },
      { type: "done" },
    ]);
  });

  it("skips empty data lines", async () => {
    const raw = 'data: \n\ndata: {"type":"done"}\n\n';
    const events = await consumeSseEvents(raw);
    expect(events).toEqual([{ type: "done" }]);
  });

  it("skips malformed JSON lines", async () => {
    const raw =
      'data: {"type":"text","content":"hi"}\n\n' +
      'data: NOT_JSON\n\n' +
      'data: {"type":"done"}\n\n';
    const events = await consumeSseEvents(raw);
    expect(events).toEqual([
      { type: "text", content: "hi" },
      { type: "done" },
    ]);
  });

  it("flushes a trailing incomplete event at stream close", async () => {
    // A single chunk with no trailing \n\n — should still yield the event.
    const events = await collect(
      readSseEvents(makeStream(['data: {"type":"text","content":"trailing"}']))
    );
    expect(events).toEqual([{ type: "text", content: "trailing" }]);
  });

  it("handles consecutive events without blank lines (edge case)", async () => {
    const raw =
      'data: {"type":"text","content":"a"}\n\n' +
      'data: {"type":"text","content":"b"}\n\n';
    const events = await consumeSseEvents(raw);
    expect(events).toEqual([
      { type: "text", content: "a" },
      { type: "text", content: "b" },
    ]);
  });

  it("yields error events", async () => {
    const raw =
      'data: {"type":"error","message":"something went wrong"}\n\n';
    const events = await consumeSseEvents(raw);
    expect(events).toEqual([
      { type: "error", message: "something went wrong" },
    ]);
  });
});