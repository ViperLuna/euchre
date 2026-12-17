import type { Action, GameEvent } from '../engine/types';
import type { PublicState } from '../engine/view';
import { connectToHost } from './transport';
import type { Conn, HostEndpoint, TransportKind } from './transport';

/** The host (the browser that runs the engine) is always Player 4, seat 3 (Team 2). */
export const HOST_SEAT = 3;
/** Guests are offered Player 2 (the host's partner) first, then Player 1, then Player 3. */
export const GUEST_SEAT_ORDER = [1, 0, 2];
export const MAX_SPECTATORS = 3;

// ---------------------------------------------------------------- protocol
export interface SeatInfo { kind: 'host' | 'guest' | 'bot'; name: string; connected: boolean; /** timed out through a whole hand: short clock until they act again */ away?: boolean }
export interface LobbyInfo {
  hostName: string;
  seats: SeatInfo[];
  spectators: { name: string; wantsSeat: boolean }[];
  started: boolean;
  /** what the receiving person is: a seated player or a spectator */
  you: { role: 'player' | 'spectator'; seat: number };
  /** host option: the next spectator in line is seated automatically when a seat opens */
  autoSeat: boolean;
  /** host option: seconds a seated player gets per decision (0 = no limit) */
  turnSecs: number;
}

export interface Step { view: PublicState; events: GameEvent[] }

export type ToHost =
  | { t: 'join'; name: string; token: string; spectate?: boolean }
  | { t: 'sit'; seat: number }
  | { t: 'wantSeat'; want: boolean }
  | { t: 'chat'; text: string }
  | { t: 'action'; action: Action }
  | { t: 'ping' }
  | { t: 'leave' };

export type ToGuest =
  | { t: 'joined' }
  | { t: 'lobby'; lobby: LobbyInfo }
  | { t: 'step'; step: Step; snap?: boolean }
  | { t: 'error'; msg: string }
  | { t: 'pong' }
  | { t: 'chat'; name: string; seat: number; text: string; mine?: boolean }
  | { t: 'bye'; reason: string };

export const CHAT_MAX = 200;
const HOST_TIMEOUT_MS = 10000;
const GUEST_TIMEOUT_MS = 12000;

// ---------------------------------------------------------------- host side
export interface Member {
  token: string;
  name: string;
  conn: Conn | null;
  lastSeen: number;
  connected: boolean;
  role: 'player' | 'spectator';
  /** seat in the game (0..2 for guests), -1 for spectators */
  seat: number;
  wantsSeat: boolean;
  /** turn timer: hand number of their first unanswered timeout (cleared when they act) */
  idleHand?: number;
  away?: boolean;
}

/** how long an away player gets before the computer plays for them */
export const AWAY_SECS = 8;

export interface HostHooks {
  /** the roster or lobby changed */
  onLobby(): void;
  onAction(seat: number, a: Action): void;
  /** send this member a full picture of the table (they just joined, came back, or took a seat) */
  onSync(m: Member): void;
  onDisconnect(m: Member, left: boolean): void;
  /** a spectator asked for a seat and the host has to decide */
  onSeatRequest(m: Member): void;
  /** someone (not the host) said something; it has already been passed on to everybody else */
  onChat?(name: string, seat: number, text: string, mine?: boolean): void;
}

export function cleanName(raw: string, taken: string[]): string {
  let n = raw.replace(/\s+/g, ' ').trim().slice(0, 14) || 'Player';
  if (n.toLowerCase() === 'you') n = 'Player';
  const lower = taken.map((t) => t.toLowerCase());
  let out = n;
  for (let i = 2; lower.includes(out.toLowerCase()); i++) out = `${n.slice(0, 12)} ${i}`;
  return out;
}

export class HostSession {
  members: Member[] = [];
  started = false;
  autoSeat = false;
  turnSecs = 0;
  private timer: ReturnType<typeof setInterval>;
  private pending = new Set<Conn>();

  constructor(
    private ep: HostEndpoint,
    public hostName: string,
    private hooks: HostHooks,
    private now: () => number = () => Date.now(),
  ) {
    ep.onConnection((c) => this.accept(c));
    this.timer = setInterval(() => this.tick(), 2000);
  }

  get code(): string { return this.ep.code; }
  get players(): Member[] { return this.members.filter((m) => m.role === 'player'); }
  get spectators(): Member[] { return this.members.filter((m) => m.role === 'spectator'); }
  memberAt(seat: number): Member | undefined { return this.members.find((m) => m.role === 'player' && m.seat === seat); }

