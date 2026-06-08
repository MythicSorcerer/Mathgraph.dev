# MathGraph TODO

Planned features for the MathGraph AI STEM tutor, organized by effort and impact. Judging criteria: creativity, feasibility, technical depth, and real-world impact.

---

## Completed (prior sessions)

- [x] Add LaTeX rendering (markdown + KaTeX math)
- [x] Add response time indicator after messages
- [x] Add thinking indicator ("Thinking..." while waiting)
- [x] Add quiz reopen button after closing
- [x] Fix LaTeX in quiz results (Your answer / Correct)
- [x] Fix slow chat API (eliminate double-call pattern)
- [x] Add Cerebras API as primary provider with tool-call parsing
- [x] Switch AI provider at runtime via UI selector

## Completed This Session (session 2)

- [x] Wrong-answer explanations — AI explains why an incorrect quiz answer is wrong, not just what the right one is
- [x] Step-by-step reveal — worked solutions are shown one step at a time, reducing cognitive overload
- [x] Formula sheet — a reference panel of relevant formulas surfaced during a session

## Completed This Session (session 3)

- [x] Graph auto-renders — system prompt strengthened to always call render_graph for any equation
- [x] Show thinking indicator during Cerebras reasoning phase — already functional via isThinking; prompts strengthened
- [x] Session Export — "↓ Export session" button downloads full chat + formula sheet + quiz history as markdown
- [x] Spaced Repetition — quiz results persisted to localStorage with timestamps; topics scored < 60% surface as review prompts on the welcome screen
- [x] Image Input — camera/file button in composer; base64-encoded image attached to message and sent as vision content part to the AI API
- [x] Physics Simulations — animated Canvas projectile motion + pendulum components; triggered by `run_simulation` tool call from the AI with configurable angle, velocity, gravity, arm length, and damping

---

## Future Ideas

### Print Stylesheet for Session Export

A `window.print()` flow with a dedicated print CSS that renders the session cleanly on paper, with KaTeX equations preserved.

### SM-2 Spaced Repetition

Replace the simple 60% threshold with the SM-2 algorithm to compute optimal review intervals per topic.

### Chemistry / Orbital Simulations

Bohr model diagrams, electron orbital visualizations, and molecular geometry using Canvas or a dedicated chemistry library.

### Collaborative Sessions

Share a session URL so a student and tutor can work through problems together in real time.
