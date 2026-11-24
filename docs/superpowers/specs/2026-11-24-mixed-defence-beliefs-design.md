# Exact Strategy Frontiers and Runtime Defence Policy

## Goal

Replace `LineSolver`'s scalar Bayesian approximation with the exact strategy-frontier algebra recovered from `SuitPlay.exe.c`, while keeping automated East/West card selection as a separate runtime policy.

No interface copy changes are part of this work.

## Two separate layers

### Solver layer

SuitPlay does not assign 50/50 probabilities to equal defensive cards. It builds sets of complete pure contingent strategies:

- terminal positions produce a trick-result vector indexed by hidden layout;
- North/South nodes merge alternative plays and retain non-dominated evaluations;
- East/West nodes form products of defensive branch strategies and retain all globally optimal continuations;
- exact layout weights are applied only after a complete result vector exists.

Reported success rates use the strongest compatible defence, not an average over tied cards.

### Runtime layer

The interactive game must actually choose an East/West card. It therefore takes the globally optimal support returned by the solver and samples uniformly inside that support. The posterior update uses the same policy probability.

Examples:

```text
QJ   -> {Q: 1/2, J: 1/2}
QJ9  -> {Q: 1/2, J: 1/2, 9: 0} when 9 is strategically dominated
```

Uniform sampling is a project behavior rule, not part of SuitPlay's success-rate algorithm. Double-dummy equality alone does not put a card in the support.

## Recovered SuitPlay structure

- `FUN_00481c9c`: exact integer layout weights.
- `FUN_004850ac` and `FUN_00485464`: North/South legal-play enumeration.
- `FUN_004851f4` and `FUN_00485694`: West/East legal-play enumeration.
- `FUN_00484df0`: strategy-set merge and dominance pruning.
- `FUN_00484ec4`: Cartesian combination of strategy sets.
- `FUN_004878b8`: weighted cumulative target probabilities.

RTTI strings identify `TEval`, `TTerm`, `TFactor`, `TStratSet`, and `TProbStrat`.

## Project representation

### Outcome vector

`OutcomeVector` is indexed by hidden layout. Each active entry stores the final North/South trick count; inactive layouts use a sentinel and do not participate in dominance comparisons.

### Strategy evaluation

`StrategyEval` contains an outcome vector plus canonical observation/factor information sufficient to ensure that one visible North/South history uses one continuation. The port may use immutable keys instead of Delphi linked lists.

### Structural operations

- North/South decision: union child frontiers and prune dominated evaluations.
- East/West decision: combine all legal defensive branch frontiers by Cartesian product, then prune.
- Dominance is structural and unweighted.
- Double-dummy values may order work but never filter legal defensive cards.

### Root scoring

For target `t`:

```text
successWeight(v, t) = sum(weight[i] where v[i] >= t)
```

The best North/South strategy maximizes this weight against the retained defensive strategy set.

### Runtime support

For the actual public node and actual defender holding, return every card that occurs in a globally optimal defensive continuation. Remove dominated cards before randomization. Sample uniformly, and update the weighted belief with that exact conditional probability.

## Performance bounds

- Canonicalize states and evaluations for memoization.
- Use compact typed arrays for outcome vectors.
- Collapse duplicates before pairwise dominance checks.
- Prune after every union/product step.
- Add no silent fallback to the old approximation.
- Keep the current public API and add no UI text.

## Acceptance tests

- `AKT82 | 64`, target 4: `50.0621%`.
- `AKT82 | 64`, target 3: `90.7764%`.
- `AT98 | K432`, target 4: `9.0435%`.
- `KT83 | AJ74`, target 4 opening values: A/4 `52.8261%`, 7 `42.3913%`, J `50%`. The previous `42.9565%` combined incompatible success sets.
- `AQJT987 | 65`, zero North entries: East's `K2` duck remains eligible although taking the king is double-dummy superior.
- Runtime `QJ` support samples Q/J equally; `QJ9` may exclude 9.
- Existing problem-generation and game tests remain green.

## Non-goals

- No continuous mixed-strategy equilibrium solver.
- No UI redesign or explanatory copy.
- No literal port of Delphi memory-management code.
