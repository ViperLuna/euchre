import { Keeper } from './ui/keeper';
import { botAction, type BotLevel } from './engine/bot';
import { RANK_LABEL, SUIT_SYMBOL, cardName, rankOf, suitOf } from './engine/cards';
import { applyAction, legalPlays, newGame, teamOf } from './engine/game';
import { publicView, type PublicState } from './engine/view';
import { CLASSIC_RULES, SUITS, type Action, type GameEvent, type GameState, type HandResult, type RuleSet, type Seat, type Suit } from './engine/types';
import { PAUSE, barnClips, pointsClips } from './narration';
import { audioPrefs, ding, saveAudioPrefs, sfx, speak, unlockAudio, whenQuiet, passSound } from './sounds';
import { makeExportFile, parseExportFile } from './saves';
import { clearLocal, clearOnline, clearJoin, loadLocal, loadOnline, loadJoin, loadName, loadRules, makeToken, prefs, saveJoin, saveLocal, saveName, saveOnline, savePrefs, saveRules, type LocalConfig } from './saves';
import { GuestSession, HostSession, HOST_SEAT, AWAY_SECS, type LobbyInfo, type Member, type Step as NetStep } from './net/session';
import { hostEndpoint, normalizeCode } from './net/transport';
import { Table, type SortMode, type UiState } from './ui/table';
import { Chat } from './ui/chat';
import { watchViewport } from './ui/viewport';

interface Step { view: PublicState; events: GameEvent[]; snap?: boolean }

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
const BARN = `<svg viewBox="0 0 32 32" aria-label="in the barn"><path d="M3 15 16 4l13 11v13H3Z" fill="#b3261e" stroke="#f4f1e6" stroke-width="1.5" stroke-linejoin="round"/><path d="M11 28V18h10v10M11 18l10 10M21 18 11 28" fill="none" stroke="#f4f1e6" stroke-width="1.3"/></svg>`;
const SUIT_WORD: Record<Suit, string> = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' };
const ACTIVE = ['bid1', 'bid2', 'discard', 'swapGive', 'swapReturn', 'play'];
/** the dealer's discard is private: everyone else just hears that a card went down */
const redact = (events: GameEvent[], seat: number | null): GameEvent[] => events.map((ev) => {
  if (ev.type === 'discard' && ev.seat !== seat) return { ...ev, card: -1 };
  if ((ev.type === 'swapGive' || ev.type === 'swapReturn') && ev.seat !== seat && ev.to !== seat) return { ...ev, card: -1 }; // only the two partners see the swapped cards
  return ev;
});
/** A guest or spectator only has a view, but the display code wants a game: rebuild one where only your own hand is real. */
function stateFromView(v: PublicState): GameState {
  const { viewer, myHand, handCounts, legal, allHands, ...rest } = v;
  void legal; void allHands;
  return { ...structuredClone(rest), rng: 0, kitty: [], hands: handCounts.map((n, i) => (i === viewer ? myHand.slice() : Array<number>(n).fill(-1))) } as GameState;
}
const GRACE_MS = 5000;

export class App {
  game!: GameState;
  cfg: LocalConfig = { mode: 'solo', human: 3, level: 'normal' };
  readonly table: Table;
  readonly ui: UiState;
  private view!: PublicState;
  private keepers: Keeper[] = [];
  /** scores as shown: only change after the hand-over narration is done */
  private shownScores: [number, number] = [0, 0];
  private queue: Step[] = [];
  private busy = false;
  private botTimer = 0;
  private dinged = '';
  private alone = false;
  private paused = false;
  private showHands = true;
  private toastTimer = 0;
  private chat: Chat;
  // ---- online
  role: 'local' | 'host' | 'guest' = 'local';
  private host: HostSession | null = null;
  private guest: GuestSession | null = null;
  private lobby: LobbyInfo | null = null;
  private lobbyOpen = false;
  private clockKey = '';
  private clockStart = 0;
  private net = { name: '', token: '', code: '', spectate: false, rules: CLASSIC_RULES as RuleSet, level: 'normal' as BotLevel };

  constructor() {
    window.setInterval(() => this.updateClock(), 250);
    this.ui = {
      sort: prefs.sort, customOrder: prefs.customOrder, selected: null, drag: null, shownTrick: [], shownTrickNo: 0, sweepTo: null,
      names: [0, 1, 2, 3].map((i) => `Player ${i + 1}`), oppCards: true, interactive: false, turnSeat: null, hideUpcard: false, reveal: null, spawnFrom: null, deckHold: false, deckExit: false, upDown: false, upHeld: false, upGone: false, discardFly: null,
    };
    const stage = $('stage');
    stage.appendChild($('controls'));
    this.table = new Table(stage, {
      onTap: (c) => this.onTap(c),
      onDropPlay: (c) => this.tryPlay(c),
      onReorder: (order) => { this.ui.customOrder = order; this.ui.sort = 'mine'; prefs.customOrder = order; prefs.sort = 'mine'; savePrefs(); this.refresh(); },
      onSort: (m) => this.setSort(m),
    });
    const vp = watchViewport($('app'));
    this.chat = new Chat({
      onSend: (t) => this.sendChat(t),
      onChange: () => { if (this.view) this.renderHud(); },
      resetScroll: () => vp.resetScroll(),
    });
    window.addEventListener('resize', () => this.refresh());
    window.visualViewport?.addEventListener('resize', () => this.refresh());
  }

  // ------------------------------------------------------------------ starting, resuming
  boot(): void {
    const q = new URLSearchParams(location.search);
    const join = q.get('join');
    if (join) { this.openJoin(normalizeCode(join)); return; }
    // this browser may remember both a room it hosted and one it joined: the most recent one wins
    const j = loadJoin();
    const o = loadOnline();
    const hostFirst = !!o && o.state.phase !== 'gameOver' && (!j || o.savedAt >= j.savedAt);
    if (j && !hostFirst) { void this.joinRoom(j.code, j.name, j.spectate, j.token, true); this.openBusy('Getting back into your game…'); return; }
    if (o && o.state.phase !== 'gameOver') {
      saveName(o.hostName);
      void this.createRoom({ rules: o.state.rules, level: o.level, hostName: o.hostName, autoSeat: o.autoSeat, turnSecs: o.turnSecs ?? 0, restore: o });
      return;
    }
    const f = loadLocal();
    if (f && f.state.phase !== 'gameOver') { this.resume(f.state, f.cfg); this.toast('Picked up where you left off.'); }
    else this.openMenu();
  }

  resume(state: GameState, cfg: LocalConfig): void {
    this.cfg = cfg;
    this.game = state;
    this.queue = [];
    this.busy = false;
    this.applyNames();
    this.ui.shownTrick = state.trick.slice();
    this.ui.shownTrickNo = state.trickNo;
    this.ui.sweepTo = null; this.ui.selected = null; this.ui.hideUpcard = false;
    this.ui.deckHold = false; this.ui.deckExit = false; this.ui.upDown = false; this.ui.upHeld = false; this.ui.upGone = false; this.ui.discardFly = null;
    this.alone = false;
    this.view = this.viewOf(state);
    this.shownScores = [state.scores[0], state.scores[1]];
    this.closeSheet();
    this.idle();
  }

  startGame(cfg: LocalConfig, rules: RuleSet): void {
    clearTimeout(this.botTimer);
    this.cfg = cfg;
    this.applyNames();
    const { state, events } = newGame(rules);
    this.game = state;
    this.queue = [];
    this.busy = false;
    this.ui.shownTrick = []; this.ui.shownTrickNo = 0; this.ui.sweepTo = null; this.ui.selected = null; this.alone = false;
    this.shownScores = [0, 0];
    this.view = this.viewOf(state);
    this.closeSheet();
    saveLocal(this.cfg, state);
    this.queue.push({ view: this.view, events });
    void this.run();
  }

  private applyNames(): void {
    const nick = (i: number): string => {
      if (this.role === 'host') return i === HOST_SEAT ? '' : this.host?.memberAt(i)?.name ?? '';
      if (this.role === 'guest') return this.lobby?.seats[i]?.kind === 'guest' || i === HOST_SEAT ? this.lobby!.seats[i].name : '';
      return '';
    };
    this.ui.names = [0, 1, 2, 3].map((i) => `Player ${i + 1}${i === this.cfg.human ? ' · You' : nick(i) ? ` · ${nick(i).slice(0, 9)}` : ''}`);
  }
  private viewOf(s: GameState): PublicState { return publicView(s, this.cfg.human, this.cfg.mode === 'watch' && this.showHands); }
  private get online(): boolean { return this.role !== 'local'; }
  private get speed(): number { return prefs.speed; }
  private delay(ms: number): Promise<void> { return sleep(ms / this.speed); }

  // ------------------------------------------------------------------ the action pipeline
  dispatch(a: Action): boolean {
    if (this.role === 'guest') { this.ui.selected = null; this.guest?.sendAction(a); return true; }
    return this.commit(a, 'local');
  }

  /** Apply an action to the game (ours, or a remote player's) and tell everybody who needs to know. */
  private commit(a: Action, from: 'local' | number): boolean {
    const r = applyAction(this.game, a);
    if (!r.ok) {
      if (from === 'local') { this.toast(r.error); this.refresh(); } else this.host?.sendError(from, r.error);
      return false;
    }
    this.game = r.state;
    this.persist();
    this.queue.push({ view: this.viewOf(this.game), events: r.events });
    this.broadcast(r.events);
    void this.run();
    return true;
  }

