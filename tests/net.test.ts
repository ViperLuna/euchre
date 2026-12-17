import { afterEach, describe, expect, it } from 'vitest';
import { hostEndpoint } from '../src/net/transport';
import { GuestSession, HostSession, type GuestHooks, type HostHooks, type LobbyInfo, type Member, type Step } from '../src/net/session';

const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const code = () => `T${Date.now() % 100000}${n++}`;

interface Rig { chat: string[]; host: HostSession; actions: Array<[number, unknown]>; syncs: string[]; requests: string[]; disc: string[] }
const open: Array<{ close(): void }> = [];
afterEach(() => { while (open.length) open.pop()!.close(); });

async function rig(): Promise<Rig> {
  const r: Rig = { chat: [], host: null as unknown as HostSession, actions: [], syncs: [], requests: [], disc: [] };
  const hooks: HostHooks = {
    onLobby() {}, onAction: (s, a) => r.actions.push([s, a]), onSync: (m) => r.syncs.push(m.name), onDisconnect: (m, left) => r.disc.push(`${m.name}${left ? ':left' : ''}`),
    onSeatRequest: (m) => r.requests.push(m.name),
    onChat: (n, seat, t) => r.chat.push(`${n}|${seat}|${t}`),
  };
  r.host = new HostSession(await hostEndpoint('local', code()), 'Viper', hooks);
  open.push(r.host);
  return r;
}
interface G { s: GuestSession; lobby: LobbyInfo | null; steps: Step[]; errors: string[]; closed: string[]; chat: string[] }
async function join(r: Rig, name: string, token: string, spectate = false): Promise<G> {
  const g: G = { s: null as unknown as GuestSession, lobby: null, steps: [], errors: [], closed: [], chat: [] };
  const hooks: GuestHooks = { onLobby: (l) => { g.lobby = l; }, onStep: (s) => g.steps.push(s), onError: (m) => g.errors.push(m), onClosed: (why) => g.closed.push(why), onChat: (n, seat, t, mine) => g.chat.push(`${n}|${seat}|${t}${mine ? '|mine' : ''}`) };
  g.s = await GuestSession.connect('local', r.host.code, name, token, spectate, hooks);
  open.push({ close: () => g.s.leave() });
  await wait();
  return g;
}

describe('lobby and seats', () => {
  it('seats guests at Player 2, then 1, then 3; host is Player 4', async () => {
    const r = await rig();
    const a = await join(r, 'Ann', 'ta'); const b = await join(r, 'Bo', 'tb'); const c = await join(r, 'Cy', 'tc');
    expect(a.lobby!.you).toEqual({ role: 'player', seat: 1 });
    expect(b.lobby!.you.seat).toBe(0);
    expect(c.lobby!.you.seat).toBe(2);
    expect(c.lobby!.seats.map((s) => s.kind)).toEqual(['guest', 'guest', 'guest', 'host']);
  });
  it('a guest can move to an empty seat before the start', async () => {
    const r = await rig();
    const a = await join(r, 'Ann', 'ta');
    a.s.sendSit(2); await wait();
    expect(r.host.memberAt(2)?.name).toBe('Ann');
    expect(r.host.memberAt(1)).toBeUndefined();
  });
  it('a full table sends extra people to the spectator list, capped at 3', async () => {
    const r = await rig();
    for (const [i, nm] of ['A', 'B', 'C'].entries()) await join(r, nm, `t${i}`);
    const s1 = await join(r, 'S1', 'x1'); await join(r, 'S2', 'x2'); await join(r, 'S3', 'x3');
    expect(s1.lobby!.you.role).toBe('spectator');
    expect(r.host.spectators.length).toBe(3);
    await expect(join(r, 'S4', 'x4')).rejects.toThrow(/full|spectators/);
  });
  it('spectator mode can be chosen even when a seat is free', async () => {
    const r = await rig();
    const s = await join(r, 'Watcher', 'w', true);
    expect(s.lobby!.you).toEqual({ role: 'spectator', seat: -1 });
  });
});

