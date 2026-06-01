# MathGraph

An AI-powered math tutor that draws graphs, runs checkpoint quizzes, and teaches step-by-step. The AI streams text responses while also triggering live canvas updates — the right panel shows equations, graph coordinates, and interactive quiz overlays driven by tool-call events.

## Features

- **Streaming chat** — AI responses appear word-by-word in the left panel
- **Tool-call driven canvas** — `render_graph`, `trigger_checkpoint_quiz`, and `highlight_graph_coordinate` tool calls update the right panel in real-time
- **Checkpoint quizzes** — multiple-choice overlays with correct/incorrect feedback
- **Abort support** — stop a mid-stream response at any time
- **SSE architecture** — the backend streams typed events (`text`, `tool_call`, `done`, `error`) to the client over Server-Sent Events

## Tech stack

| Layer | Choice |
|---|---|
| Framework | Next.js 15 (App Router) |
| Language | TypeScript (strict mode) |
| Styling | Tailwind CSS 3 |
| AI | OpenAI-compatible API via Featherless |
| Testing | Vitest 2 |

## Setup

### 1. Clone and install

```bash
npm install
```

### 2. Configure environment

```bash
cp .env.example .env.local
```

Open `.env.local` and fill in:

```
FEATHERLESS_API_KEY=your_key_here
```

`FEATHERLESS_MODEL` is optional — defaults to `gpt-4.1-mini`.

### 3. Run

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Available scripts

```bash
npm run dev      # Start dev server
npm run build    # Production build
npm run start    # Run production build
npm run lint     # ESLint
npm run typecheck # TypeScript check
npm run test     # Run all tests (Vitest)
npm run test:watch # Watch mode
```

## Architecture

```
src/
├── app/
│   ├── api/chat/route.ts   # POST — AI chat endpoint, streams SSE events
│   ├── page.tsx            # Workspace: chat (35%) + canvas (65%)
│   ├── layout.tsx          # Root layout + metadata
│   ├── error.tsx           # Error boundary
│   ├── loading.tsx         # Route loading state
│   └── globals.css         # Tailwind + base styles
├── components/
│   └── VisualCanvas.tsx    # Right panel: equations list + quiz overlay
└── lib/
    ├── sse-parser.ts       # Pure async generator: ReadableStream → typed events
    ├── tool-dispatch.ts    # Pure reducer: CanvasState × ToolCall → CanvasState
    ├── openai-server.ts    # Lazy OpenAI client + env validation (server-only)
    └── __tests__/          # 38 unit tests
```

### SSE event types

The `/api/chat` endpoint streams one event per JSON object:

```
data: {"type":"text","content":"hello"}\n\n
data: {"type":"tool_call","name":"render_graph","arguments":{...}}\n\n
data: {"type":"done"}\n\n
```

| Event type | Client action |
|---|---|
| `text` | Append to the streaming assistant message |
| `tool_call` | Update canvas state via `tool-dispatch` reducer |
| `error` | Show error in the chat bubble, stop streaming |
| `done` | Flip off the streaming indicator |

### Canvas state

`CanvasState` lives at the page level and is passed down to `VisualCanvas`. It holds equations, viewport ranges, highlighted coordinates, and the active quiz. The state is updated only by tool-call events — never by text events.

## Production deployment

The app runs on Node.js (required by the OpenAI SDK). Deploy to Vercel or any Node-capable host:

```bash
npm run build
npm start
```

Set `FEATHERLESS_API_KEY` (and optionally `FEATHERLESS_MODEL`) in your deployment environment — not in code.