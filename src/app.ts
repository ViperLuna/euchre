import { Keeper } from './ui/keeper';
import { botAction, type BotLevel } from './engine/bot';
import { SUIT_SYMBOL, cardName, suitOf } from './engine/cards';
import { applyAction, legalPlays, newGame, teamOf } from './engine/game';
import { publicView, type PublicState } from './engine/view';
import { CLASSIC_RULES, SUITS, type Action, type GameEvent, type GameState, type HandResult, type RuleSet, type Suit } from './engine/types';
import { PAUSE, barnClips, pointsClips } from './narration';
import { audioPrefs, ding, saveAudioPrefs, sfx, speak, unlockAudio, whenQuiet, passSound } from './sounds';
import { clearLocal, loadLocal, loadRules, prefs, saveLocal, savePrefs, saveRules, type LocalConfig } from './saves';
import { Table, type SortMode, type UiState } from './ui/table';

interface Step { view: PublicState; events: GameEvent[] }

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
const BARN = `<svg viewBox="0 0 32 32" aria-label="in the barn"><path d="M3 15 16 4l13 11v13H3Z" fill="#b3261e" stroke="#f4f1e6" stroke-width="1.5" stroke-linejoin="round"/><path d="M11 28V18h10v10M11 18l10 10M21 18 11 28" fill="none" stroke="#f4f1e6" stroke-width="1.3"/></svg>`;
const SUIT_WORD: Record<Suit, string> = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' };
const ACTIVE = ['bid1', 'bid2', 'discard', 'play'];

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

  constructor() {
    this.ui = {
      sort: prefs.sort, customOrder: prefs.customOrder, selected: null, drag: null, shownTrick: [], shownTrickNo: 0, sweepTo: null,
      names: [0, 1, 2, 3].map((i) => `Player ${i + 1}`), oppCards: true, interactive: false, turnSeat: null, hideUpcard: false,
    };
    const stage = $('stage');
    stage.appendChild($('controls'));
    this.table = new Table(stage, {
      onTap: (c) => this.onTap(c),
      onDropPlay: (c) => this.tryPlay(c),
      onReorder: (order) => { this.ui.customOrder = order; this.ui.sort = 'mine'; prefs.customOrder = order; prefs.sort = 'mine'; savePrefs(); this.refresh(); },
      onSort: (m) => this.setSort(m),
    });
    window.addEventListener('resize', () => this.refresh());
    window.visualViewport?.addEventListener('resize', () => this.refresh());
  }

  // ------------------------------------------------------------------ starting, resuming
  boot(): void {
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
    this.ui.names = [0, 1, 2, 3].map((i) => `Player ${i + 1}${i === this.cfg.human ? ' · You' : ''}`);
  }
  private viewOf(s: GameState): PublicState { return publicView(s, this.cfg.human, this.cfg.mode === 'watch' && this.showHands); }
  private get speed(): number { return prefs.speed; }
  private delay(ms: number): Promise<void> { return sleep(ms / this.speed); }

  // ------------------------------------------------------------------ the action pipeline
  dispatch(a: Action): boolean {
    const r = applyAction(this.game, a);
    if (!r.ok) { this.toast(r.error); this.refresh(); return false; }
    this.game = r.state;
    if (this.game.phase === 'gameOver') clearLocal(); else saveLocal(this.cfg, this.game);
    this.queue.push({ view: this.viewOf(this.game), events: r.events });
    void this.run();
    return true;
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

  private async present(step: Step): Promise<void> {
    const { view, events } = step;
    this.view = view;
    this.ui.turnSeat = null;
    this.ui.selected = null;
    // opponents' face-down cards turn into the real card they play, and the upcard moves to the dealer's hand
    for (const ev of events) {
      if (ev.type === 'play' && ev.seat !== view.viewer && !view.allHands) this.table.rekey(`b${ev.seat}.${view.handCounts[ev.seat]}`, `c${ev.card}`);
      if (ev.type === 'pickup' && ev.seat !== view.viewer) this.table.rekey(`c${ev.card}`, `b${ev.seat}.5`);
    }
    for (const ev of events) {
      const { text, clips } = this.describe(ev, view);
      if (text) this.caption(text);
      if (clips.length) speak(clips);
      switch (ev.type) {
        case 'deal':
          this.ui.shownTrick = []; this.ui.shownTrickNo = 0; this.ui.sweepTo = null; this.alone = false; this.ui.hideUpcard = false;
          sfx('shuffle'); this.render(); await this.delay(1500); break;
        case 'pass': passSound(); this.render(); await this.delay(800); break;
        case 'pickup': sfx('lift'); this.render(); await this.delay(650); break;
        case 'discard': sfx('down'); this.render(); await this.delay(550); break;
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
      this.caption(g.phase === 'discard' ? 'Tap a card to discard' : g.phase === 'play' ? 'Your turn' : 'Your bid');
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
    if (!ACTIVE.includes(g.phase) || g.turn === this.cfg.human) return;
    const seat = g.turn;
    this.botTimer = window.setTimeout(() => {
      const cur = this.game;
      if (!ACTIVE.includes(cur.phase) || cur.turn !== seat || this.busy) return;
      this.dispatch(botAction(cur, seat, this.cfg.level));
    }, (650 + Math.random() * 450) / this.speed);
  }

  // ------------------------------------------------------------------ input
  private onTap(card: number): void {
    if (!this.canAct()) return;
    const g = this.game, me = this.cfg.human!;
    if (g.phase === 'discard' && me === g.dealer) {
      if (this.ui.selected === card) { this.ui.selected = null; this.dispatch({ type: 'discard', seat: me, card }); }
      else { this.ui.selected = card; sfx('lift'); this.refresh(); }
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
    $('hud').innerHTML = `${score(0)}<div class="hud-mid">${mid}</div>${score(1)}<button class="iconbtn" id="menu-btn" aria-label="Menu">☰</button>`;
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
      const again = document.createElement('button'); again.className = 'btn primary'; again.textContent = 'Play again';
      again.onclick = () => { unlockAudio(); this.startGame(this.cfg, g.rules); };
      const menu = document.createElement('button'); menu.className = 'btn'; menu.textContent = 'Menu';
      menu.onclick = () => this.openMenu();
      row.append(again, menu);
      b.append(panel, row);
    } else {
      panel.innerHTML = `<b>${text}</b>Score ${this.shownScores[0]} – ${this.shownScores[1]}`;
      b.append(panel);
      if (this.cfg.mode === 'solo') {
        const next = document.createElement('button'); next.className = 'btn primary'; next.textContent = 'Next hand';
        next.onclick = () => { unlockAudio(); this.dispatch({ type: 'next', seat: 0 }); };
        b.append(next);
      }
    }
    stage.append(b);
  }

  // ------------------------------------------------------------------ menus
  private sheet(html: string): HTMLElement {
    const o = $('overlay');
    o.innerHTML = `<div class="sheet">${html}</div>`;
    o.classList.add('show');
    this.paused = true;
    clearTimeout(this.botTimer);
    return o.firstElementChild as HTMLElement;
  }
  closeSheet(): void {
    $('overlay').classList.remove('show');
    $('overlay').innerHTML = '';
    if (this.paused) { this.paused = false; if (this.game && this.view) this.idle(); }
  }

  openMenu(): void {
    const sv = loadLocal();
    const s = this.sheet(`<h2>♠ Euchre ♥</h2>
      <p>Four players, two partnerships. You're Player 4 on Team 2, partnered with Player 2.</p>
      <div class="menu-list">
        ${sv && sv.state.phase !== 'gameOver' ? '<button class="btn primary" data-a="resume">Resume your game</button>' : ''}
        <button class="btn ${sv ? '' : 'primary'}" data-a="solo">Play vs bots</button>
        <button class="btn" data-a="watch">Watch bots play</button>
        <button class="btn" disabled>Host an online game (coming soon)</button>
        <button class="btn" disabled>Join with a room code (coming soon)</button>
        <button class="btn" data-a="settings">Settings</button>
        <button class="btn" data-a="how">How to play</button>
      </div>`);
    s.onclick = (e) => {
      unlockAudio();
      const a = (e.target as HTMLElement).dataset.a;
      if (a === 'resume' && sv) this.resume(sv.state, sv.cfg);
      else if (a === 'solo') this.openSetup('solo');
      else if (a === 'watch') this.openSetup('watch');
      else if (a === 'settings') this.openSettings(() => this.openMenu());
      else if (a === 'how') this.openHow(() => this.openMenu());
    };
  }

  private openGameMenu(): void {
    const g = this.game;
    const s = this.sheet(`<h2>Menu</h2>
      <p>Rules in play: first to <b>${g.rules.pointsToWin}</b>${g.rules.stickTheDealer ? ', stick the dealer' : ''}${g.rules.allowAlone ? ', going alone' : ''}${g.rules.trumpMustBeBroken ? ', trump must be broken' : ''}.</p>
      <div class="menu-list">
        <button class="btn primary" data-a="back">Back to the game</button>
        <button class="btn" data-a="settings">Settings</button>
        <button class="btn" data-a="how">How to play</button>
        ${this.cfg.mode === 'watch' ? `<button class="btn" data-a="hands">${this.showHands ? 'Hide' : 'Show'} all hands</button>` : ''}
        <button class="btn" data-a="new">New game</button>
        <button class="btn" data-a="menu">Main menu</button>
      </div>`);
    s.onclick = (e) => {
      const a = (e.target as HTMLElement).dataset.a;
      if (a === 'back') this.closeSheet();
      else if (a === 'settings') this.openSettings(() => this.openGameMenu());
      else if (a === 'how') this.openHow(() => this.openGameMenu());
      else if (a === 'hands') { this.showHands = !this.showHands; this.closeSheet(); }
      else if (a === 'new') this.openSetup(this.cfg.mode);
      else if (a === 'menu') this.openMenu();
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
        if (el instanceof HTMLSelectElement) (rules as unknown as Record<string, unknown>)[k] = Number(el.value);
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
      <p><b>House rule:</b> with "trump must be broken", you can't lead trump until one has been played, unless your hand is all trump.</p>
      <p><b>Controls:</b> tap a card to lift it, tap again to play it, or drag it up onto the table. Drag sideways to rearrange your hand. A card only switches the sort to "Mine" if it actually lands in a new spot.</p>
      <div class="row" style="margin-top:14px"><button class="btn primary" data-a="done">Back</button></div>`);
    s.onclick = (e) => { if ((e.target as HTMLElement).dataset.a === 'done') back(); };
  }
}

