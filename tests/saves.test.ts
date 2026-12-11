import { describe, expect, it } from 'vitest';
import { newGame } from '../src/engine/game';
import { CLASSIC_RULES } from '../src/engine/types';
import { makeExportFile, parseExportFile } from '../src/saves';

const { state } = newGame(CLASSIC_RULES);
describe('save files', () => {
  it('round-trips a solo save', () => {
    const f = makeExportFile('solo', { mode: 'solo', human: 3, level: 'hard' }, state);
    const r = parseExportFile(JSON.stringify(f), 'solo');
    expect(r.ok && r.file.cfg?.level).toBe('hard');
  });
  it('round-trips an online save with its player list', () => {
    const f = makeExportFile('online', { hostName: 'Viper', level: 'normal', guests: [{ name: 'Ann', seat: 1 }] }, state);
    const r = parseExportFile(JSON.stringify(f), 'online');
    expect(r.ok && r.file.online?.guests[0].name).toBe('Ann');
  });
  it('refuses the wrong kind, junk, and other apps', () => {
    const solo = JSON.stringify(makeExportFile('solo', { mode: 'solo', human: 3, level: 'easy' }, state));
    expect(parseExportFile(solo, 'online').ok).toBe(false);
    expect(parseExportFile('not json', 'solo').ok).toBe(false);
    expect(parseExportFile(JSON.stringify({ app: 'brummy', format: 2 }), 'solo').ok).toBe(false);
  });
});
