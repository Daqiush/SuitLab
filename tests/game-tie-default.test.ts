import { expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { SOUTH } from '../src/core/dd';
import { Game } from '../src/core/game';
import type { Problem } from '../src/core/problem';

const problem: Problem = {
  north: hand('A'),
  south: hand('K'),
  northEntries: 0,
  openingLeader: SOUTH,
  roundLimit: 1,
  target: 1,
  targetKind: 'safe',
  successRate: 1,
  layoutCount: 1,
  layouts: [[hand('K'), hand('2'), hand('A'), hand('3')]],
  ddValues: [1],
};

it('honours the tie-randomisation setting on initial construction', () => {
  const previous = Game.randomiseTiesByDefault;
  try {
    Game.randomiseTiesByDefault = false;
    const game = new Game(problem);
    expect((game as unknown as { randomiseTies: boolean }).randomiseTies).toBe(false);
  } finally {
    Game.randomiseTiesByDefault = previous;
  }
});
