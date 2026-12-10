import { RANKS, SUITS, type Rank, type Suit } from './types';

/** Card id 0..23 = suit index * 6 + (rank - 9). Stable, JSON-friendly, doubles as a DOM key. */
export const DECK_SIZE = 24;
export const cardId = (suit: Suit, rank: Rank): number => SUITS.indexOf(suit) * 6 + (rank - 9);
export const suitOf = (id: number): Suit => SUITS[Math.floor(id / 6)];
export const rankOf = (id: number): Rank => RANKS[id % 6];
export const fullDeck = (): number[] => Array.from({ length: DECK_SIZE }, (_, i) => i);

/** The other suit of the same colour (home of the left bower). */
export const SAME_COLOR: Record<Suit, Suit> = { S: 'C', C: 'S', H: 'D', D: 'H' };

export const isRightBower = (id: number, trump: Suit): boolean => rankOf(id) === 11 && suitOf(id) === trump;
export const isLeftBower = (id: number, trump: Suit): boolean => rankOf(id) === 11 && suitOf(id) === SAME_COLOR[trump];

/** The suit a card counts as once trump is known (the left bower becomes trump). */
export const effSuit = (id: number, trump: Suit): Suit => (isLeftBower(id, trump) ? trump : suitOf(id));
export const isTrump = (id: number, trump: Suit): boolean => effSuit(id, trump) === trump;

/** Strength inside a trick. Trump beats the led suit beats everything else. */
export function trickStrength(id: number, trump: Suit, led: Suit): number {
  if (isRightBower(id, trump)) return 300;
  if (isLeftBower(id, trump)) return 299;
  const s = effSuit(id, trump);
  if (s === trump) return 200 + rankOf(id);
  if (s === led) return 100 + rankOf(id);
  return rankOf(id) / 100;
}

export const RANK_LABEL: Record<Rank, string> = { 9: '9', 10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
export const SUIT_NAME: Record<Suit, string> = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' };
export const SUIT_SYMBOL: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
export const cardName = (id: number): string => `${RANK_LABEL[rankOf(id)]}${SUIT_SYMBOL[suitOf(id)]}`;