describe('after the start', () => {
  it('routes only seated players actions and tells everyone their own view', async () => {
    const r = await rig();
    const a = await join(r, 'Ann', 'ta'); const w = await join(r, 'Watcher', 'w', true);
    r.host.start(); await wait();
    a.s.sendAction({ type: 'pass', seat: 1 }); w.s.sendAction({ type: 'pass', seat: 1 }); await wait();
    expect(r.actions).toEqual([[1, { type: 'pass', seat: 1 }]]);
    const seen: Array<number | null> = [];
    r.host.sendSteps((seat) => { seen.push(seat); return { view: { viewer: seat } as never, events: [] }; });
    await wait();
    expect(seen.sort()).toEqual([1, null].sort());
    expect(a.steps.at(-1)!.view.viewer).toBe(1);
    expect(w.steps.at(-1)!.view.viewer).toBeNull();
  });
  it('a spectator asks for a seat and the host approves', async () => {
    const r = await rig();
    const w = await join(r, 'Watcher', 'w', true);
    r.host.start(); await wait();
    w.s.sendWantSeat(true); await wait();
    expect(r.requests).toEqual(['Watcher']);
    const m = r.host.spectators[0];
    r.host.decide(m, true); await wait();
    expect(m.role).toBe('player');
    expect(m.seat).toBe(1);
    expect(w.lobby!.you).toEqual({ role: 'player', seat: 1 });
    expect(r.syncs).toContain('Watcher');
  });
  it('a host who said no leaves them watching', async () => {
    const r = await rig();
    const w = await join(r, 'Watcher', 'w', true);
    r.host.start(); w.s.sendWantSeat(true); await wait();
    r.host.decide(r.host.spectators[0], false); await wait();
    expect(r.host.spectators[0].role).toBe('spectator');
    expect(w.errors.length).toBe(1);
  });
  it('auto-seat puts the first requester straight into a free seat', async () => {
    const r = await rig();
    r.host.autoSeat = true;
    const w = await join(r, 'Watcher', 'w', true); r.host.start(); await wait();
    w.s.sendWantSeat(true); await wait();
    expect(r.host.memberAt(1)?.name).toBe('Watcher');
    expect(r.requests).toEqual([]);
  });
  it('auto-seat fills a seat that opens when a player leaves on purpose', async () => {
    const r = await rig();
    r.host.autoSeat = true;
    const [a, b, c] = [await join(r, 'A', 'ta'), await join(r, 'B', 'tb'), await join(r, 'C', 'tc')];
    void b; void c;
    const w = await join(r, 'Watcher', 'w', false); // table is full, so this is a spectator
    expect(w.lobby!.you.role).toBe('spectator');
    r.host.start(); w.s.sendWantSeat(true); await wait();
    expect(r.host.memberAt(1)?.name).toBe('A'); // still waiting: no seat free
    a.s.leave(); await wait(80);
    expect(r.host.memberAt(1)?.name).toBe('Watcher');
    expect(r.disc).toContain('A:left');
  });
  it('a dropped player keeps their seat and gets it back by token or by name', async () => {
    const r = await rig();
    const a = await join(r, 'Ann', 'ta');
    r.host.start();
    const m = r.host.memberAt(1) as Member;
    m.conn!.close(); (m as Member).connected = false; r.host['dropConn']?.(m.conn as never, false);
    expect(m.seat).toBe(1);
    const back = await join(r, 'Ann', 'ta');
    expect(back.lobby!.you.seat).toBe(1);
    expect(r.syncs).toContain('Ann');
    void a;
  });
  it('a new browser reclaims a dropped seat by name', async () => {
    const r = await rig();
    await join(r, 'Ann', 'ta');
    r.host.start();
    const m = r.host.memberAt(1)!;
    m.connected = false; m.conn = null;
    const again = await join(r, 'Ann', 'brand-new-token');
    expect(again.lobby!.you).toEqual({ role: 'player', seat: 1 });
  });
  it('late joiners with no token become spectators, not seat thieves', async () => {
    const r = await rig();
    await join(r, 'Ann', 'ta'); r.host.start(); await wait();
    const late = await join(r, 'Zed', 'zz');
    expect(late.lobby!.you.role).toBe('spectator');
    expect(r.syncs).toContain('Zed');
  });
});

describe('chat', () => {
  it('reaches everybody, marks your own line, shows spectators as seat -1, and is cleaned and rate limited', async () => {
    const r = await rig();
    const a = await join(r, 'Ann', 'ta'); const w = await join(r, 'Wat', 'tw', true);
    a.s.sendChat('  hello   there '); await wait();
    expect(r.chat).toEqual(['Ann|1|hello there']);
    expect(a.chat).toEqual(['Ann|1|hello there|mine']);
    expect(w.chat).toEqual(['Ann|1|hello there']);
    w.s.sendChat('x'.repeat(500)); await wait();
    expect(r.chat[1]).toBe(`Wat|-1|${'x'.repeat(200)}`);
    await wait(450); a.s.sendChat('one'); a.s.sendChat('two'); await wait(100);
    expect(r.chat.filter((c) => c.startsWith('Ann')).length).toBe(2); // 'two' came too fast
    r.host.say('Viper', 3, 'hi all'); await wait();
    expect(a.chat.at(-1)).toBe('Viper|3|hi all');
    a.s.sendChat('   '); await wait();
    expect(r.chat.length).toBe(3); // hello, Wat, one: the blank line was dropped
  });
});

describe('turn timer bookkeeping', () => {
  it('a player becomes away only after a whole hand without acting, and acting clears it', async () => {
    const r = await rig();
    const a = await join(r, 'Ann', 'ta'); r.host.turnSecs = 30;
    const m = r.host.memberAt(1)!;
    expect(r.host.noteTimedOut(m, 4)).toBe(false); // first miss
    expect(r.host.noteTimedOut(m, 4)).toBe(false); // same hand
    expect(r.host.noteTimedOut(m, 5)).toBe(true);  // a full hand later
    await wait();
    expect(a.lobby!.seats[1].away).toBe(true);
    expect(a.lobby!.turnSecs).toBe(30);
    r.host.noteActed(m); await wait();
    expect(a.lobby!.seats[1].away).toBeUndefined();
    expect(r.host.noteTimedOut(m, 6)).toBe(false);
  });
});
