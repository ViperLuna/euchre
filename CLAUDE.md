# Euchre: session notes for Claude

- Read `docs/DESIGN.md` (rules + decisions), `docs/NOTES.md` (scratchpad) and `ROADMAP.md` (status) first. Update them when plans change.
- The owner is "Viper". Collaborative project: Claude's input counts as much as theirs.
- Before pushing: `npx tsc --noEmit && npx vitest run && npx vite build`.
- Engine (`src/engine`) stays pure and JSON-serializable (no DOM, no network). Hand sorting/arranging is local UI state only.
- TURN credentials are never committed: `.env.local` locally, GitHub Actions secrets in CI. The repo is public.
- Browser checks: Playwright against `npx vite --port 5173`; `window.euchre` exposes the App for scripts (`.game`, `.canAct()`, `.dispatch()`).
- Don't change settled rules without asking.