  private persist(): void {
    if (this.role === 'host' && this.host) {
      if (this.game.phase === 'gameOver') clearOnline();
      else saveOnline({
        code: this.host.code, hostName: this.host.hostName, level: this.net.level, autoSeat: this.host.autoSeat, turnSecs: this.host.turnSecs, state: this.game,
        members: this.host.members.filter((m) => m.role === 'player').map((m) => ({ token: m.token, name: m.name, role: m.role, seat: m.seat })),
      });
    } else if (this.role === 'local') {
      if (this.game.phase === 'gameOver') clearLocal(); else saveLocal(this.cfg, this.game);
    }
  }

  private broadcast(events: GameEvent[]): void {
    if (this.role !== 'host' || !this.host || !this.host.started) return;
    this.host.sendSteps((seat) => ({ view: publicView(this.game, seat as Seat | null), events: redact(events, seat) }));
  }

  /** a remote player's move arrives */
  private remoteAction(seat: number, a: Action): void {
    if (this.role !== 'host') return;
    if (a.type !== 'next' && a.seat !== seat) return; // nobody plays someone else's cards
    const who = this.host?.memberAt(seat);
    // the automatic play of a last card isn't the person being there
    const auto = a.type === 'play' && this.game.hands[seat]?.length === 1;
    if (who && !auto) this.host?.noteActed(who);
    if (a.type === 'next' && this.game.phase !== 'handOver') return; // someone else already started the next hand
    this.commit(a.type === 'next' ? { type: 'next', seat: seat as Seat } : a, seat);
  }

  private async run(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    clearTimeout(this.botTimer);
    this.ui.interactive = false;
    while (this.queue.length) await this.present(this.queue.shift()!);
    this.busy = false;
    this.idle();
  }

  /** the table as it was for the first deal of a hand that got redealt */
  private mulliganView(view: PublicState, ev: Extract<GameEvent, { type: 'mulligan' }>): PublicState {
    const v: PublicState = { ...view };
    const mine = ev.hands.find((h) => h.seat === view.viewer);
    if (mine) v.myHand = mine.cards.slice();
    if (view.allHands) v.allHands = view.allHands.map((h, i) => ev.hands.find((x) => x.seat === i)?.cards.slice() ?? h);
    return v;
  }

  private async present(step: Step): Promise<void> {
    const { view, events } = step;
    this.view = view;
    this.ui.turnSeat = null;
    this.ui.selected = null;
    // the deck stays on the table until the dealer is done (discard) or trump is settled; then it slides away
    this.ui.deckHold = events.some((e) => e.type === 'discard' || e.type === 'turnDown' || (e.type === 'orderUp' && !events.some((x) => x.type === 'pickup')));
    this.ui.deckExit = false; this.ui.upDown = false; this.ui.upHeld = events.some((e) => e.type === 'pickup'); this.ui.upGone = false; this.ui.discardFly = null;
    // opponents' face-down cards turn into the real card they play, and the upcard moves to the dealer's hand
    for (const ev of events) {
      if (ev.type === 'play' && ev.seat !== view.viewer && !view.allHands) this.table.rekey(`b${ev.seat}.${view.handCounts[ev.seat]}`, `c${ev.card}`);
    }
    for (let evIdx = 0; evIdx < events.length; evIdx++) {
      const ev = events[evIdx];
      const { text, clips } = this.describe(ev, view);
      if (text) this.caption(text);
      if (clips.length) speak(clips);
      switch (ev.type) {
        case 'deal':
          this.ui.shownTrick = []; this.ui.shownTrickNo = 0; this.ui.sweepTo = null; this.alone = false; this.ui.hideUpcard = false;
          if (ev.handNo === 1) this.shownScores = [0, 0];
          this.ui.reveal = null; this.view = view;
          {
            // a redeal is coming: show the hand that was dealt first (the viewer's own included), not the final one
            const next = events[evIdx + 1];
            if (next?.type === 'mulligan') this.view = this.mulliganView(view, next);
          }
          sfx('shuffle'); this.render(); await this.delay(1500); break;
        case 'mulligan': {
          const rev: Record<number, number[]> = {};
          for (const h of ev.hands) if (h.seat !== view.viewer) rev[h.seat] = h.cards;
          this.ui.reveal = rev; sfx('lift'); this.render(); await this.delay(3200);
          await this.gatherDeck(); this.ui.reveal = null; break;
        }
        case 'swapGive': sfx('lift'); this.render(); await this.delay(750); break;
        case 'swapReturn':
          this.ui.spawnFrom = view.viewer === ev.to ? ev.seat : view.viewer === ev.seat ? ev.to : null;
          sfx('down'); this.render(); await this.delay(850); this.ui.spawnFrom = null; break;
        case 'pass': passSound(); this.render(); await this.delay(800); break;
        case 'pickup':
          // the upcard leaves the deck for the dealer's hand (an opponent's face-down card turns into it, so it flies there)
          this.ui.upHeld = false;
          if (ev.seat !== view.viewer && this.ui.oppCards && !view.allHands) this.table.rekey(`c${ev.card}`, `b${ev.seat}.5`);
          sfx('lift'); this.render(); await this.delay(800);
          this.ui.upGone = true; this.render(); await this.delay(150); break;
        case 'discard':
          this.ui.discardFly = { seat: ev.seat, card: ev.card };
          sfx('down'); this.render(); await this.delay(650);
          await this.deckAway(); break;
        case 'redeal': await this.gatherDeck(); break;
        case 'turnDown': this.ui.upDown = true; sfx('down'); this.render(); await this.delay(750); await this.deckAway(); break;
        case 'orderUp':
          this.render(); await this.delay(800);
          if (!events.some((x) => x.type === 'pickup')) await this.deckAway(); // the dealer sits out: nobody picks up
          break;
        case 'play':
          this.ui.shownTrick = [...this.ui.shownTrick, { seat: ev.seat, card: ev.card }];
          sfx('down'); this.render(); await this.delay(600); break;
        case 'trickWon':
          await this.delay(850);
          this.ui.sweepTo = ev.seat; sfx('lift'); this.render(); await this.delay(600);
          this.ui.shownTrick = []; this.ui.shownTrickNo += 1; this.ui.sweepTo = null; this.render(); break;
        case 'trumpBroken': await this.delay(450); break;
        case 'handOver':
          this.render(); await this.delay(500); await whenQuiet();
          this.shownScores = [ev.scores[0], ev.scores[1]]; this.render(); await this.delay(900); break;
        default: this.render(); await this.delay(ev.type === 'sitOut' ? 250 : 800);
      }
    }
    this.render();
  }

  /** a redeal: every card is pulled into the middle (flipping face-down), then the deck moves to the dealer */
  private async gatherDeck(): Promise<void> {
    const v = this.view;
    sfx('lift'); this.table.gatherToCenter(v); await this.delay(1000);
    this.table.gatherToDealer(v); await this.delay(850);
    this.table.release();
  }

  private async deckAway(): Promise<void> {
    this.ui.deckExit = true; sfx('lift'); this.render();
    await this.delay(900);
    this.ui.deckHold = false; this.ui.deckExit = false; this.ui.upDown = false; this.ui.upHeld = false; this.ui.upGone = false; this.ui.discardFly = null;
    this.render();
  }

  private describe(ev: GameEvent, v: PublicState): { text: string; clips: string[] } {
    const p = (s: number) => `player_${s + 1}`;
    const nm = (s: number) => `Player ${s + 1}`;
    switch (ev.type) {
      case 'deal': return { text: `${nm(ev.dealer)} is dealing`, clips: [p(ev.dealer), 'is_dealing'] };
      case 'pass': return { text: `${nm(ev.seat)} passed`, clips: [] };
      case 'orderUp': return { text: `${nm(ev.seat)} ordered it up${ev.alone ? ' and is going alone' : ''}`, clips: [p(ev.seat), 'ordered_it_up', ...this.trumpClips(v.trump), ...(ev.alone ? [PAUSE, p(ev.seat), 'is_going_alone'] : [])] };
      case 'call': return { text: `${nm(ev.seat)} called ${SUIT_WORD[ev.suit]}${ev.alone ? ' and is going alone' : ''}`, clips: [p(ev.seat), 'has_called', ...this.trumpClips(ev.suit), ...(ev.alone ? [PAUSE, p(ev.seat), 'is_going_alone'] : [])] };
      case 'stuck': return { text: `${nm(ev.seat)} must call trump`, clips: [p(ev.seat), 'must_call_trump'] };
      case 'sitOut': return { text: `${nm(ev.seat)} sits out`, clips: [p(ev.seat), 'is_sitting_out'] };
      case 'redeal': return { text: 'Everyone passed. Redeal.', clips: ['everyone_passed'] };
      case 'mulligan': {
        const names = ev.hands.map((h) => `${nm(h.seat)} has ${h.reason === 'farmer' ? "a Farmer's hand" : 'called ace, no face'}`);
        const clips: string[] = [];
        ev.hands.forEach((h, i) => { if (i) clips.push(PAUSE); clips.push(p(h.seat), h.reason === 'farmer' ? 'has_a_farmers_hand' : 'has_called_ace_no_face'); });
        return { text: `${names.join('. ')}. Redeal.`, clips };
      }
      case 'swapGive': return { text: `${nm(ev.seat)} passes a card to ${nm(ev.to)}`, clips: [] };
      case 'swapReturn': return { text: `${nm(ev.seat)} sends one back`, clips: [] };
      case 'trumpBroken': return v.rules.trumpMustBeBroken ? { text: 'Trump has been broken', clips: ['trump_has_been_broken'] } : { text: '', clips: [] };
      case 'handOver':
        return { text: this.resultText(ev.result), clips: [...pointsClips(ev.result), ...barnClips(ev.scores, ev.result, v.rules.pointsToWin)] };
      case 'gameOver': return { text: `Team ${ev.winner + 1} wins the game!`, clips: [`team_${ev.winner + 1}`, 'has_won_the_game'] };
      default: return { text: '', clips: [] };
    }
  }
  /** "Hearts are trump." as its own sentence after the order-up or call (optional until the clip exists) */
  private trumpClips(trump: Suit | null): string[] {
    return trump ? [PAUSE, `?${SUIT_WORD[trump]}_are_trump`] : [];
  }
  private resultText(r: HandResult): string {
    const team = `Team ${r.scoringTeam + 1}`;
    if (r.euchred) return `Euchred! Team ${r.makerTeam + 1} was set. ${team} +${r.points}`;
    if (r.march && r.alone) return `${team} swept all five alone! +${r.points}`;
    if (r.march) return `${team} takes all five! +${r.points}`;
    return `${team} takes the hand. +${r.points}`;
  }

