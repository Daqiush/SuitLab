# Rational defence history implementation plan

> **For agentic workers:** Implement this plan in order, with focused tests at each step. The existing approved specification is `docs/superpowers/specs/2026-11-25-rational-defence-history-design.md`.

**Goal:** Select one history-compatible rational defensive layout that realizes the computed training verdict, and stop with distinct warnings when this is impossible.

**Architecture:** Keep the line solver responsible for declarer success rates. Add an exact per-layout continuation comparator for complete conditional declarer plans, then use it to record rational defensive actions at the time they occur. A separate continuation selector filters the frozen support set and pins one layout. The UI only renders the resulting state.

**Tech Stack:** TypeScript, Vitest, Vite.

---

### Task 1: Computed decision baselines

**Files:** `tests/rational-defence-regression.test.ts`, `src/core/line.ts`, `src/core/game.ts`

- [ ] Add tests for `AQJT987 | 65`, targets 7 and 6, checking both action rates and optimality from the line solver, without checking route names in implementation.
- [ ] Add a test for `AKT83 | 52`, unlimited North entries, target 4, checking 8 versus T after South leads low.
- [ ] Run the focused tests and repair only solver defects demonstrated by them. Retain exact integer or weighted comparisons; do not compare rounded percentages.

### Task 2: Exact route comparator

**Files:** create `src/core/route-comparator.ts`, create `tests/route-comparator.test.ts`, inspect `src/core/line.ts` and `src/core/dd.ts`.

- [ ] Express a complete declarer plan as decisions keyed only by observable history, with an explicit definition for plans whose expected observation branch cannot occur in a layout.
- [ ] Test per-layout A/B outcomes against every SuitPlay row in the approved specification. Include `W43 / EK2` and the three currently mismatched rows.
- [ ] For each fixed layout, enumerate legal defensive continuations and compute the worst pair `(target reached, final NS tricks)` under a complete plan. Cache by layout, public state, and plan state.
- [ ] Do not substitute `DoubleDummySolver.solve()` or `LineSolver.successSet()` for this comparator; either would change the information available to declarer.

### Task 3: Frozen rational history support

**Files:** create `src/core/rational-support.ts`, create `tests/rational-support.test.ts`, modify `src/core/game.ts`.

- [ ] Before each defensive card, compare its continuation vector over every still-possible complete declarer plan. Remove a card only when another legal card weakly improves all entries and strictly improves one.
- [ ] Record the public node signature, support before the card, legal cards, undominated cards, and observed card. Filter `H` by legality and rationality at that time.
- [ ] Snapshot and restore `H` and the frozen records on undo; reset them on restart and branch replay. Never re-evaluate an older defensive card after a later declarer choice.
- [ ] Test `W43 / EK2`, `Kx` versus `Kxxx` after West plays K, and undo/restart/branch invariants.

### Task 4: Pin a layout and distinguish warnings

**Files:** modify `src/core/game.ts`, `src/core/game-host.ts`, `src/main.ts`; create `tests/game-continuation.test.ts`.

- [ ] At a declarer decision, compare the chosen action's exact computed rate with the best rate. Search only `H` for a layout whose full continuation can realize the corresponding actual target outcome.
- [ ] Pin the chosen layout for the rest of the deal. All later defensive cards must be legal in that layout, with the saved defeating continuation when appropriate.
- [ ] When `H` is empty, stop with `无合理分布。`; when `H` is nonempty but the desired outcome set is empty, stop with `分布无法继续题意。`. Do not overwrite the computed optimality verdict.
- [ ] Test both warning branches end to end, including no further automatic cards, undo, restart, and serialized `GameHost` view. Keep the UI copy exactly as approved.

### Task 5: Verification

- [ ] Run the focused test files, `npm run build`, and `git diff --check`.
- [ ] Update `HANDOFF.md` with what is implemented, what remains, and concrete unresolved comparator cases; distinguish proven behavior from hypotheses.
- [ ] Inspect the final diff for card-specific conditionals and accidental UI copy.
