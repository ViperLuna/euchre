/**
 * Audio: card sfx (files), a synthesized "ding" for your turn, and stitched narration clips.
 * Everything is silent until a user tap unlocks the AudioContext (required on phones),
 * and a missing clip file is simply skipped, so narration can be recorded and dropped in later.
 */
export interface AudioPrefs { sfx: number; voice: number; muted: boolean; narration: boolean; ding: boolean }
const KEY = 'euchre.audio';
export const audioPrefs: AudioPrefs = { sfx: 0.8, voice: 1, muted: false, narration: true, ding: true, ...safeParse(localStorage.getItem(KEY)) };
function safeParse(s: string | null): Partial<AudioPrefs> { try { return s ? JSON.parse(s) : {}; } catch { return {}; } }
export const saveAudioPrefs = (): void => localStorage.setItem(KEY, JSON.stringify(audioPrefs));

let ctx: AudioContext | null = null;
const base = import.meta.env.BASE_URL;
const buffers = new Map<string, AudioBuffer | null>();
const loading = new Map<string, Promise<AudioBuffer | null>>();

let silentEl: HTMLAudioElement | null = null;
// Tiny silent WAV (0.1 s, 8 kHz mono). Playing it through an <audio> element moves iOS to the "playback"
// audio session, so Web Audio is heard even with the ring/silent switch on mute.
function silentWavUrl(): string {
  const n = 800, b = new Uint8Array(44 + n);
  const w = (o: number, str: string) => { for (let i = 0; i < str.length; i++) b[o + i] = str.charCodeAt(i); };
  const d = new DataView(b.buffer);
  w(0, 'RIFF'); d.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, 8000, true); d.setUint32(28, 8000, true); d.setUint16(32, 1, true); d.setUint16(34, 8, true); w(36, 'data'); d.setUint32(40, n, true);
  b.fill(128, 44);
  let bin = ''; b.forEach((v) => { bin += String.fromCharCode(v); });
  return 'data:audio/wav;base64,' + btoa(bin);
}

export function unlockAudio(): void {
  try {
    const nav = navigator as unknown as { audioSession?: { type: string } };
    if (nav.audioSession) nav.audioSession.type = 'playback';
  } catch { /* unsupported */ }
  try {
    if (!silentEl) {
      silentEl = new Audio(silentWavUrl());
      silentEl.loop = true;
      silentEl.setAttribute('playsinline', '');
    }
    void silentEl.play().catch(() => { /* needs a gesture; next tap retries */ });
  } catch { /* no audio element */ }
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new AC();
    }
    if (ctx.state !== 'running') void ctx.resume();
    // Play one silent buffer inside the gesture: the classic iOS unlock.
    const src = ctx.createBufferSource();
    src.buffer = ctx.createBuffer(1, 1, 22050);
    src.connect(ctx.destination);
    src.start(0);
  } catch { /* no audio available */ }
}

function load(url: string): Promise<AudioBuffer | null> {
  if (buffers.has(url)) return Promise.resolve(buffers.get(url)!);
  let p = loading.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok && !(r.headers.get('content-type') ?? '').includes('text/html') ? r.arrayBuffer() : Promise.reject(new Error('missing'))))
      .then((ab) => ctx!.decodeAudioData(ab))
      .then((b) => { buffers.set(url, b); return b; })
      .catch(() => { buffers.set(url, null); return null; });
    loading.set(url, p);
  }
  return p;
}

function playBuffer(b: AudioBuffer, vol: number, onEnd?: () => void): void {
  const src = ctx!.createBufferSource();
  const g = ctx!.createGain();
  g.gain.value = vol;
  src.buffer = b;
  src.connect(g).connect(ctx!.destination);
  if (onEnd) src.onended = onEnd;
  src.start();
}

const GROUPS: Record<string, number> = { lift: 3, down: 3, shuffle: 4 };
export function sfx(group: 'lift' | 'down' | 'shuffle'): void {
  if (!ctx || ctx.state !== 'running' || audioPrefs.muted || audioPrefs.sfx <= 0) return;
  const n = 1 + Math.floor(Math.random() * GROUPS[group]);
  void load(`${base}audio/sfx/${group}_${n}.mp3`).then((b) => { if (b) playBuffer(b, audioPrefs.sfx); });
}

