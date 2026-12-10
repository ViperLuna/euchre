import { describe, expect, it } from 'vitest';
import { PAUSE, barnClips, pointsClips } from '../src/narration';
import type { HandResult } from '../src/engine/types';

const res = (o: Partial<HandResult>): HandResult => ({ makerTeam: 0, tricks: [3, 2], scoringTeam: 0, points: 1, euchred: false, march: false, alone: false, ...o });

describe('points narration', () => {
  it('reads by what was taken', () => {
    expect(pointsClips(res({}))).toEqual(['team_1', 'takes_the_point']);
    expect(pointsClips(res({ makerTeam: 0, scoringTeam: 1, points: 2, euchred: true }))).toEqual(['team_1', 'has_been_euchred', PAUSE, 'team_2', 'takes_two_points']);
    expect(pointsClips(res({ points: 2, march: true }))).toEqual(['team_1', 'takes_all_five_tricks', PAUSE, 'team_1', 'takes_two_points']);
    expect(pointsClips(res({ points: 4, march: true, alone: true }))).toEqual(['team_1', 'takes_all_five_tricks', PAUSE, 'team_1', 'takes_four_points']);
  });
  it('a lone sweep worth only 2 (4-point rule off) reads "takes two points"', () => {
    expect(pointsClips(res({ points: 2, march: true, alone: true }))).toEqual(['team_1', 'takes_all_five_tricks', PAUSE, 'team_1', 'takes_two_points']);
  });
  it('a euchre worth 1 (2-point rule off) reads "takes the point"', () => {
    expect(pointsClips(res({ makerTeam: 0, scoringTeam: 1, points: 1, euchred: true }))).toEqual(['team_1', 'has_been_euchred', PAUSE, 'team_2', 'takes_the_point']);
  });
});

describe('barn narration (10-point game, barn = 9)', () => {
  it('first team to reach 9 "is in the barn"', () => {
    expect(barnClips([9, 3], res({ scoringTeam: 0, points: 1 }), 10)).toEqual([PAUSE, 'team_1', 'is_in_the_barn']);
  });
  it('second team arriving while the other is already in "has joined the barn"', () => {
    // team 1 was already at 9, team 2 just went 8 -> 9
    expect(barnClips([9, 9], res({ scoringTeam: 1, points: 1 }), 10)).toEqual([PAUSE, 'team_2', 'has_joined_the_barn']);
  });
  it('says nothing when a team was already in the barn and the other team scored short of it', () => {
    expect(barnClips([9, 5], res({ scoringTeam: 1, points: 1 }), 10)).toEqual([]);
  });
  it('says nothing for a team that was already in the barn before this hand (it did not score)', () => {
    expect(barnClips([9, 6], res({ scoringTeam: 1, points: 2 }), 10)).toEqual([]);
  });
  it('jumping straight to the barn with a big score still counts', () => {
    expect(barnClips([9, 0], res({ scoringTeam: 0, points: 4 }), 10)).toEqual([PAUSE, 'team_1', 'is_in_the_barn']);
  });
  it('works for other targets (5-point game: barn = 4)', () => {
    expect(barnClips([4, 1], res({ scoringTeam: 0, points: 2 }), 5)).toEqual([PAUSE, 'team_1', 'is_in_the_barn']);
  });
  it('nothing when the team passes the barn and wins (no barn announcement on game over)', () => {
    expect(barnClips([10, 2], res({ scoringTeam: 0, points: 2 }), 10)).toEqual([]);
  });
});
