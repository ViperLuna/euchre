import { effSuit, fullDeck, isTrump, rankOf, suitOf, trickStrength } from './cards';
import { nextRand, shuffled } from './rng';
import {
  CLASSIC_RULES,
  type Action,
  type GameEvent,
  type GameState,
  type HandResult,
  type Result,
  type RuleSet,
  type Seat,
} from './types';

export const nextSeat = (s: number): Seat => ((s + 1) % 4) as Seat;
export const partnerOf = (s: number): Seat => ((s + 2) % 4) as Seat;
export const teamOf = (s: number): 0 | 1 => (s % 2) as 0 | 1;

/** Next seat clockwise that is actually playing this hand (skips the partner of a lone caller). */
export function nextActive(s: GameState, from: Seat): Seat {
  let n = nextSeat(from);
  if (n === s.sitOut) n = nextSeat(n);
  return n;
}

/** Is this a hand its owner may turn up for a redeal under the table's rules? */
export function mulliganReason(hand: number[], upcard: number, rules: RuleSet): 'farmer' | 'aceNoFace' | null {
  const ranks = hand.map(rankOf);
  if (rules.farmersHand && ranks.every((r) => r === 9 || r === 10)) return 'farmer';
  const mode = rules.aceNoFace ?? 'off';
  if (mode === 'off') return null;
  const aces = ranks.filter((r) => r === 14).length;
  const faces = ranks.filter((r) => r >= 11 && r <= 13).length;
  if (aces === 0 || faces > 0) return null;
  if (mode === 'any') return 'aceNoFace';
  if (aces !== 1) return null;
  if (mode === 'one') return 'aceNoFace';
  return hand.some((c) => suitOf(c) === suitOf(upcard)) ? null : 'aceNoFace'; // 'offsuit'
}

function deal(s: GameState, events: GameEvent[]): void {
  s.handNo += 1;
  for (let attempt = 0; ; attempt++) {
    const [deck, r] = shuffled(fullDeck(), s.rng);
    s.rng = r;
    s.hands = [0, 1, 2, 3].map((i) => deck.slice(i * 5, i * 5 + 5));
    s.upcard = deck[20];
    s.kitty = deck.slice(21);
    events.push({ type: 'deal', dealer: s.dealer, handNo: s.handNo });
    // anyone dealt a "this hand is junk" hand shows it, and the same dealer deals again (automatic, and everyone sees the cards)
    const shown: Extract<GameEvent, { type: 'mulligan' }>['hands'] = [];
    for (let seat = 0; seat < 4; seat++) {
      const reason = mulliganReason(s.hands[seat], s.upcard, s.rules);
      if (reason) shown.push({ seat: seat as Seat, cards: s.hands[seat].slice(), reason });
    }
    if (shown.length === 0 || attempt >= 40) break;
    events.push({ type: 'mulligan', hands: shown });
  }
  s.swapCard = null;
  s.phase = 'bid1';
  s.turn = nextSeat(s.dealer);
  s.passed = 0;
  s.turnedDown = null;
  s.trump = null;
  s.maker = null;
  s.alone = false;
  s.sitOut = null;
  s.lead = s.turn;
  s.trick = [];
  s.trickNo = 0;
  s.tricksWon = [0, 0];
  s.trumpBroken = false;
  s.played = [];
  s.lastTrick = null;
  s.handResult = null;
}

/** A fresh game. The first dealer is random (from the seed), then it passes clockwise. */
export function newGame(rules: RuleSet = CLASSIC_RULES, seed: number = (Math.random() * 2 ** 32) >>> 0): { state: GameState; events: GameEvent[] } {
  const [r, rng] = nextRand(seed >>> 0);
  const state: GameState = {
    v: 1,
    rules: { ...rules },
    rng,
    scores: [0, 0],
    handNo: 0,
    dealer: Math.floor(r * 4) as Seat,
    phase: 'bid1',
    hands: [[], [], [], []],
    upcard: 0,
    kitty: [],
    turnedDown: null,
    turn: 0,
    passed: 0,
    trump: null,
    maker: null,
    alone: false,
    sitOut: null,
    lead: 0,
    trick: [],
    trickNo: 0,
    tricksWon: [0, 0],
    trumpBroken: false,
    played: [],
    lastTrick: null,
    handResult: null,
    winner: null,
  };
  const events: GameEvent[] = [];
  deal(state, events);
  return { state, events };
}

