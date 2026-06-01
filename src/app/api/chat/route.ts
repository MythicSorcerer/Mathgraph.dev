// The chat API route. Receives an OpenAI-shaped { messages } payload,
// asks the model for a tool-aware completion, and streams a sequence
// of SSE events back to the browser:
//
//   data: {"type":"text","content":"..."}\n\n
//   data: {"type":"tool_call","name":"render_graph","arguments":{...}}\n\n
//   data: {"type":"done"}\n\n
//
// The client (page.tsx + sse-parser) consumes these to update the
// chat transcript and the shared canvas state.

import type {
  ChatCompletionChunk,
  ChatCompletionMessageParam,
  ChatCompletionToolMessageParam,
} from "openai/resources/chat/completions";

import { aiTools } from "@/lib/ai-tools";
import { getModel, getOpenAIClient } from "@/lib/openai-server";

// Force the Node.js runtime. The OpenAI SDK uses Node-only APIs
// (http.Agent, etc.) and won't run on the edge.
export const runtime = "nodejs";
// Allow up to 60 seconds for a long response. Adjust if you find the
// model regularly streams longer than this.
export const maxDuration = 60;

type ToolResult = {
  toolName: string;
  payload: Record<string, unknown>;
};

// The set of event shapes we stream to the client. Kept in sync with
// StreamEvent in src/lib/sse-parser.ts.
type StreamEvent =
  | { type: "text"; content: string }
  | { type: "tool_call"; name: string; arguments: Record<string, unknown> }
  | { type: "tool_result"; name: string; status: string }
  | { type: "done" }
  | { type: "error"; message: string };

// Wrap a tool result in the message shape the OpenAI Chat API expects.
function buildToolMessage(
  toolCallId: string,
  result: ToolResult
): ChatCompletionToolMessageParam {
  return {
    role: "tool",
    tool_call_id: toolCallId,
    content: JSON.stringify(result),
  };
}

// Run a single tool call. Right now every tool just acknowledges
// ("queued") and forwards the parsed arguments; the real workers
// (graph renderer, Python sandbox, etc.) plug in here later.
async function executeToolCall(toolCall: {
  id: string;
  function: { name: string; arguments: string };
}): Promise<{ message: ChatCompletionToolMessageParam; result: ToolResult }> {
  const { name, arguments: rawArgs } = toolCall.function;
  const parsedArgs = rawArgs ? JSON.parse(rawArgs) : {};

  let result: ToolResult;

  switch (name) {
    case "render_graph":
    case "execute_python":
    case "trigger_checkpoint_quiz":
    case "highlight_graph_coordinate":
      result = {
        toolName: name,
        payload: { status: "queued", instructions: parsedArgs },
      };
      break;
    default:
      result = {
        toolName: name,
        payload: {
          status: "unsupported",
          message: `No handler registered for tool: ${name}`,
        },
      };
  }

  return { message: buildToolMessage(toolCall.id, result), result };
}

// Format a single SSE event. The blank line after each event is
// required by the SSE spec — it's what tells the browser "the event
// is complete".
function formatEvent(event: StreamEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

// Convert the stream of OpenAI chat chunks into SSE text events.
async function streamOpenAIToSSE(
  completion: AsyncIterable<ChatCompletionChunk>,
  send: (event: StreamEvent) => void
): Promise<void> {
  for await (const chunk of completion) {
    const delta = chunk.choices[0]?.delta?.content;
    if (delta) {
      send({ type: "text", content: delta });
    }
  }
}

export async function POST(request: Request) {
  const encoder = new TextEncoder();

  // Build an SSE stream we can write events into as the AI responds.
  const stream = new ReadableStream({
    async start(controller) {
      // Helper to push one SSE event to the client. The try/finally
      // below ensures the controller is always closed cleanly.
      const send = (event: StreamEvent) => {
        try {
          controller.enqueue(encoder.encode(formatEvent(event)));
        } catch {
          // Client probably disconnected mid-stream. Nothing to do —
          // we'll close the controller in finally.
        }
      };

      try {
        // The client sends { messages: [...] } in the exact shape the
        // OpenAI Chat API uses, so we can hand it straight through.
        const body = (await request.json().catch(() => null)) as
          | { messages?: unknown }
          | null;
        const incomingMessages = body?.messages as
          | ChatCompletionMessageParam[]
          | undefined;

        if (!incomingMessages || !Array.isArray(incomingMessages)) {
          send({ type: "error", message: "Invalid messages payload" });
          return;
        }

        // Resolve the client + model at request time. If env is
        // missing, this throws a clear error that we forward to the
        // client as an SSE error event.
        const openai = getOpenAIClient();
        const model = getModel();

        // First pass: ask the model for a non-streaming completion so
        // we can inspect whether it wants to call any tools.
        const initialCompletion = await openai.chat.completions.create({
          model,
          messages: incomingMessages,
          tools: aiTools,
        });

        const toolCalls = initialCompletion.choices[0]?.message?.tool_calls ?? [];

        // No tool calls — stream the assistant's reply straight through.
        if (toolCalls.length === 0) {
          const streamingCompletion = await openai.chat.completions.create({
            model,
            messages: incomingMessages,
            tools: aiTools,
            stream: true,
          });
          await streamOpenAIToSSE(streamingCompletion, send);
          send({ type: "done" });
          return;
        }

        // Tool calls present — tell the client about each one so it
        // can update the visual canvas, then run the tools so the
        // model can continue the conversation with their results.
        const toolMessages: ChatCompletionToolMessageParam[] = [];

        for (const toolCall of toolCalls) {
          const parsedArgs = toolCall.function.arguments
            ? JSON.parse(toolCall.function.arguments)
            : {};

          // Forward the tool call to the client — this is what drives
          // the render_graph and trigger_checkpoint_quiz canvas updates.
          send({
            type: "tool_call",
            name: toolCall.function.name,
            arguments: parsedArgs,
          });

          const { message, result } = await executeToolCall({
            id: toolCall.id,
            function: {
              name: toolCall.function.name,
              arguments: toolCall.function.arguments ?? "{}",
            },
          });

          send({
            type: "tool_result",
            name: result.toolName,
            status: String(result.payload.status ?? "unknown"),
          });

          toolMessages.push(message);
        }

        // Replay the conversation including the model's first message
        // and each tool result, then stream the final text reply.
        const firstMessage = initialCompletion.choices[0]?.message;
        if (!firstMessage) {
          send({ type: "error", message: "Model returned no first message" });
          return;
        }

        const messagesWithTools: ChatCompletionMessageParam[] = [
          ...incomingMessages,
          firstMessage,
          ...toolMessages,
        ];

        const finalCompletion = await openai.chat.completions.create({
          model,
          messages: messagesWithTools,
          tools: aiTools,
          stream: true,
        });

        await streamOpenAIToSSE(finalCompletion, send);
        send({ type: "done" });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown error";
        send({ type: "error", message });
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed — ignore.
        }
      }
    },
  });

  // Standard SSE response headers. Cache-Control: no-store ensures
  // intermediaries don't replay a previous stream.
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
