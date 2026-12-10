import type { HandResult } from './engine/types';

export const PAUSE = '|';

/**
 * Hand results are one or two sentences: what happened, then the points it earned.
 *   normal hand: "Team 1 takes the point."
 *   euchre:      "Team 1 has been euchred." (pause) "Team 2 takes two points."
 *   march:       "Team 1 takes all five tricks." (pause) "Team 1 takes two points / four points."
 */
export function pointsClips(r: HandResult): string[] {
  const pts = ({ 1: 'takes_the_point', 2: 'takes_two_points', 4: 'takes_four_points' } as Record<number, string>)[r.points];
  if (!pts) return [];
  const scored = [`team_${r.scoringTeam + 1}`, pts];
  if (r.euchred) return [`team_${r.makerTeam + 1}`, 'has_been_euchred', PAUSE, ...scored];
  if (r.march) return [`team_${r.scoringTeam + 1}`, 'takes_all_five_tricks', PAUSE, ...scored];
  return scored;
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
