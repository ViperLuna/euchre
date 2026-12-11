import { describe, expect, it } from 'vitest';
import { botAction } from '../src/engine/bot';
import { cardId } from '../src/engine/cards';
import { applyAction, mulliganReason, newGame } from '../src/engine/game';
import { publicView } from '../src/engine/view';
import { CLASSIC_RULES, type GameState, type RuleSet } from '../src/engine/types';

const C = (suit: 'S' | 'H' | 'D' | 'C', rank: 9 | 10 | 11 | 12 | 13 | 14) => cardId(suit, rank);
const rules = (o: Partial<RuleSet>): RuleSet => ({ ...CLASSIC_RULES, ...o });
const up = C('H', 9);

describe('redeal hands', () => {
  it('Farmer\'s hand is only 9s and 10s, and only when the rule is on', () => {
    const hand = [C('S', 9), C('S', 10), C('H', 9), C('D', 10), C('C', 9)];
    expect(mulliganReason(hand, up, rules({ farmersHand: true }))).toBe('farmer');
    expect(mulliganReason(hand, up, rules({ farmersHand: false }))).toBeNull();
    expect(mulliganReason([...hand.slice(0, 4), C('C', 11)], up, rules({ farmersHand: true }))).toBeNull();
  });
  it('Ace, no face: the three variants', () => {
    const twoAces = [C('S', 14), C('H', 14), C('D', 9), C('C', 10), C('C', 9)];
    const oneAce = [C('S', 14), C('S', 9), C('D', 10), C('C', 9), C('C', 10)];
    const oneAceHeartsToo = [C('S', 14), C('H', 10), C('D', 10), C('C', 9), C('C', 10)];
    const withFace = [C('S', 14), C('S', 12), C('D', 10), C('C', 9), C('C', 10)];
    expect(mulliganReason(twoAces, up, rules({ aceNoFace: 'any' }))).toBe('aceNoFace');
    expect(mulliganReason(twoAces, up, rules({ aceNoFace: 'one' }))).toBeNull();
    expect(mulliganReason(oneAce, up, rules({ aceNoFace: 'one' }))).toBe('aceNoFace');
    expect(mulliganReason(oneAce, up, rules({ aceNoFace: 'offsuit' }))).toBe('aceNoFace');
    expect(mulliganReason(oneAceHeartsToo, up, rules({ aceNoFace: 'offsuit' }))).toBeNull(); // holds a heart: the turned-up suit
    expect(mulliganReason(withFace, up, rules({ aceNoFace: 'any' }))).toBeNull();
    expect(mulliganReason(oneAce, up, rules({ aceNoFace: 'off' }))).toBeNull();
  });
  it('the game redeals automatically with the same dealer and shows the hand', () => {
    const r = rules({ farmersHand: true, aceNoFace: 'any' });
    let found = 0;
    for (let seed = 1; seed < 4000 && found < 3; seed++) {
      const { state, events } = newGame(r, seed);
      const m = events.findIndex((e) => e.type === 'mulligan');
      if (m < 0) continue;
      found++;
      expect(events[m - 1].type).toBe('deal');
      expect(events[m + 1].type).toBe('deal');
      const first = events[m - 1] as { dealer: number; handNo: number }; const again = events[m + 1] as { dealer: number; handNo: number };
      expect(again.dealer).toBe(first.dealer);
      expect(again.handNo).toBe(first.handNo);
      for (let seat = 0; seat < 4; seat++) expect(mulliganReason(state.hands[seat], state.upcard, r)).toBeNull(); // the final deal is clean
      const all = [...state.hands.flat(), state.upcard, ...state.kitty];
      expect(new Set(all).size).toBe(24);
    }
    expect(found).toBe(3);
  });
  it('rules off: the deal is exactly as before (same seed, same hands)', () => {
    const a = newGame(CLASSIC_RULES, 123), b = newGame({ ...CLASSIC_RULES, farmersHand: false, aceNoFace: 'off', partnersBest: false }, 123);
    expect(a.state.hands).toEqual(b.state.hands);
    expect(a.events.filter((e) => e.type === 'mulligan').length).toBe(0);
  });
});

