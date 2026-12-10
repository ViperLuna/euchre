import { looksLikeState } from './engine/game';
import type { BotLevel } from './engine/bot';
import type { GameState, RuleSet, Seat } from './engine/types';

export interface LocalConfig { mode: 'solo' | 'watch'; human: Seat | null; level: BotLevel; }
export interface SaveFile { v: 1; savedAt: number; cfg: LocalConfig; state: GameState; }

const LOCAL = 'euchre.save.local';

export function saveLocal(cfg: LocalConfig, state: GameState): void {
  try {
    localStorage.setItem(LOCAL, JSON.stringify({ v: 1, savedAt: Date.now(), cfg, state } satisfies SaveFile));
  } catch { /* storage full or blocked: the game still plays */ }
}
export function clearLocal(): void { localStorage.removeItem(LOCAL); }
export function loadLocal(): SaveFile | null {
  try {
    const raw = localStorage.getItem(LOCAL);
    if (!raw) return null;
    const f = JSON.parse(raw) as SaveFile;
    if (f?.v !== 1 || !looksLikeState(f.state) || !f.cfg) return null;
    return f;
  } catch { return null; }
}

// ---- preferences
export interface Prefs { oppCards: 'auto' | 'on' | 'off'; sort: 'suit' | 'rank' | 'mine'; customOrder: number[]; speed: number; scoreStyle: 'numbers' | 'cards'; }
const PREFS = 'euchre.prefs';
export const prefs: Prefs = { oppCards: 'auto', sort: 'suit', customOrder: [], speed: 1, scoreStyle: 'numbers', ...(() => { try { return JSON.parse(localStorage.getItem(PREFS) ?? '{}'); } catch { return {}; } })() };
export const savePrefs = (): void => localStorage.setItem(PREFS, JSON.stringify(prefs));

const RULES = 'euchre.rules';
export function loadRules(def: RuleSet): RuleSet {
  try { return { ...def, ...JSON.parse(localStorage.getItem(RULES) ?? '{}') }; } catch { return def; }
}
export const saveRules = (r: RuleSet): void => localStorage.setItem(RULES, JSON.stringify(r));
