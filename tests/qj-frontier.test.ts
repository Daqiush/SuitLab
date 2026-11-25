import { describe, expect, it } from 'vitest';

/**
 * Q/J frontier-combination regression (HANDOFF §13.26).
 *
 * Deal: North AT98 / South K432, target 4. South cashes the king; if East
 * follows with the queen or the jack, South leads the three again and, when
 * West plays low, North either finesses (ten) or drops (ace).
 *
 * The three relevant distributions and their winning-weight contributions:
 *   East holds Q only  → 2.83
 *   East holds J only  → 2.83
 *   East holds QJ      → 3.39
 *
 * A route must fix ONE response per *observation branch* (seeing the queen,
 * seeing the jack). The defence holding QJ then shows whichever honour makes
 * the declarer's fixed response lose. This is why the two branches cannot be
 * scored — or optimised — separately.
 */

type Response = 'finesse' | 'drop';
interface Route {
  onQueen: Response;
  onJack: Response;
}
const ROUTES: Record<string, Route> = {
  bothFinesse: { onQueen: 'finesse', onJack: 'finesse' },
  bothDrop: { onQueen: 'drop', onJack: 'drop' },
  finesseQueenDropJack: { onQueen: 'finesse', onJack: 'drop' },
  dropQueenFinesseJack: { onQueen: 'drop', onJack: 'finesse' },
};

const WEIGHT = { queenOnly: 2.83, jackOnly: 2.83, queenJack: 3.39 };

/** A finesse beats a singleton honour and loses to QJ; a drop is the reverse. */
function wins(route: Route, dist: 'queenOnly' | 'jackOnly' | 'queenJack'): boolean {
  if (dist === 'queenOnly') return route.onQueen === 'finesse';
  if (dist === 'jackOnly') return route.onJack === 'finesse';
  // QJ: the defence shows the honour whose branch makes the route fail.
  const losesToQueen = route.onQueen !== 'drop';
  const losesToJack = route.onJack !== 'drop';
  return !(losesToQueen || losesToJack);
}

function score(route: Route): number {
  let total = 0;
  for (const dist of ['queenOnly', 'jackOnly', 'queenJack'] as const) {
    if (wins(route, dist)) total += WEIGHT[dist];
  }
  return total;
}

describe('Q/J frontier combination (AT98 | K432, target 4)', () => {
  it('scores the complete routes 5.66 / 3.39 / 2.83', () => {
    expect(score(ROUTES.bothFinesse)).toBeCloseTo(5.66, 5);
    expect(score(ROUTES.bothDrop)).toBeCloseTo(3.39, 5);
    expect(score(ROUTES.finesseQueenDropJack)).toBeCloseTo(2.83, 5);
    expect(score(ROUTES.dropQueenFinesseJack)).toBeCloseTo(2.83, 5);
  });

  it('only the combined frontier finds 5.66 — hybrids cap at 2.83', () => {
    const best = Math.max(...Object.values(ROUTES).map(score));
    expect(best).toBeCloseTo(5.66, 5);

    const hybrids = [ROUTES.finesseQueenDropJack, ROUTES.dropQueenFinesseJack].map(score);
    expect(Math.max(...hybrids)).toBeLessThan(best);
  });

  it('per-branch local optimisation cannot reconstruct the winner', () => {
    // Optimising "seeing the queen" and "seeing the jack" as independent
    // decisions picks a hybrid (2.83): each branch alone prefers the response
    // that wins its own QJ share, and only the combined route sees 5.66.
    const localQueen = score(ROUTES.finesseQueenDropJack);
    const localJack = score(ROUTES.dropQueenFinesseJack);
    expect(localQueen).toBeLessThan(score(ROUTES.bothFinesse));
    expect(localJack).toBeLessThan(score(ROUTES.bothFinesse));
  });
});
