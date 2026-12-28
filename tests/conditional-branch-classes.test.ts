import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { EAST, SOUTH, WEST } from '../src/core/dd';
import { Game } from '../src/core/game';
import { extractPlan } from '../src/core/plan-extract';
import { problemFromHands, problemToPayload } from '../src/core/problem';
import { distinctConditionalObservations } from '../src/core/rational-support';
import { layoutWeights } from '../src/core/line';
import { createSolverRegistry } from '../src/solver.worker';

describe('defensive branches use the conditional result table', () => {
  const setup = (forceRootFallback = true) => {
    const problem = problemFromHands(hand('AQJ763'), hand('95'), 1, SOUTH, 6);
    if (!problem?.line) throw new Error('missing deal');
    const registry = createSolverRegistry({ conditionalBudget: {
      maxMemoStates: 200_000,
      maxWitnessNodes: 300_000, maxMillis: 20_000,
    } });
    const solverId = registry.store(problem.line, problemToPayload(problem));
    const fallbackRegistry = createSolverRegistry({ conditionalBudget: {
      maxMemoStates: 1, maxWitnessNodes: 300_000, maxMillis: 20_000,
    } });
    const fallbackSolverId = fallbackRegistry.store(problem.line, problemToPayload(problem));
    const game = new Game(problem);
    game.routeAuthoritative = true;
    game.dynamicDefence = true;
    const answer = () => {
      const input = game.rationalInput();
      const { instanceId, version, ...request } = input;
      const root = forceRootFallback && input.trick.length === 1 &&
        input.westPlayed === 0 && input.eastPlayed === 0;
      const engine = root ? fallbackRegistry : registry;
      return { ...engine.rationalSupport({ solverId: root ? fallbackSolverId : solverId,
        ...request, aim: game.defenceAim }),
        instanceId, version, indices: input.possible };
    };
    const observe = (card: number | null) =>
      expect(game.applyDefensiveObservation({ ...answer(), card })).toBe(true);
    return { game, answer, observe, problem, registry, solverId };
  };

  it('uses the newly complete first-West proof and freezes it through later observations and undo', () => {
    const { game, answer, observe, problem } = setup(false);
    const initialRate = game.measureRate();
    game.play(false, 3);
    const west = answer();
    expect(west.complete).toBe(true);
    expect(new Set(west.branches)).toEqual(new Set([11, 0, 6, 8]));
    const legalKing = problem.layouts.flatMap((h, i) => h[WEST] & hand('K') ? [i] : []);
    observe(11);
    const supported = game.rationalLayouts();
    expect(supported).toHaveLength(4);
    expect(legalKing).toHaveLength(16);
    expect(supported.every((i) => legalKing.includes(i))).toBe(true);
    const frozen = game.rationalEvents()[0];
    game.play(true, 12);
    const east = answer();
    expect(east.complete).toBe(true);
    expect(east.branches).not.toContain(null); // Eliminated by the frozen first-West proof.
    observe(8);
    expect(game.rationalEvents()[0]).toEqual(frozen);
    expect(game.measureRate()).toBe(initialRate); // Defence observations do not debit the ledger.
    expect(game.refutation).toBeNull();
    expect(game.undoCard()).toBe(true);
    expect(game.rationalLayouts()).toEqual(supported);
    expect(game.rationalEvents()).toHaveLength(1);
  });

  it('keeps T distinct from lower spots and merges 2/4 in the complete table', () => {
    const { game, answer, observe, problem, registry, solverId } = setup();
    game.play(false, 3); // South 5
    const uncertainWest = answer();
    expect(uncertainWest.complete).toBe(false); // explicitly exercise conservative root fallback
    expect(new Set(uncertainWest.branches)).toEqual(new Set(uncertainWest.allowed.flat().filter(card => card !== null)));
    observe(11); // West K
    game.play(true, 12); // North A
    expect(game.currentSeat).toBe(EAST);
    const east = answer();
    expect(east.complete).toBe(true);
    expect(east.trivial).toContain(8); // Dropping T makes this continuation mechanical.
    expect(east.recommended).not.toContain(8); // Keep it, but explore it later.
    expect(new Set(east.branches)).toEqual(new Set([0, 6, 8]));
    const input = game.rationalInput();
    const weights = layoutWeights(problem.north, problem.south, problem.layouts);
    const live = input.possible.map((index) => ({
      hands: [input.south, problem.layouts[index][WEST] & ~input.westPlayed,
        input.north, problem.layouts[index][EAST] & ~input.eastPlayed] as [number, number, number, number],
      weight: weights[index],
    }));
    const table = extractPlan({ layouts: live, target: problem.target,
      start: { leader: input.leader, trick: input.trick, tricksNS: input.tricksNS,
        entries: input.entries, played: input.played, tricks: input.tricks },
      conditionalFrontier: true, coarseMemo: true,
    });
    expect(distinctConditionalObservations(
      live.map(({ hands }) => hands), table.conditionalProfiles!, [0, 2, 6, 8],
      undefined, EAST, new Map(registry.classes(solverId)),
    )).toEqual([0, 6, 8]); // 2/4 same; 8/T different.
    // Explicitly replay the T branch to continue checking its unchanged
    // conditional equivalence classes; it is no longer the default reaction.
    expect(game.applySuggestedDefence({ ...east, recommended: [8] })).toBe(true);
    expect(game.eastPlayed).toBe(hand('T'));
    expect(game.branchChoices).toEqual([3]);
    game.clearTrick();
    game.play(false, 7); // South 9
    expect(game.currentSeat).toBe(WEST);
    const west = answer();
    expect(west.complete).toBe(true);
    expect(west.recommended).toEqual([0, 6]); // 2/4 one class; 8 separate
    expect(west.branches).toEqual([0, 6]);
    expect(west.allowed.some((cards) => cards.includes(2))).toBe(true);
    expect(west.allowed.some((cards) => cards.includes(0))).toBe(true);
    observe(6); // West 8
    game.play(true, 1); // North 3
    const eastSecond = answer();
    expect(eastSecond.complete).toBe(true);
    expect(eastSecond.indices.some((index) =>
      problem.layouts[index][WEST] === hand('K82') &&
      problem.layouts[index][EAST] === hand('T4'))).toBe(true);
    expect(eastSecond.indices.some((index) =>
      problem.layouts[index][WEST] === hand('K84') &&
      problem.layouts[index][EAST] === hand('T2'))).toBe(true);
    expect(eastSecond.recommended).toEqual([0, null]); // East 2/4 one branch.
    expect(eastSecond.branches).toEqual([0, null]);
  });

  it('does not split a proven 2/4 class by which layout holds the card', () => {
    const { game, answer, observe } = setup();
    game.play(false, 3);
    observe(11);
    game.play(true, 12);
    observe(8);
    game.clearTrick();
    game.play(false, 7);
    const west = answer();
    // The worker already reduced the complete conditional table to one
    // representative. The game must preserve that result without an older
    // ownership-support signature splitting the class again.
    expect(west.branches).toEqual([0, 6]);
    expect(game.applySuggestedDefence(west)).toBe(true);
    expect(game.branchChoices).toEqual([2]);
  });

  it('replays another rational East reaction from a different class', () => {
    const { game, answer, observe } = setup();
    game.play(false, 3);
    observe(11);
    game.play(true, 12);
    expect(game.applySuggestedDefence(answer())).toBe(true);
    const initial = game.eastPlayed;
    expect(game.nextBranch()).toBe(true);
    game.play(false, 3);
    observe(11);
    game.play(true, 12);
    expect(game.applySuggestedDefence(answer())).toBe(true);
    expect(game.eastPlayed).not.toBe(initial);
  });

  it('keeps legal fallback support but excludes a cooperation branch proved impossible even double-dummy', () => {
    const { game, answer } = setup(true);
    game.play(false, 3);
    const west = answer();
    expect(west.complete).toBe(false);
    expect(game.applySuggestedDefence(west)).toBe(true);
    expect(game.westPlayed).toBe(hand('K'));
    expect(game.branchChoices).toEqual([5]);
    expect(game.hasMoreBranches()).toBe(true);
    const observed = new Set<number | null>([11]);
    while (game.nextBranch()) {
      game.play(false, 3);
      expect(game.applySuggestedDefence({ ...west, version: game.routeVersion })).toBe(true);
      const card = game.westPlayed === 0 ? null
        : Math.log2(game.westPlayed);
      observed.add(card);
    }
    expect(observed).toEqual(new Set([0, 2, 6, 8, 11]));
  });
});
