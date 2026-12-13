# Defer proven trivialising defence — implementation plan

> For agentic workers: implement the approved scope in small tested slices; review the proof and integration before completion.

**Goal:** Prove mechanical continuations from legality-only support L and explore those defensive reactions last, preserving rational support and every defensive branch.

**Architecture:** A separate bounded public-information prover handles cashing and physically certain one-way finesses. It reconstructs L from the original layouts and public physical observations, never from rational H. The worker computes unchanged rational choices first, then annotates existing observation classes. Game keeps deterministic shuffling within priority tiers and retains all branch choices.

**Tech stack:** TypeScript, Vitest, existing solver worker and Python Playwright acceptance harness.

## Scope and invariants

- No UI copy or new displayed metric.
- No layout-specific hardcoded verdicts.
- L uses actual card ownership observations and voids, ignoring all rational exclusions.
- Proof carries a shared belief through every visible defender branch. No per-layout clairvoyant plan fusion, posterior probabilities or assumed defence randomisation.
- Elementary steps: proven winning cards, harmless low follows after a guaranteed partner winner, entry-safe transfers, and low leads towards guarded partner ranks when all threatening ranks are physically on the preceding defender's side.
- A positive certificate takes every remaining round against every legal defence. This is a conservative sufficient certificate of mechanical completion. Failure or budget exhaustion means unproved, never rational elimination.
- Keep all existing `allowed`, completeness flags, equivalence classes and branch representatives. A merged class is postponed only when every member has a positive L certificate.
- Prefer nontrivial reactions when they can still serve the current cooperation/betrayal aim. If the only currently goal-feasible reactions are trivial, preserve feasibility. Max/min success and trick tie-breaking remain the selection rule within the chosen tier.
- Default reaction and pending branch traversal both postpone proven trivial reactions. Preserve deterministic node shuffling and early-node priority within each tier.

## Slice 1: legality and proof kernel

Files: new `src/core/triviality.ts`, `tests/triviality.test.ts`.

- [x] Add red tests for K exposed in AQJT987/65; Q exposed under A in AKJT9/8765; East void allowing guaranteed repeated finesse; AKT83/5 after West Q/J retaining a real later decision.
- [x] Add L versus H counterexample, physical void filtering, exhausted-entry and budget tests.
- [x] Reconstruct L from all original layouts, observed ownership masks and public voids.
- [x] Implement a bounded shared-belief AND/OR proof using only elementary moves. Use exact public coarse-state memo and an immediate safe cash-run certificate.
- [x] Compare positive certificates with the existing route comparator / exhaustive defence on representative deals.

## Slice 2: worker annotation and selection

Files: `src/solver.worker.ts`, `src/core/rational-support.ts`, protocol/client/session types and worker tests.

- [x] Red test: narrowing H alone must not turn an unresolved legal situation into a trivial certificate.
- [x] Add optional internal `trivial` observations to the rational-support answer.
- [x] Classify existing raw legal reactions after rational search. Require all raw members of an existing merged observation class to prove triviality before postponing it.
- [x] Preserve allowed sets and existing branch representatives exactly; choose the current aim's best feasible reaction in the nontrivial tier when available.
- [x] Apply the same conservative annotation to the legal fallback without changing its allowed set or completeness.

## Slice 3: deterministic game traversal

Files: `src/core/game.ts`, branch-order and rational-decision tests.

- [x] Red tests: initial choice and next branches visit nontrivial classes first; trivial alternatives remain reachable; undo/restart preserve node priority metadata.
- [x] Keep the original deterministic shuffled indices. Apply priority separately, so a timeout changing a later proof verdict cannot renumber saved branches.
- [x] Retain preferred reaction semantics supplied by worker, with nontrivial tie preference.
- [x] Record postponed branch metadata in snapshots and pending-plan bookkeeping; prioritize ordinary pending branches before postponed ones, then earlier nodes, then existing deterministic shuffle.

## Verification and handoff

- [x] Build and focused proof/worker/game tests.
- [x] Full root suite excluding `.worktrees/**`.
- [x] Real browser: AQJT987/65 no longer starts with trivial K when a useful ordinary reaction exists; next branch still reaches K. Verify AKJT9/8765 Q and East-void handling and rollback.
- [x] Update AGENTS.md for the approved ordering rule, and HANDOFF.md with limits, evidence and timings.
- [x] Commit reviewed changes on the feature branch. No automatic merge or push for this feature.
