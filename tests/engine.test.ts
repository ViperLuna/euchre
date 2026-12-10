import { describe, expect, it } from 'vitest';
import { cardId, effSuit, isLeftBower, isRightBower, trickStrength } from '../src/engine/cards';
import { applyAction, legalPlays, newGame, partnerOf, teamOf } from '../src/engine/game';
import { publicView } from '../src/engine/view';
import { CLASSIC_RULES, type Action, type GameState, type RuleSet, type Seat, type Suit } from '../src/engine/types';

const c = (suit: Suit, rank: 9 | 10 | 11 | 12 | 13 | 14) => cardId(suit, rank);
const ok = (s: GameState, a: Action): GameState => {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(r.error);
  return r.state;
};
const rules = (o: Partial<RuleSet> = {}): RuleSet => ({ ...CLASSIC_RULES, ...o });

/** A game dropped straight into the play phase with hand-picked cards. */
function mkPlay(o: { trump: Suit; maker: Seat; alone?: boolean; hands: number[][]; lead: Seat; rules?: Partial<RuleSet>; dealer?: Seat }): GameState {
  const { state } = newGame(rules(o.rules), 1);
  const s = structuredClone(state);
  s.dealer = o.dealer ?? 3;
  s.hands = o.hands;
  s.trump = o.trump;
  s.maker = o.maker;
  s.alone = !!o.alone;
  s.sitOut = o.alone ? partnerOf(o.maker) : null;
  s.phase = 'play';
  s.lead = o.lead;
  s.turn = o.lead;
  s.trick = [];
  s.trickNo = 0;
  s.tricksWon = [0, 0];
  s.trumpBroken = false;
  s.played = [];
  return s;
}

/** One trick left; `lead` plays the right bower and wins it, so their team gets +1. */
function lastTrick(o: { trump: Suit; maker: Seat; alone?: boolean; before: [number, number]; lead: Seat; rules?: Partial<RuleSet> }): GameState {
  const t = o.trump;
  const off: Suit = t === 'S' ? 'H' : 'S';
  const low = [c(off, 9), c(off, 10), c(off, 12), c(off, 13)];
  const hands: number[][] = [[], [], [], []];
  for (let i = 0; i < 4; i++) hands[i] = i === o.lead ? [c(t, 11)] : [low[i]];
  const s = mkPlay({ trump: t, maker: o.maker, alone: o.alone, hands, lead: o.lead, rules: o.rules });
  if (o.alone) s.hands[partnerOf(o.maker)] = [];
  s.trickNo = 4;
  s.tricksWon = [...o.before];
  return s;
}
function finishTrick(s: GameState): GameState {
  let cur = s;
  while (cur.phase === 'play' && cur.hands.some((h) => h.length > 0)) {
    const seat = cur.turn;
    cur = ok(cur, { type: 'play', seat, card: legalPlays(cur, seat)[0] });
    if (cur.trick.length === 0) break;
  }
  return cur;
}

describe('cards and bowers', () => {
  it('has 24 distinct cards', () => {
    const ids = new Set<number>();
    for (const su of ['S', 'H', 'D', 'C'] as Suit[]) for (const r of [9, 10, 11, 12, 13, 14] as const) ids.add(c(su, r));
    expect(ids.size).toBe(24);
  });
  it('left bower is the same-colour jack and counts as trump', () => {
    expect(isRightBower(c('H', 11), 'H')).toBe(true);
    expect(isLeftBower(c('D', 11), 'H')).toBe(true);
    expect(effSuit(c('D', 11), 'H')).toBe('H');
    expect(effSuit(c('D', 11), 'S')).toBe('D');
    expect(effSuit(c('C', 11), 'S')).toBe('S');
  });
  it('orders trump right > left > A > K > Q > 10 > 9, then led suit, then the rest', () => {
    const t: Suit = 'H';
    const order = [c('H', 11), c('D', 11), c('H', 14), c('H', 13), c('H', 12), c('H', 10), c('H', 9), c('S', 14), c('S', 9), c('C', 14)];
    const v = order.map((id) => trickStrength(id, t, 'S'));
    for (let i = 1; i < v.length; i++) expect(v[i - 1]).toBeGreaterThan(v[i]);
  });
});

