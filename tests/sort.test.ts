import { describe, expect, it } from 'vitest';
import { sortHand } from '../src/ui/table';
import { effSuit, suitOf } from '../src/engine/cards';
import type { Suit } from '../src/engine/types';

const color = (s: Suit) => (s === 'H' || s === 'D' ? 'red' : 'black');
// card ids 0..23: find one of the given suit/rank by scanning
import { rankOf } from '../src/engine/cards';
const find = (su: Suit, rk: number) => { for (let i = 0; i < 24; i++) if (suitOf(i) === su && rankOf(i) === rk) return i; throw new Error('no card'); };

describe('sorting a hand by suit', () => {
  it('never puts the trump suit next to its own colour while the other colour is in the hand', () => {
    for (const trump of ['S', 'H', 'C', 'D'] as Suit[]) {
      const hand = [find('S', 9), find('H', 9), find('C', 9), find('D', 9), find('S', 13)].filter((c) => effSuit(c, trump) !== trump || true);
      const sorted = sortHand(hand, 'suit', trump, []);
      const suits = sorted.map((c) => effSuit(c, trump));
      const groups = suits.filter((s, i) => i === 0 || s !== suits[i - 1]);
      expect(groups[0]).toBe(trump);
      if (groups.length > 1) expect(color(groups[1])).not.toBe(color(trump));
    }
  });
  it('keeps trump first and still sorts each suit high to low', () => {
    const hand = [find('C', 9), find('C', 14), find('S', 13), find('H', 10)];
    const sorted = sortHand(hand, 'suit', 'C', []);
    expect(sorted[0]).toBe(find('C', 14));
    expect(sorted[1]).toBe(find('C', 9));
    expect(suitOf(sorted[2])).toBe('H'); // red next to black trump, even though spades would come first in the default order
  });
  it('falls back to what is there when the other colour is missing', () => {
    const hand = [find('C', 9), find('S', 13)];
    const sorted = sortHand(hand, 'suit', 'C', []);
    expect(sorted).toEqual([find('C', 9), find('S', 13)]);
  });
});