  // ------------------------------------------------------------------ idle: your turn, bot turns, banners
  private canAct(): boolean {
    return !this.busy && this.queue.length === 0 && this.cfg.human !== null && ACTIVE.includes(this.game.phase) && this.game.turn === this.cfg.human;
  }

  /** it's your turn and you hold exactly one card: there is no choice to make */
  private isLastCard(): boolean {
    const g = this.game, me = this.cfg.human;
    return me !== null && g.phase === 'play' && g.turn === me && g.hands[me].length === 1;
  }

  private idle(): void {
    if (this.busy || this.queue.length) return;
    const g = this.game;
    this.view = this.viewOf(g);
    this.ui.turnSeat = ACTIVE.includes(g.phase) ? g.turn : null;
    this.ui.interactive = this.canAct();
    this.render();
    if (this.canAct() && this.isLastCard()) {
      this.caption('Last card');
    } else if (this.canAct()) {
      const key = `${g.handNo}:${g.trickNo}:${g.phase}:${g.turn}:${g.passed}:${g.trick.length}`;
      if (key !== this.dinged) { this.dinged = key; ding(); }
      this.caption(g.phase === 'discard' ? 'Tap a card to discard' : g.phase === 'swapGive' ? `Tap a card to hand to ${this.ui.names[g.sitOut ?? 0].split(' · ')[0]}` : g.phase === 'swapReturn' ? `Tap a card to send back to ${this.ui.names[g.maker ?? 0].split(' · ')[0]}` : g.phase === 'play' ? 'Your turn' : 'Your bid');
    }
    this.scheduleBot();
  }

  private scheduleBot(): void {
    clearTimeout(this.botTimer);
    if (this.paused) return;
    const g = this.game;
    if (g.phase === 'handOver' && this.cfg.mode === 'watch') {
      this.botTimer = window.setTimeout(() => this.dispatch({ type: 'next', seat: 0 }), 3000 / this.speed);
      return;
    }
    if (this.canAct() && this.isLastCard()) {
      // nothing to decide with one card left: play it after a short beat so everyone sees it go
      const me = this.cfg.human!;
      this.botTimer = window.setTimeout(() => {
        if (this.canAct() && this.isLastCard()) this.dispatch({ type: 'play', seat: me, card: this.game.hands[me][0] });
      }, 800 / this.speed);
      return;
    }
    if (this.role === 'guest' || !ACTIVE.includes(g.phase) || g.turn === this.cfg.human) return;
    // online: a connected person at that seat decides for themselves; an empty seat is a bot; a dropped player gets a few seconds' grace
    const m = this.role === 'host' ? this.host?.memberAt(g.turn) : undefined;
    if (m?.connected) { this.scheduleClock(m); return; }
    const seat = g.turn;
    const extra = m ? GRACE_MS : 0;
    this.botTimer = window.setTimeout(() => {
      const cur = this.game;
      if (!ACTIVE.includes(cur.phase) || cur.turn !== seat || this.busy) return;
      if (this.host?.memberAt(seat)?.connected) return;
      this.dispatch(botAction(cur, seat, this.cfg.level));
    }, (650 + Math.random() * 450) / this.speed + extra);
  }

  /** online turn timer: a connected person who sits on their turn gets played for by the computer */
  private scheduleClock(m: Member): void {
    const host = this.host;
    if (!host || !host.turnSecs) return;
    const g = this.game, seat = g.turn, handNo = g.handNo;
    const secs = m.away ? Math.min(AWAY_SECS, host.turnSecs) : host.turnSecs;
    this.botTimer = window.setTimeout(() => {
      const cur = this.game;
      if (!ACTIVE.includes(cur.phase) || cur.turn !== seat || cur.handNo !== handNo || this.busy || this.queue.length) return;
      const who = host.memberAt(seat);
      if (!who?.connected) return;
      const asked = host.noteTimedOut(who, handNo);
      this.toast(`${who.name} ran out of time. The computer played for them.`);
      this.dispatch(botAction(cur, seat, this.cfg.level));
      if (asked) this.renderAway();
    }, secs * 1000 / this.speed);
  }

  /** host only: someone has sat through a whole hand without moving */
  private renderAway(): void {
    const stage = $('stage');
    stage.querySelector('.awaybox')?.remove();
    if (this.role !== 'host' || !this.host) return;
    const away = this.host.players.filter((m) => m.away);
    if (!away.length) return;
    const box = document.createElement('div');
    box.className = 'awaybox requests';
    for (const m of away) {
      const row = document.createElement('div'); row.className = 'panel';
      row.innerHTML = `<b>${this.esc(m.name)}</b> hasn't played a whole hand. `;
      const rep = document.createElement('button'); rep.className = 'btn primary'; rep.textContent = 'Replace with a bot';
      rep.onclick = () => { this.host?.kick(m, 'The host replaced you with a bot because you were away.'); this.renderAway(); this.scheduleBot(); };
      const keep = document.createElement('button'); keep.className = 'btn'; keep.textContent = 'Keep waiting';
      keep.onclick = () => { this.host?.noteActed(m); this.renderAway(); };
      row.append(rep, keep); box.append(row);
    }
    stage.append(box);
  }

  /** the countdown on your own turn */
  private updateClock(): void {
    const el = document.getElementById('turnclock');
    const secs = this.role === 'host' ? this.host?.turnSecs : this.role === 'guest' ? this.lobby?.turnSecs : 0;
    const me = this.cfg.human;
    const show = !!secs && !!this.game && this.canAct() && !this.paused && me !== null;
    if (!show) { if (el) el.remove(); this.clockKey = ''; return; }
    const g = this.game;
    const key = `${g.handNo}:${g.trickNo}:${g.phase}:${g.turn}:${g.passed}:${g.trick.length}`;
    if (key !== this.clockKey) { this.clockKey = key; this.clockStart = Date.now(); }
    const away = this.role === 'host' ? this.host?.memberAt(me!)?.away : this.lobby?.seats[me!]?.away;
    const total = away ? Math.min(AWAY_SECS, secs!) : secs!;
    const left = Math.max(0, Math.ceil(total - (Date.now() - this.clockStart) / 1000));
    let c = el;
    if (!c) { c = document.createElement('div'); c.id = 'turnclock'; $('stage').append(c); }
    c.textContent = String(left);
    c.classList.toggle('low', left <= 5);
  }

  // ------------------------------------------------------------------ input
  private onTap(card: number): void {
    if (!this.canAct()) return;
    const g = this.game, me = this.cfg.human!;
    if ((g.phase === 'discard' && me === g.dealer) || g.phase === 'swapGive' || g.phase === 'swapReturn') {
      if (this.ui.selected === card) {
        this.ui.selected = null;
        const act: Action = g.phase === 'discard' ? { type: 'discard', seat: me, card } : g.phase === 'swapGive' ? { type: 'swapGive', seat: me, card } : { type: 'swapReturn', seat: me, card };
        this.dispatch(act);
      } else { this.ui.selected = card; sfx('lift'); this.refresh(); }
      return;
    }
    if (g.phase === 'play') {
      if (this.ui.selected === card) { this.tryPlay(card); return; }
      if (!legalPlays(g, me).includes(card)) { this.explainIllegal(); return; }
      this.ui.selected = card; sfx('lift'); this.refresh();
    }
  }

  private explainIllegal(): void {
    const g = this.game;
    this.toast(g.trick.length === 0 ? "Trump hasn't been broken yet." : 'You must follow suit.');
  }

  private tryPlay(card: number): void {
    const g = this.game, me = this.cfg.human;
    this.ui.selected = null;
    if (me === null || !this.canAct() || g.phase !== 'play') { this.refresh(); return; }
    if (!legalPlays(g, me).includes(card)) { this.explainIllegal(); this.refresh(); return; }
    this.dispatch({ type: 'play', seat: me, card });
  }

  private setSort(m: SortMode): void {
    this.ui.sort = m; this.ui.selected = null; prefs.sort = m; savePrefs(); this.refresh();
  }

  // ------------------------------------------------------------------ drawing
  private refresh(): void { if (this.view) this.render(); }

  private render(): void {
    const oppCards = prefs.oppCards === 'on' || (prefs.oppCards === 'auto' && $('stage').clientWidth >= 700);
    // when spectating there is no hand of your own: hidden hands must turn into card backs, never vanish
    this.ui.oppCards = oppCards || this.cfg.human === null;
    this.table.render(this.view, this.ui);
    this.renderHud();
    this.renderControls();
    this.renderBanner();
  }

  private caption(t: string): void { $('caption').textContent = t; }

