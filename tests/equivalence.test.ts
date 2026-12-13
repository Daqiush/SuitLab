import { describe, expect, it } from 'vitest';
import { Card, hand, handText } from '../src/core/cards';
import { NORTH, SOUTH } from '../src/core/dd';
import { classOf, defenderEquivalenceClasses } from '../src/core/equivalence';
import { layoutWeights, type LineState } from '../src/core/line';
import { opponentLayouts, problemFromHands, problemToPayload } from '../src/core/problem';
import { createSolverRegistry } from '../src/solver.worker';

/**
 * The grouping is taken from SuitPlay's West-East table:
 *   AKT83|52  renders "QJ9 - xxx", "QJx - 9xx", ...  -> Q / J / 9 / 764
 *   KT83|AJ74 renders "Qxxxx -", "Qxxx - x", ...      -> Q / 9652
 */
function classesFor(northText: string, southText: string, targets: number[]) {
  const north = hand(northText);
  const south = hand(southText);
  const layouts = opponentLayouts(north, south);
  const state: LineState = {
    south,
    north,
    westPlayed: 0,
    eastPlayed: 0,
    leader: SOUTH,
    trick: [],
    entries: Number.POSITIVE_INFINITY,
    tricksNS: 0,
  };
  const weights = layoutWeights(north, south, layouts);
  return defenderEquivalenceClasses(layouts, weights, state, { targets });
}

const text = (cards: number[]): string => cards.map((card) => handText(1 << card)).join('');

describe('defender equivalence (SuitPlay grouping)', () => {
  it(
    'keeps T named in AQJ763|95 even when the current best-result row merges it with small cards',
    () => {
      const classes = classesFor('AQJ763', '95', [6]);
      expect(text(classOf(classes, 8 as Card))).toBe('T');
    },
    300_000,
  );
  it(
    'groups the small cards of AKT83|52 as xxx but keeps the nine',
    () => {
      const classes = classesFor('AKT83', '52', [3, 4, 5]);

      expect(text(classOf(classes, 5 as Card))).toBe('764'); // the seven's class
      expect(text(classOf(classes, 4 as Card))).toBe('764'); // the six
      expect(text(classOf(classes, 2 as Card))).toBe('764'); // the four
      expect(text(classOf(classes, 7 as Card))).toBe('9'); // the nine stands alone
      expect(text(classOf(classes, 10 as Card))).toBe('Q');
      expect(text(classOf(classes, 9 as Card))).toBe('J');
      expect(classes.get(12 as Card)).toBeUndefined(); // the king is not a defender card
    },
    300_000,
  );

  it(
    'keeps only the queen named in KT83|AJ74',
    () => {
      const classes = classesFor('KT83', 'AJ74', [3, 4]);

      const small = text(classOf(classes, 7 as Card)); // the nine: 7,4,3,0 are the defenders' smalls
      expect(small).toBe('9652');
      expect(text(classOf(classes, 10 as Card))).toBe('Q'); // queen alone
      for (const card of [4, 3, 0] as Card[]) {
        expect(text(classOf(classes, card))).toBe('9652');
      }
    },
    300_000,
  );

  it(
    'is computed lazily by the worker, so the deal never waits for it',
    () => {
      const problem = problemFromHands(hand('AKT83'), hand('52'), Infinity, NORTH, 4);
      expect(problem).not.toBeNull();
      expect(problem!.defenderClasses).toBeUndefined(); // not part of the deal

      const registry = createSolverRegistry();
      const solverId = registry.store(problem!.line!, problemToPayload(problem!));
      const classes = new Map<Card, Card[]>(registry.classes(solverId));

      expect(text(classes.get(5 as Card) ?? [])).toBe('764'); // the seven's class
      expect(text(classes.get(4 as Card) ?? [])).toBe('764'); // the six
      expect(text(classes.get(2 as Card) ?? [])).toBe('764'); // the four
      expect(text(classes.get(7 as Card) ?? [])).toBe('9'); // the nine stands alone
    },
    300_000,
  );

  it(
    'keeps the ten separate in the worker result for AQJ763|95',
    () => {
      const problem = problemFromHands(hand('AQJ763'), hand('95'), 1, SOUTH, 6);
      expect(problem).not.toBeNull();
      const registry = createSolverRegistry();
      const solverId = registry.store(problem!.line!, problemToPayload(problem!));
      const classes = new Map<Card, Card[]>(registry.classes(solverId));
      expect(text(classes.get(8 as Card) ?? [])).toBe('T');
    },
    300_000,
  );
});
