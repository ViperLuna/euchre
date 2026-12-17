import { looksLikeState } from './engine/game';
import type { BotLevel } from './engine/bot';
import type { GameState, RuleSet, Seat } from './engine/types';

export interface LocalConfig { mode: 'solo' | 'watch'; human: Seat | null; level: BotLevel; }
/** Who sits where in an online game (the host is always seat 3). */
export interface MemberSave { token: string; name: string; role: 'player' | 'spectator'; seat: number }
export interface SaveFile { v: 1; savedAt: number; cfg: LocalConfig; state: GameState; }

/** `?profile=x` gives a tab its own saves, so several players can be tried out in one browser */
const NS = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('profile') ?? '' : '';
const LOCAL = `euchre${NS}.save.local`;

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


// ---- online: the host's own save slot (separate from the solo one) and what a guest needs to walk back in
const ONLINE = `euchre${NS}.save.online`;
export interface OnlineSave {
  v: 1; savedAt: number; code: string; hostName: string; level: BotLevel; autoSeat: boolean; turnSecs?: number;
  members: MemberSave[]; state: GameState;
}
export function saveOnline(o: Omit<OnlineSave, 'v' | 'savedAt'>): void {
  try { localStorage.setItem(ONLINE, JSON.stringify({ v: 1, savedAt: Date.now(), ...o } satisfies OnlineSave)); } catch { /* storage full or blocked */ }
}
export function clearOnline(): void { localStorage.removeItem(ONLINE); }
export function loadOnline(): OnlineSave | null {
  try {
    const raw = localStorage.getItem(ONLINE);
    if (!raw) return null;
    const f = JSON.parse(raw) as OnlineSave;
    if (f?.v !== 1 || !looksLikeState(f.state) || !Array.isArray(f.members) || typeof f.code !== 'string') return null;
    if (Date.now() - f.savedAt > 24 * 3600 * 1000) return null; // the room is long gone
    return f;
  } catch { return null; }
}

const JOIN = `euchre${NS}.join`;
/** A guest or spectator only keeps the room code, their name and their seat token; the host holds the game. */
export interface JoinSave { code: string; name: string; token: string; spectate: boolean; savedAt: number }
export function saveJoin(j: Omit<JoinSave, 'savedAt'>): void { try { localStorage.setItem(JOIN, JSON.stringify({ ...j, savedAt: Date.now() })); } catch { /* ignore */ } }
export function clearJoin(): void { localStorage.removeItem(JOIN); }
export function loadJoin(): JoinSave | null {
  try {
    const j = JSON.parse(localStorage.getItem(JOIN) ?? 'null') as JoinSave | null;
    if (!j || typeof j.code !== 'string' || typeof j.token !== 'string' || Date.now() - j.savedAt > 12 * 3600 * 1000) return null;
    return j;
  } catch { return null; }
}
export function makeToken(): string { return Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2); }
export function loadName(): string { return localStorage.getItem(`euchre${NS}.name`) ?? ''; }
export function saveName(n: string): void { try { localStorage.setItem(`euchre${NS}.name`, n); } catch { /* ignore */ } }

// ---- export / import files (same idea as Brummy: one app tag, a version, and which way it can be loaded)
export interface ExportFile {
  app: 'euchre'; format: 1; kind: 'solo' | 'online'; savedAt: number; state: GameState;
  cfg?: LocalConfig;
  online?: { hostName: string; level: BotLevel; guests: { name: string; seat: number }[] };
}
export function makeExportFile(kind: 'solo', cfg: LocalConfig, state: GameState): ExportFile;
export function makeExportFile(kind: 'online', online: NonNullable<ExportFile['online']>, state: GameState): ExportFile;
export function makeExportFile(kind: 'solo' | 'online', x: LocalConfig | NonNullable<ExportFile['online']>, state: GameState): ExportFile {
  return kind === 'solo'
    ? { app: 'euchre', format: 1, kind, savedAt: Date.now(), state, cfg: x as LocalConfig }
    : { app: 'euchre', format: 1, kind, savedAt: Date.now(), state, online: x as NonNullable<ExportFile['online']> };
}
export type ParseResult = { ok: true; file: ExportFile } | { ok: false; error: string };
/** Read a save file and check it is the kind the player is trying to load. */
export function parseExportFile(text: string, want: 'solo' | 'online'): ParseResult {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: "That doesn't look like a Euchre save file." }; }
  const r = raw as Partial<ExportFile>;
  if (!r || r.app !== 'euchre' || r.format !== 1 || !looksLikeState(r.state) || (r.kind !== 'solo' && r.kind !== 'online')) {
    return { ok: false, error: "That doesn't look like a Euchre save file." };
  }
  if (r.kind !== want) {
    return { ok: false, error: want === 'online' ? "That's a solo save, not an online one." : "That's an online save. Load it from Host an online game." };
  }
  if (want === 'solo' && !r.cfg) return { ok: false, error: 'That save is missing its settings.' };
  if (want === 'online' && !r.online) return { ok: false, error: 'That online save is missing its player list.' };
  return { ok: true, file: r as ExportFile };
}
