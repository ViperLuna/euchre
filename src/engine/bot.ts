import { effSuit, fullDeck, isLeftBower, isRightBower, isTrump, rankOf, suitOf, trickStrength } from './cards';
import { legalPlays, partnerOf, teamOf } from './game';
import { SUITS, type Action, type GameState, type Seat, type Suit } from './types';

export type BotLevel = 'easy' | 'normal' | 'hard';
const NOISE: Record<BotLevel, number> = { easy: 0.8, normal: 0.35, hard: 0.1 };
const BLUNDER: Record<BotLevel, number> = { easy: 0.2, normal: 0.04, hard: 0 };

/** Rough "tricks this hand is worth" if `trump` is trump. */
export function handValue(hand: number[], trump: Suit): number {
  let v = 0;
  const suitsHeld = new Set<Suit>();
  let trumpCount = 0;
  for (const c of hand) {
    suitsHeld.add(effSuit(c, trump));
    if (isRightBower(c, trump)) { v += 1; trumpCount++; }
    else if (isLeftBower(c, trump)) { v += 0.9; trumpCount++; }
    else if (isTrump(c, trump)) {
      trumpCount++;
      v += ({ 14: 0.85, 13: 0.7, 12: 0.55, 10: 0.45, 9: 0.4 } as Record<number, number>)[rankOf(c)] ?? 0.4;
    } else if (rankOf(c) === 14) v += 0.55;
    else if (rankOf(c) === 13) v += 0.12;
  }
  if (trumpCount >= 2) for (const su of SUITS) if (su !== trump && !suitsHeld.has(su)) v += 0.3; // a void lets you ruff
  return v;
}

/** Best five-card hand after the dealer picks up `card` and discards one. */
function bestAfterPickup(hand: number[], card: number, trump: Suit): { value: number; discard: number } {
  const six = [...hand, card];
  let best = { value: -1, discard: six[0] };
  for (let i = 0; i < six.length; i++) {
    const rest = six.filter((_, j) => j !== i);
    const value = handValue(rest, trump);
    if (value > best.value) best = { value, discard: six[i] };
  }
  return best;
}

const lowest = (cards: number[], score: (c: number) => number): number => cards.reduce((a, b) => (score(b) < score(a) ? b : a));

export function botAction(s: GameState, seat: Seat, level: BotLevel, rand: () => number = Math.random): Action {
  const noise = () => (rand() * 2 - 1) * NOISE[level];
  const hand = s.hands[seat];

  if (s.phase === 'bid1') {
    const trump = suitOf(s.upcard);
    let v = seat === s.dealer ? bestAfterPickup(hand, s.upcard, trump).value : handValue(hand, trump);
    if (seat === partnerOf(s.dealer)) v += 0.25;
    else if (seat !== s.dealer) v -= 0.3; // the opposing dealer gets a free trump
    v += noise();
    if (v >= 2.45) return { type: 'orderUp', seat, alone: s.rules.allowAlone && v >= 4.2 };
    return { type: 'pass', seat };
  }

  if (s.phase === 'bid2') {
    let best: { suit: Suit; v: number } | null = null;
    for (const su of SUITS) {
      if (su === s.turnedDown) continue;
      const v = handValue(hand, su);
      if (!best || v > best.v) best = { suit: su, v };
    }
    const v = best!.v + noise();
    const forced = s.rules.stickTheDealer && seat === s.dealer;
    if (v >= 2.3 || forced) return { type: 'call', seat, suit: best!.suit, alone: s.rules.allowAlone && v >= 4.2 };
    return { type: 'pass', seat };
  }

  if (s.phase === 'discard') {
    return { type: 'discard', seat, card: bestAfterDiscard(hand, s.trump!) };
  }

  // Partner's Best: the maker gives away the card they need least; the partner sends back their strongest
  if (s.phase === 'swapGive') return { type: 'swapGive', seat, card: bestAfterDiscard(hand, s.trump!) };
  if (s.phase === 'swapReturn') {
    const trump = s.trump!;
    return { type: 'swapReturn', seat, card: hand.reduce((a, b) => (trickStrength(b, trump, trump) > trickStrength(a, trump, trump) ? b : a)) };
  }

  // ---- play
  const legal = legalPlays(s, seat);
  if (legal.length === 1) return { type: 'play', seat, card: legal[0] };
  if (rand() < BLUNDER[level]) return { type: 'play', seat, card: legal[Math.floor(rand() * legal.length)] };
  const trump = s.trump!;

  // cards not yet seen by this player
  const seen = new Set<number>([...s.played, ...hand]);
  const unseen = fullDeck().filter((c) => !seen.has(c));
  const unseenTrump = unseen.filter((c) => isTrump(c, trump)).length;
  const highestUnseen = (c: number): boolean => {
    const su = effSuit(c, trump);
    const led = su;
    return !unseen.some((u) => effSuit(u, trump) === su && trickStrength(u, trump, led) > trickStrength(c, trump, led));
  };

  if (s.trick.length === 0) {
    const myTeamMaker = teamOf(s.maker!) === teamOf(seat);
    const trumps = legal.filter((c) => isTrump(c, trump));
    const scored = legal.map((c) => {
      let sc = 1 - rankOf(c) / 14;
      if (isTrump(c, trump)) {
        if (myTeamMaker && unseenTrump > 0 && trumps.length >= 2) sc = 5 + trickStrength(c, trump, trump) / 100;
        else if (myTeamMaker && highestUnseen(c)) sc = 4.5;
        else sc = -1 + (1 - rankOf(c) / 14) * 0.5;
      } else if (rankOf(c) === 14) sc = 4;
      else if (highestUnseen(c)) sc = 3.5;
      return { c, sc };
    });
    scored.sort((a, b) => b.sc - a.sc);
    return { type: 'play', seat, card: scored[0].c };
  }

  const led = effSuit(s.trick[0].card, trump);
  let best = s.trick[0];
  for (const p of s.trick) if (trickStrength(p.card, trump, led) > trickStrength(best.card, trump, led)) best = p;
  const bestStr = trickStrength(best.card, trump, led);
  const winners = legal.filter((c) => trickStrength(c, trump, led) > bestStr);
  const last = s.trick.length === (s.sitOut === null ? 3 : 2);
  const partnerWinning = best.seat === partnerOf(seat);
  const dump = () => lowest(legal, (c) => trickStrength(c, trump, led));

  if (partnerWinning) {
    if (last || highestUnseen(best.card)) return { type: 'play', seat, card: dump() };
    if (winners.length > 0) return { type: 'play', seat, card: lowest(winners, (c) => trickStrength(c, trump, led)) };
    return { type: 'play', seat, card: dump() };
  }
  if (winners.length > 0) return { type: 'play', seat, card: lowest(winners, (c) => trickStrength(c, trump, led)) };
  return { type: 'play', seat, card: dump() };
}

function bestAfterDiscard(hand: number[], trump: Suit): number {
  let best = { value: -1, card: hand[0] };
  for (let i = 0; i < hand.length; i++) {
    const rest = hand.filter((_, j) => j !== i);
    const value = handValue(rest, trump) + (isTrump(hand[i], trump) ? -0.05 : 0.02) - rankOf(hand[i]) / 1000;
    if (value > best.value) best = { value, card: hand[i] };
  }
  return best.card;
}
