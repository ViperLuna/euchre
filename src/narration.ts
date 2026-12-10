import type { HandResult } from './engine/types';

export const PAUSE = '|';

/** "Team N" + what they took. A march reads "takes all five tricks"; a lone sweep worth 4 reads "takes four points". */
export function pointsClips(r: HandResult): string[] {
  const clip = r.march && !r.euchred
    ? (r.alone && r.points === 4 ? 'takes_four_points' : 'takes_all_five_tricks')
    : ({ 1: 'takes_the_point', 2: 'takes_two_points' } as Record<number, string>)[r.points];
  return clip ? [`team_${r.scoringTeam + 1}`, clip] : [];
}

/**
 * Barn announcements for one finished hand. A team that has just reached one point from winning is announced:
 * the first team in says "is in the barn"; a second team arriving while the other is already there says "has joined the barn".
 */
export function barnClips(scores: [number, number], r: HandResult, pointsToWin: number): string[] {
  const barn = pointsToWin - 1;
  const out: string[] = [];
  for (const t of [0, 1] as const) {
    const before = scores[t] - (r.scoringTeam === t ? r.points : 0);
    if (scores[t] !== barn || before === barn) continue;
    out.push(PAUSE, `team_${t + 1}`, scores[1 - t] === barn ? 'has_joined_the_barn' : 'is_in_the_barn');
  }
  return out;
}
