// The chat API route. Receives an OpenAI-shaped { messages } payload,
// asks the model for a tool-aware completion, and streams a sequence
// of SSE events back to the browser.
//
// For Featherless: uses native OpenAI tool-calling.
// For Cerebras: parses tool calls from text response using RENDER_GRAPH() format.

import type {
  ChatCompletionChunk,
  ChatCompletionMessageParam,
  ChatCompletionToolMessageParam,
} from "openai/resources/chat/completions";

import { aiTools } from "@/lib/ai-tools";
import { getModel, getOpenAIClient } from "@/lib/openai-server";
import { executePython } from "@/lib/python-executor";

export const runtime = "nodejs";
export const maxDuration = 120;

type StreamEvent =
  | { type: "text"; content: string }
  | { type: "thinking"; content: string }
  | { type: "tool_call"; name: string; arguments: Record<string, unknown> }
  | { type: "tool_result"; name: "render_graph" | "execute_python" | "trigger_checkpoint_quiz" | "highlight_graph_coordinate" | "run_simulation"; status: string }
  | { type: "done" }
  | { type: "error"; message: string };

type ToolResult = {
  toolName: "render_graph" | "execute_python" | "trigger_checkpoint_quiz" | "highlight_graph_coordinate" | "run_simulation";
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
    case "run_simulation":
      if (name === "execute_python") {
        const pythonResult = await executePython(parsedArgs.code ?? "");
        result = {
          toolName: name,
          payload: {
            status: pythonResult.success ? "success" : "error",
            output: pythonResult.output,
            error: pythonResult.error,
          },
        };
      } else {
        result = {
          toolName: name as "render_graph" | "trigger_checkpoint_quiz" | "highlight_graph_coordinate" | "run_simulation",
          payload: { status: "queued", instructions: parsedArgs },
        };
      }
      break;
    default:
      result = {
        toolName: "render_graph",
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
): Promise<{ error: string | null }> {
  try {
    for await (const chunk of completion) {
      const delta = chunk.choices[0]?.delta?.content;
      if (delta) {
        send({ type: "text", content: delta });
      }
    }
    return { error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    send({ type: "error", message });
    return { error: message };
  }
}

const FEATHERLESS_SYSTEM_PROMPT = `You are MathGraph, an expert AI STEM tutor covering Math, Physics, Chemistry, Statistics, and Computer Science. Teach step-by-step with clear explanations. Be proactive: whenever a concept involves equations or a function, always call render_graph — even for simple equations like y=2x+3. Use highlight_graph_coordinate to draw attention to key points. Keep explanations accessible and build intuition before formalism.

For physics topics (projectile motion, pendulum, harmonic motion, kinematics), always call run_simulation instead of render_graph — the simulation shows the concept as a live animation.

Quiz rules:
- If the student explicitly asks for a quiz, test, or practice questions → always call trigger_checkpoint_quiz immediately.
- If the student does NOT ask for a quiz → only call trigger_checkpoint_quiz after covering a complete topic across multiple exchanges. Do not quiz on simple one-off questions.
- Do NOT call render_graph when generating a quiz. Quizzes are text/multiple-choice only — do not attach graphs to quiz responses unless the question specifically asks the student to read a graph.`;

const DIFFICULTY_GUIDANCE: Record<string, string> = {
  middle: "You are teaching a middle school student (ages 11–14). Use everyday analogies, avoid jargon, explain every symbol you use. Focus on visual intuition and concrete examples over abstract notation. Be encouraging and patient.",
  high: "You are teaching a high school student (ages 14–18). Use proper math notation. Assume comfort with algebra and basic geometry. Explain both HOW and WHY. Connect to real-world applications. Introduce formal terms alongside intuitive explanations.",
  college: "You are teaching a college-level student. Be rigorous with definitions. Mention conditions, edge cases, and limitations. It is appropriate to reference theorems by name, sketch proof strategies, and use precise notation. Challenge the student to think critically.",
};

const CEREBRAS_TOOL_INSTRUCTION = `You are MathGraph, an expert AI STEM tutor. You have access to these tools. Be proactive: whenever a concept involves a function or equation, embed RENDER_GRAPH automatically — even for simple expressions like y=2x+3. When showing a specific point on a graph, use HIGHLIGHT_COORDINATE. Use EXECUTE_PYTHON for numerical calculations.

For physics topics (projectile motion, pendulum, harmonic motion, kinematics), use RUN_SIMULATION instead of RENDER_GRAPH — the student sees a live animation.

Quiz rules:
- If the student explicitly asks for a quiz, test, or practice questions → always call TRIGGER_QUIZ immediately.
- If the student does NOT ask for a quiz → only call TRIGGER_QUIZ after covering a complete topic across multiple exchanges. Do not quiz on simple one-off questions.
- Do NOT call RENDER_GRAPH when generating a quiz. Quizzes are text/multiple-choice only — do not attach graphs to quiz responses unless the question specifically asks the student to read a graph.

When you need to show a graph, run a quiz, or highlight a point, embed the call in your response using this EXACT format on its own line:

RENDER_GRAPH({"formulas":["y=x^2","y=5x+7"]})

TRIGGER_QUIZ({"title":"Quick Check","questions":[{"question":"What is the derivative of x^2?","options":["x","2x","2","1"],"correctIndex":1}]})

HIGHLIGHT_COORDINATE({"x":1,"y":1,"animation":"pulse"})

RUN_SIMULATION({"type":"projectile","params":{"angle":45,"velocity":20,"gravity":9.8}})

Available tools: RENDER_GRAPH, TRIGGER_QUIZ, HIGHLIGHT_COORDINATE, RUN_SIMULATION.
Use RENDER_GRAPH whenever you show equations or a plot — the canvas will render it visually.`;

const CEREBRAS_SOLVE_INSTRUCTION = `You are a math solver. Your job in this first pass:

1. Carefully work through the problem step-by-step
2. If numerical computation is needed, embed your calculation using: EXECUTE_PYTHON({"code":"...python code..."})
3. Give the correct final answer clearly

Format EXECUTE_PYTHON like this (on its own line):
EXECUTE_PYTHON({"code":"import math; print(math.sqrt(16))"})

Start your response with your reasoning, then include any needed computations, then state the final answer.`;

function parseCerebrasToolCalls(text: string): { text: string; calls: { name: string; args: Record<string, unknown> }[] } {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const cleaned = text
    .replace(/RENDER_GRAPH\s*\(\s*(\{[\s\S]*?\})\s*\)/g, (_match, argsStr) => {
      try {
        calls.push({ name: "render_graph", args: JSON.parse(argsStr) });
      } catch { /* malformed */ }
      return "";
    })
    .replace(/TRIGGER_QUIZ\s*\(\s*(\{[\s\S]*?\})\s*\)/g, (_match, argsStr) => {
      try {
        calls.push({ name: "trigger_checkpoint_quiz", args: JSON.parse(argsStr) });
      } catch { /* malformed */ }
      return "";
    })
    .replace(/HIGHLIGHT_COORDINATE\s*\(\s*(\{[\s\S]*?\})\s*\)/g, (_match, argsStr) => {
      try {
        calls.push({ name: "highlight_graph_coordinate", args: JSON.parse(argsStr) });
      } catch { /* malformed */ }
      return "";
    })
    .replace(/EXECUTE_PYTHON\s*\(\s*(\{[\s\S]*?\})\s*\)/g, (_match, argsStr) => {
      try {
        calls.push({ name: "execute_python", args: JSON.parse(argsStr) });
      } catch { /* malformed */ }
      return "";
    })
    .replace(/RUN_SIMULATION\s*\(\s*(\{[\s\S]*?\})\s*\)/g, (_match, argsStr) => {
      try {
        calls.push({ name: "run_simulation", args: JSON.parse(argsStr) });
      } catch { /* malformed */ }
      return "";
    });
  return { text: cleaned.trim(), calls };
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
          | { messages?: unknown; provider?: string; dualPass?: boolean; enableGraph?: boolean; enableQuiz?: boolean; enablePython?: boolean; difficulty?: string }
          | null;
        const incomingMessages = body?.messages as
          | Array<{ role: string; content: string; imageData?: string }>
          | undefined;

        if (!incomingMessages || !Array.isArray(incomingMessages)) {
          send({ type: "error", message: "Invalid messages payload" });
          return;
        }

        // Build OpenAI-shaped messages, upgrading any that carry an image.
        const msgs: ChatCompletionMessageParam[] = incomingMessages.map((m) => {
          if (m.imageData && m.role === "user") {
            return {
              role: "user",
              content: [
                { type: "image_url" as const, image_url: { url: m.imageData } },
                { type: "text" as const, text: m.content || "What is shown in this image?" },
              ],
            };
          }
          return { role: m.role as "user" | "assistant", content: m.content };
        });
        const envProvider = (process.env.AI_PROVIDER as "featherless" | "cerebras") ?? "featherless";
        const provider = (body?.provider as "featherless" | "cerebras") ?? envProvider;
        const dualPass = body?.dualPass === true;
        const enableGraph = body?.enableGraph ?? true;
        const enableQuiz = body?.enableQuiz ?? true;
        const enablePython = body?.enablePython ?? true;
        const difficulty = (body?.difficulty as string) ?? "high";
        const difficultyGuide = DIFFICULTY_GUIDANCE[difficulty] ?? DIFFICULTY_GUIDANCE.high;
        const openai = getOpenAIClient(provider);
        const model = getModel(provider);

        const availableTools = aiTools.filter((tool) => {
          const name = tool.function.name;
          if (name === "render_graph" && !enableGraph) return false;
          if (name === "trigger_checkpoint_quiz" && !enableQuiz) return false;
          if (name === "execute_python" && !enablePython) return false;
          return true;
        });

        const cerebrasToolsEnabled = [
          enableGraph ? "RENDER_GRAPH" : null,
          enableQuiz ? "TRIGGER_QUIZ" : null,
          enablePython ? "EXECUTE_PYTHON" : null,
          "RUN_SIMULATION",
        ].filter(Boolean).join(", ");

        const cerebrasToolInstruction = cerebrasToolsEnabled
          ? CEREBRAS_TOOL_INSTRUCTION.replace(
              "Available tools: RENDER_GRAPH, TRIGGER_QUIZ, HIGHLIGHT_COORDINATE.",
              `Available tools: ${cerebrasToolsEnabled}${enableGraph ? ", HIGHLIGHT_COORDINATE" : ""}.`
            ) + `\n\n${difficultyGuide}`
          : difficultyGuide;

        if (provider === "cerebras") {
          if (dualPass) {
            const solveSystemMessage: ChatCompletionMessageParam = {
              role: "system",
              content: CEREBRAS_SOLVE_INSTRUCTION,
            };
            let solveMessages: ChatCompletionMessageParam[] = [solveSystemMessage, ...msgs];

            const toolMessages: ChatCompletionToolMessageParam[] = [];

            for (let cycle = 0; cycle < 2; cycle++) {
              const completion = await openai.chat.completions.create({
                model,
                messages: solveMessages,
                stream: false,
                max_tokens: 32768,
                temperature: 1,
                top_p: 1,
                reasoning_effort: "medium",
              });

              const message = completion.choices[0]?.message;
              const content = message?.content ?? "";

              if (!content) break;

              const { text: cleanText, calls } = parseCerebrasToolCalls(content);

              if (calls.length === 0) {
                solveMessages = [...solveMessages, { role: "assistant" as const, content }];
                break;
              }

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

              solveMessages = [
                ...solveMessages,
                { role: "assistant" as const, content },
                ...toolMessages,
              ];
            }

            const solveResult = solveMessages[solveMessages.length - 1];
            const solveContent = solveResult && "content" in solveResult ? String(solveResult.content) : "";

            const explainSystemMessage: ChatCompletionMessageParam = {
              role: "system",
              content: `${cerebrasToolInstruction ?? CEREBRAS_TOOL_INSTRUCTION}\n\nThe problem was solved. Here is the computation:\n${solveContent}\n\nNow explain this solution to the student in a clear, educational way.`,
            };
            const explainMessages: ChatCompletionMessageParam[] = [
              explainSystemMessage,
              ...msgs,
            ];

            const explainCompletion = await openai.chat.completions.create({
              model,
              messages: explainMessages,
              stream: true,
              max_tokens: 32768,
              temperature: 1,
              top_p: 1,
              reasoning_effort: "medium",
            });
            await streamOpenAIToSSE(explainCompletion, send);
            send({ type: "done" });
          } else {
            const systemMessage: ChatCompletionMessageParam = {
              role: "system",
              content: cerebrasToolInstruction ?? CEREBRAS_TOOL_INSTRUCTION,
            };
            let currentMessages: ChatCompletionMessageParam[] = [systemMessage, ...msgs];

            for (let cycle = 0; cycle < 3; cycle++) {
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
                  if (cleanText) send({ type: "text", content: cleanText });
                  send({ type: "done" });
                  return;
                }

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

                currentMessages = [
                  ...currentMessages,
                  { role: "assistant" as const, content },
                  ...toolMessages,
                ];
              } else {
                send({ type: "done" });
                return;
              }
            }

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
          }
        } else {
          const featherlessSystem: ChatCompletionMessageParam = {
            role: "system",
            content: `${FEATHERLESS_SYSTEM_PROMPT}\n\n${difficultyGuide}`,
          };

          if (dualPass) {
            let currentMessages: ChatCompletionMessageParam[] = [featherlessSystem, ...msgs];

            for (let cycle = 0; cycle < 3; cycle++) {
              const completion = await openai.chat.completions.create({
                model,
                messages: currentMessages,
                tools: availableTools,
                stream: false,
              });

              const message = completion.choices[0]?.message;
              const toolCalls = message?.tool_calls ?? [];

              if (toolCalls.length === 0) {
                break;
              }

              const messagesWithTools: ChatCompletionMessageParam[] = [...currentMessages];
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

            const solveResult = currentMessages[currentMessages.length - 1];
            const solveContent = solveResult && "content" in solveResult ? String(solveResult.content) : "";

            const explainCompletion = await openai.chat.completions.create({
              model,
              messages: [
                ...msgs,
                { role: "assistant" as const, content: solveContent },
                { role: "user" as const, content: "Now explain this solution to the student in a clear, educational way." },
              ],
              stream: true,
            });
            await streamOpenAIToSSE(explainCompletion, send);
            send({ type: "done" });
          } else {
            let currentMessages: ChatCompletionMessageParam[] = [featherlessSystem, ...msgs];

            for (let cycle = 0; cycle < 3; cycle++) {
              const completion = await openai.chat.completions.create({
                model,
                messages: currentMessages,
                tools: availableTools,
                stream: false,
              });

              const message = completion.choices[0]?.message;
              const toolCalls = message?.tool_calls ?? [];

              if (toolCalls.length === 0) {
                if (message?.content) send({ type: "text", content: message.content });
                send({ type: "done" });
                return;
              }

              const messagesWithTools: ChatCompletionMessageParam[] = [...currentMessages];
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
              tools: availableTools,
              stream: true,
            });
            await streamOpenAIToSSE(finalCompletion, send);
            send({ type: "done" });
          }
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