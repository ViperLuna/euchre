import { legalPlays } from './game';
import type { GameState, Seat } from './types';

/** What a given seat (or a spectator) is allowed to know: never anyone else's hand, the kitty or the RNG. */
export type PublicState = Omit<GameState, 'hands' | 'kitty' | 'rng' | 'swapCard'> & {
  viewer: Seat | null;
  myHand: number[];
  handCounts: number[];
  legal: number[];
  /** only set when everybody is a bot and the viewer asked to see all hands */
  allHands?: number[][];
};

export function publicView(s: GameState, viewer: Seat | null, revealAll = false): PublicState {
  const { hands, kitty: _kitty, rng: _rng, swapCard: _swap, ...rest } = s;
  void _kitty;
  void _rng;
  void _swap;
  return {
    ...structuredClone(rest),
    viewer,
    myHand: viewer === null ? [] : hands[viewer].slice(),
    handCounts: hands.map((h) => h.length),
    legal: viewer === null ? [] : legalPlays(s, viewer),
    ...(revealAll ? { allHands: hands.map((h) => h.slice()) } : {}),
  };
}