/** Cards `seat` may play right now. Follow-suit uses effective suits (the left bower is trump). */
export function legalPlays(s: GameState, seat: Seat): number[] {
  if (s.phase !== 'play' || s.turn !== seat || s.trump === null) return [];
  const hand = s.hands[seat];
  if (s.trick.length === 0) {
    if (s.rules.trumpMustBeBroken && !s.trumpBroken) {
      const nonTrump = hand.filter((c) => !isTrump(c, s.trump!));
      if (nonTrump.length > 0) return nonTrump;
    }
    return hand.slice();
  }
  const led = effSuit(s.trick[0].card, s.trump);
  const follow = hand.filter((c) => effSuit(c, s.trump!) === led);
  return follow.length > 0 ? follow : hand.slice();
}

function startPlay(s: GameState): void {
  s.phase = 'play';
  s.lead = nextActive(s, s.dealer);
  s.turn = s.lead;
  s.trick = [];
  s.trickNo = 0;
  s.tricksWon = [0, 0];
  s.trumpBroken = false;
}

/** Trump is settled (and any discard done): a lone maker with Partner's Best swaps a card first, otherwise play starts. */
function afterTrump(s: GameState): void {
  if (s.rules.partnersBest && s.alone && s.sitOut !== null && s.maker !== null) {
    s.phase = 'swapGive';
    s.turn = s.maker;
    s.swapCard = null;
  } else startPlay(s);
}

function scoreHand(s: GameState, events: GameEvent[]): void {
  const makerTeam = teamOf(s.maker!);
  const mt = s.tricksWon[makerTeam];
  const euchred = mt < 3;
  const march = mt === 5;
  let scoringTeam: 0 | 1;
  let points: number;
  if (euchred) {
    scoringTeam = (1 - makerTeam) as 0 | 1;
    points = s.rules.euchreTwo ? 2 : 1;
  } else {
    scoringTeam = makerTeam;
    points = march ? (s.alone && s.rules.aloneMarchFour ? 4 : 2) : 1;
  }
  const result: HandResult = { makerTeam, tricks: [...s.tricksWon], scoringTeam, points, euchred, march, alone: s.alone };
  s.handResult = result;
  s.scores[scoringTeam] += points;
  events.push({ type: 'handOver', result, scores: [...s.scores] });
  if (s.scores[scoringTeam] >= s.rules.pointsToWin) {
    s.phase = 'gameOver';
    s.winner = scoringTeam;
    events.push({ type: 'gameOver', winner: scoringTeam });
  } else {
    s.phase = 'handOver';
  }
}

function resolveTrick(s: GameState, events: GameEvent[]): void {
  const trump = s.trump!;
  const led = effSuit(s.trick[0].card, trump);
  let best = s.trick[0];
  for (const p of s.trick) if (trickStrength(p.card, trump, led) > trickStrength(best.card, trump, led)) best = p;
  const plays = s.trick;
  s.tricksWon[teamOf(best.seat)] += 1;
  s.lastTrick = { plays, winner: best.seat };
  s.trick = [];
  s.trickNo += 1;
  events.push({ type: 'trickWon', seat: best.seat, plays });
  if (s.trickNo === 5) {
    scoreHand(s, events);
  } else {
    s.lead = best.seat;
    s.turn = best.seat;
  }
}

const fail = (error: string): Result => ({ ok: false, error });

