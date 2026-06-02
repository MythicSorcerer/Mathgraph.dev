// The chat API route. Receives an OpenAI-shaped { messages } payload,
// asks the model for a tool-aware completion, and streams a sequence
// of SSE events back to the browser.
//
// For Featherless: uses native OpenAI tool-calling.
// For Cerebras: parses tool calls from text response using {{tool:...}} format.

import type {
  ChatCompletionChunk,
  ChatCompletionMessageParam,
  ChatCompletionToolMessageParam,
} from "openai/resources/chat/completions";

import { aiTools } from "@/lib/ai-tools";
import { getModel, getOpenAIClient, getProvider } from "@/lib/openai-server";

export const runtime = "nodejs";
export const maxDuration = 120;

type StreamEvent =
  | { type: "text"; content: string }
  | { type: "tool_call"; name: string; arguments: Record<string, unknown> }
  | { type: "tool_result"; name: "render_graph" | "execute_python" | "trigger_checkpoint_quiz" | "highlight_graph_coordinate"; status: string }
  | { type: "done" }
  | { type: "error"; message: string };

type ToolResult = {
  toolName: "render_graph" | "execute_python" | "trigger_checkpoint_quiz" | "highlight_graph_coordinate";
  payload: Record<string, unknown>;
};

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
        toolName: name as "render_graph" | "execute_python" | "trigger_checkpoint_quiz" | "highlight_graph_coordinate",
        payload: { status: "queued", instructions: parsedArgs },
      };
      break;
    default:
      result = {
        toolName: name as "render_graph" | "execute_python" | "trigger_checkpoint_quiz" | "highlight_graph_coordinate",
        payload: {
          status: "unsupported",
          message: `No handler registered for tool: ${name}`,
        },
      };
  }

  return { message: buildToolMessage(toolCall.id, result), result };
}

function formatEvent(event: StreamEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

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

const CEREBRAS_TOOL_INSTRUCTION = `When you need to render a graph, show a checkpoint quiz, execute Python, or highlight a coordinate, you MUST embed the tool call in your response using this EXACT format:

{{tool:render_graph,args:{"formulas":["y=x^2"],"xRange":{"min":-10,"max":10},"yRange":{"min":-10,"max":10}}}}

{{tool:trigger_checkpoint_quiz,args:{"title":"Quick Check","questions":[{"question":"What is the derivative of x^2?","options":["x","2x","2","1"],"correctIndex":1}]}}}

{{tool:highlight_graph_coordinate,args:{"x":1,"y":1,"animation":"pulse"}}}

Available tools: render_graph, trigger_checkpoint_quiz, highlight_graph_coordinate, execute_python.
Only use {{tool:...}} when you actually need to show a graph, run a quiz, or highlight a point. For regular explanations, just respond normally.`;

function parseCerebrasToolCalls(text: string): { text: string; calls: { name: string; args: Record<string, unknown> }[] } {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const cleaned = text.replace(/\{\{tool:([^,]+),args:(.*?)\}\}/g, (_match, name, argsStr) => {
    try {
      calls.push({ name: name.trim(), args: JSON.parse(argsStr.trim()) });
    } catch {
      // Malformed args — skip
    }
    return "";
  });
  return { text: cleaned.replace(/\}\}/g, "").replace(/\{\{/g, "").trim(), calls };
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

        if (provider === "cerebras") {
          // Cerebras: inject tool instructions and parse from text
          const systemMessage: ChatCompletionMessageParam = {
            role: "system",
            content: CEREBRAS_TOOL_INSTRUCTION,
          };
          const messagesWithSystem = [systemMessage, ...incomingMessages];
          let currentMessages: ChatCompletionMessageParam[] = messagesWithSystem;
          const MAX_CYCLES = 3;

          for (let cycle = 0; cycle < MAX_CYCLES; cycle++) {
            const completion = await openai.chat.completions.create({
              model,
              messages: currentMessages,
              stream: false,
              max_tokens: 32768,
              temperature: 1,
              top_p: 1,
              reasoning_effort: "medium",
            });

            const message = completion.choices[0]?.message;
            const content = message?.content ?? "";

            if (content) {
              const { text: cleanText, calls } = parseCerebrasToolCalls(content);

              if (calls.length === 0) {
                // No tool calls — send text and done
                if (cleanText) send({ type: "text", content: cleanText });
                send({ type: "done" });
                return;
              }

              // Send any text before/after the tool calls
              if (cleanText) send({ type: "text", content: cleanText });

              const toolMessages: ChatCompletionToolMessageParam[] = [];

              for (const call of calls) {
                const id = `call_${Date.now()}_${Math.random().toString(36).slice(2)}`;
                send({ type: "tool_call", name: call.name, arguments: call.args });

                const { message: toolMsg, result } = await executeToolCall({
                  id,
                  function: { name: call.name, arguments: JSON.stringify(call.args) },
                });

                send({ type: "tool_result", name: result.toolName, status: String(result.payload.status ?? "unknown") });
                toolMessages.push(toolMsg);
              }

              // Append assistant text + tool results and continue
              currentMessages = [
                ...currentMessages,
                { role: "assistant" as const, content },
                ...toolMessages,
              ];
            } else {
              // Empty response — send done
              send({ type: "done" });
              return;
            }
          }

          // Max cycles reached
          const finalCompletion = await openai.chat.completions.create({
            model,
            messages: currentMessages,
            stream: true,
            max_tokens: 32768,
            temperature: 1,
            top_p: 1,
            reasoning_effort: "medium",
          });
          await streamOpenAIToSSE(finalCompletion, send);
          send({ type: "done" });
        } else {
          // Featherless: native tool calls
          const messagesWithTools: ChatCompletionMessageParam[] = [...incomingMessages];
          let currentMessages = incomingMessages;

          for (let cycle = 0; cycle < 3; cycle++) {
            const completion = await openai.chat.completions.create({
              model,
              messages: currentMessages,
              tools: aiTools,
              stream: false,
            });

            const message = completion.choices[0]?.message;
            const toolCalls = message?.tool_calls ?? [];

            if (toolCalls.length === 0) {
              if (message?.content) send({ type: "text", content: message.content });
              send({ type: "done" });
              return;
            }

            if (message) messagesWithTools.push(message as ChatCompletionMessageParam);

            const toolMessages: ChatCompletionToolMessageParam[] = [];

            for (const toolCall of toolCalls) {
              const parsedArgs = toolCall.function.arguments
                ? JSON.parse(toolCall.function.arguments)
                : {};

              send({ type: "tool_call", name: toolCall.function.name, arguments: parsedArgs });

              const { message: toolMsg, result } = await executeToolCall({
                id: toolCall.id,
                function: { name: toolCall.function.name, arguments: toolCall.function.arguments ?? "{}" },
              });

              send({ type: "tool_result", name: result.toolName, status: String(result.payload.status ?? "unknown") });
              toolMessages.push(toolMsg);
            }

            currentMessages = [...messagesWithTools, ...toolMessages];
          }

          const finalCompletion = await openai.chat.completions.create({
            model,
            messages: currentMessages,
            tools: aiTools,
            stream: true,
          });
          await streamOpenAIToSSE(finalCompletion, send);
          send({ type: "done" });
        }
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