  /** seats a guest could be put in: not the host's, and nobody holds it (bots fill the rest) */
  freeSeats(): number[] { return GUEST_SEAT_ORDER.filter((s) => !this.memberAt(s)); }

  lobbyFor(m: Member | null): LobbyInfo {
    const seats: SeatInfo[] = [0, 1, 2, 3].map((s) => {
      if (s === HOST_SEAT) return { kind: 'host', name: this.hostName, connected: true };
      const g = this.memberAt(s);
      return g ? { kind: 'guest', name: g.name, connected: g.connected, away: g.away || undefined } : { kind: 'bot', name: '', connected: true };
    });
    return {
      hostName: this.hostName,
      seats,
      spectators: this.spectators.map((x) => ({ name: x.name, wantsSeat: x.wantsSeat })),
      started: this.started,
      you: m ? { role: m.role, seat: m.seat } : { role: 'player', seat: HOST_SEAT },
      autoSeat: this.autoSeat,
      turnSecs: this.turnSecs,
    };
  }

  broadcastLobby(): void {
    for (const m of this.members) m.conn?.send({ t: 'lobby', lobby: this.lobbyFor(m) } satisfies ToGuest);
  }

  /** Reopen a game that was in progress (after the host refreshed): everyone starts out disconnected. */
  restore(saved: { token: string; name: string; role: 'player' | 'spectator'; seat: number }[]): void {
    this.started = true;
    this.members = saved.filter((s) => s.role === 'player').map((s) => ({ token: s.token, name: s.name, role: 'player', seat: s.seat, conn: null, connected: false, lastSeen: this.now(), wantsSeat: false }));
  }

  /** a seated person acted for themselves: they're not away */
  noteActed(m: Member): void {
    const was = m.away;
    m.idleHand = undefined; m.away = false;
    if (was) { this.broadcastLobby(); this.hooks.onLobby(); }
  }

  /** the clock ran out on a seated person; true once a whole hand has gone by with no word from them */
  noteTimedOut(m: Member, handNo: number): boolean {
    if (m.idleHand === undefined) { m.idleHand = handNo; return false; }
    if (handNo > m.idleHand && !m.away) { m.away = true; this.broadcastLobby(); this.hooks.onLobby(); return true; }
    return false;
  }

  start(): void { this.started = true; this.broadcastLobby(); }

  sendStep(m: Member, step: Step, snap = false): void { m.conn?.send({ t: 'step', step, snap } satisfies ToGuest); }

  /** Everyone gets what they're allowed to see: seated players their own hand, spectators nobody's. */
  sendSteps(build: (seat: number | null) => Step): void {
    for (const m of this.members) if (m.conn) this.sendStep(m, build(m.role === 'player' ? m.seat : null));
  }

  sendError(seat: number, msg: string): void { this.memberAt(seat)?.conn?.send({ t: 'error', msg } satisfies ToGuest); }

  // ---- seat management (host-side decisions)
  /** Seat a spectator (host approved, or auto-seat). Returns false if no seat is free. */
  seatSpectator(m: Member, seat?: number): boolean {
    const free = this.freeSeats();
    const s = seat !== undefined && free.includes(seat) ? seat : free[0];
    if (s === undefined || m.role !== 'spectator') return false;
    m.role = 'player'; m.seat = s; m.wantsSeat = false;
    this.broadcastLobby();
    this.hooks.onSync(m);
    this.hooks.onLobby();
    return true;
  }

  kick(m: Member, reason = 'The host removed you from the table.'): void {
    m.conn?.send({ t: 'bye', reason } satisfies ToGuest);
    m.conn?.close();
    this.members = this.members.filter((x) => x !== m);
    this.broadcastLobby();
    this.hooks.onLobby();
  }

  /** the host decided a spectator's seat request */
  decide(m: Member, approve: boolean): void {
    if (approve) { if (!this.seatSpectator(m)) { m.conn?.send({ t: 'error', msg: 'No seat is free right now.' } satisfies ToGuest); m.wantsSeat = false; } }
    else { m.wantsSeat = false; m.conn?.send({ t: 'error', msg: 'The host said not right now.' } satisfies ToGuest); }
    this.broadcastLobby();
    this.hooks.onLobby();
  }

  /** When a seat opens up (someone left on purpose) and auto-seat is on, the first spectator in line sits down. */
  fillOpenSeats(): void {
    if (!this.autoSeat) return;
    for (const m of this.spectators) {
      if (!m.wantsSeat) continue;
      if (!this.seatSpectator(m)) break;
    }
  }