/** Apply one action. Pure: the input state is never modified. */
export function applyAction(state: GameState, a: Action): Result {
  const s = structuredClone(state);
  const events: GameEvent[] = [];
  const { seat } = a;

  if (a.type === 'next') {
    if (s.phase !== 'handOver') return fail('Not between hands.');
    s.dealer = nextSeat(s.dealer);
    deal(s, events);
    return { ok: true, state: s, events };
  }
  if (s.phase === 'handOver' || s.phase === 'gameOver') return fail('The hand is over.');
  if (seat !== s.turn) return fail('Not your turn.');

  switch (a.type) {
    case 'pass': {
      if (s.phase !== 'bid1' && s.phase !== 'bid2') return fail('Can only pass while bidding.');
      if (s.phase === 'bid2' && s.rules.stickTheDealer && seat === s.dealer) return fail('The dealer is stuck and must call trump.');
      events.push({ type: 'pass', seat });
      s.passed += 1;
      if (s.passed === 4) {
        if (s.phase === 'bid1') {
          s.phase = 'bid2';
          s.turnedDown = suitOf(s.upcard);
          events.push({ type: 'turnDown', card: s.upcard });
          s.passed = 0;
          s.turn = nextSeat(s.dealer);
        } else {
          events.push({ type: 'redeal' });
          s.dealer = nextSeat(s.dealer);
          deal(s, events);
        }
      } else {
        s.turn = nextSeat(seat);
        if (s.phase === 'bid2' && s.rules.stickTheDealer && s.turn === s.dealer) events.push({ type: 'stuck', seat: s.dealer });
      }
      break;
    }
    case 'orderUp': {
      if (s.phase !== 'bid1') return fail('Can only order up in the first round.');
      const alone = !!a.alone;
      if (alone && !s.rules.allowAlone) return fail('Going alone is turned off.');
      s.trump = suitOf(s.upcard);
      s.maker = seat;
      s.alone = alone;
      s.sitOut = alone ? ((seat + 2) % 4) as Seat : null;
      events.push({ type: 'orderUp', seat, alone });
      if (s.sitOut !== null) events.push({ type: 'sitOut', seat: s.sitOut });
      if (s.sitOut === s.dealer) {
        afterTrump(s); // the dealer is sitting out, so nobody picks up the card
      } else {
        s.hands[s.dealer].push(s.upcard);
        events.push({ type: 'pickup', seat: s.dealer, card: s.upcard });
        s.phase = 'discard';
        s.turn = s.dealer;
      }
      break;
    }
    case 'call': {
      if (s.phase !== 'bid2') return fail('Can only name trump in the second round.');
      if (a.suit === s.turnedDown) return fail('That suit was turned down.');
      const alone = !!a.alone;
      if (alone && !s.rules.allowAlone) return fail('Going alone is turned off.');
      s.trump = a.suit;
      s.maker = seat;
      s.alone = alone;
      s.sitOut = alone ? ((seat + 2) % 4) as Seat : null;
      events.push({ type: 'call', seat, suit: a.suit, alone });
      if (s.sitOut !== null) events.push({ type: 'sitOut', seat: s.sitOut });
      afterTrump(s);
      break;
    }
    case 'discard': {
      if (s.phase !== 'discard') return fail('Nothing to discard.');
      const i = s.hands[seat].indexOf(a.card);
      if (i < 0) return fail('You do not hold that card.');
      s.hands[seat].splice(i, 1);
      events.push({ type: 'discard', seat, card: a.card });
      afterTrump(s);
      break;
    }
    case 'swapGive': {
      if (s.phase !== 'swapGive' || s.maker === null || s.sitOut === null) return fail('Nothing to hand over right now.');
      const i = s.hands[seat].indexOf(a.card);
      if (i < 0) return fail('You do not hold that card.');
      s.hands[seat].splice(i, 1);
      s.swapCard = a.card;
      events.push({ type: 'swapGive', seat, to: s.sitOut, card: a.card });
      s.phase = 'swapReturn';
      s.turn = s.sitOut;
      break;
    }
    case 'swapReturn': {
      if (s.phase !== 'swapReturn' || s.maker === null || s.sitOut === null || s.swapCard == null) return fail('Nothing to hand back right now.');
      const i = s.hands[seat].indexOf(a.card);
      if (i < 0) return fail('You do not hold that card.');
      s.hands[seat].splice(i, 1);
      s.hands[seat].push(s.swapCard);
      s.hands[s.maker].push(a.card);
      events.push({ type: 'swapReturn', seat, to: s.maker, card: a.card });
      s.swapCard = null;
      startPlay(s);
      break;
    }
    case 'play': {
      if (s.phase !== 'play') return fail('Not the playing phase.');
      if (!s.hands[seat].includes(a.card)) return fail('You do not hold that card.');
      if (!legalPlays(s, seat).includes(a.card)) {
        const leading = s.trick.length === 0;
        return fail(leading ? 'Trump has not been broken yet.' : 'You must follow suit.');
      }
      s.hands[seat].splice(s.hands[seat].indexOf(a.card), 1);
      s.trick.push({ seat, card: a.card });
      s.played.push(a.card);
      events.push({ type: 'play', seat, card: a.card });
      if (isTrump(a.card, s.trump!) && !s.trumpBroken) {
        s.trumpBroken = true;
        events.push({ type: 'trumpBroken', seat });
      }
      if (s.trick.length === (s.sitOut === null ? 4 : 3)) resolveTrick(s, events);
      else s.turn = nextActive(s, seat);
      break;
    }
  }
  return { ok: true, state: s, events };
}

/** Basic shape check for a state loaded from storage or the network. */
export function looksLikeState(x: unknown): x is GameState {
  const s = x as GameState;
  return !!s && s.v === 1 && Array.isArray(s.hands) && s.hands.length === 4 && Array.isArray(s.scores) && typeof s.phase === 'string' && !!s.rules;
}
