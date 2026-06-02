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
import { getModel, getOpenAIClient, getProvider } from "@/lib/openai-server";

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

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: StreamEvent) => {
        try {
          controller.enqueue(encoder.encode(formatEvent(event)));
        } catch {
          // Client probably disconnected mid-stream.
        }
      };

      try {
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

        const openai = getOpenAIClient();
        const model = getModel();
        const provider = getProvider();
        const extraBody = provider === "cerebras" ? { reasoning_effort: "medium" } : undefined;

        const messagesWithTools: ChatCompletionMessageParam[] = [...incomingMessages];
        let currentMessages = incomingMessages;

        // Allow a few tool-call cycles before streaming text directly.
        const MAX_TOOL_CYCLES = 3;
        for (let cycle = 0; cycle < MAX_TOOL_CYCLES; cycle++) {
          const completion = await openai.chat.completions.create({
            model,
            messages: currentMessages,
            tools: aiTools,
            stream: false,
            ...(extraBody && { extra_body: extraBody }),
          });

          const message = completion.choices[0]?.message;
          const toolCalls = message?.tool_calls ?? [];

          // No tools — stream this reply and we're done.
          if (toolCalls.length === 0) {
            if (message?.content) {
              send({ type: "text", content: message.content });
            }
            send({ type: "done" });
            return;
          }

          // Append the assistant's tool-call message.
          if (message) {
            messagesWithTools.push(message as ChatCompletionMessageParam);
          }

          const toolMessages: ChatCompletionToolMessageParam[] = [];

          for (const toolCall of toolCalls) {
            const parsedArgs = toolCall.function.arguments
              ? JSON.parse(toolCall.function.arguments)
              : {};

            send({
              type: "tool_call",
              name: toolCall.function.name,
              arguments: parsedArgs,
            });

            const { message: toolMsg, result } = await executeToolCall({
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

            toolMessages.push(toolMsg);
          }

          // Feed tool results back for the next cycle.
          currentMessages = [...messagesWithTools, ...toolMessages];
        }

        // Max cycles reached — fall back to streaming a text response.
        const finalCompletion = await openai.chat.completions.create({
          model,
          messages: currentMessages,
          tools: aiTools,
          stream: true,
          ...(extraBody && { extra_body: extraBody }),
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

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