describe("Partner's Best", () => {
  const lone = (seed: number): GameState => {
    let { state } = newGame(rules({ partnersBest: true }), seed);
    const maker = state.turn;
    const r = applyAction(state, { type: 'orderUp', seat: maker, alone: true });
    if (!r.ok) throw new Error(r.error);
    state = r.state;
    if (state.phase === 'discard') { const d = applyAction(state, { type: 'discard', seat: state.dealer, card: state.hands[state.dealer][0] }); if (!d.ok) throw new Error(d.error); state = d.state; }
    return state;
  };
  it('a lone maker gives first, the partner returns a card, then play starts', () => {
    const s0 = lone(7);
    expect(s0.phase).toBe('swapGive');
    const maker = s0.maker!, partner = s0.sitOut!;
    expect(s0.turn).toBe(maker);
    const give = s0.hands[maker][0];
    const g = applyAction(s0, { type: 'swapGive', seat: maker, card: give });
    if (!g.ok) throw new Error(g.error);
    expect(g.state.phase).toBe('swapReturn');
    expect(g.state.turn).toBe(partner);
    expect(g.state.hands[maker].length).toBe(4);
    const back = g.state.hands[partner][2];
    const r = applyAction(g.state, { type: 'swapReturn', seat: partner, card: back });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.phase).toBe('play');
    expect(r.state.hands[maker]).toContain(back);
    expect(r.state.hands[partner]).toContain(give);
    expect(r.state.hands[maker].length).toBe(5);
    expect(r.state.hands[partner].length).toBe(5);
    expect(r.state.swapCard ?? null).toBeNull();
  });
  it('only the right person can act, with a card they hold', () => {
    const s0 = lone(7);
    expect(applyAction(s0, { type: 'swapGive', seat: s0.sitOut!, card: 0 }).ok).toBe(false);
    expect(applyAction(s0, { type: 'swapGive', seat: s0.maker!, card: s0.hands[s0.sitOut!][0] }).ok).toBe(false);
    expect(applyAction(s0, { type: 'play', seat: s0.maker!, card: s0.hands[s0.maker!][0] }).ok).toBe(false);
  });
  it('the waiting card never appears in anyone\'s view', () => {
    const s0 = lone(7);
    const g = applyAction(s0, { type: 'swapGive', seat: s0.maker!, card: s0.hands[s0.maker!][0] });
    if (!g.ok) throw new Error(g.error);
    expect('swapCard' in publicView(g.state, 0)).toBe(false);
  });
  it('off by default: a lone maker goes straight to play', () => {
    let { state } = newGame(rules({ partnersBest: false }), 7);
    const r = applyAction(state, { type: 'orderUp', seat: state.turn, alone: true });
    if (!r.ok) throw new Error(r.error);
    state = r.state;
    if (state.phase === 'discard') { const d = applyAction(state, { type: 'discard', seat: state.dealer, card: state.hands[state.dealer][0] }); if (!d.ok) throw new Error(d.error); state = d.state; }
    expect(state.phase).toBe('play');
  });
});

describe('bots with every new rule on', () => {
  it('finish 150 games without an illegal move', () => {
    const r = rules({ farmersHand: true, aceNoFace: 'any', partnersBest: true, allowAlone: true });
    let swaps = 0, mulligans = 0;
    for (let g = 0; g < 150; g++) {
      let { state, events } = newGame(r, g + 500);
      mulligans += events.filter((e) => e.type === 'mulligan').length;
      for (let step = 0; step < 4000 && state.phase !== 'gameOver'; step++) {
        const a = state.phase === 'handOver' ? ({ type: 'next', seat: 0 } as const) : botAction(state, state.turn, 'hard');
        const res = applyAction(state, a);
        if (!res.ok) throw new Error(`illegal ${JSON.stringify(a)}: ${res.error}`);
        swaps += res.events.filter((e) => e.type === 'swapGive').length;
        mulligans += res.events.filter((e) => e.type === 'mulligan').length;
        state = res.state;
      }
      expect(state.phase).toBe('gameOver');
    }
    expect(swaps).toBeGreaterThan(0);
    expect(mulligans).toBeGreaterThan(0);
  });
});
