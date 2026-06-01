# Production Readiness — Mathgraph.dev

**Date:** 2026-06-01
**Scope:** Standard scaffold + code hardening + small test suite (Vitest)

## Stack pinned

| Tool | Version | Why |
|------|---------|-----|
| Next.js | `^15.0.0` | App Router, stable since Oct 2024 |
| React | `^19.0.0` | Ships with Next 15 |
| TypeScript | `^5.6.0` | Strict mode |
| Tailwind CSS | `^3.4.0` | v3 stays simple; v4 has config-breaking changes |
| OpenAI SDK | `^4.70.0` | Already used by the route — keep the same import surface |
| Vitest | `^2.1.0` | Zero-config, fast, native TS |
| server-only | `^0.0.1` | Marks the OpenAI client as never-bundleable |
| Node | `>= 20.0.0` | Required by Next 15 |

## File plan

### New files (scaffold)
- `package.json` — deps + scripts (`dev`, `build`, `start`, `lint`, `typecheck`, `test`)
- `tsconfig.json` — strict, `@/*` path alias matches the existing imports
- `next.config.ts` — minimal; no custom webpack needed
- `next-env.d.ts` — Next's generated types reference
- `tailwind.config.ts` — content paths under `src/`
- `postcss.config.mjs` — tailwindcss + autoprefixer
- `src/app/globals.css` — `@tailwind base/components/utilities` + body styles
- `src/app/layout.tsx` — root layout, metadata, imports globals.css
- `.gitignore` — standard Next/Node ignores
- `.env.example` — documents `FEATHERLESS_API_KEY`, `FEATHERLESS_MODEL`

### New files (refactor for testability)
- `src/lib/sse-parser.ts` — pure `readSseEvents(stream)` async generator
- `src/lib/tool-dispatch.ts` — pure `applyToolCall(prev, name, args)` returning next `CanvasState`
- `src/lib/openai-server.ts` — wraps the OpenAI client behind `import 'server-only'`

### Modified files
- `src/app/page.tsx` — uses extracted `sse-parser` + `tool-dispatch`; adds `AbortController` + Stop button; auto-scroll only when user is near the bottom; `maxLength` on the input; `aria-label`s
- `src/components/VisualCanvas.tsx` — `role="dialog"` + `aria-modal="true"` + Escape-to-close + focus trap on the quiz overlay
- `src/app/api/chat/route.ts` — `export const runtime = 'nodejs'`, `export const maxDuration = 60`; imports from `openai-server.ts`; env validation at module load; try/catch wraps each OpenAI call; `Cache-Control: no-store` on the response

### New files (tests)
- `vitest.config.ts` — minimal, uses `node` env (no jsdom needed)
- `src/lib/__tests__/sse-parser.test.ts` — feed it a fake stream of SSE bytes, assert events come out in order across chunk boundaries
- `src/lib/__tests__/tool-dispatch.test.ts` — assert each tool name produces the expected state shape (render_graph, trigger_checkpoint_quiz, highlight_graph_coordinate, plus an unknown-tool no-op)
- `src/lib/__tests__/openai-server.test.ts` — assert the module throws on missing `FEATHERLESS_API_KEY` (env-var behavior)

### Deleted files
- `index.html` (root) — vanilla HTML landing page; Next.js ignores it and `next build` will warn. README already advertises the app itself.

## Key design decisions

1. **Pure-function extraction for testability.** The SSE parser, tool dispatcher, and OpenAI client init all become pure or near-pure modules in `src/lib/`. This lets Vitest exercise them without spinning up a Next dev server or mocking the fetch layer.

2. **AbortController in the page, not the route.** Cancellation belongs to the caller; the page owns the `AbortSignal` and passes it to `fetch`. The route just respects the connection dropping.

3. **Env validation at module load.** The OpenAI client module throws immediately if `FEATHERLESS_API_KEY` is missing. The route handler surfaces that as an `error` SSE event. Fail fast beats "works locally, breaks in prod."

4. **Auto-scroll only near bottom.** Track whether the chat is scrolled within ~100px of the bottom. If yes, snap to the new message; if no, leave the user where they are (they're reading history).

5. **Focus trap in the quiz overlay.** While `state.quiz.isActive`, Tab cycles within the card. Escape closes the quiz by calling `setState` to flip `isActive` to `false`. Focus returns to the chat input on close.

## Out of scope (explicitly)
- CI / CD config
- Rate limiting / abuse protection
- Sentry / observability
- Auth
- Docker / non-Vercel deploy
- E2E tests (Playwright) — only unit tests for the lib layer
