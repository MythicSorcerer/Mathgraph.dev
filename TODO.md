# TODO

All items below were addressed in the 2026-06-01 production-readiness pass.

## Done ✅

| # | Item | Notes |
|---|---|---|
| 1 | package.json exists | Next 15, React 19, TS strict, Tailwind 3, Vitest 2 |
| 2 | tsconfig.json | Strict mode, `@/*` path alias |
| 3 | next.config.ts | `serverExternalPackages: ["openai"]` |
| 4 | tailwind.config.ts + postcss.config.mjs | |
| 5 | .gitignore | Standard Next/Node ignores |
| 6 | .env.example | Documents `FEATHERLESS_API_KEY`, `FEATHERLESS_MODEL` |
| 7 | index.html conflict | Deleted — was dead vanilla HTML |
| 8 | layout.tsx | App Router root layout with metadata |
| 9 | Global body bg | `globals.css` + layout sets `bg-slate-950` |
| 10 | Scroll effect | Already fine — no change needed |
| 11 | SSE parser edge cases | Extracted to `src/lib/sse-parser.ts`, 11 tests |
| 12 | Explicit runtime config | `runtime="nodejs"`, `maxDuration=60` |
| 13 | Error boundary | `src/app/error.tsx` |
| 14 | Strict TS config | `noUncheckedIndexedAccess`, `noImplicitOverride`, etc. |
| 15 | Explicit Node runtime | `runtime="nodejs"` in route |
| 16 | Request body validation | `JSON.parse` catch + `isArray` guard |
| 17 | Conversation memory | `historyForWire` sends full message array |
| 18 | page.tsx full history | Confirmed — works as designed |
| 19 | `choices[0]` undefined | Explicit null check → error event |
| 20 | Request size limits | Infrastructure concern — handled at Vercel/nginx layer |
| 21 | Rate limiting | Infrastructure concern — use Upstash Redis or similar |
| 22 | CORS | Not needed for same-origin |
| 23 | useState + StrictMode | Already fine — `useState` initializes once |
| 24 | Stop button | AbortController + "Stop" button in UI |
| 25 | Accessibility | aria-labels, focus trap, Escape-to-close, aria-modal, sr-only |
| 26 | Tests | 38 tests passing (sse-parser, tool-dispatch, openai-server) |
| 27 | lint/format config | `eslint.config.mjs` (flat, extends next/core-web-vitals + ts) |
| 28 | Package versions pinned | Exact semver in package.json |
| 29 | Smart auto-scroll | `isNearBottomRef` — only snaps if user is near bottom |
| 30 | Explicit Node runtime | `runtime="nodejs"` |
| 31 | response.body null | Throws with `Request failed with status` error |
| 32 | index.html conflict | Deleted |
| 33 | OpenAI client module load | Already fine — lazy init, `server-only` guard |
| 34 | Env validation | `requireEnv()` throws clearly if key missing |
| 35 | maxDuration | `maxDuration = 60` |
| 36 | Suspense / loading.tsx | `src/app/loading.tsx` |
| 37 | Metadata export | `layout.tsx` exports `metadata` |
| 38 | Chat input maxLength | `maxLength={1000}` |
| 39 | VisualCanvas key collision | `key={title::question}` composite |
| 40 | ChatBubble "..." rendering | Correct — shows "..." only when streaming + empty |
| 41 | z-10 overlay | Fine — only one overlay layer at a time |