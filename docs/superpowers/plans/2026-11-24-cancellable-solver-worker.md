# Cancellable Solver Worker Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run exact problem solving outside the main thread, allow manual cancellation, and retry random generation when one attempt exceeds 10 seconds.

**Architecture:** A typed worker protocol separates request control from solving. The worker returns serializable problem data plus a pre-warmed `LineSolver` snapshot, so the main thread can construct `Game` without repeating expensive search. A request controller owns worker lifetime, request IDs, cancellation, stale-result rejection, and the random-request timer.

**Tech Stack:** TypeScript 5.7, Web Workers, Vite 6, Vitest 2

---

## Chunk 1: Serializable solver results

### Task 1: Define problem and worker protocol payloads

**Files:**
- Create: `src/core/solver-protocol.ts`
- Create: `tests/solver-protocol.test.ts`

- [x] **Step 1: Write failing tests for manual, random, cancel, completed, timed-out, cancelled, and failed message shapes.**
- [x] **Step 2: Run `npm test -- tests/solver-protocol.test.ts` and verify the missing module failure.**
- [x] **Step 3: Implement discriminated unions, request IDs, `ManualSolveInput`, and a `ProblemPayload` that excludes class instances.**
- [x] **Step 4: Run the focused test and verify green.**
- [x] **Step 5: Commit the protocol.**

### Task 2: Snapshot and restore `LineSolver`

**Files:**
- Modify: `src/core/line.ts`
- Modify: `src/core/problem.ts`
- Create: `tests/line-snapshot.test.ts`

- [x] **Step 1: Write a failing round-trip test comparing probability, opening moves, and one `probabilityFor` continuation before and after snapshot restoration.**
- [x] **Step 2: Run the test and verify failure because snapshot APIs are absent.**
- [x] **Step 3: Add structured-clone-safe `LineSolverSnapshot`, `snapshot()`, and `fromSnapshot()` without serializing temporary debug state.**
- [x] **Step 4: Add `problemToPayload()` and `problemFromPayload()`; verify that `Problem.line` is restored and no root recomputation is required.**
- [x] **Step 5: Run snapshot plus existing frontier tests and commit.**

## Chunk 2: Worker execution and request control

### Task 3: Implement the solver worker endpoint

**Files:**
- Create: `src/solver.worker.ts`
- Create: `tests/solver-worker.test.ts`

- [x] **Step 1: Write failing tests for manual problem construction, seeded random generation, exact completion payloads, and exception serialization.**
- [x] **Step 2: Run the focused test and verify the endpoint harness is missing.**
- [x] **Step 3: Extract a testable `handleSolverRequest()` and connect it to `self.onmessage`.**
- [x] **Step 4: Ensure cancellation is handled by worker termination rather than cooperative polling inside frontier recursion.**
- [x] **Step 5: Run focused tests and commit.**

### Task 4: Build the request controller

**Files:**
- Create: `src/solver-client.ts`
- Create: `tests/solver-client.test.ts`

- [x] **Step 1: Write failing fake-worker tests: accept matching completion, ignore stale completion, terminate on manual cancel, and replace the worker after termination.**
- [x] **Step 2: Add fake-timer tests proving manual solves have no 10-second timer.**
- [x] **Step 3: Add fake-timer tests proving random generation terminates at exactly 10,000 ms and silently starts a fresh request.**
- [x] **Step 4: Implement `SolverClient` with injected worker and timer factories.**
- [x] **Step 5: Run focused tests and commit.**

## Chunk 3: Main-thread integration

### Task 5: Connect manual solving and cancellation

**Files:**
- Modify: `index.html`
- Modify: `src/main.ts`
- Modify: `src/style.css`
- Create or modify: relevant UI tests if present

- [x] **Step 1: Add a failing DOM/controller test showing that applying a fixed deal starts a manual worker request and preserves the prior problem until completion.**
- [x] **Step 2: Add a failing test that `取消` terminates the request and leaves the prior game intact.**
- [x] **Step 3: Add the minimal cancel button, visible only during a manual solve; add no explanatory copy.**
- [x] **Step 4: Replace synchronous `problemFromHands` calls in the UI path with `SolverClient.solveManual()`.**
- [x] **Step 5: Verify completion restores the solver snapshot before constructing `Game`, then commit.**

### Task 6: Connect 10-second random retries

**Files:**
- Modify: `src/main.ts`
- Modify: `tests/solver-client.test.ts`

- [x] **Step 1: Write a failing integration test showing that a random timeout leaves the current problem unchanged and starts a new random request.**
- [x] **Step 2: Replace synchronous `generateProblem()` in `newProblem()` with the random worker request.**
- [x] **Step 3: Keep timeout/retry silent and keep the busy indicator active across retries.**
- [x] **Step 4: Verify a result before 10 seconds clears the timer and becomes the new problem.**
- [x] **Step 5: Run focused tests and commit.**

## Chunk 4: Verification

### Task 7: Full regression and build

**Files:**
- Modify: this plan to check completed steps

- [x] **Step 1: Run protocol, snapshot, worker, client, frontier, strategy-frontier, problem, and game tests.**
- [ ] **Step 2: Run full `npm test` and record pass/fail counts; allow known exact long-running cases to complete.**
- [x] **Step 3: Run `npm run build` and confirm the worker bundle is emitted.**
- [x] **Step 4: Run `git diff --check` and inspect `git status --short`.**
- [x] **Step 5: Commit verification updates.**

### Verification record (2026-11-24)

Focused set, all green (49 tests, 12.4 s):

```
dd 12 · belief 3 · frontier 8 · strategy-frontier 2 · solver-protocol 4
solver-worker 6 · solver-client 6 · problem-session 6 · line-snapshot 2
```

`tests/game.test.ts` also green: 5 tests, 152 s.

`npm run build` emits `dist/assets/solver.worker-*.js` (17.2 kB) — the worker is
bundled as a module worker.

Browser smoke test (`debug/ui_worker_smoke.py`, Playwright):

```
deep link ?n=KT83&s=AJ74&entries=inf&target=4  ->  4 墩 · 52.83%
新题 (random worker request)                    ->  4 墩 · 27.13%
cancel button hidden while idle                 ->  True
console errors                                  ->  none
```

Per-file suite timing (the reason Step 2 is still open):

```
dd / belief / frontier / strategy-frontier / solver-*   1–3 s
game.test.ts                                            152 s
problem.test.ts                                         > 30 min (aborted twice)
```

`tests/problem.test.ts` runs the exact strategy frontier on the benchmark
cases (`AQ86|93` target 2 in particular) and does not finish in half an hour,
so it cannot sit on the default `npm test` path. Recommended follow-up: split
it into an opt-in heavy suite (env flag) instead of weakening the assertions.
This needs a decision from the user before touching that file.
