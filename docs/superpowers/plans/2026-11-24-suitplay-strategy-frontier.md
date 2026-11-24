# SuitPlay Strategy Frontier Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reproduce SuitPlay's exact success rates with strategy frontiers, then automate East/West by uniformly sampling only globally optimal defensive cards.

**Architecture:** A focused frontier module represents per-layout outcomes, canonical strategy evaluations, union/product composition, and dominance pruning. `LineSolver` recurses into these frontiers and applies exact layout weights only at scoring time. A separate runtime policy extracts the globally optimal defensive support and supplies its probabilities to belief updates.

**Tech Stack:** TypeScript 5.7, Vitest 2, Vite 6

---

## Chunk 1: Frontier algebra

### Task 1: Vector dominance and canonicalization

**Files:**
- Create: `src/core/frontier.ts`
- Create: `tests/frontier.test.ts`

- [x] Write failing tests for duplicate collapse, strict dominance, incomparable vectors, and inactive-layout sentinels.
- [x] Run `npm test -- tests/frontier.test.ts`; verify failure because the module is absent.
- [x] Implement `StrategyEval`, `dominates`, `evaluationKey`, and `pruneFrontier` without probability weighting.
- [x] Run the focused tests and verify green.
- [x] Commit the frontier primitive.

### Task 2: Union and adversarial defensive choice

**Files:**
- Modify: `src/core/frontier.ts`
- Modify: `tests/frontier.test.ts`

- [x] Write failing tests showing union retains incomparable declarer alternatives and composition combines disjoint information branches.
- [x] Add a failing test where the same QJ layout may choose either Q or J after seeing the declarer's complete conditional strategy.
- [x] Run the focused tests and verify the new assertions fail.
- [x] Implement `unionFrontiers`, information-branch composition, and pointwise adversarial choice for overlapping defensive alternatives.
- [x] Run the focused tests and commit the green algebra.

## Chunk 2: Exact recursive evaluator

### Task 3: Synthetic imperfect-information game

**Files:**
- Create: `src/core/strategy-frontier.ts`
- Create: `tests/strategy-frontier.test.ts`

- [ ] Write the Q/J conditional-strategy test with weights 2.83, 2.83, and 3.39: both-finesse scores 5.66, both-drop scores 3.39, and either hybrid scores 2.83.
- [ ] Run the test and verify failure because the evaluator is absent.
- [ ] Implement terminal vectors, full declarer conditional policies, adversarial East/West card choice per layout, and memoization for the synthetic adapter.
- [ ] Verify that misleading defence survives and commit.

### Task 4: Connect `LineSolver`

**Files:**
- Modify: `src/core/line.ts`
- Modify: `tests/line.test.ts`
- Modify: `tests/problem.test.ts`

- [ ] Preserve the red `AKT82 | 64` and `AT98 | K432` benchmarks and add the zero-entry regression.
- [ ] Run the three focused regressions and record the expected failures.
- [ ] Replace scalar `bayesSearch` and mixed-atom local search with frontier recursion while preserving `probability()`, `probabilityFor()`, and `openingMoves()`.
- [ ] Score complete root vectors with `layoutWeights`; do not use weights for structural pruning.
- [ ] Make the focused regressions green.
- [ ] Remove obsolete belief-policy caches and local-search budgets, rerun focused tests, and commit.

## Chunk 3: Runtime defence and verification

### Task 5: Globally optimal runtime support

**Files:**
- Modify: `src/core/line.ts`
- Modify: `src/core/game.ts` only if required by the existing adapter
- Modify: relevant `tests/game*.test.ts`

- [ ] Write failing tests for equal Q/J selection, exclusion of dominated 9, and posterior mass conservation.
- [ ] Verify the tests fail for the missing support API.
- [ ] Expose globally optimal defensive support from the selected frontier.
- [ ] Implement uniform runtime probabilities over that support and Bayesian posterior updates using those probabilities.
- [ ] Run line and game tests and commit without adding interface text.

### Task 6: Full verification

**Files:**
- Modify: this plan to check completed steps

- [ ] Run focused frontier, strategy, line, problem, and game tests.
- [ ] Run full `npm test` and record the pass/fail count.
- [ ] Run `npm run build` and confirm exit code 0.
- [ ] Run `git diff --check` and inspect `git status --short`.
- [ ] Commit verification updates.
