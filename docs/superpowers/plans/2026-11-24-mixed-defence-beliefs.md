# Mixed Defence Beliefs Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the honest line solver use Bayesian weighted beliefs and adversarial mixed defensive supports, matching SuitPlay without leaking hidden layouts through deterministic equal-card choices.

**Architecture:** Add a small immutable weighted-belief module, then convert `LineSolver` from index sets and absolute integer weights to normalized posterior masses and probability-valued recursion. Defender nodes consider every legal card and optimize a per-layout non-empty support; mass is split uniformly inside the support and recombined by observation. Expose the selected mixed branches so `Game` updates the same posterior instead of maintaining only an unweighted layout set.

**Tech Stack:** TypeScript, Vitest, existing bit-mask card model and minimax solver.

---

## Chunk 1: Bayesian belief primitives and red acceptance tests

### Task 1: Lock the two reported failures

**Files:**
- Modify: `tests/problem.test.ts`

- [ ] **Step 1: Change the AKT82 target-4 benchmark to the SuitPlay value**

Change the expected value for `AKT82 | 64`, target 4, from `0.51677` to `0.500621`.

- [ ] **Step 2: Add the AT98 regression**

```ts
it('does not splice SuitPlay A and B lines for AT98 opposite K432', () => {
  const problem = problemFromHands(hand('AT98'), hand('K432'), Infinity, SOUTH, 4);
  expect(problem).not.toBeNull();
  expect(problem!.successRate).toBeCloseTo(0.090435, 5);
});
```

- [ ] **Step 3: Run the focused tests and verify RED**

Run:

```bash
npx vitest run tests/problem.test.ts -t "AKT82|does not splice"
```

Expected: AKT82 reports about `0.516770`; AT98 reports about `0.096087`.

### Task 2: Add weighted-belief primitives

**Files:**
- Create: `src/core/belief.ts`
- Create: `tests/belief.test.ts`

- [ ] **Step 1: Write failing mass and posterior tests**

Cover:

```ts
expect(totalMass(initialBelief([5, 6]))).toBeCloseTo(1);

// Layout 0 is singleton Q with mass 5/11 and always plays Q.
// Layout 1 is QJ with mass 6/11 and mixes Q/J equally.
const branches = splitBelief(belief, [support('Q'), support('Q', 'J')]);
expect(branches.Q.posterior.massOf(0)).toBeCloseTo(5 / 8);
expect(branches.J.posterior.massOf(0)).toBe(0);
expect(sumBranchMass(branches)).toBeCloseTo(1);
```

Also test canonical keys and zero-mass removal.

- [ ] **Step 2: Run the new test and verify RED**

Run `npx vitest run tests/belief.test.ts`.

- [ ] **Step 3: Implement the minimal belief API**

Use these public shapes:

```ts
export interface BeliefEntry { index: number; mass: number }
export type Belief = readonly BeliefEntry[];
export type CardSupport = readonly (Card | null)[];

export function initialBelief(weights: readonly number[], indices?: readonly number[]): Belief;
export function normalizeBelief(entries: readonly BeliefEntry[]): Belief;
export function beliefKey(belief: Belief): string;
export function splitBelief(
  belief: Belief,
  supports: ReadonlyMap<number, CardSupport>,
): Map<string, { card: Card | null; mass: number; posterior: Belief }>;
```

Normalize supports by removing duplicates and sorting. Split a layout uniformly across its selected support. Canonicalize masses at 12 significant decimal digits for keys.

- [ ] **Step 4: Run the belief tests and verify GREEN**

Run `npx vitest run tests/belief.test.ts`.

- [ ] **Step 5: Commit the primitives and red acceptance tests**

```bash
git add src/core/belief.ts tests/belief.test.ts tests/problem.test.ts
git commit -m "test: specify Bayesian mixed defence"
```

## Chunk 2: Convert LineSolver to weighted probabilities

### Task 3: Replace internal index beliefs

**Files:**
- Modify: `src/core/line.ts`
- Modify: `tests/belief.test.ts`

- [ ] **Step 1: Add a focused LineSolver posterior test**

Construct a tiny two-layout position where a public defender card removes one layout and assert that `probabilityForBelief` uses the supplied posterior masses rather than the original `layoutWeights`.

- [ ] **Step 2: Verify the test fails**

Run `npx vitest run tests/belief.test.ts`.

- [ ] **Step 3: Introduce weighted public hooks**

Add:

```ts
probabilityForBelief(belief: Belief, state: LineState): number;
successBelief(belief: Belief, state: LineState): Belief;
initialBelief(indices?: readonly number[]): Belief;
```

Keep `probabilityFor(indices, state)` temporarily as a compatibility wrapper that conditions the initial weighted prior on the supplied indices.

- [ ] **Step 4: Convert recursive values to normalized probabilities**

Change `search`, `northSouthValue`, `defenderValue`, and `winSet`/replacement to accept `Belief`. Terminal success returns `1`, terminal failure `0`. Defender branches recombine as:

```ts
sum += branch.mass * search(branch.posterior, pushedState);
```

NS nodes still take the maximum child probability.

- [ ] **Step 5: Replace belief portions of memo keys**

Use `beliefKey(belief)` plus the existing card-state suffix. Ensure identical normalized posteriors reuse memo entries.

- [ ] **Step 6: Run unit and existing line-facing tests**

Run:

```bash
npx vitest run tests/belief.test.ts tests/problem.test.ts
```

At this checkpoint the new acceptance cases may remain red; all old unaffected tests must stay green.

### Task 4: Optimize mixed defender supports over all legal cards

**Files:**
- Modify: `src/core/line.ts`
- Modify: `tests/belief.test.ts`

- [ ] **Step 1: Write three failing policy tests**