describe('dealing and bidding', () => {
  it('deals 5 each, upcard plus 3 in the kitty, 24 distinct cards', () => {
    const { state: s } = newGame(rules(), 42);
    expect(s.hands.every((h) => h.length === 5)).toBe(true);
    const all = [...s.hands.flat(), s.upcard, ...s.kitty];
    expect(new Set(all).size).toBe(24);
    expect(s.phase).toBe('bid1');
    expect(s.turn).toBe((s.dealer + 1) % 4);
  });
  it('is deterministic for a seed and survives a JSON round trip', () => {
    const a = newGame(rules(), 7).state;
    const b = newGame(rules(), 7).state;
    expect(a).toEqual(b);
    const loaded: GameState = JSON.parse(JSON.stringify(a));
    const passAll = (s: GameState) => { let x = s; for (let i = 0; i < 8; i++) x = ok(x, { type: 'pass', seat: x.turn }); return x; };
    const noStick = (s: GameState) => ({ ...s, rules: { ...s.rules, stickTheDealer: false } });
    expect(passAll(noStick(a))).toEqual(passAll(noStick(loaded)));
  });
  it('never mutates the state it is given', () => {
    const { state } = newGame(rules(), 3);
    const before = JSON.stringify(state);
    applyAction(state, { type: 'pass', seat: state.turn });
    expect(JSON.stringify(state)).toBe(before);
  });
  it('rejects actions out of turn', () => {
    const { state } = newGame(rules(), 3);
    expect(applyAction(state, { type: 'pass', seat: ((state.turn + 1) % 4) as Seat }).ok).toBe(false);
  });
  it('order-up: trump is the upcard suit, dealer takes it and must discard to five', () => {
    const { state } = newGame(rules(), 11);
    let s = ok(state, { type: 'orderUp', seat: state.turn });
    expect(s.trump).not.toBeNull();
    expect(s.phase).toBe('discard');
    expect(s.hands[s.dealer]).toHaveLength(6);
    expect(s.hands[s.dealer]).toContain(state.upcard);
    s = ok(s, { type: 'discard', seat: s.dealer, card: s.hands[s.dealer][0] });
    expect(s.phase).toBe('play');
    expect(s.hands[s.dealer]).toHaveLength(5);
    expect(s.turn).toBe((s.dealer + 1) % 4);
  });
  it('second round: cannot name the turned-down suit', () => {
    let { state: s } = newGame(rules(), 5);
    for (let i = 0; i < 4; i++) s = ok(s, { type: 'pass', seat: s.turn });
    expect(s.phase).toBe('bid2');
    expect(s.turnedDown).not.toBeNull();
    expect(applyAction(s, { type: 'call', seat: s.turn, suit: s.turnedDown! }).ok).toBe(false);
    const other = (['S', 'H', 'D', 'C'] as Suit[]).find((x) => x !== s.turnedDown)!;
    const t = ok(s, { type: 'call', seat: s.turn, suit: other });
    expect(t.trump).toBe(other);
    expect(t.phase).toBe('play');
  });
  it('stick the dealer: the dealer cannot pass in round two', () => {
    let { state: s } = newGame(rules({ stickTheDealer: true }), 9);
    for (let i = 0; i < 7; i++) s = ok(s, { type: 'pass', seat: s.turn });
    expect(s.turn).toBe(s.dealer);
    expect(applyAction(s, { type: 'pass', seat: s.dealer }).ok).toBe(false);
  });
  it('without stick the dealer, eight passes means a redeal by the next dealer', () => {
    let { state: s } = newGame(rules({ stickTheDealer: false }), 9);
    const d = s.dealer;
    for (let i = 0; i < 8; i++) s = ok(s, { type: 'pass', seat: s.turn });
    expect(s.phase).toBe('bid1');
    expect(s.dealer).toBe((d + 1) % 4);
  });
  it('going alone can be refused by the rules', () => {
    const { state } = newGame(rules({ allowAlone: false }), 5);
    expect(applyAction(state, { type: 'orderUp', seat: state.turn, alone: true }).ok).toBe(false);
  });
});

describe('going alone', () => {
  it('partner sits out and tricks have three cards', () => {
    let { state: s } = newGame(rules(), 21);
    const caller = s.turn;
    s = ok(s, { type: 'orderUp', seat: caller, alone: true });
    expect(s.sitOut).toBe(partnerOf(caller));
    if (s.phase === 'discard') s = ok(s, { type: 'discard', seat: s.dealer, card: s.hands[s.dealer][0] });
    expect(s.phase).toBe('play');
    const order: Seat[] = [];
    for (let i = 0; i < 3; i++) {
      order.push(s.turn);
      expect(s.turn).not.toBe(s.sitOut);
      s = ok(s, { type: 'play', seat: s.turn, card: legalPlays(s, s.turn)[0] });
    }
    expect(s.trickNo).toBe(1);
    expect(new Set(order).size).toBe(3);
  });
  it('if the dealer is the one sitting out, nobody picks up the upcard', () => {
    let { state: s } = newGame(rules(), 13);
    while (s.turn !== partnerOf(s.dealer)) s = ok(s, { type: 'pass', seat: s.turn });
    s = ok(s, { type: 'orderUp', seat: s.turn, alone: true });
    expect(s.sitOut).toBe(s.dealer);
    expect(s.phase).toBe('play');
    expect(s.hands[s.dealer]).toHaveLength(5);
  });
});

