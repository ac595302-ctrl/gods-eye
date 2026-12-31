# Agent Workflow — Gods Eye Audit Fixes

Use this skill on every fix pass.

## Before starting a new pass

1. **Regression audit** — Re-read the previous pass diff and verify:
   - No broken imports, types, or closing tags
   - Fast-path / skip logic does not block the intended happy path (e.g. `client-fallback` blocking AI on rich snippets)
   - Shared bridges (mission snapshot, reader bundle, inbox drain) still teardown correctly
2. **Run verification** — `npm run lint` and `npm test` before commit
3. **Scope** — One realistic pass at a time; mark `[~]` partial when audit criteria are not fully met

## While implementing

- Minimal diffs; match existing code style
- Reuse existing utilities (`asyncPool`, `runPool`, bridges, caches) before adding new abstractions
- Prefer server-side coalescing + HTTP cache headers for duplicate fetch bugs
- Add or extend tests when behavior is non-obvious or easy to regress

## After every pass (required user-facing summary)

Always explain in the final response:

1. **What got fixed** — IDs and user-visible behavior
2. **How** — Files / mechanism (1–2 sentences each)
3. **Why it's an improvement** — Latency, correctness, safety, or maintainability


## Recommended pass order

1. Phase 0 security + spine
2. Secure Reader (SR-P*)
3. API performance (PERF-F*)
4. Phase 4 BUG-* backlog
5. Pass 3 app-specific (CC/INT/ALCO/UT-P3)

## Branch / PR conventions

- Branch: `cursor/<descriptive-name>-e916`
- Commit + push before PR
- Draft PR with summary table and verification commands
