import { describe, expect, it } from 'vitest';
import { cardsOf, hand } from '../src/core/cards';
import { SOUTH, WEST } from '../src/core/dd';
import { Game } from '../src/core/game';
import { problemFromHands, problemToPayload } from '../src/core/problem';
import { createSolverRegistry } from '../src/solver.worker';

describe('defensive branches on AQJ763 | 95, target six', () => {
  it('counts West 2 and 4 as one branch using the deal’s computed class', () => {
    const problem = problemFromHands(hand('AQJ763'), hand('95'), 1, SOUTH, 6);
    if (!problem?.line) throw new Error('expected solved deal');
    const registry = createSolverRegistry();
    const solverId = registry.store(problem.line, problemToPayload(problem));
    problem.defenderClasses = new Map(registry.classes(solverId));
    expect(problem.defenderClasses.get(0)).toEqual(problem.defenderClasses.get(2));
    expect(problem.defenderClasses.get(0)).not.toEqual(problem.defenderClasses.get(11));

    const game = new Game(problem);
    game.routeAuthoritative = true;
    game.dynamicDefence = true;
    game.play(false, 3); // South 5; West acts next.
    expect(game.currentSeat).toBe(WEST);
    const input = game.rationalInput();
    const allowed = input.possible.map((index) => {
      const cards = cardsOf(problem.layouts[index][WEST]);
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