describe('following suit', () => {
  it('must follow the led suit if able', () => {
    const s = mkPlay({ trump: 'H', maker: 0, lead: 0, hands: [[c('S', 14)], [c('S', 9), c('C', 14)], [c('D', 9)], [c('C', 9)]] });
    const t = ok(s, { type: 'play', seat: 0, card: c('S', 14) });
    expect(legalPlays(t, 1)).toEqual([c('S', 9)]);
    expect(applyAction(t, { type: 'play', seat: 1, card: c('C', 14) }).ok).toBe(false);
  });
  it('void in the led suit means any card is legal', () => {
    const s = mkPlay({ trump: 'H', maker: 0, lead: 0, hands: [[c('S', 14)], [c('C', 14), c('D', 9)], [c('D', 12)], [c('C', 9)]] });
    const t = ok(s, { type: 'play', seat: 0, card: c('S', 14) });
    expect(legalPlays(t, 1)).toHaveLength(2);
  });
  it('the left bower is trump, not its printed suit', () => {
    const s = mkPlay({ trump: 'H', maker: 0, lead: 0, hands: [[c('D', 14)], [c('D', 11), c('S', 9)], [c('C', 9)], [c('C', 10)]] });
    const t = ok(s, { type: 'play', seat: 0, card: c('D', 14) });
    expect(legalPlays(t, 1)).toHaveLength(2); // JD is a heart, so seat 1 is void in diamonds
    const u = mkPlay({ trump: 'H', maker: 0, lead: 0, hands: [[c('H', 9)], [c('D', 11), c('S', 9)], [c('C', 9)], [c('C', 10)]] });
    const v = ok(u, { type: 'play', seat: 0, card: c('H', 9) });
    expect(legalPlays(v, 1)).toEqual([c('D', 11)]); // hearts led: the left bower must follow
  });
  it('leading the left bower leads trump', () => {
    const s = mkPlay({ trump: 'H', maker: 0, lead: 0, hands: [[c('D', 11)], [c('H', 9), c('S', 9)], [c('C', 9)], [c('C', 10)]] });
    const t = ok(s, { type: 'play', seat: 0, card: c('D', 11) });
    expect(legalPlays(t, 1)).toEqual([c('H', 9)]);
  });
  it('trick winner: highest trump, otherwise highest of the led suit', () => {
    expect(finishTrick(mkPlay({ trump: 'H', maker: 0, lead: 0, hands: [[c('S', 14)], [c('S', 13)], [c('H', 9)], [c('S', 12)]] })).lastTrick!.winner).toBe(2);
    expect(finishTrick(mkPlay({ trump: 'H', maker: 0, lead: 0, hands: [[c('S', 9)], [c('S', 13)], [c('D', 14)], [c('S', 12)]] })).lastTrick!.winner).toBe(1);
    expect(finishTrick(mkPlay({ trump: 'H', maker: 0, lead: 0, hands: [[c('S', 9)], [c('H', 11)], [c('D', 11)], [c('S', 12)]] })).lastTrick!.winner).toBe(1);
  });
});

describe('trump must be broken (house rule)', () => {
  const hands = () => [[c('H', 14), c('S', 9)], [c('S', 10), c('H', 9)], [c('C', 9), c('C', 10)], [c('D', 9), c('D', 10)]];
  it('off: trump may be led at any time', () => {
    expect(legalPlays(mkPlay({ trump: 'H', maker: 0, lead: 0, hands: hands() }), 0)).toHaveLength(2);
  });
  it('on: cannot lead trump while holding another suit, until broken', () => {
    const s = mkPlay({ trump: 'H', maker: 0, lead: 0, hands: hands(), rules: { trumpMustBeBroken: true } });
    expect(legalPlays(s, 0)).toEqual([c('S', 9)]);
    expect(applyAction(s, { type: 'play', seat: 0, card: c('H', 14) }).ok).toBe(false);
  });
  it('on: an all-trump hand may lead trump', () => {
    const s = mkPlay({ trump: 'H', maker: 0, lead: 0, rules: { trumpMustBeBroken: true }, hands: [[c('H', 14), c('D', 11)], [c('S', 10)], [c('C', 9)], [c('D', 9)]] });
    expect(legalPlays(s, 0)).toHaveLength(2);
  });
  it('on: the left bower counts as trump for the restriction', () => {
    const s = mkPlay({ trump: 'H', maker: 0, lead: 0, rules: { trumpMustBeBroken: true }, hands: [[c('D', 11), c('S', 9)], [c('S', 10)], [c('C', 9)], [c('D', 9)]] });
    expect(legalPlays(s, 0)).toEqual([c('S', 9)]);
  });
  it('on: trumping in while void breaks trump for the next lead', () => {
    let s = mkPlay({ trump: 'H', maker: 0, lead: 0, rules: { trumpMustBeBroken: true }, hands: [[c('S', 14), c('S', 9)], [c('H', 9), c('H', 10)], [c('S', 10), c('C', 9)], [c('S', 12), c('D', 9)]] });
    s = ok(s, { type: 'play', seat: 0, card: c('S', 14) });
    s = ok(s, { type: 'play', seat: 1, card: c('H', 9) });
    s = ok(s, { type: 'play', seat: 2, card: c('S', 10) });
    s = ok(s, { type: 'play', seat: 3, card: c('S', 12) });
    expect(s.trumpBroken).toBe(true);
    expect(s.turn).toBe(1);
    expect(legalPlays(s, 1)).toEqual([c('H', 10)]);
  });
  it('on: the turned-up card and the dealer discard do not break trump', () => {
    let { state: s } = newGame(rules({ trumpMustBeBroken: true }), 17);
    s = ok(s, { type: 'orderUp', seat: s.turn });
    s = ok(s, { type: 'discard', seat: s.dealer, card: s.hands[s.dealer][0] });
    expect(s.trumpBroken).toBe(false);
  });
});

