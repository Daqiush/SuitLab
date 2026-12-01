import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { EAST, SOUTH, WEST } from '../src/core/dd';
import { problemFromHands, problemToPayload } from '../src/core/problem';
import { createSolverRegistry, handleSolverRequest } from '../src/solver.worker';

describe('rational-support worker at a defensive decision', () => {
  it('returns frozen pre-play choices in the requested layout order', () => {
    const problem = problemFromHands(hand('AT98'), hand('K432'), Infinity, SOUTH, 3);
    if (!problem?.line) throw new Error('expected a solved deal');
    const registry = createSolverRegistry();
    const solverId = registry.store(problem.line, problemToPayload(problem));
    const possible = [
      [hand('765'), hand('QJ')],
      [hand('Q75'), hand('J6')],
      [hand('J75'), hand('Q6')],
    ].map(([west, east]) => problem.layouts.findIndex(
      (layout) => layout[WEST] === west && layout[EAST] === east,
    ));
    expect(possible.every((index) => index >= 0)).toBe(true);

    const response = handleSolverRequest({ type: 'rational-support', requestId: 7,
      input: {
        solverId, possible, north: hand('AT9'), south: hand('432'),
        westPlayed: hand('5'), eastPlayed: 0,
        leader: SOUTH, trick: [11, 3, 6], tricksNS: 0, entries: Infinity,
        played: [11, 3, 6], tricks: [],
      },
    }, undefined, registry);
    expect(response.type).toBe('rational-support');
    if (response.type !== 'rational-support') return;
    expect(response.complete).toBe(true);
    expect(response.allowed).toEqual([[9, 10], [4], [4]]);
  });
});