  private accept(conn: Conn): void {
    this.pending.add(conn);
    conn.on({
      message: (m) => this.onMessage(conn, m as ToHost),
      close: () => { this.pending.delete(conn); this.dropConn(conn, false); },
    });
  }

  private byConn(conn: Conn): Member | undefined { return this.members.find((g) => g.conn === conn); }

  private onMessage(conn: Conn, m: ToHost): void {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'join') { this.onJoin(conn, String(m.name ?? ''), String(m.token || ''), !!m.spectate); return; }
    const g = this.byConn(conn);
    if (!g) return;
    g.lastSeen = this.now();
    if (m.t === 'ping') conn.send({ t: 'pong' } satisfies ToGuest);
    else if (m.t === 'action') { if (this.started && g.role === 'player' && g.seat >= 0) this.hooks.onAction(g.seat, m.action); }
    else if (m.t === 'sit') this.onSit(g, Number(m.seat));
    else if (m.t === 'wantSeat') this.onWantSeat(g, !!m.want);
    else if (m.t === 'chat') this.onChatFrom(g, String(m.text ?? ''));
    else if (m.t === 'leave') this.dropConn(conn, true);
  }

  private lastChat = new Map<string, number>();
  private onChatFrom(g: Member, raw: string): void {
    const text = raw.replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
    const t = this.now();
    if (!text || t - (this.lastChat.get(g.token) ?? 0) < 400) return;
    this.lastChat.set(g.token, t);
    const seat = g.role === 'player' ? g.seat : -1;
    this.say(g.name, seat, text, g);
    this.hooks.onChat?.(g.name, seat, text);
  }
  /** send a chat line to every connected member (the host's own lines, and guests' lines echoed back to all) */
  say(name: string, seat: number, text: string, sender?: Member): void {
    for (const m of this.members) m.conn?.send({ t: 'chat', name, seat, text, ...(m === sender ? { mine: true } : {}) } satisfies ToGuest);
  }

  private onSit(g: Member, seat: number): void {
    // before the game starts a guest can move to any empty seat; later they can't (spectators ask the host instead)
    if (this.started || g.role !== 'player' || !GUEST_SEAT_ORDER.includes(seat) || this.memberAt(seat)) return;
    g.seat = seat;
    this.broadcastLobby();
    this.hooks.onLobby();
  }

  private onWantSeat(g: Member, want: boolean): void {
    if (g.role !== 'spectator') return;
    g.wantsSeat = want;
    if (want && this.autoSeat && this.seatSpectator(g)) return;
    this.broadcastLobby();
    this.hooks.onLobby();
    if (want) this.hooks.onSeatRequest(g);
  }

  private onJoin(conn: Conn, name: string, token: string, spectate: boolean): void {
    this.pending.delete(conn);
    let existing = this.members.find((g) => g.token === token);
    if (!existing && this.started && !spectate) {
      // A new tab or browser has no key. Let someone take back a seat that is empty right now by using the same name.
      const want = cleanName(name, []).toLowerCase();
      const t = this.now();
      const byName = this.players.find((g) => g.name.toLowerCase() === want);
      if (byName && (!byName.conn || !byName.connected || t - byName.lastSeen > 5000)) { existing = byName; existing.token = token; }
    }
    if (existing) {
      if (existing.conn && existing.conn !== conn) { const old = existing.conn; existing.conn = null; old.close(); }
      existing.conn = conn; existing.connected = true; existing.lastSeen = this.now();
      conn.send({ t: 'joined' } satisfies ToGuest);
      this.broadcastLobby();
      this.hooks.onLobby();
      if (this.started) this.hooks.onSync(existing);
      return;
    }
    const taken = [this.hostName, ...this.members.map((x) => x.name)];
    const nm = cleanName(name, taken);
    const seat = spectate || this.started ? undefined : this.freeSeats()[0];
    const role: 'player' | 'spectator' = seat === undefined ? 'spectator' : 'player';
    if (role === 'spectator' && this.spectators.length >= MAX_SPECTATORS) {
      conn.send({ t: 'bye', reason: this.started ? 'That game already has its three spectators.' : 'That room is full.' } satisfies ToGuest); conn.close(); return;
    }
    const m: Member = { token, name: nm, conn, connected: true, lastSeen: this.now(), role, seat: seat ?? -1, wantsSeat: false };
    this.members.push(m);
    conn.send({ t: 'joined' } satisfies ToGuest);
    this.broadcastLobby();
    this.hooks.onLobby();
    if (this.started) this.hooks.onSync(m);
  }

  private dropConn(conn: Conn, left: boolean): void {
    const g = this.byConn(conn);
    if (!g) return;
    g.conn = null;
    g.connected = false;
    if (left) conn.close();
    // spectators hold nothing; players before the start only hold a lobby spot; both just disappear
    if (g.role === 'spectator' || !this.started || left) {
      const wasSeated = g.role === 'player';
      this.members = this.members.filter((x) => x !== g);
      this.broadcastLobby();
      this.hooks.onLobby();
      if (wasSeated && this.started) { this.hooks.onDisconnect(g, true); this.fillOpenSeats(); }
    } else this.hooks.onDisconnect(g, false);
  }

  /** Drops people that have gone quiet. Runs on a timer; exposed for tests. */
  tick(): void {
    const t = this.now();
    for (const g of this.members.slice()) {
      if (g.conn && t - g.lastSeen > HOST_TIMEOUT_MS) { const c = g.conn; c.close(); this.dropConn(c, false); }
    }
  }

  close(reason = 'The host closed the game.'): void {
    clearInterval(this.timer);
    for (const g of this.members) { g.conn?.send({ t: 'bye', reason } satisfies ToGuest); g.conn?.close(); g.conn = null; }
    for (const c of this.pending) c.close();
    this.ep.close();
  }
}

