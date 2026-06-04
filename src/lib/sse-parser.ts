// SSE parser for the /api/chat stream.
//
// The route handler emits one Server-Sent Event per JSON payload, in the
// form:   data: { ... }\n\n
// This module turns the response body (a ReadableStream<Uint8Array>) into
// an async generator of typed events.
//
// Why a pure module? Because it's the easiest thing to unit test: feed it
// a ReadableStream built from string chunks and assert what comes out.

export type StreamEvent =
  | { type: "text"; content: string }
  | { type: "tool_call"; name: string; arguments: Record<string, unknown> }
  | { type: "tool_result"; name: string; status: string }
  | { type: "done" }
  | { type: "error"; message: string };

// Build a ReadableStream<Uint8Array> from a list of string chunks. Used
// by both the browser (which feeds the real fetch body in) and by tests
// (which construct predictable byte sequences).
function makeStreamFromChunks(chunks: string[]): ReadableStream<Uint8Array> {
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

// Parse the SSE stream into typed events. Tolerates chunk boundaries
// that don't line up with event boundaries (which happens on the real
// network), and silently drops malformed lines so a single bad event
// doesn't kill the whole stream.
//
// `onRawChunk` (optional) is called with each chunk of raw bytes as
// it arrives — useful for capturing the full stream for debugging.
export async function* readSseEvents(
  stream: ReadableStream<Uint8Array>,
  onRawChunk?: (chunk: string) => void
): AsyncGenerator<StreamEvent> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  // Release the reader no matter how the generator is closed (early
  // break, throw, or normal completion).
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      if (onRawChunk) onRawChunk(text);
      buffer += text;

      // SSE events are separated by a blank line. Split, keep the last
      // fragment in the buffer (it may be incomplete), and yield the
      // rest.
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
          // Skip malformed lines rather than crashing the stream.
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
  } finally {
    reader.releaseLock();
  }
}

// Convenience for callers (e.g. tests) that just have a string of SSE
// bytes and want to consume the events.
export async function consumeSseEvents(
  rawSseString: string
): Promise<StreamEvent[]> {
  const events: StreamEvent[] = [];
  for await (const event of readSseEvents(makeStreamFromChunks([rawSseString]))) {
    events.push(event);
  }
  return events;
}
