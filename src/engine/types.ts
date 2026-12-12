export type Suit = 'S' | 'H' | 'D' | 'C';
export const SUITS: Suit[] = ['S', 'H', 'D', 'C'];
/** Rank 9..14 (11 = Jack, 12 = Queen, 13 = King, 14 = Ace). */
export type Rank = 9 | 10 | 11 | 12 | 13 | 14;
export const RANKS: Rank[] = [9, 10, 11, 12, 13, 14];

/** Seats 0..3 run clockwise ("Player 1..4"). Team = seat % 2: seats 0+2 are Team 1, seats 1+3 are Team 2. */
export type Seat = 0 | 1 | 2 | 3;

/** Ace, no face: which hands may be shown for a redeal. 'any' = at least one ace and no K/Q/J; 'one' = exactly one ace, the rest 9s/10s;
 * 'offsuit' = like 'one', and nothing in the suit of the turned-up card (a stand-in for "no trump", which isn't known before bidding). */
export type AceNoFace = 'off' | 'any' | 'one' | 'offsuit';

export interface RuleSet {
  pointsToWin: 5 | 7 | 10 | 11;
  allowAlone: boolean;
  /** Dealer must name trump if everybody passes twice (otherwise redeal). */
  stickTheDealer: boolean;
  /** Makers who are euchred give the defenders 2 points (otherwise 1). */
  euchreTwo: boolean;
  /** Going alone and taking all five tricks scores 4 (otherwise 2). */
  aloneMarchFour: boolean;
  /** House rule: trump can't be led until it has been played, unless your hand is all trump. */
  trumpMustBeBroken: boolean;
  /** A hand of only 9s and 10s is turned up and the same dealer redeals. */
  farmersHand: boolean;
  aceNoFace: AceNoFace;
  /** A lone maker swaps one card with their (sitting out) partner before play: the maker gives first. */
  partnersBest: boolean;
}

export const CLASSIC_RULES: RuleSet = {
  pointsToWin: 10,
  allowAlone: true,
  stickTheDealer: true,
  euchreTwo: true,
  aloneMarchFour: true,
  trumpMustBeBroken: false,
  farmersHand: false,
  aceNoFace: 'off',
  partnersBest: false,
};

export type Phase = 'bid1' | 'bid2' | 'discard' | 'swapGive' | 'swapReturn' | 'play' | 'handOver' | 'gameOver';

export interface Play { seat: Seat; card: number }

export interface HandResult {
  makerTeam: 0 | 1;
  tricks: [number, number];
  scoringTeam: 0 | 1;
  points: number;
  euchred: boolean;
  march: boolean;
  alone: boolean;
}

export interface GameState {
  v: 1;
  rules: RuleSet;
  /** PRNG state (mulberry32) so a saved game deals the same next hand. */
  rng: number;
  scores: [number, number];
  handNo: number;
  dealer: Seat;
  phase: Phase;
  hands: number[][];
  upcard: number;
  kitty: number[];
  turnedDown: Suit | null;
  turn: Seat;
  passed: number;
  trump: Suit | null;
  maker: Seat | null;
  alone: boolean;
  sitOut: Seat | null;
  lead: Seat;
  trick: Play[];
  trickNo: number;
  tricksWon: [number, number];
  trumpBroken: boolean;
  /** every card played this hand, in order (public information, bots count with it) */
  played: number[];
  lastTrick: { plays: Play[]; winner: Seat } | null;
  handResult: HandResult | null;
  winner: 0 | 1 | null;
  /** Partner's Best: the card the maker handed over, waiting for the partner's answer (private). */
  swapCard?: number | null;
}

export type Action =
  | { type: 'pass'; seat: Seat }
  | { type: 'orderUp'; seat: Seat; alone?: boolean }
  | { type: 'call'; seat: Seat; suit: Suit; alone?: boolean }
  | { type: 'discard'; seat: Seat; card: number }
  | { type: 'play'; seat: Seat; card: number }
  | { type: 'swapGive'; seat: Seat; card: number }
  | { type: 'swapReturn'; seat: Seat; card: number }
  | { type: 'next'; seat: Seat };

/** What happened, in order. Used for narration, sounds and animation; never needed to rebuild state. */
export type GameEvent =
  | { type: 'deal'; dealer: Seat; handNo: number }
  | { type: 'pass'; seat: Seat }
  | { type: 'orderUp'; seat: Seat; alone: boolean }
  | { type: 'call'; seat: Seat; suit: Suit; alone: boolean }
  | { type: 'stuck'; seat: Seat }
  | { type: 'sitOut'; seat: Seat }
  | { type: 'pickup'; seat: Seat; card: number }
  | { type: 'discard'; seat: Seat; card: number }
  | { type: 'redeal' }
  /** nobody ordered it up: the upcard is turned face down (round 2 begins) */
  | { type: 'turnDown'; card: number }
  /** hands shown for a redeal (Farmer's hand / Ace, no face): public by the rules of the house */
  | { type: 'mulligan'; hands: { seat: Seat; cards: number[]; reason: 'farmer' | 'aceNoFace' }[] }
  /** Partner's Best: `card` is private to the two partners (-1 for everyone else) */
  | { type: 'swapGive'; seat: Seat; to: Seat; card: number }
  | { type: 'swapReturn'; seat: Seat; to: Seat; card: number }
  | { type: 'play'; seat: Seat; card: number }
  | { type: 'trumpBroken'; seat: Seat }
  | { type: 'trickWon'; seat: Seat; plays: Play[] }
  | { type: 'handOver'; result: HandResult; scores: [number, number] }
  | { type: 'gameOver'; winner: 0 | 1 };

export type Result = { ok: true; state: GameState; events: GameEvent[] } | { ok: false; error: string };