  private sendChat(text: string): void {
    if (this.role === 'host' && this.host) {
      const name = this.net.name;
      this.host.say(name, HOST_SEAT, text);
      this.chat.add({ name, seat: HOST_SEAT, text, mine: true });
      this.table.bubble(HOST_SEAT, text);
    } else if (this.role === 'guest') this.guest?.sendChat(text); // the host echoes it back to everyone, us included
  }
  private onChatLine(name: string, seat: number, text: string, mine = false): void {
    this.chat.add({ name, seat, text, mine });
    this.table.bubble(seat, text);
    if (!this.chat.open && !mine && seat < 0) this.toast(`${name}: ${text.length > 60 ? text.slice(0, 60) + '…' : text}`);
  }

  private toast(msg: string): void {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove('show'), 1800);
  }

  private renderHud(): void {
    const v = this.view;
    const target = v.rules.pointsToWin;
    const mineTeam = this.cfg.human === null ? -1 : teamOf(this.cfg.human);
    const cards = prefs.scoreStyle === 'cards';
    this.updateKeepers(cards, target);
    const score = (t: number) => {
      const sc = this.shownScores[t];
      const barn = sc === target - 1;
      return `<div class="score t${t}${mineTeam === t ? ' mine' : ''}"><div><span class="lbl">Team ${t + 1}${mineTeam === t ? ' (you)' : ''}</span><span class="num">${cards ? '' : barn ? BARN : sc}</span></div></div>`;
    };
    let mid = '';
    if (v.phase === 'bid1') mid = `<b>Round 1</b><br>${this.cardHtml(v.upcard)} turned up`;
    else if (v.phase === 'bid2') mid = `<b>Round 2</b><br>${SUIT_WORD[v.turnedDown!]} turned down`;
    else if (v.trump && (v.phase === 'play' || v.phase === 'discard')) {
      const red = v.trump === 'H' || v.trump === 'D';
      mid = `<b class="${red ? 'red' : ''}">${SUIT_SYMBOL[v.trump]} ${SUIT_WORD[v.trump]}</b> · Player ${v.maker! + 1}${v.alone ? ' alone' : ''}<br>Tricks ${v.tricksWon[0]} – ${v.tricksWon[1]}`;
    } else if (v.phase === 'handOver') mid = '<b>Hand over</b>';
    else if (v.phase === 'gameOver') mid = `<b>Team ${v.winner! + 1} wins</b>`;
    $('hud').innerHTML = `${score(0)}<div class="hud-mid">${mid}</div>${score(1)}${this.online ? `<button class="iconbtn chatbtn" id="chat-btn" aria-label="Chat">💬${this.chat.unread ? `<i class="badge">${Math.min(this.chat.unread, 9)}</i>` : ''}</button>` : ''}${v.lastTrick ? '<button class="iconbtn" id="peek-btn" aria-label="Last trick" title="Last trick">↶</button>' : ''}<button class="iconbtn" id="menu-btn" aria-label="Menu">☰</button>`;
    const chatBtn = document.getElementById('chat-btn');
    if (chatBtn) chatBtn.onclick = () => this.chat.toggle();
    const peek = document.getElementById('peek-btn');
    if (peek) peek.onclick = () => this.openLastTrick();
    $('menu-btn').onclick = () => { unlockAudio(); this.openGameMenu(); };
  }
  /** traditional card keepers sit in the top corners of the table */
  private updateKeepers(on: boolean, target: number): void {
    if (!on) { this.keepers.forEach((k) => k.destroy()); this.keepers = []; return; }
    const stage = $('stage');
    const cw = Math.round(Math.max(34, Math.min(56, stage.clientWidth * 0.12)));
    if (this.keepers.length === 0) {
      const mk = (suit: 'S' | 'H', left: boolean) => {
        const k = new Keeper(stage, { cw, suit, mirrorX: left, mirrorY: true, barnSide: left ? 'right' : 'left' });
        k.el.style.top = '8px';
        if (left) k.el.style.left = '8px'; else k.el.style.right = '8px';
        return k;
      };
      this.keepers = [mk('S', true), mk('H', false)];
    }
    this.keepers.forEach((k, t) => {
      k.size(cw);
      k.set(target, this.shownScores[t], this.shownScores[t] === target - 1);
    });
  }

  private cardHtml(c: number): string {
    const red = suitOf(c) === 'H' || suitOf(c) === 'D';
    return `<b class="${red ? 'red' : ''}">${cardName(c)}</b>`;
  }

  private renderControls(): void {
    const c = $('controls');
    c.style.bottom = `${this.table.H - this.table.handTop + 34}px`;
    c.innerHTML = '';
    if (!this.canAct()) return;
    const g = this.game, me = this.cfg.human!;
    const mk = (cls: string, html: string, fn: () => void, disabled = false) => {
      const b = document.createElement('button');
      b.className = cls; b.innerHTML = html; b.disabled = disabled;
      b.onclick = () => { unlockAudio(); fn(); };
      return b;
    };
    const aloneBox = () => {
      const l = document.createElement('label');
      l.className = 'check';
      l.innerHTML = `<input type="checkbox" ${this.alone ? 'checked' : ''}/> Go alone`;
      (l.firstElementChild as HTMLInputElement).onchange = (e) => { this.alone = (e.target as HTMLInputElement).checked; };
      return l;
    };
    if (g.phase === 'bid1') {
      const row = document.createElement('div'); row.className = 'row';
      row.append(
        mk('btn', 'Pass', () => this.dispatch({ type: 'pass', seat: me })),
        mk('btn primary', me === g.dealer ? `Pick it up (${SUIT_WORD[suitOf(g.upcard)]})` : `Order it up (${SUIT_WORD[suitOf(g.upcard)]})`, () => { const a = this.alone; this.alone = false; this.dispatch({ type: 'orderUp', seat: me, alone: a }); }),
      );
      c.append(row);
      if (g.rules.allowAlone) c.append(aloneBox());
    } else if (g.phase === 'bid2') {
      const row = document.createElement('div'); row.className = 'row';
      for (const su of SUITS) {
        if (su === g.turnedDown) continue;
        row.append(mk(`btn suit${su === 'H' || su === 'D' ? ' red' : ''}`, `${SUIT_SYMBOL[su]}`, () => { const a = this.alone; this.alone = false; this.dispatch({ type: 'call', seat: me, suit: su, alone: a }); }));
      }
      const stuck = g.rules.stickTheDealer && me === g.dealer;
      row.append(mk('btn', stuck ? 'Stuck: must call' : 'Pass', () => this.dispatch({ type: 'pass', seat: me }), stuck));
      c.append(row);
      if (g.rules.allowAlone) c.append(aloneBox());
    }
  }

  private renderBanner(): void {
    const stage = $('stage');
    stage.querySelector('.banner')?.remove();
    const g = this.game;
    if (this.busy || this.queue.length) return;
    if (g.phase !== 'handOver' && g.phase !== 'gameOver') return;
    const b = document.createElement('div');
    b.className = 'banner';
    const r = g.handResult;
    const text = r ? this.resultText(r) : '';
    const panel = document.createElement('div');
    panel.className = 'panel';
    if (g.phase === 'gameOver') {
      const won = this.cfg.human !== null && teamOf(this.cfg.human) === g.winner;
      panel.innerHTML = `<b>${this.cfg.human === null ? `Team ${g.winner! + 1} wins!` : won ? 'You win! 🎉' : `Team ${g.winner! + 1} wins`}</b>${text}<br>Final: ${this.shownScores[0]} – ${this.shownScores[1]}`;
      const row = document.createElement('div'); row.className = 'row';
      if (this.role === 'guest') {
        const wait = document.createElement('div'); wait.className = 'panel'; wait.textContent = 'Waiting for the host to start another game…';
        row.append(wait);
      } else {
        const again = document.createElement('button'); again.className = 'btn primary'; again.textContent = 'Play again';
        again.onclick = () => { unlockAudio(); if (this.role === 'host') this.startHostGame(); else this.startGame(this.cfg, g.rules); };
        row.append(again);
      }
      const menu = document.createElement('button'); menu.className = 'btn'; menu.textContent = 'Menu';
      menu.onclick = () => (this.online ? this.openGameMenu() : this.openMenu());
      row.append(menu);
      b.append(panel, row);
    } else {
      panel.innerHTML = `<b>${text}</b>Score ${this.shownScores[0]} – ${this.shownScores[1]}`;
      b.append(panel);
      if (this.cfg.mode === 'solo' || (this.online && this.cfg.human !== null)) {
        const next = document.createElement('button'); next.className = 'btn primary'; next.textContent = 'Next hand';
        next.onclick = () => { unlockAudio(); this.dispatch({ type: 'next', seat: this.cfg.human ?? 0 }); };
        b.append(next);
      }
    }
    stage.append(b);
  }

  // ------------------------------------------------------------------ online: hosting
  private netKind(): 'peer' | 'local' { return new URLSearchParams(location.search).get('net') === 'local' ? 'local' : 'peer'; }

  private resetDisplay(): void {
    clearTimeout(this.botTimer);
    this.queue = []; this.busy = false;
    this.ui.shownTrick = this.game ? this.game.trick.slice() : [];
    this.ui.shownTrickNo = this.game ? this.game.trickNo : 0;
    this.ui.sweepTo = null; this.ui.selected = null; this.ui.hideUpcard = false; this.alone = false;
    this.ui.deckHold = false; this.ui.deckExit = false; this.ui.upDown = false; this.ui.upHeld = false; this.ui.upGone = false; this.ui.discardFly = null;
  }

  /** Open a room. With `restore`, reopen a game that was in progress (same code if the broker lets us). */
  private async createRoom(opts: { rules: RuleSet; level: BotLevel; hostName: string; autoSeat: boolean; turnSecs: number; restore?: ReturnType<typeof loadOnline> }): Promise<void> {
    this.openBusy(opts.restore ? 'Reopening your room…' : 'Opening a room…');
    let ep;
    try { ep = await hostEndpoint(this.netKind(), opts.restore?.code); }
    catch (e) { this.openNotice('Could not open a room', (e as Error).message, () => this.openHostSetup()); return; }
    this.leaveOnline(false);
    this.role = 'host';
    this.net = { ...this.net, name: opts.hostName, rules: opts.rules, level: opts.level };
    this.host = new HostSession(ep, opts.hostName, {
      onLobby: () => { this.applyNames(); this.persistSoon(); if (this.lobbyOpen) this.renderLobby(); else { this.refresh(); this.renderRequests(); } },
      onAction: (seat, a) => this.remoteAction(seat, a),
      onSync: (m) => this.syncMember(m),
      onDisconnect: (m, left) => {
        this.toast(left ? `${m.name} left. A bot took their seat.` : `${m.name} disconnected. A bot steps in if they don't come back.`);
        this.applyNames(); this.persistSoon();
        this.scheduleBot();
      },
      onSeatRequest: (m) => { this.toast(`${m.name} wants a seat`); this.renderRequests(); },
      onChat: (name, seat, text) => this.onChatLine(name, seat, text),
    });
    this.host.autoSeat = opts.autoSeat;
    this.host.turnSecs = opts.turnSecs;
    if (opts.restore) {
      const sv = opts.restore;
      this.host.restore(sv.members);
      this.cfg = { mode: 'solo', human: HOST_SEAT, level: opts.level };
      this.game = sv.state;
      this.resetDisplay();
      this.applyNames();
      this.view = this.viewOf(this.game);
      this.shownScores = [this.game.scores[0], this.game.scores[1]];
      this.closeSheet();
      this.persist();
      if (!sv.code) this.toast(`Game loaded. Room code ${ep.code}. Players rejoin with the names they played under.`);
      else if (ep.code !== sv.code) this.toast(`Your room code changed: it's now ${ep.code}`);
      else this.toast('Room reopened. Friends rejoin automatically.');
      this.idle();
    } else {
      this.lobbyOpen = true;
      this.renderLobby();
    }
  }

  private persistSoon(): void { if (this.role === 'host' && this.host?.started && this.game) this.persist(); }

  /** the host presses Deal (or Play again) */
  private startHostGame(): void {
    if (!this.host) return;
    const { state, events } = newGame(this.net.rules);
    this.cfg = { mode: 'solo', human: HOST_SEAT, level: this.net.level };
    this.game = state;
    this.lobbyOpen = false;
    this.host.start();
    this.resetDisplay();
    this.shownScores = [0, 0];
    this.applyNames();
    this.view = this.viewOf(state);
    $('overlay').classList.remove('show'); $('overlay').innerHTML = ''; this.paused = false;
    this.persist();
    this.queue.push({ view: this.view, events });
    this.broadcast(events);
    void this.run();
  }

  private syncMember(m: Member): void {
    if (!this.host?.started || !this.game) return;
    this.host.sendStep(m, { view: publicView(this.game, m.role === 'player' ? (m.seat as Seat) : null), events: [] }, true);
  }

  // ------------------------------------------------------------------ online: joining
  async joinRoom(code: string, name: string, spectate: boolean, token = makeToken(), auto = false): Promise<void> {
    code = normalizeCode(code);
    if (!auto) this.openBusy('Contacting the host…');
    this.net = { ...this.net, name, token, code, spectate };
    const hooks = {
      onLobby: (l: LobbyInfo) => {
        this.lobby = l;
        this.cfg = { ...this.cfg, human: l.you.role === 'player' ? (l.you.seat as Seat) : null };
        this.applyNames();
        if (this.lobbyOpen) this.renderLobby(); else this.refresh();
      },
      onStep: (st: NetStep, snap: boolean) => this.onNetStep(st, snap),
      onError: (msg: string) => this.toast(msg),
      onChat: (name: string, seat: number, text: string, mine?: boolean) => this.onChatLine(name, seat, text, mine),
      onClosed: (reason: string, lost: boolean) => this.onHostGone(reason, lost),
    };
    try {
      this.guest = await GuestSession.connect(this.netKind(), code, name, token, spectate, hooks, (st) => { if (!auto) this.openBusy(st); });
    } catch (e) {
      if (auto) { this.openNotice("Couldn't get back into the game", (e as Error).message, () => this.openMenu(), 'Main menu'); clearJoin(); }
      else this.openNotice('Could not join', (e as Error).message, () => this.openJoin());
      return;
    }
    this.leaveOnlineHostSide();
    this.role = 'guest';
    saveJoin({ code, name, token, spectate });
    this.lobbyOpen = true;
    this.renderLobby();
  }

  private onNetStep(st: NetStep, snap: boolean): void {
    this.role = 'guest';
    this.game = stateFromView(st.view);
    this.cfg = { mode: 'solo', human: st.view.viewer, level: 'normal' };
    this.applyNames();
    if (snap || this.lobbyOpen) {
      this.resetDisplay();
      this.shownScores = [st.view.scores[0], st.view.scores[1]];
      this.view = this.viewOf(this.game);
    }
    if (this.lobbyOpen) {
      this.lobbyOpen = false;
      $('overlay').classList.remove('show'); $('overlay').innerHTML = ''; this.paused = false;
    }
    if (snap && st.events.length === 0) { this.idle(); return; }
    this.queue.push({ view: st.view, events: st.events });
    void this.run();
  }

  private reconnecting = false;
  private onHostGone(reason: string, lost: boolean): void {
    this.guest = null;
    if (!lost) { clearJoin(); this.role = 'local'; this.lobbyOpen = false; this.openNotice('Game ended', reason, () => this.openMenu(), 'Main menu'); return; }
    if (this.reconnecting) return;
    this.reconnecting = true;
    this.toast('Lost the host. Trying to get back in…');
    void (async () => {
      for (let i = 0; i < 20 && this.role === 'guest'; i++) {
        await sleep(3000);
        try {
          const hooks = {
            onLobby: (l: LobbyInfo) => { this.lobby = l; this.cfg = { ...this.cfg, human: l.you.role === 'player' ? (l.you.seat as Seat) : null }; this.applyNames(); this.refresh(); },
            onStep: (st: NetStep, snap: boolean) => this.onNetStep(st, snap),
            onError: (msg: string) => this.toast(msg),
            onChat: (name: string, seat: number, text: string, mine?: boolean) => this.onChatLine(name, seat, text, mine),
            onClosed: (r: string, l: boolean) => this.onHostGone(r, l),
          };
          this.guest = await GuestSession.connect(this.netKind(), this.net.code, this.net.name, this.net.token, this.net.spectate, hooks);
          this.reconnecting = false; this.toast('Back in the game.');
          return;
        } catch (e) {
          const msg = (e as Error).message;
          if (/full|spectators|removed/i.test(msg)) { this.reconnecting = false; this.onHostGone(msg, false); return; }
        }
      }
      this.reconnecting = false;
      if (this.role === 'guest') { clearJoin(); this.role = 'local'; this.openNotice('Lost the host', "Couldn't get back into that game.", () => this.openMenu(), 'Main menu'); }
    })();
  }

  /** drop any online role (leaving a game, or starting something else) */
  private leaveOnline(clear = true): void {
    this.leaveOnlineHostSide();
    if (this.guest) { this.guest.leave(); this.guest = null; }
    if (clear) clearJoin();
    this.role = 'local'; this.lobby = null; this.lobbyOpen = false; this.reconnecting = false;
    this.chat.reset(); this.table.clearBubbles();
    $('stage').querySelector('.requests')?.remove();
  }
  private leaveOnlineHostSide(): void {
    if (this.host) { this.host.close(); this.host = null; }
  }

  /** the host's floating "wants a seat" prompts */
  private renderRequests(): void {
    const stage = $('stage');
    stage.querySelector('.requests:not(.awaybox)')?.remove();
    if (this.role !== 'host' || !this.host || this.host.autoSeat) return;
    const asking = this.host.spectators.filter((m) => m.wantsSeat);
    if (!asking.length || this.host.freeSeats().length === 0) return;
    const box = document.createElement('div');
    box.className = 'requests';
    for (const m of asking) {
      const row = document.createElement('div'); row.className = 'panel';
      row.innerHTML = `<b>${m.name.replace(/</g, '&lt;')}</b> wants a seat `;
      const yes = document.createElement('button'); yes.className = 'btn primary'; yes.textContent = 'Seat them';
      yes.onclick = () => { this.host?.decide(m, true); this.renderRequests(); };
      const no = document.createElement('button'); no.className = 'btn'; no.textContent = 'Not now';
      no.onclick = () => { this.host?.decide(m, false); this.renderRequests(); };
      row.append(yes, no); box.append(row);
    }
    stage.append(box);
  }

  // ------------------------------------------------------------------ save files
  private download(name: string, obj: unknown): void {
    const url = URL.createObjectURL(new Blob([JSON.stringify(obj)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  private pickFile(done: (text: string) => void): void {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.json,application/json';
    input.onchange = () => { const f = input.files?.[0]; if (f) void f.text().then(done); };
    input.click();
  }
  /** the game on screen (or the saved solo game) as a file */
  private exportGame(): void {
    if (this.role === 'host' && this.host && this.game) {
      this.download('euchre-online.json', makeExportFile('online', { hostName: this.host.hostName, level: this.net.level, guests: this.host.players.map((m) => ({ name: m.name, seat: m.seat })) }, this.game));
    } else if (this.role === 'local' && this.game) {
      this.download('euchre-solo.json', makeExportFile('solo', this.cfg, this.game));
    } else { const f = loadLocal(); if (f) this.download('euchre-solo.json', makeExportFile('solo', f.cfg, f.state)); else this.toast('Nothing to save yet.'); }
  }
  private importSolo(): void {
    this.pickFile((text) => {
      const r = parseExportFile(text, 'solo');
      if (!r.ok) { this.toast(r.error); return; }
      this.leaveOnline();
      saveLocal(r.file.cfg!, r.file.state);
      this.resume(r.file.state, r.file.cfg!);
      this.toast('Game loaded.');
    });
  }
  /** an online save: reopen the room with the same seats; people rejoin with the name they played under */
  private importOnline(): void {
    this.pickFile((text) => {
      const r = parseExportFile(text, 'online');
      if (!r.ok) { this.toast(r.error); return; }
      const o = r.file.online!;
      void this.createRoom({
        rules: r.file.state.rules, level: o.level, hostName: o.hostName, autoSeat: false, turnSecs: 0,
        restore: { v: 1, savedAt: Date.now(), code: '', hostName: o.hostName, level: o.level, autoSeat: false, state: r.file.state,
          members: o.guests.map((g) => ({ token: makeToken(), name: g.name, role: 'player' as const, seat: g.seat })) },
      });
    });
  }

  // ------------------------------------------------------------------ online: sheets
  private esc(t: string): string { return t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!); }

  private openBusy(text: string): void { this.sheet(`<h2>Online</h2><p>${this.esc(text)}</p>`); }
  private openNotice(title: string, text: string, back: () => void, label = 'Back'): void {
    const s = this.sheet(`<h2>${this.esc(title)}</h2><p>${this.esc(text)}</p><div class="row"><button class="btn primary" data-a="ok">${label}</button></div>`);
    s.onclick = (e) => { if ((e.target as HTMLElement).dataset.a === 'ok') back(); };
  }

  private inviteLink(code: string): string { return `${location.origin}${location.pathname}?join=${code}`; }

  private openHostSetup(): void {
    const r = loadRules(CLASSIC_RULES);
    const saved = loadOnline();
    const chk = (k: keyof RuleSet, label: string, hint = '') => `<label class="field"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span><input type="checkbox" data-k="${k}" ${r[k] ? 'checked' : ''}/></label>`;
    const s = this.sheet(`<h2>Host an online game</h2>
      <p>You're Player 4 (Team 2). Friends who join sit down at Player 2, 1 and 3. Empty seats are bots.</p>
      ${saved ? '<div class="row"><button class="btn primary" data-a="resume">Resume your hosted game</button></div>' : ''}
      <div class="row"><button class="btn" data-a="loadfile">Load an online save file</button></div>
      <label class="field"><span>Your name</span><input type="text" maxlength="14" data-n="name" value="${this.esc(loadName())}" placeholder="Your name"/></label>
      <h3>Table rules</h3>
      <label class="field"><span>Points to win</span><select data-k="pointsToWin">${[5, 7, 10, 11].map((n) => `<option ${r.pointsToWin === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      ${chk('allowAlone', 'Going alone', 'Partner sits out. Taking all five tricks alone scores 4.')}
      ${chk('stickTheDealer', 'Stick the dealer', 'If everyone passes twice, the dealer must call trump.')}
      ${chk('euchreTwo', 'Euchre scores 2', 'Off: a euchre scores only 1.')}
      ${chk('aloneMarchFour', 'Alone march scores 4', 'Off: a lone sweep scores 2.')}
      ${chk('trumpMustBeBroken', 'Trump must be broken', "House rule: can't lead trump until it's been played, unless your hand is all trump.")}
      ${chk('farmersHand', "Farmer's hand", 'A hand of only 9s and 10s is turned face-up and the same dealer redeals.')}
      <label class="field"><span>Ace, no face<small>A hand with an ace and no K/Q/J is turned face-up and redealt.</small></span><select data-k="aceNoFace" data-str="1">${([['off', 'Off'], ['any', 'Any aces, no K/Q/J'], ['one', 'Exactly one ace, rest 9s/10s'], ['offsuit', 'One ace, none of the turned-up suit']] as const).map(([v, l]) => `<option value="${v}" ${(r.aceNoFace ?? 'off') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${chk('partnersBest', "Partner's Best", 'A lone maker hands one card to their partner, who hands one back, before play.')}
      <h3>Room</h3>
      <label class="field"><span>Bot skill</span><select data-n="level">${(['easy', 'normal', 'hard'] as BotLevel[]).map((l) => `<option ${this.net.level === l ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field"><span>Seat the next spectator automatically<small>When a seat opens, the first spectator who asked sits down. Off: you decide.</small></span><input type="checkbox" data-n="autoSeat"/></label>
      <label class="field"><span>Turn timer<small>If a player doesn't move in time, the computer plays for them. After a whole hand of that, you can swap them for a bot.</small></span><select data-n="turnSecs">${[[0, 'Off'], [20, '20 seconds'], [30, '30 seconds'], [45, '45 seconds'], [60, '60 seconds'], [90, '90 seconds']].map(([v, l]) => `<option value="${v}" ${v === 45 ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <div class="row" style="margin-top:14px"><button class="btn" data-a="cancel">Cancel</button><button class="btn primary" data-a="open">Open room</button></div>`);
    const readOpts = () => {
      const rules: RuleSet = { ...r };
      s.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-k]').forEach((el) => {
        const k = el.dataset.k!;
        if (el instanceof HTMLSelectElement) (rules as unknown as Record<string, unknown>)[k] = el.dataset.str ? el.value : Number(el.value);
        else (rules as unknown as Record<string, unknown>)[k] = (el as HTMLInputElement).checked;
      });
      const name = (s.querySelector('[data-n="name"]') as HTMLInputElement).value.trim() || 'Host';
      const level = (s.querySelector('[data-n="level"]') as HTMLSelectElement).value as BotLevel;
      const autoSeat = (s.querySelector('[data-n="autoSeat"]') as HTMLInputElement).checked;
      const turnSecs = Number((s.querySelector('[data-n="turnSecs"]') as HTMLSelectElement).value);
      return { rules, name, level, autoSeat, turnSecs };
    };
    s.onclick = (e) => {
      const a = (e.target as HTMLElement).dataset.a;
      if (a === 'cancel') { if (this.game) this.closeSheet(); else this.openMenu(); return; }
      unlockAudio();
      if (a === 'loadfile') { this.importOnline(); return; }
      if (a === 'resume' && saved) {
        saveName(saved.hostName);
        void this.createRoom({ rules: saved.state.rules, level: saved.level, hostName: saved.hostName, autoSeat: saved.autoSeat, turnSecs: saved.turnSecs ?? 0, restore: saved });
      } else if (a === 'open') {
        const o = readOpts();
        saveRules(o.rules); saveName(o.name);
        void this.createRoom({ rules: o.rules, level: o.level, hostName: o.name, autoSeat: o.autoSeat, turnSecs: o.turnSecs });
      }
    };
  }

  private openJoin(prefill = ''): void {
    const s = this.sheet(`<h2>Join a game</h2>
      <label class="field"><span>Your name</span><input type="text" maxlength="14" data-n="name" value="${this.esc(loadName())}" placeholder="Your name"/></label>
      <label class="field"><span>Room code</span><input type="text" maxlength="8" data-n="code" value="${this.esc(prefill)}" placeholder="ABCDE" autocapitalize="characters" style="text-transform:uppercase"/></label>
      <label class="field"><span>Just watch<small>Join as a spectator. You can ask for a seat later.</small></span><input type="checkbox" data-n="spectate"/></label>
      <div class="row" style="margin-top:14px"><button class="btn" data-a="cancel">Cancel</button><button class="btn primary" data-a="join">Join</button></div>`);
    s.onclick = (e) => {
      const a = (e.target as HTMLElement).dataset.a;
      if (a === 'cancel') { if (this.game) this.closeSheet(); else this.openMenu(); return; }
      if (a !== 'join') return;
      unlockAudio();
      const name = (s.querySelector('[data-n="name"]') as HTMLInputElement).value.trim() || 'Guest';
      const code = (s.querySelector('[data-n="code"]') as HTMLInputElement).value;
      const spectate = (s.querySelector('[data-n="spectate"]') as HTMLInputElement).checked;
      if (normalizeCode(code).length < 3) { this.toast('Type the room code first.'); return; }
      saveName(name);
      void this.joinRoom(code, name, spectate);
    };
  }

  /** the waiting room, for the host and for guests (before the game starts) */
  private renderLobby(): void {
    const isHost = this.role === 'host';
    const l = isHost ? this.host!.lobbyFor(null) : this.lobby;
    const code = isHost ? this.host!.code : this.net.code;
    const seatRow = (i: number): string => {
      const st = l?.seats[i];
      const label = !st ? '…' : st.kind === 'host' ? `${this.esc(st.name)} <small>(host)</small>` : st.kind === 'guest' ? `${this.esc(st.name)}${st.connected ? '' : ' <small>(away)</small>'}` : '<small>Bot</small>';
      const mine = !isHost && l?.you.role === 'player' && l.you.seat === i;
      let act = '';
      if (isHost && st?.kind === 'guest') act = `<button class="btn" data-kick="${i}">Remove</button>`;
      else if (!isHost && st?.kind === 'bot' && l?.you.role === 'player') act = `<button class="btn" data-sit="${i}">Sit here</button>`;
      return `<div class="field"><span><b>Player ${i + 1}</b> · Team ${(i % 2) + 1}${mine ? ' · <b>you</b>' : ''}<small>${label}</small></span>${act}</div>`;
    };
    const specs = (l?.spectators ?? []).map((x) => `<div class="field"><span>${this.esc(x.name)}${x.wantsSeat ? ' <small>wants a seat</small>' : ''}</span></div>`).join('') || '<small>Nobody yet. Up to 3 can watch.</small>';
    const s = this.sheet(`<h2>${isHost ? 'Your room' : 'Waiting room'}</h2>
      <div class="roomcode" aria-label="Room code">${code}</div>
      ${isHost ? `<div class="row"><button class="btn" data-a="copy">Copy invite link</button></div>` : '<p>Waiting for the host to start. Pick an empty seat if you like.</p>'}
      <h3>Seats</h3>${[0, 1, 2, 3].map(seatRow).join('')}
      <h3>Spectators</h3>${specs}
      ${isHost ? `<label class="field"><span>Seat the next spectator automatically</span><input type="checkbox" data-a2="auto" ${this.host!.autoSeat ? 'checked' : ''}/></label>` : ''}
      <div class="row" style="margin-top:14px"><button class="btn" data-a="leave">${isHost ? 'Close room' : 'Leave'}</button>${isHost ? '<button class="btn primary" data-a="deal">Deal</button>' : ''}</div>`);
    this.lobbyOpen = true;
    s.onchange = (e) => { if ((e.target as HTMLElement).dataset.a2 === 'auto') this.host!.autoSeat = (e.target as HTMLInputElement).checked; };
    s.onclick = (e) => {
      const t = e.target as HTMLElement;
      const a = t.dataset.a;
      if (t.dataset.kick) { const m = this.host!.memberAt(Number(t.dataset.kick)); if (m) this.host!.kick(m); return; }
      if (t.dataset.sit) { this.guest?.sendSit(Number(t.dataset.sit)); return; }
      if (a === 'copy') { void navigator.clipboard?.writeText(this.inviteLink(code)).then(() => this.toast('Invite link copied.')).catch(() => this.toast(this.inviteLink(code))); return; }
      if (a === 'leave') { this.leaveOnline(); this.lobbyOpen = false; this.openMenu(); return; }
      if (a === 'deal') { unlockAudio(); this.startHostGame(); }
    };
  }

  /** the online part of the in-game menu */
  private onlineMenuHtml(): string {
    const code = this.role === 'host' ? this.host!.code : this.net.code;
    const people = this.role === 'host'
      ? this.host!.members.map((m) => `<div class="field"><span>${this.esc(m.name)}<small>${m.role === 'player' ? `Player ${m.seat + 1}${m.connected ? '' : ' · away'}` : `watching${m.wantsSeat ? ' · wants a seat' : ''}`}</small></span><button class="btn" data-kick-m="${this.esc(m.token)}">Remove</button></div>`).join('')
      : '';
    const you = this.role === 'guest' && this.cfg.human === null ? '<p>You are watching.</p>' : '';
    const ask = this.role === 'guest' && this.cfg.human === null ? `<button class="btn" data-a="wantseat">${this.lobby?.spectators.find((x) => x.name === this.net.name)?.wantsSeat ? 'Cancel seat request' : 'Ask for a seat'}</button>` : '';
    return `<p>Room code <b>${code}</b></p>${you}${people ? `<h3>People</h3>${people}` : ''}<div class="menu-list">${ask}</div>`;
  }

  // ------------------------------------------------------------------ menus
  private sheet(html: string): HTMLElement {
    const o = $('overlay');
    o.innerHTML = `<div class="sheet">${html}</div>`;
    o.classList.add('show');
    this.paused = this.role === 'local';
    if (this.paused) clearTimeout(this.botTimer);
    return o.firstElementChild as HTMLElement;
  }
  closeSheet(): void {
    $('overlay').classList.remove('show');
    $('overlay').innerHTML = '';
    const was = this.paused;
    this.paused = false;
    if (this.lobbyOpen || (this.role === 'host' && !this.host?.started)) return;
    if ((was || this.online) && this.game && this.view) this.idle();
  }

  openMenu(): void {
    const sv = loadLocal();
    const s = this.sheet(`<h2>♠ Euchre ♥</h2>
      <p>Four players, two partnerships. You're Player 4 on Team 2, partnered with Player 2.</p>
      <div class="menu-list">
        ${sv && sv.state.phase !== 'gameOver' ? '<button class="btn primary" data-a="resume">Resume your game</button>' : ''}
        <button class="btn ${sv ? '' : 'primary'}" data-a="solo">Play vs bots</button>
        <button class="btn" data-a="watch">Watch bots play</button>
        <button class="btn" data-a="host">Host an online game</button>
        <button class="btn" data-a="join">Join with a room code</button>
        <button class="btn" data-a="settings">Settings</button>
        <button class="btn" data-a="how">How to play</button>
        <div class="row"><button class="btn" data-a="import">Load a save file</button>${sv ? '<button class="btn" data-a="export">Save to a file</button>' : ''}</div>
      </div>`);
    s.onclick = (e) => {
      unlockAudio();
      const a = (e.target as HTMLElement).dataset.a;
      if (a === 'resume' && sv) { this.leaveOnline(); this.resume(sv.state, sv.cfg); }
      else if (a === 'solo') this.openSetup('solo');
      else if (a === 'watch') this.openSetup('watch');
      else if (a === 'import') this.importSolo();
      else if (a === 'export') this.exportGame();
      else if (a === 'host') this.openHostSetup();
      else if (a === 'join') this.openJoin();
      else if (a === 'settings') this.openSettings(() => this.openMenu());
      else if (a === 'how') this.openHow(() => this.openMenu());
    };
  }

  /** The previous trick, laid out the way the table looks to you: you at the bottom, partner across, opponents left and right. */
  private openLastTrick(): void {
    const v = this.view, lt = v.lastTrick;
    if (!lt) return;
    const viewer = v.viewer ?? 3;
    const slot: string[] = ['', '', '', ''];
    const names = this.ui.names;
    lt.plays.forEach((pl, i) => {
      const su = suitOf(pl.card), rk = RANK_LABEL[rankOf(pl.card)], red = su === 'H' || su === 'D';
      const rel = (pl.seat - viewer + 4) % 4;
      const tag = `${pl.seat === lt.winner ? '<span class="pk-win">won</span>' : ''}${i === 0 ? '<span class="pk-lead">led</span>' : ''}`;
      slot[rel] = `<div class="pk${pl.seat === lt.winner ? ' won' : ''}"><div class="card"><div class="face${red ? ' red' : ''}"><div class="corner tl">${rk}<small>${SUIT_SYMBOL[su]}</small></div><div class="pip">${SUIT_SYMBOL[su]}</div><div class="corner br">${rk}<small>${SUIT_SYMBOL[su]}</small></div></div></div><div class="pk-name">${names[pl.seat]} ${tag}</div></div>`;
    });
    for (let r = 0; r < 4; r++) if (!slot[r]) { const seat = (viewer + r) % 4; slot[r] = `<div class="pk none"><div class="pk-name">${names[seat]}<br><small>${v.sitOut === seat ? 'sat out' : ''}</small></div></div>`; }
    const s = this.sheet(`<h2>Last trick</h2>
      <div class="peek"><div class="p2">${slot[2]}</div><div class="p1">${slot[1]}</div><div class="p3">${slot[3]}</div><div class="p0">${slot[0]}</div></div>
      <p>Trick won by <b>${names[lt.winner]}</b>.</p>
      <div class="menu-list"><button class="btn primary" data-a="back">Back to the game</button></div>`);
    s.onclick = (e) => { if ((e.target as HTMLElement).dataset.a === 'back') this.closeSheet(); };
  }

  private openGameMenu(): void {
    const g = this.game;
    const s = this.sheet(`<h2>Menu</h2>
      <p>Rules in play: first to <b>${g.rules.pointsToWin}</b>${g.rules.stickTheDealer ? ', stick the dealer' : ''}${g.rules.allowAlone ? ', going alone' : ''}${g.rules.trumpMustBeBroken ? ', trump must be broken' : ''}${g.rules.farmersHand ? ", Farmer's hand" : ''}${g.rules.aceNoFace && g.rules.aceNoFace !== 'off' ? ', ace no face' : ''}${g.rules.partnersBest ? ", Partner's Best" : ''}.</p>
      <div class="menu-list">
        <button class="btn primary" data-a="back">Back to the game</button>
        <button class="btn" data-a="settings">Settings</button>
        <button class="btn" data-a="how">How to play</button>
        ${this.cfg.mode === 'watch' ? `<button class="btn" data-a="hands">${this.showHands ? 'Hide' : 'Show'} all hands</button>` : ''}
        ${this.online ? '' : '<button class="btn" data-a="new">New game</button>'}
        ${this.role === 'guest' ? '' : '<button class="btn" data-a="export">Save to a file</button>'}
        <button class="btn" data-a="menu">${this.role === 'host' ? 'End game for everyone' : this.role === 'guest' ? 'Leave game' : 'Main menu'}</button>
      </div>
      ${this.online ? this.onlineMenuHtml() : ''}`);
    s.onclick = (e) => {
      const a = (e.target as HTMLElement).dataset.a;
      if (a === 'back') this.closeSheet();
      else if (a === 'settings') this.openSettings(() => this.openGameMenu());
      else if (a === 'how') this.openHow(() => this.openGameMenu());
      else if (a === 'hands') { this.showHands = !this.showHands; this.closeSheet(); }
      else if (a === 'new') this.openSetup(this.cfg.mode);
      else if (a === 'export') this.exportGame();
      else if (a === 'wantseat') { this.guest?.sendWantSeat(!(this.lobby?.spectators.find((x) => x.name === this.net.name)?.wantsSeat)); this.closeSheet(); }
      else if (a === 'menu') {
        const wasHost = this.role === 'host';
        if (this.online) { this.leaveOnline(); if (wasHost) clearOnline(); }
        this.openMenu();
      }
      const km = (e.target as HTMLElement).dataset.kickM;
      if (km) { const m = this.host?.members.find((x) => x.token === km); if (m) { this.host!.kick(m); this.openGameMenu(); } }
    };
  }

  private openSetup(mode: 'solo' | 'watch'): void {
    const r = loadRules(CLASSIC_RULES);
    const chk = (k: keyof RuleSet, label: string, hint = '') => `<label class="field"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span><input type="checkbox" data-k="${k}" ${r[k] ? 'checked' : ''}/></label>`;
    const s = this.sheet(`<h2>${mode === 'solo' ? 'Play vs bots' : 'Watch bots'}</h2>
      <h3>Table rules</h3>
      <label class="field"><span>Points to win</span><select data-k="pointsToWin">${[5, 7, 10, 11].map((n) => `<option ${r.pointsToWin === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      ${chk('allowAlone', 'Going alone', 'Partner sits out. Taking all five tricks alone scores 4.')}
      ${chk('stickTheDealer', 'Stick the dealer', 'If everyone passes twice, the dealer must call trump.')}
      ${chk('euchreTwo', 'Euchre scores 2', 'Off: a euchre scores only 1.')}
      ${chk('aloneMarchFour', 'Alone march scores 4', 'Off: a lone sweep scores 2.')}
      ${chk('trumpMustBeBroken', 'Trump must be broken', "House rule: can't lead trump until it's been played, unless your hand is all trump.")}
      ${chk('farmersHand', "Farmer's hand", 'A hand of only 9s and 10s is turned face-up and the same dealer redeals.')}
      <label class="field"><span>Ace, no face<small>A hand with an ace and no K/Q/J is turned face-up and redealt.</small></span><select data-k="aceNoFace" data-str="1">${([['off', 'Off'], ['any', 'Any aces, no K/Q/J'], ['one', 'Exactly one ace, rest 9s/10s'], ['offsuit', 'One ace, none of the turned-up suit']] as const).map(([v, l]) => `<option value="${v}" ${(r.aceNoFace ?? 'off') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${chk('partnersBest', "Partner's Best", 'A lone maker hands one card to their partner, who hands one back, before play.')}
      <h3>Bots</h3>
      <label class="field"><span>Bot skill</span><select data-k="level">${(['easy', 'normal', 'hard'] as BotLevel[]).map((l) => `<option ${this.cfg.level === l ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <div class="row" style="margin-top:14px"><button class="btn" data-a="cancel">Cancel</button><button class="btn primary" data-a="start">Deal</button></div>`);
    s.onclick = (e) => {
      const a = (e.target as HTMLElement).dataset.a;
      if (a === 'cancel') { if (this.game) this.closeSheet(); else this.openMenu(); }
      if (a !== 'start') return;
      unlockAudio();
      const rules: RuleSet = { ...r };
      s.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-k]').forEach((el) => {
        const k = el.dataset.k!;
        if (k === 'level') return;
        if (el instanceof HTMLSelectElement) (rules as unknown as Record<string, unknown>)[k] = el.dataset.str ? el.value : Number(el.value);
        else (rules as unknown as Record<string, unknown>)[k] = (el as HTMLInputElement).checked;
      });
      const level = (s.querySelector('[data-k="level"]') as HTMLSelectElement).value as BotLevel;
      saveRules(rules);
      this.startGame({ mode, human: mode === 'solo' ? 3 : null, level }, rules);
    };
  }

  private openSettings(back: () => void): void {
    const opt = (v: string, cur: string, label: string) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${label}</option>`;
    const s = this.sheet(`<h2>Settings</h2>
      <h3>Display (just for you)</h3>
      <label class="field"><span>Opponents' cards<small>Card backs next to each seat. Auto hides them on small phones.</small></span><select data-s="oppCards">${opt('auto', prefs.oppCards, 'Auto')}${opt('on', prefs.oppCards, 'Show')}${opt('off', prefs.oppCards, 'Hide')}</select></label>
      <label class="field"><span>Score display<small>Numbers, or the traditional two cards.</small></span><select data-s="scoreStyle">${opt('numbers', prefs.scoreStyle, 'Numbers')}${opt('cards', prefs.scoreStyle, 'Card keeper')}</select></label>
      <div class="row"><button class="btn" data-a="kprev">Preview card keeper</button></div>
      <label class="field"><span>Game speed</span><select data-s="speed">${[['0.7', 'Relaxed'], ['1', 'Normal'], ['1.6', 'Fast']].map(([v, l]) => opt(v, String(prefs.speed), l)).join('')}</select></label>
      <h3>Sound</h3>
      <label class="field"><span>Mute everything</span><input type="checkbox" data-a2="muted" ${audioPrefs.muted ? 'checked' : ''}/></label>
      <label class="field"><span>Turn "ding"</span><input type="checkbox" data-a2="ding" ${audioPrefs.ding ? 'checked' : ''}/></label>
      <label class="field"><span>Narration</span><input type="checkbox" data-a2="narration" ${audioPrefs.narration ? 'checked' : ''}/></label>
      <label class="field"><span>Card sounds volume</span><input type="range" min="0" max="1" step="0.05" value="${audioPrefs.sfx}" data-a2="sfx"/></label>
      <label class="field"><span>Narration volume</span><input type="range" min="0" max="1" step="0.05" value="${audioPrefs.voice}" data-a2="voice"/></label>
      <div class="row" style="margin-top:14px"><button class="btn primary" data-a="done">Done</button></div>`);
    s.onchange = (e) => {
      const el = e.target as HTMLInputElement | HTMLSelectElement;
      unlockAudio();
      if (el.dataset.s === 'oppCards') prefs.oppCards = el.value as typeof prefs.oppCards;
      if (el.dataset.s === 'speed') prefs.speed = Number(el.value);
      if (el.dataset.s === 'scoreStyle') prefs.scoreStyle = el.value as typeof prefs.scoreStyle;
      savePrefs();
      const k = el.dataset.a2 as keyof typeof audioPrefs | undefined;
      if (k) {
        const val = el.type === 'checkbox' ? (el as HTMLInputElement).checked : Number(el.value);
        (audioPrefs as unknown as Record<string, unknown>)[k] = val;
        saveAudioPrefs();
        if (k === 'ding' && val) ding();
        if (k === 'sfx') sfx('down');
      }
    };
    s.onclick = (e) => {
      const a = (e.target as HTMLElement).dataset.a;
      if (a === 'done') back();
      if (a === 'kprev') this.openKeeperPreview(() => this.openSettings(back));
    };
  }

  private openKeeperPreview(back: () => void): void {
    let target = 10, score = 0;
    const s = this.sheet(`<h2>Card keeper preview</h2>
      <div class="row" id="kt">${[5, 7, 10, 11].map((t) => `<button class="btn" data-t="${t}">${t} pts</button>`).join('')}</div>
      <div class="kprev" id="kstage" style="height:150px;position:relative;margin:14px auto;width:240px"></div>
      <div class="row"><button class="btn" data-k="-1">− 1</button><b id="kn" style="min-width:60px;text-align:center"></b><button class="btn" data-k="1">+ 1</button></div>
      <div class="row" style="margin-top:14px"><button class="btn primary" data-a="done">Done</button></div>`);
    const stage = s.querySelector('#kstage') as HTMLElement;
    const keeper = new Keeper(stage, { cw: 64, suit: 'S', mirrorX: false, mirrorY: false, barnSide: 'right' });
    keeper.el.style.left = '20px'; keeper.el.style.top = '20px';
    const upd = () => { keeper.set(target, score, score === target - 1); (s.querySelector('#kn') as HTMLElement).textContent = `${score} / ${target}`; };
    upd();
    s.onclick = (e) => {
      const d = (e.target as HTMLElement).dataset;
      if (d.t) { target = Number(d.t); score = 0; }
      if (d.k) score = Math.max(0, Math.min(target, score + Number(d.k)));
      if (d.a === 'done') back();
      upd();
    };
  }

  private openHow(back: () => void): void {
    const s = this.sheet(`<h2>How to play</h2>
      <p><b>Goal:</b> be first to reach the target score. Partners sit across from each other: you and Player 2 are Team 2.</p>
      <p><b>Cards:</b> 9 through Ace in each suit. Trump ranks: right bower (jack of trump), left bower (the other jack of the same colour), then A K Q 10 9.</p>
      <p><b>Bidding:</b> in round 1, order up the turned-up card's suit (the dealer picks it up and discards). If everyone passes, round 2: name any other suit. With "stick the dealer" on, the dealer must call.</p>
      <p><b>Play:</b> five tricks. Follow suit if you can. The left bower counts as trump, not its printed suit.</p>
      <p><b>Scoring:</b> makers take 3 or 4 tricks: 1 point. All five: 2. Alone and all five: 4. Euchred (makers take fewer than 3): the other team scores 2.</p>
      <p><b>House rules</b> (set by the host before the game): "trump must be broken": you can't lead trump until one has been played, unless your hand is all trump. "Farmer's hand": a hand of only 9s and 10s is turned face-up and redealt. "Ace, no face": a hand with an ace and no K/Q/J is turned face-up and redealt. "Partner's Best": a lone maker hands a card to their partner, who hands one back.</p>
      <p><b>Controls:</b> tap a card to lift it, tap again to play it, or drag it up onto the table. Drag sideways to rearrange your hand. A card only switches the sort to "Mine" if it actually lands in a new spot.</p>
      <div class="row" style="margin-top:14px"><button class="btn primary" data-a="done">Back</button></div>`);
    s.onclick = (e) => { if ((e.target as HTMLElement).dataset.a === 'done') back(); };
  }
}

