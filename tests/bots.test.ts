import { describe, expect, it } from 'vitest';
import { botAction, type BotLevel } from '../src/engine/bot';
import { applyAction, legalPlays, newGame } from '../src/engine/game';
import { nextRand } from '../src/engine/rng';
import { CLASSIC_RULES, type GameState, type RuleSet } from '../src/engine/types';

function makeRand(seed: number) {
  let s = seed >>> 0;
  return () => { const [v, n] = nextRand(s); s = n; return v; };
}

/** Play a whole game with bots; every move is checked against the engine's own legality. */
function playGame(rules: RuleSet, seed: number, levels: BotLevel[]): GameState {
  const rand = makeRand(seed * 7919 + 1);
  let { state: s } = newGame(rules, seed);
  let guard = 0;
  while (s.phase !== 'gameOver') {
    if (++guard > 20000) throw new Error('game did not finish');
    if (s.phase === 'handOver') {
      const r = applyAction(s, { type: 'next', seat: 0 });
      if (!r.ok) throw new Error(r.error);
      s = r.state;
      continue;
    }
    const seat = s.turn;
    const a = botAction(s, seat, levels[seat], rand);
    if (a.type === 'play') expect(legalPlays(s, seat)).toContain(a.card);
    const r = applyAction(s, a);
    if (!r.ok) throw new Error(`${a.type} by seat ${seat} in ${s.phase}: ${r.error}`);
    s = r.state;
    // invariants
    const cards = s.hands.flat().length + s.trick.length + s.played.length - s.trick.length;
    expect(cards).toBeLessThanOrEqual(24);
  }
  return s;
}

describe('bots', () => {
  it('finish 300 games under varied rules without ever making an illegal move', () => {
    for (let i = 0; i < 300; i++) {
      const rules: RuleSet = {
        ...CLASSIC_RULES,
        pointsToWin: ([5, 7, 10, 11] as const)[i % 4],
        stickTheDealer: i % 3 !== 0,
        allowAlone: i % 5 !== 0,
        trumpMustBeBroken: i % 2 === 0,
        euchreTwo: i % 7 !== 0,
        aloneMarchFour: i % 6 !== 0,
      };
      const end = playGame(rules, i + 1, ['hard', 'normal', 'easy', 'normal']);
      expect(end.winner).not.toBeNull();
      expect(Math.max(...end.scores)).toBeGreaterThanOrEqual(rules.pointsToWin);
    }
  });

  it('hard bots beat easy bots more often than not', () => {
    let hardWins = 0;
    const N = 200;
    for (let i = 0; i < N; i++) {
      // hard on seats 0+2 (team 0), easy on seats 1+3 (team 1)
      const end = playGame({ ...CLASSIC_RULES }, 1000 + i, ['hard', 'easy', 'hard', 'easy']);
      if (end.winner === 0) hardWins++;
    }
    expect(hardWins / N).toBeGreaterThan(0.55);
  });

  it('makers win a believable share of hands (sanity check on the bidding)', () => {
    let made = 0, total = 0;
    for (let i = 0; i < 60; i++) {
      const rand = makeRand(i + 99);
      let { state: s } = newGame({ ...CLASSIC_RULES }, 500 + i);
      let hands = 0;
      while (s.phase !== 'gameOver' && hands < 12) {
        if (s.phase === 'handOver') {
          if (s.handResult) { total++; if (!s.handResult.euchred) made++; hands++; }
          const r = applyAction(s, { type: 'next', seat: 0 });
          if (r.ok) s = r.state;
          continue;
        }
        const r = applyAction(s, botAction(s, s.turn, 'normal', rand));
        if (!r.ok) throw new Error(r.error);
        s = r.state;
      }
    }
    expect(total).toBeGreaterThan(100);
    expect(made / total).toBeGreaterThan(0.5);
    expect(made / total).toBeLessThan(0.9);
  });
});
