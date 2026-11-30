import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { EAST, NORTH, SOUTH, WEST } from '../src/core/dd';
import { Game } from '../src/core/game';
import { layoutWeights } from '../src/core/line';
import { extractOptimalPlan } from '../src/core/plan-recover';
import { problemFromHands } from '../src/core/problem';
import type { ExtractStart } from '../src/core/plan-extract';

/**
 * HANDOFF §13.58: `applyOptimalRoute` (the legacy, versionless narrowing helper)
 * is checked on a NON-degenerate deal — North AT98 / South K432, target 4, where
 * the optimal route wins only 3 of the 32 layouts. The winning set is computed
 * for real, never hand-fed.
 */
const START: ExtractStart = {
  leader: SOUTH,
  trick: [],
  tricksNS: 0,
  entries: Number.POSITIVE_INFINITY,
  played: [],
  tricks: [],
};

const problem = () => {
  Game.randomiseTiesByDefault = false;
  const p = problemFromHands(hand('AT98'), hand('K432'), Number.POSITIVE_INFINITY, SOUTH, 4);
  if (!p) throw new Error('no problem');
  return p;
};

const routeFor = (p: ReturnType<typeof problem>) => {
  const weights = layoutWeights(p.north, p.south, p.layouts);
  return extractOptimalPlan({
    layouts: p.layouts.map((l, i) => ({
      hands: [l[SOUTH], l[WEST], l[NORTH], l[EAST]],
      weight: weights[i],
    })),
    start: START,
    target: 4,
  });
};

describe('route-based pinning on a non-degenerate deal', () => {
  it('narrows possible to the layouts the verified route really wins', () => {
    const p = problem();
    const game = new Game(p);
    const indices = [...game.possible];
    expect(indices.length).toBe(32);

    const route = routeFor(p);
    const expected = indices.filter((_, i) => route.reached[i]);
    expect(expected.length).toBe(3); // partial, not everything

    game.applyOptimalRoute(route.reached, indices);
    expect(game.possible).toEqual(expected);
  });

  it('never widens: a later, looser answer cannot restore excluded layouts', () => {
    const p = problem();
    const game = new Game(p);
    const indices = [...game.possible];
    const route = routeFor(p);

    game.applyOptimalRoute(route.reached, indices);
    const pinned = [...game.possible];
    expect(pinned.length).toBe(3);

    // A stale answer that claims every layout wins must not undo the pinning.
    game.applyOptimalRoute(indices.map(() => true), indices);
    expect(game.possible).toEqual(pinned);
  });
});