Test through a small exported pure helper or a minimal `LineSolver` position:

1. `QJ` selects support `{Q,J}` and produces half-mass observations.
2. `QJ9` selects `{Q,J}` when adding `9` raises declarer's Bayesian value.
3. A non-double-dummy-minimal card remains eligible and wins when pooling lowers the Bayesian value.
4. The concrete zero-entry duck case: North `AQJT987`, South `65`, West `43`, East `K2`, target 7. Taking `K` has the smaller double-dummy declarer value, but the Bayesian defence keeps/chooses `2`; declarer repeats the finesse and the pinned actual layout ends with one North/South trick.

- [ ] **Step 2: Verify RED**

Run `npx vitest run tests/belief.test.ts`.

- [ ] **Step 3: Replace `defenderOptions` with all legal actions**

Return every remaining card (or only `null` when void). Compute double-dummy values only for action ordering.

- [ ] **Step 4: Represent a defender policy as supports**

```ts
type DefenderPolicy = Map<number, CardSupport>;
```

Start from singleton supports ordered by the double-dummy heuristic. Cache the selected policy by weighted belief and line state.

- [ ] **Step 5: Add support evaluation**

Use `splitBelief` to build observable branches. Evaluate each branch with its posterior and public pushed card, then sum branch-mass-weighted child values.

- [ ] **Step 6: Add bounded exact enumeration and local edits**

- Enumerate all non-empty support subsets only while the product stays under the exact threshold.
- For larger nodes, test deterministic add/remove/replace neighbors.
- Charge exact and local work to their existing independent budgets.
- Never accept an edit that increases defender value.

- [ ] **Step 7: Verify policy tests GREEN**

Run `npx vitest run tests/belief.test.ts`.

- [ ] **Step 8: Verify the two acceptance cases**

Run:

```bash
npx vitest run tests/problem.test.ts -t "AKT82|does not splice"
```

Expected: 50.0621% and 9.0435%.

- [ ] **Step 9: Commit the solver conversion**

```bash
git add src/core/line.ts src/core/belief.ts tests/belief.test.ts tests/problem.test.ts
git commit -m "fix: use Bayesian mixed defence policies"
```

## Chunk 3: Share weighted posteriors with the game

### Task 5: Make Game retain a weighted belief

**Files:**
- Modify: `src/core/game.ts`
- Modify: `tests/game.test.ts`
- Modify: `src/core/line.ts`

- [ ] **Step 1: Write failing game posterior tests**

Assert:

- observing `Q` from a singleton/QJ mixture leaves the singleton posterior at 62.5%;
- `possible` still lists every layout with non-zero posterior mass;
- restart restores the original weighted prior;
- an optimal NS move rate equals `LineSolver.probabilityForBelief`.

- [ ] **Step 2: Verify RED**

Run `npx vitest run tests/game.test.ts`.

- [ ] **Step 3: Add weighted state without breaking the public count**

Store a private `belief: Belief`. Keep `possible` synchronized as the non-zero-mass layout indices for existing UI/tests. Initialize and restore it from `line.initialBelief()`.

- [ ] **Step 4: Expose selected defence branches from LineSolver**

Add a read-only method returning the cached optimal observable branches for a defender state:

```ts
defenceBranches(belief: Belief, state: LineState): readonly DefenceBranch[];
```

Each branch contains the public card, branch probability, and normalized posterior.

- [ ] **Step 5: Use the shared policy in automatic defence**

Replace `choiceForDefence`'s independent double-dummy/unweighted calculation. Select a branch using the existing deterministic branch machinery, play its card, and set `belief` to its posterior.

- [ ] **Step 6: Replace `successSet` game decisions**

Use `successBelief` and weighted success probability. Cooperation retains successful mass; refutation chooses a positive losing-mass layout. Do not collapse fractional mass merely because the same layout also appears in another observable branch.

- [ ] **Step 7: Verify game tests GREEN**

Run `npx vitest run tests/game.test.ts`.

- [ ] **Step 8: Commit game integration**

```bash
git add src/core/game.ts src/core/line.ts tests/game.test.ts
git commit -m "fix: keep Bayesian belief during play"
```

## Chunk 4: Regression, documentation, and performance

### Task 6: Reconcile all benchmark values

**Files:**
- Modify: `tests/problem.test.ts`
- Modify: `HANDOFF.md`

- [ ] **Step 1: Run every recorded benchmark script**

```bash
node node_modules/vite-node/vite-node.mjs debug/wire_check.ts
node node_modules/vite-node/vite-node.mjs debug/aq86.ts
node node_modules/vite-node/vite-node.mjs debug/akt82.ts
node node_modules/vite-node/vite-node.mjs debug/at98_contrib.ts
```

- [ ] **Step 2: Investigate every changed value**

Do not update a test merely to match output. Confirm changes are explained by corrected Bayesian mixing and compare with SuitPlay evidence.

- [ ] **Step 3: Update accepted test values and HANDOFF**

Record the corrected model, current residuals, test count, and any performance change. Do not add UI copy.

### Task 7: Full verification

**Files:**
- Verify only

- [ ] **Step 1: Run formatting/diff checks**

Run `git diff --check`.

- [ ] **Step 2: Run the complete test suite**

Run `npm test`; require zero failures.

- [ ] **Step 3: Run the production build**

Run `npm run build`; require exit code 0.

- [ ] **Step 4: Review the final diff**

Confirm only mixed-belief solver, game integration, tests, and handoff documentation changed. Preserve unrelated working-tree changes.

- [ ] **Step 5: Commit the verified result**

```bash
git add src/core/belief.ts src/core/line.ts src/core/game.ts tests/belief.test.ts tests/problem.test.ts tests/game.test.ts HANDOFF.md
git commit -m "fix: model mixed defence information"
```