describe('scoring', () => {
  const score = (s: GameState) => finishTrick(s);
  it('makers take 3 or 4 tricks: 1 point', () => {
    const s = score(lastTrick({ trump: 'H', maker: 0, before: [2, 2], lead: 0 }));
    expect(s.handResult).toMatchObject({ scoringTeam: 0, points: 1, euchred: false, march: false });
    expect(s.scores).toEqual([1, 0]);
    expect(score(lastTrick({ trump: 'H', maker: 0, before: [3, 1], lead: 0 })).handResult!.points).toBe(1);
  });
  it('makers take all 5: 2 points (march)', () => {
    expect(score(lastTrick({ trump: 'H', maker: 0, before: [4, 0], lead: 0 })).handResult).toMatchObject({ points: 2, march: true });
  });
  it('alone and all 5: 4 points; 2 when the 4-point rule is off', () => {
    expect(score(lastTrick({ trump: 'H', maker: 0, alone: true, before: [4, 0], lead: 0 })).handResult).toMatchObject({ points: 4, march: true, alone: true });
    expect(score(lastTrick({ trump: 'H', maker: 0, alone: true, before: [4, 0], lead: 0, rules: { aloneMarchFour: false } })).handResult!.points).toBe(2);
  });
  it('alone with 3 or 4 tricks is still just 1 point', () => {
    expect(score(lastTrick({ trump: 'H', maker: 0, alone: true, before: [3, 1], lead: 0 })).handResult!.points).toBe(1);
  });
  it('euchred makers give the defenders 2 (or 1 with the rule off)', () => {
    const s = score(lastTrick({ trump: 'H', maker: 0, before: [1, 3], lead: 1 }));
    expect(s.handResult).toMatchObject({ euchred: true, scoringTeam: 1, points: 2 });
    expect(s.scores).toEqual([0, 2]);
    expect(score(lastTrick({ trump: 'H', maker: 0, before: [1, 3], lead: 1, rules: { euchreTwo: false } })).handResult!.points).toBe(1);
  });
  it('first to the target wins and the game ends', () => {
    const base = lastTrick({ trump: 'H', maker: 0, before: [4, 0], lead: 0, rules: { pointsToWin: 5 } });
    base.scores = [4, 0];
    const s = score(base);
    expect(s.phase).toBe('gameOver');
    expect(s.winner).toBe(0);
  });
  it('between hands: next deals the following dealer clockwise', () => {
    const s = score(lastTrick({ trump: 'H', maker: 0, before: [2, 2], lead: 0 }));
    expect(s.phase).toBe('handOver');
    const n = ok(s, { type: 'next', seat: 0 });
    expect(n.dealer).toBe((s.dealer + 1) % 4);
    expect(n.phase).toBe('bid1');
    expect(n.hands.every((h) => h.length === 5)).toBe(true);
  });
  it('teams: seats 0+2 and 1+3', () => {
    expect([0, 1, 2, 3].map(teamOf)).toEqual([0, 1, 0, 1]);
  });
});

describe('private views', () => {
  it('never leaks other hands, the kitty or the rng', () => {
    const { state } = newGame(rules(), 4);
    const v = publicView(state, 2);
    expect(v.myHand).toEqual(state.hands[2]);
    expect(JSON.stringify(v)).not.toContain('kitty');
    expect((v as unknown as Record<string, unknown>).rng).toBeUndefined();
    expect((v as unknown as Record<string, unknown>).hands).toBeUndefined();
    expect(v.handCounts).toEqual([5, 5, 5, 5]);
    expect(publicView(state, null).myHand).toEqual([]);
  });
});
