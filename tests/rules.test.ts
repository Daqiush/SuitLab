import { describe, expect, it } from 'vitest';
import { hand } from '../src/core/cards';
import { EAST, NORTH, SOUTH, WEST } from '../src/core/dd';
import { leadFromHand, nextLead, resolveTrick } from '../src/core/rules';

// Card indices: A=12 K=11 Q=10 J=9 T=8 ... 2=0.
const A = 12;
const K = 11;
const Q = 10;
const J = 9;
const T = 8;

describe('resolveTrick', () => {
  it('names the North/South winner from the highest card', () => {
    // South leads; the ace is the third card (index 2) -> North.
    expect(resolveTrick(SOUTH, [5, 9, A, 2])).toEqual({ winner: NORTH, nsTrick: 1 });
    // North leads the ace itself (index 0) -> North.
    expect(resolveTrick(NORTH, [A, 3, K, 4])).toEqual({ winner: NORTH, nsTrick: 1 });
    // West leads; the highest card is index 1 -> North.
    expect(resolveTrick(WEST, [5, 9, 3, 4])).toEqual({ winner: NORTH, nsTrick: 1 });
    // East leads; the highest card is the last (index 3) -> North.
    expect(resolveTrick(EAST, [2, 3, 4, 5])).toEqual({ winner: NORTH, nsTrick: 1 });
  });

  it('names a defender as the winner', () => {
    // South leads; the king (index 1) is highest -> West.
    expect(resolveTrick(SOUTH, [3, K, 2, 4])).toEqual({ winner: WEST, nsTrick: 0 });
    // North leads; East's ace (index 1) beats it -> East.
    expect(resolveTrick(NORTH, [K, A, null, null])).toEqual({ winner: EAST, nsTrick: 0 });
  });

  it('ignores void (null) cards when finding the winner', () => {
    expect(resolveTrick(SOUTH, [null, K, null, null])).toEqual({ winner: WEST, nsTrick: 0 });
    expect(resolveTrick(NORTH, [null, null, null, 7])).toEqual({ winner: WEST, nsTrick: 0 });
  });

  it('returns null for an empty trick', () => {
    expect(resolveTrick(SOUTH, [])).toBeNull();
  });
});

describe('leadFromHand', () => {
  it.each([1, 2, Infinity])('spends exactly one of %s entries for a South-to-North handover', (entries) => {
    expect(leadFromHand(SOUTH, NORTH, entries)).toEqual({ leader: NORTH, entries: entries - 1 });
  });

  it('keeps natural leads and the free North-to-South handover free', () => {
    expect(leadFromHand(NORTH, NORTH, 0)).toEqual({ leader: NORTH, entries: 0 });
    expect(leadFromHand(NORTH, SOUTH, 1)).toEqual({ leader: SOUTH, entries: 1 });
    expect(leadFromHand(SOUTH, SOUTH, 1)).toEqual({ leader: SOUTH, entries: 1 });
  });

  it('does not charge twice when nextLead already bought an entry for void South', () => {
    const lead = nextLead(WEST, hand('AKQ'), 0, 1);
    expect(leadFromHand(lead.leader, NORTH, lead.entries)).toEqual({ leader: NORTH, entries: 0 });
  });
});

describe('nextLead', () => {
  it('lets North lead on for free after winning', () => {
    // South already void: still fine, North holds cards.
    expect(nextLead(NORTH, hand('AKQ'), 0, 0)).toEqual({ leader: NORTH, entries: 0, stuck: false });
    expect(nextLead(NORTH, hand('AKQ'), hand('65'), Infinity)).toEqual({
      leader: NORTH,
      entries: Infinity,
      stuck: false,
    });
  });

  it('returns the lead to South whenever South still holds a card', () => {
    // A defender won, but the defence never leads next.
    expect(nextLead(WEST, hand('AKQ'), hand('65'), 0)).toEqual({ leader: SOUTH, entries: 0, stuck: false });
    // North won but is void: South leads.
    expect(nextLead(NORTH, 0, hand('65'), 0)).toEqual({ leader: SOUTH, entries: 0, stuck: false });
    // East won, South holds cards.
    expect(nextLead(EAST, hand('AKQ'), hand('65'), 1)).toEqual({ leader: SOUTH, entries: 1, stuck: false });
  });

  it('buys a North entry when South is void', () => {
    expect(nextLead(WEST, hand('AKQ'), 0, 3)).toEqual({ leader: NORTH, entries: 2, stuck: false });
    expect(nextLead(SOUTH, hand('AKQ'), 0, 1)).toEqual({ leader: NORTH, entries: 0, stuck: false });
  });

  it('sticks when South is void and no North entry remains', () => {
    expect(nextLead(WEST, hand('AKQ'), 0, 0)).toEqual({ leader: NORTH, entries: 0, stuck: true });
    expect(nextLead(SOUTH, hand('AKQ'), 0, 0)).toEqual({ leader: NORTH, entries: 0, stuck: true });
  });
});