// ---------------------------------------------------------------- guest side
export interface GuestHooks {
  onLobby(l: LobbyInfo): void;
  onStep(s: Step, snap: boolean): void;
  onError(msg: string): void;
  onChat?(name: string, seat: number, text: string, mine?: boolean): void;
  /** `lost` = the link dropped (the host may come back); otherwise the host ended the game on purpose */
  onClosed(reason: string, lost: boolean): void;
}

export class GuestSession {
  private conn!: Conn;
  private timer: ReturnType<typeof setInterval> | undefined;
  private lastHost = Date.now();
  private closed = false;
  private ready = false;

  private constructor(private hooks: GuestHooks, private now: () => number = () => Date.now()) {}

  static async connect(kind: TransportKind, code: string, name: string, token: string, spectate: boolean, hooks: GuestHooks, onStatus?: (s: string) => void): Promise<GuestSession> {
    const gs = new GuestSession(hooks);
    gs.conn = await connectToHost(kind, code, onStatus);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { gs.conn.close(); reject(new Error('The host did not answer.')); }, 8000);
      gs.conn.on({
        message: (m) => {
          const msg = m as ToGuest;
          if (msg.t === 'joined') { clearTimeout(timer); resolve(); return; }
          if (msg.t === 'bye') { clearTimeout(timer); reject(new Error(msg.reason)); return; }
          gs.handle(msg);
        },
        close: () => { clearTimeout(timer); reject(new Error('Could not join that game.')); },
      });
      gs.conn.send({ t: 'join', name, token, spectate } satisfies ToHost);
    });
    gs.ready = true;
    gs.conn.on({ message: (m) => gs.handle(m as ToGuest), close: () => gs.finish('Lost connection to the host.', true) });
    gs.lastHost = gs.now();
    gs.timer = setInterval(() => {
      if (gs.closed) return;
      gs.conn.send({ t: 'ping' } satisfies ToHost);
      if (gs.now() - gs.lastHost > GUEST_TIMEOUT_MS) gs.finish('Lost connection to the host.', true);
    }, 3000);
    return gs;
  }

  private handle(m: ToGuest): void {
    this.lastHost = this.now();
    switch (m.t) {
      case 'lobby': this.hooks.onLobby(m.lobby); break;
      case 'step': this.hooks.onStep(m.step, !!m.snap); break;
      case 'error': this.hooks.onError(m.msg); break;
      case 'chat': this.hooks.onChat?.(String(m.name ?? ''), Number(m.seat), String(m.text ?? '').slice(0, CHAT_MAX), !!m.mine); break;
      case 'bye': this.finish(m.reason); break;
      default: break;
    }
  }

  private finish(reason: string, lost = false): void {
    if (this.closed || !this.ready) return;
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    try { this.conn.close(); } catch { /* already gone */ }
    this.hooks.onClosed(reason, lost);
  }

  sendChat(text: string): void { if (!this.closed) this.conn.send({ t: 'chat', text } satisfies ToHost); }
  sendAction(action: Action): void { if (!this.closed) this.conn.send({ t: 'action', action } satisfies ToHost); }
  sendSit(seat: number): void { if (!this.closed) this.conn.send({ t: 'sit', seat } satisfies ToHost); }
  sendWantSeat(want: boolean): void { if (!this.closed) this.conn.send({ t: 'wantSeat', want } satisfies ToHost); }

  leave(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.conn.send({ t: 'leave' } satisfies ToHost);
    this.conn.close();
  }
}
