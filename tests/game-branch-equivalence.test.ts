import { describe, expect, it } from 'vitest';
import { cardsOf, hand } from '../src/core/cards';
import { EAST, NORTH, SOUTH, WEST } from '../src/core/dd';
import { defensiveActionClassKey } from '../src/core/equivalence';
import { Game } from '../src/core/game';
import { problemFromHands, problemToPayload } from '../src/core/problem';
import { createSolverRegistry } from '../src/solver.worker';

describe('defensive branches on AQJ763 | 95, target six', () => {
  it('separates T from 8 while South 9 remains, then merges 2 and 4 after North 3 is played', () => {
    const problem = problemFromHands(hand('AQJ763'), hand('95'), 1, SOUTH, 6);
    if (!problem?.line) throw new Error('expected solved deal');
    const registry = createSolverRegistry();
    const solverId = registry.store(problem.line, problemToPayload(problem));
    problem.defenderClasses = new Map(registry.classes(solverId));
    expect(problem.defenderClasses.get(0)).toEqual(problem.defenderClasses.get(2));
    expect(problem.defenderClasses.get(6)).toEqual(problem.defenderClasses.get(8));
    expect(defensiveActionClassKey(problem.defenderClasses, 8, problem.north, problem.south))
      .not.toEqual(defensiveActionClassKey(problem.defenderClasses, 6, problem.north, problem.south));
    expect(defensiveActionClassKey(problem.defenderClasses, 0, problem.north, problem.south))
      .not.toEqual(defensiveActionClassKey(problem.defenderClasses, 2, problem.north, problem.south));
    expect(defensiveActionClassKey(problem.defenderClasses, 0, hand('QJ76'), 0))
      .toEqual(defensiveActionClassKey(problem.defenderClasses, 2, hand('QJ76'), 0));

    const early = new Game(problem);
    early.routeAuthoritative = true;
    early.dynamicDefence = true;
    early.play(false, 3);
    const earlyInput = early.rationalInput();
    const earlyAllowed = earlyInput.possible.map((index) => {
      const cards = cardsOf(problem.layouts[index][WEST]);
      return cards.length === 0 ? [null] : cards;
    });
    expect(early.applySuggestedDefence({
      instanceId: earlyInput.instanceId, version: earlyInput.version,
      indices: earlyInput.possible, allowed: earlyAllowed,
      recommended: [6, 8], declarerSuccessRate: 1, complete: true,
    })).toBe(true);
    expect(early.branchChoices).toEqual([2]); // 8 and T are distinct actions.

    const game = new Game(problem);
    game.routeAuthoritative = true;
    game.dynamicDefence = true;
    const observe = (card: number | null) => {
      const input = game.rationalInput();
      expect(game.applyDefensiveObservation({
        instanceId: input.instanceId, version: input.version, indices: input.possible,
        allowed: input.possible.map(() => []), complete: false, card,
      })).toBe(true);
    };

    game.play(false, 3); // South 5, West K, North A, East T.
    expect(game.currentSeat).toBe(WEST);
    observe(11);
    game.play(true, 12);
    expect(game.currentSeat).toBe(EAST);
    observe(8);
    expect(game.clearTrick()).toBe(true);

    game.play(false, 7); // South 9, West 8, North 3, East void.
    observe(6);
    game.play(true, 1);
    observe(null);
    expect(game.clearTrick()).toBe(true);

    game.play(true, 10); // North Q; South and East are void, West has 2/4.
    observe(null);
    expect(game.currentSeat).toBe(WEST);
    const input = game.rationalInput();
    const allowed = input.possible.map((index) => {
      const cards = cardsOf(problem.layouts[index][WEST] & ~game.westPlayed);
      return cards.length === 0 ? [null] : cards;
    });
    expect(game.applySuggestedDefence({
      instanceId: input.instanceId, version: input.version, indices: input.possible,
      allowed, recommended: [0, 2], declarerSuccessRate: 1, complete: true,
    })).toBe(true);
    expect(game.branchChoices).toEqual([1]);
    expect(game.hasMoreBranches()).toBe(false);
  });
});
