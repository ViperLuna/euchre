export type Suit = 'S' | 'H' | 'D' | 'C';
export const SUITS: Suit[] = ['S', 'H', 'D', 'C'];
/** Rank 9..14 (11 = Jack, 12 = Queen, 13 = King, 14 = Ace). */
export type Rank = 9 | 10 | 11 | 12 | 13 | 14;
export const RANKS: Rank[] = [9, 10, 11, 12, 13, 14];

/** Seats 0..3 run clockwise ("Player 1..4"). Team = seat % 2: seats 0+2 are Team 1, seats 1+3 are Team 2. */
export type Seat = 0 | 1 | 2 | 3;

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
}

export const CLASSIC_RULES: RuleSet = {
  pointsToWin: 10,
  allowAlone: true,
  stickTheDealer: true,
  euchreTwo: true,
  aloneMarchFour: true,
  trumpMustBeBroken: false,
};

export type Phase = 'bid1' | 'bid2' | 'discard' | 'play' | 'handOver' | 'gameOver';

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
}

export type Action =
  | { type: 'pass'; seat: Seat }
  | { type: 'orderUp'; seat: Seat; alone?: boolean }
  | { type: 'call'; seat: Seat; suit: Suit; alone?: boolean }
  | { type: 'discard'; seat: Seat; card: number }
  | { type: 'play'; seat: Seat; card: number }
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
  | { type: 'play'; seat: Seat; card: number }
  | { type: 'trumpBroken'; seat: Seat }
  | { type: 'trickWon'; seat: Seat; plays: Play[] }
  | { type: 'handOver'; result: HandResult; scores: [number, number] }
  | { type: 'gameOver'; winner: 0 | 1 };

export type Result = { ok: true; state: GameState; events: GameEvent[] } | { ok: false; error: string };
