# Mixed Defence Beliefs Design

## Goal

Replace the deterministic `layout -> defender card` policy in `LineSolver` with a weighted mixed policy. The solver must evaluate defence by its full effect on both tricks and information, so the declarer updates a Bayesian posterior after every observed card.

No interface text changes are part of this work.

## Current failure

`LineSolver.defenderOptions` first keeps only double-dummy-minimal cards, then `defenderValue` assigns exactly one surviving card to each hidden layout. This creates two errors:

1. A layout such as East holding `QJ` cannot split its probability mass between playing `Q` and `J`. A fixed low-card choice leaks whether an observed honour is singleton or doubleton.
2. A card that is worse double-dummy can still be the best imperfect-information defence when it pools layouts and denies declarer useful information. Filtering it out before Bayesian evaluation is unsound.

These errors produce impossible hybrid lines:

- `AKT82 | 64`, target 4: current 51.6770%, SuitPlay 50.0621%.
- `AT98 | K432`, target 4: current 9.6087%, SuitPlay 9.0435%.

They can also exclude the strategically best card entirely. With North `AQJT987`, South `65`, zero North entries, actual West `43`, East `K2`, and a seven-trick target, East has two relevant responses to South's first finesse:

- taking `K` is double-dummy best and limits North/South to six tricks;
- ducking `2` is double-dummy worse and appears to allow seven tricks.

Under incomplete information, however, the duck pools East `Kx` with the only apparent winning hypothesis, West `Kxx`. Declarer must return to South for a second finesse. In the actual East-`Kx` layout the finesse loses, South becomes void with no North entry, and North/South finish with only the first trick. The mixed-information solver must therefore keep the duck available even though double-dummy ordering ranks it below taking the king.

## Selected approach

Use weighted beliefs and discrete mixed supports.

### Weighted belief

A belief contains a normalized probability mass for every still-possible layout. Initial masses come from `layoutWeights`. A defender observation creates one branch per visible card:

```text
branchMass(card) = sum(layoutMass * policyProbability(layout, card))
posterior(layout | card) =
  layoutMass * policyProbability(layout, card) / branchMass(card)
```

This is Bayes' rule directly. Search values become success probabilities relative to the normalized belief rather than integer weight totals.

### Defender mixed policy

At a defender node, every legal card is eligible; double-dummy values may order the search but must not remove a card.

For each layout, a policy selects a non-empty support of legal cards and assigns equal probability inside that support. Examples:

```text
QJ layout  -> { Q: 1/2, J: 1/2 }
QJ9 layout -> { Q: 1/2, J: 1/2, 9: 0 }
```

The support itself is adversarially optimized. Therefore equal double-dummy trick counts do not imply equal mixing: `9` is excluded when its observation helps declarer more than `Q/J`.

Small joint policy spaces are enumerated exactly. Larger nodes use deterministic local search over support edits:

- add one legal card to a support;
- remove one card while keeping the support non-empty;
- replace one card with another.

An edit is accepted only when the total Bayesian continuation value falls. Deterministic node seeding preserves reproducibility.

### Declarer response

North/South still select a pure best response at each posterior belief. Because the belief carries fractional masses, observing `Q` from a possible `QJ` holding no longer proves that `Q` was singleton.

### Memoization

State keys include the normalized belief mass vector. Masses are canonicalized to fixed precision before key construction so equivalent Bayes posteriors share cache entries. Branch mass is kept outside the normalized child key and multiplies the child probability when branches are recombined.

### Game integration

The game must retain the weighted posterior, not only a set of layout indices. Public counts can still report layouts with non-zero mass. Defence animation selects a card from the chosen mixed support and then updates the game belief to the corresponding posterior.

`successSet` must be replaced or supplemented by a weighted result; a layout may contribute fractional mass through different defence observations, so a plain `number[]` cannot represent the policy faithfully.

## Safety and performance bounds

- Keep the existing per-public-call work budgets.
- Exact enumeration remains limited to small products.
- Large-node support search is deterministic and bounded.
- All probability mass is checked for conservation within a small tolerance.
- Zero-mass layouts are removed from branch processing.
- Double-dummy values are permitted only as ordering and safe upper-bound information, never as a legality filter.

## Tests

### Bayesian unit tests

- A `QJ` layout split over `Q/J` contributes half its mass to each observation.
- With singleton prior weight 5 and doubleton prior weight 6, observing either honour gives singleton posterior `5 / (5 + 6/2) = 62.5%`.
- A `QJ9` layout may choose support `{Q,J}` and assign zero probability to `9`.
- A non-double-dummy-minimal card can win when its pooling value lowers declarer's Bayesian continuation value.
- In the `AQJT987 | 65`, zero-entry example, East holding `K2` may duck the `2`; declarer's Bayesian best response repeats the finesse and the actual layout finishes with one North/South trick.
- Every mixed split conserves total mass.

### Acceptance cases

- `AKT82 | 64`, target 4, South lead: 50.0621%; after West plays `3/5/7`, North chooses `T`.
- `AT98 | K432`, target 4, South lead: 9.0435%; no A/B hybrid success set.
- Existing KT83 opening values remain A/4 = 52.8261%, 7 = 42.9565%, J = 50%.
- Recheck all other recorded SuitPlay benchmarks and document any intentional movement caused by the corrected model.

### Full verification

- `npm test`
- `npm run build`
- all debug benchmark scripts

## Non-goals

- Arbitrary unequal continuous mixing is not included in this iteration. The policy chooses a support and mixes uniformly within it.
- No UI redesign or explanatory interface copy.
- No flat-table performance rewrite in the same change.
