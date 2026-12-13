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
  const setup = () => {
    const problem = problemFromHands(hand('AQJ763'), hand('95'), 1, SOUTH, 6);
    if (!problem?.line) throw new Error('missing deal');
    const registry = createSolverRegistry();
    const solverId = registry.store(problem.line, problemToPayload(problem));
    const game = new Game(problem);
    game.routeAuthoritative = true;
    game.dynamicDefence = true;
    const answer = () => {
      const input = game.rationalInput();
      const { instanceId, version, ...request } = input;
      return { ...registry.rationalSupport({ solverId, ...request, aim: game.defenceAim }),
        instanceId, version, indices: input.possible };
    };
    const observe = (card: number | null) =>
      expect(game.applyDefensiveObservation({ ...answer(), card })).toBe(true);
    return { game, answer, observe, problem, registry, solverId };
  };

  it('keeps T distinct from lower spots and merges 2/4 in the complete table', () => {
    const { game, answer, observe, problem, registry, solverId } = setup();
    game.play(false, 3); // South 5
    const uncertainWest = answer();
    expect(uncertainWest.complete).toBe(false); // no proof that West must play K
    expect(new Set(uncertainWest.branches))
      .toEqual(new Set(uncertainWest.allowed.flat()));
    observe(11); // West K
    game.play(true, 12); // North A
    expect(game.currentSeat).toBe(EAST);
    const east = answer();
    expect(east.complete).toBe(true);
    expect(east.recommended).toEqual([8]); // T remains its own observation
    expect(new Set(east.branches)).toEqual(new Set([0, 6, 8, null]));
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
    expect(game.applySuggestedDefence(east)).toBe(true);
    expect(game.eastPlayed).toBe(hand('T'));
    expect(game.branchChoices).toEqual([4]);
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

  it('replays a rational East reaction from another layout after the initial T', () => {
    const { game, answer, observe } = setup();
    game.play(false, 3);
    observe(11);
    game.play(true, 12);
    expect(game.applySuggestedDefence(answer())).toBe(true);
    expect(game.eastPlayed).toBe(hand('T'));
    expect(game.nextBranch()).toBe(true);
    game.play(false, 3);
    observe(11);
    game.play(true, 12);
    expect(game.applySuggestedDefence(answer())).toBe(true);
    expect(game.eastPlayed).not.toBe(hand('T'));
  });

  it('starts with the heuristic card but leaves every legal unproven response explorable', () => {
    const { game, answer } = setup();
    game.play(false, 3);
    const west = answer();
    expect(west.complete).toBe(false);
    expect(game.applySuggestedDefence(west)).toBe(true);
    expect(game.westPlayed).toBe(hand('K'));
    expect(game.branchChoices).toEqual([6]);
    expect(game.hasMoreBranches()).toBe(true);
    const observed = new Set<number | null>([11]);
    while (game.nextBranch()) {
      game.play(false, 3);
      expect(game.applySuggestedDefence({ ...west, version: game.routeVersion })).toBe(true);
      const card = game.westPlayed === 0 ? null
        : Math.log2(game.westPlayed);
      observed.add(card);
    }
    expect(observed).toEqual(new Set([0, 2, 6, 8, 11, null]));
  });
});