/** A short two-note chime, generated in code (no file). */
export function ding(): void {
  if (!ctx || ctx.state !== 'running' || audioPrefs.muted || !audioPrefs.ding) return;
  const t = ctx.currentTime;
  [[880, 0], [1318.5, 0.11]].forEach(([f, d]) => {
    const o = ctx!.createOscillator();
    const g = ctx!.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + d);
    g.gain.exponentialRampToValueAtTime(0.25 * Math.max(audioPrefs.sfx, 0.2), t + d + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.5);
    o.connect(g).connect(ctx!.destination);
    o.start(t + d);
    o.stop(t + d + 0.55);
  });
}

/** A soft, low, falling two-note "pass" cue (generated in code). Deliberately unlike the turn ding. */
export function passSound(): void {
  if (!ctx || ctx.state !== 'running' || audioPrefs.muted || audioPrefs.sfx <= 0) return;
  const t = ctx.currentTime;
  [[392, 0], [293.7, 0.09]].forEach(([f, d]) => {
    const o = ctx!.createOscillator();
    const g = ctx!.createGain();
    o.type = 'triangle';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + d);
    g.gain.exponentialRampToValueAtTime(0.22 * Math.max(audioPrefs.sfx, 0.2), t + d + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.22);
    o.connect(g).connect(ctx!.destination);
    o.start(t + d);
    o.stop(t + d + 0.25);
  });
}

// ---- narration: clips play one after another. A sentence plays only if every REQUIRED clip in it exists, so a half-recorded
// set stays silent instead of saying a bare "Player 3". An id starting with '?' is optional: spoken if the file exists,
// skipped if not. '|' in a list is a short pause between two sentences.
import { PAUSE } from './narration';
interface Sentence { clips: string[]; ready: Promise<boolean> }
let voiceQueue: Sentence[] = [];
let speaking = false;
export function speak(clips: string[]): void {
  if (!ctx || ctx.state !== 'running' || audioPrefs.muted || !audioPrefs.narration || audioPrefs.voice <= 0 || clips.length === 0) return;
  const ready = Promise.all(clips.filter((c) => c !== PAUSE).map((id) => load(`${base}audio/narration/${id.replace('?', '')}.mp3`).then((b) => b !== null || id.startsWith('?')))).then((all) => all.every(Boolean));
  if (voiceQueue.length > 4) voiceQueue = voiceQueue.slice(-2); // never fall far behind the game
  voiceQueue.push({ clips, ready });
  if (!speaking) void drain();
}
/** resolves once the narration queue has finished talking (or after maxMs, so a stuck clip can't stall the game) */
export function whenQuiet(maxMs = 8000): Promise<void> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const check = () => { if ((!speaking && voiceQueue.length === 0) || Date.now() - t0 > maxMs) resolve(); else window.setTimeout(check, 80); };
    window.setTimeout(check, 120);
  });
}
async function drain(): Promise<void> {
  speaking = true;
  while (voiceQueue.length) {
    const sentence = voiceQueue.shift()!;
    if (!(await sentence.ready)) continue;
    let spoke = false, pausedLast = false;
    for (const id of sentence.clips) {
      if (id === PAUSE) {
        // no pause before the first clip or twice in a row (a missing optional clip can leave one behind)
        if (spoke && !pausedLast) { pausedLast = true; await new Promise((r) => window.setTimeout(r, 320)); }
        continue;
      }
      const b = await load(`${base}audio/narration/${id.replace('?', '')}.mp3`);
      if (!b) continue;
      spoke = true; pausedLast = false;
      (window as unknown as { __voiceLog?: string[] }).__voiceLog?.push(id.replace('?', ''));
      await new Promise<void>((res) => {
        playBuffer(b, audioPrefs.voice, res);
        window.setTimeout(res, b.duration * 1000 + 300);
      });
      await new Promise((r) => window.setTimeout(r, 40)); // tiny gap between stitched clips
    }
  }
  speaking = false;
}

// iOS suspends audio when the app goes to the background or a call interrupts; the next touch brings it back.
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', () => { if (ctx && ctx.state !== 'running') unlockAudio(); }, { passive: true });
}
