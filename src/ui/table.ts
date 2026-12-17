import { RANK_LABEL, SUIT_SYMBOL, effSuit, isLeftBower, isRightBower, rankOf, suitOf } from '../engine/cards';
import type { PublicState } from '../engine/view';
import type { Play, Seat, Suit } from '../engine/types';

export type SortMode = 'suit' | 'rank' | 'mine';

export interface UiState {
  sort: SortMode;
  customOrder: number[];
  selected: number | null;
  drag: { id: number; x: number; y: number; tempOrder: number[] } | null;
  /** the trick as currently shown (lags the engine state while animations play) */
  shownTrick: Play[];
  /** which trick is on screen (seeds the landing poses); advances only after the sweep, never when the engine's counter does */
  shownTrickNo: number;
  sweepTo: Seat | null;
  names: string[];
  oppCards: boolean;
  /** dim cards you cannot play right now */
  interactive: boolean;
  /** the seat to highlight as "on turn" */
  turnSeat: Seat | null;
  hideUpcard: boolean;
  /** hands turned face-up for a redeal (Farmer's hand / Ace, no face), by seat */
  reveal: Record<number, number[]> | null;
  /** a card that just arrived in your hand flies in from this seat instead of the dealer */
  spawnFrom: number | null;
  /** keep the deck in the middle of the table even though the engine has moved on (the presenter is still playing the bid/discard) */
  deckHold: boolean;
  /** the deck is sliding off the table, towards the corner between the dealer and the next dealer */
  deckExit: boolean;
  /** the upcard has been turned face down (nobody ordered it up) */
  upDown: boolean;
  /** the dealer is about to pick the upcard up: it is still lying on the deck and not yet in their hand */
  upHeld: boolean;
  /** phones: the picked-up card has reached the dealer's side and can disappear */
  upGone: boolean;
  /** the dealer's discard travelling from the dealer's hand onto the deck (seat, card; card -1 when you may not see it) */
  discardFly: { seat: number; card: number } | null;
}

export interface TableCallbacks {
  onTap(card: number): void;
  /** a card was dragged up onto the table */
  onDropPlay(card: number): void;
  /** a drag ended with the card in a different slot */
  onReorder(order: number[]): void;
  onSort(mode: SortMode): void;
}

interface Item {
  key: string;
  card: number | null;
  down: boolean;
  x: number; y: number; rot: number; scale: number; z: number;
  opacity?: number;
  /** relative seat a freshly created card should fly in from (default: the dealer) */
  fromRel?: number;
  dim?: boolean; glow?: boolean; mine?: boolean; snap?: boolean; toss?: boolean;
  /** set for cards in another seat's hand, so a hide/show toggle can reuse the same element and flip it in place */
  seat?: number;
}

const clamp = (lo: number, v: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Same hash on every device, so a trick lands the same way on every screen. */
export function seeded(...n: number[]): number {
  let h = 2166136261;
  for (const v of n) { h ^= (v + 0x9e3779b9) | 0; h = Math.imul(h, 16777619); h ^= h >>> 13; }
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

export function sortHand(cards: number[], mode: SortMode, trump: Suit | null, custom: number[]): number[] {
  if (mode === 'mine') {
    const known = custom.filter((c) => cards.includes(c));
    return [...known, ...cards.filter((c) => !known.includes(c))];
  }
  const suitOrder: Suit[] = ['S', 'H', 'C', 'D'];
  const strength = (c: number): number => {
    if (trump && isRightBower(c, trump)) return 100;
    if (trump && isLeftBower(c, trump)) return 99;
    return rankOf(c);
  };
  const eff = (c: number): Suit => (trump ? effSuit(c, trump) : suitOf(c));
  const arr = cards.slice();
  if (mode === 'suit') {
    // Trump goes to the far left. The suits after it alternate colours as far as the hand allows (so a trump suit is
    // never followed by a suit of its own colour while the other colour is in the hand).
    const present = suitOrder.filter((su) => arr.some((c) => eff(c) === su));
    const red = (su: Suit) => su === 'H' || su === 'D';
    const order: Suit[] = [];
    let rest = present.slice();
    if (trump && rest.includes(trump)) { order.push(trump); rest = rest.filter((su) => su !== trump); }
    while (rest.length) {
      const prev = order[order.length - 1];
      const next = (prev !== undefined && rest.find((su) => red(su) !== red(prev))) || rest[0];
      order.push(next); rest = rest.filter((su) => su !== next);
    }
    arr.sort((a, b) => {
      const sa = eff(a), sb = eff(b);
      if (sa !== sb) return order.indexOf(sa) - order.indexOf(sb);
      return strength(b) - strength(a);
    });
  } else {
    arr.sort((a, b) => strength(b) - strength(a) || suitOrder.indexOf(suitOf(a)) - suitOrder.indexOf(suitOf(b)));
  }
  return arr;
}

export class Table {
  readonly stage: HTMLElement;
  private els = new Map<string, HTMLElement>();
  private tags: HTMLElement[] = [];
  private sortbar: HTMLElement;
  /** where each seat's name tag sits (stage pixels) and which side of the screen it is on; chat bubbles hang off it */
  private tagPos: Array<{ x: number; y: number; rel: number } | null> = [null, null, null, null];
  /** a soft glow along each screen edge; the one on the side of whoever's turn it is lights up (index = screen side) */
  private glows: HTMLElement[] = [];
  private bubbles: Array<{ el: HTMLElement; timer: number } | null> = [null, null, null, null];
  W = 0; H = 0; cw = 64; ch = 90;
  get handTop(): number { return this.hg.top; }
  private last: { v: PublicState; ui: UiState } | null = null;
  private cand: { id: number; x0: number; y0: number; startOrder: number[]; pid: number } | null = null;
  private cbs: TableCallbacks;
  /** geometry the pointer code needs */
  private hg = { step: 0, x0: 0, y: 0, top: 0, n: 0 };

  constructor(stage: HTMLElement, cbs: TableCallbacks) {
    this.stage = stage;
    this.cbs = cbs;
    for (let i = 0; i < 4; i++) {
      const g = document.createElement('div');
      g.className = `glow g${i}`;
      stage.appendChild(g);
      this.glows.push(g);
    }
    for (let i = 0; i < 4; i++) {
      const t = document.createElement('div');
      t.className = 'tag';
      stage.appendChild(t);
      this.tags.push(t);
    }
    this.sortbar = document.createElement('div');
    this.sortbar.className = 'sortbar';
    for (const [m, label] of [['suit', 'Suit'], ['rank', 'Rank'], ['mine', 'Mine']] as const) {
      const b = document.createElement('button');
      b.textContent = label;
      b.dataset.mode = m;
      b.addEventListener('click', () => this.cbs.onSort(m));
      this.sortbar.appendChild(b);
    }
    stage.appendChild(this.sortbar);
    // A real resize (rotating the phone, resizing the window, the browser bar collapsing) re-lays the table out instantly.
    // A tiny shift (the top bar growing or shrinking by a few pixels as its text changes) must NOT: it used to snap every
    // card to its destination, so the card that was just played appeared to teleport onto the table.
    new ResizeObserver(() => {
      if (!this.last) return;
      const r = this.stage.getBoundingClientRect();
      const big = Math.abs(r.width - this.W) >= 4 || Math.abs(r.height - this.H) >= 24;
      this.render(this.last.v, this.last.ui, big);
    }).observe(stage);
    stage.addEventListener('pointerdown', (e) => this.down(e));
    const abort = () => this.abortDrag();
    window.addEventListener('blur', abort);
    document.addEventListener('visibilitychange', () => { if (document.hidden) abort(); });
    window.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', (e) => this.up(e));
    window.addEventListener('pointercancel', (e) => this.up(e, true));
  }

  /** an opponent's face-down card becomes a specific face-up card (or back again) while keeping its element, so it flies */
  rekey(oldKey: string, newKey: string): void {
    const el = this.els.get(oldKey);
    if (!el || this.els.has(newKey)) return;
    this.els.delete(oldKey);
    this.els.set(newKey, el);
  }

  /** Redeal, step 1: every card on the table is pulled into a pile in the middle (face-up ones flip over on the way). */
  gatherToCenter(v: PublicState): void {
    if (!this.last) return;
    const m = this.metrics(v, this.last.ui);
    let n = 0;
    for (const [key, el] of this.els) {
      if (key === 'kitty') continue;
      n++;
      el.classList.add('down'); el.classList.remove('dim', 'glow', 'dragging');
      el.style.pointerEvents = 'none';
      el.style.zIndex = String(200 + n);
      el.style.opacity = '1';
      el.style.transform = `translate(${m.cx + this.pileJ(n, 6) - m.cw / 2}px, ${m.cy + this.pileJ(n + 50, 6) - m.ch / 2}px) rotate(${this.pileJ(n + 99, 8)}deg) scale(.92)`;
    }
    const k = this.els.get('kitty');
    if (k) { k.style.zIndex = '150'; k.style.transform = `translate(${m.cx - m.cw / 2}px, ${m.cy - m.ch / 2}px) rotate(0deg) scale(.92)`; }
  }
  /** Redeal, step 2: the pile moves to the dealer. */
  gatherToDealer(v: PublicState): void {
    if (!this.last) return;
    const m = this.metrics(v, this.last.ui);
    const a = this.seatAnchor(this.relOf(v.dealer, v), m);
    let n = 0;
    for (const el of this.els.values()) {
      n++;
      el.style.transform = `translate(${a.x + this.pileJ(n, 6) - m.cw / 2}px, ${a.y + this.pileJ(n + 50, 6) - m.ch / 2}px) rotate(${this.pileJ(n + 99, 8)}deg) scale(.92)`;
    }
  }
  /** Redeal, step 3: the pile becomes the deck waiting at the dealer (the next render deals from it). */
  release(): void {
    let keep = this.els.get('kitty');
    for (const [key, el] of [...this.els]) {
      if (!keep) { keep = el; this.els.delete(key); this.els.set('kitty', el); continue; }
      if (el === keep) continue;
      this.els.delete(key); el.remove();
    }
  }
  private pileJ(i: number, amp: number): number { return (seeded(i, 7, 3) * 2 - 1) * amp; }

  /** Where a seat sits on screen: 0 bottom (you), 1 left, 2 top, 3 right. */
  relOf(seat: number, v: PublicState): number {
    return (seat - (v.viewer ?? 3) + 4) % 4;
  }

  private metrics(v: PublicState, ui: UiState) {
    const { W, H } = this;
    const cw = clamp(44, Math.min(W * 0.19, H * 0.14, 94), 94);
    const ch = cw * 1.4;
    const reveal = !!v.allHands;
    const oppS = reveal ? 0.7 : ui.oppCards ? 0.55 : 0;
    const handCY = H - ch / 2 - 18;
    const handTop = handCY - ch / 2 - ch * 0.26;
    const topBottom = oppS > 0 ? 6 + ch * oppS : 6;
    const zoneTop = topBottom + 34;
    const zoneBottom = handTop - 6;
    const cy = (zoneTop + zoneBottom) / 2;
    return { cw, ch, oppS, handCY, handTop, topBottom, cy, cx: W / 2 };
  }

  private seatAnchor(rel: number, m: ReturnType<Table['metrics']>): { x: number; y: number } {
    const { W } = this;
    if (rel === 0) return { x: W / 2, y: m.handCY };
    if (rel === 2) return { x: W / 2, y: m.topBottom * 0.5 };
    if (rel === 1) return { x: 16, y: m.cy };
    return { x: W - 16, y: m.cy };
  }

  render(v: PublicState, ui: UiState, resize = false): void {
    this.last = { v, ui };
    const r = this.stage.getBoundingClientRect();
    this.W = r.width; this.H = r.height;
    if (this.W < 10) return;
    const m = this.metrics(v, ui);
    this.cw = m.cw; this.ch = m.ch;
    this.stage.style.setProperty('--cw', `${m.cw}px`);
    this.stage.style.setProperty('--ch', `${m.ch}px`);
    const items: Item[] = [];
    const trump = v.trump;
    const viewer = v.viewer;

    // ---- your hand
    let mine = viewer !== null ? v.myHand : [];
    const reveal = v.allHands;
    if (viewer === null && reveal) mine = reveal[3];
    if (ui.upHeld && v.dealer === (viewer ?? 3)) mine = mine.filter((c) => c !== v.upcard);
    // a drag whose card is no longer in hand is stale (the release event was lost): drop it instead of hiding the hand
    if (ui.drag && !mine.includes(ui.drag.id)) { ui.drag = null; this.cand = null; }
    let baseOrder: number[];
    if (ui.drag) {
      const t = ui.drag.tempOrder.filter((c) => mine.includes(c));
      baseOrder = [...t, ...mine.filter((c) => !t.includes(c))]; // never leave a card out
    } else baseOrder = sortHand(mine, ui.sort, trump, ui.customOrder);
    const n = baseOrder.length;
    const step = n > 1 ? Math.min(m.cw * 0.64, (this.W - m.cw - 24) / (n - 1)) : 0;
    const x0 = this.W / 2 - (step * (n - 1)) / 2;
    this.hg = { step, x0, y: m.handCY, top: m.handTop, n };
    // a hand whose owner isn't on turn is greyed out (while an animation plays nobody is "on turn" yet, so they stay grey rather than flashing bright)
    const live = v.phase !== 'handOver' && v.phase !== 'gameOver';
    const offTurn = (seat: number) => live && ui.turnSeat !== seat;
    const myTurnPlay = viewer !== null && v.phase === 'play' && v.turn === viewer && ui.interactive;
    baseOrder.forEach((card, i) => {
      const mid = (n - 1) / 2;
      const dragging = ui.drag?.id === card;
      const lifted = ui.selected === card;
      const it: Item = {
        key: `c${card}`, card, down: false,
        x: x0 + i * step, y: m.handCY + Math.abs(i - mid) ** 2 * 1.2 - (lifted ? m.ch * 0.26 : 0), rot: (i - mid) * 2.4,
        scale: 1, z: 100 + i, mine: viewer !== null,
        dim: offTurn(viewer ?? 3) || (myTurnPlay && !v.legal.includes(card)),
        glow: lifted,
        ...(viewer === null ? { seat: 3 } : {}),
        ...(ui.spawnFrom !== null && ui.spawnFrom !== viewer ? { fromRel: this.relOf(ui.spawnFrom as Seat, v) } : {}),
      };
      if (dragging) { it.x = ui.drag!.x; it.y = ui.drag!.y; it.rot = 0; it.z = 1000; it.snap = true; it.scale = 1.08; }
      items.push(it);
    });

    // ---- hands turned up for a redeal: a readable row in the middle, each card travelling in from its seat
    if (!reveal && ui.reveal) {
      Object.keys(ui.reveal).map(Number).forEach((seat, row) => {
        const cards = sortHand(ui.reveal![seat], 'suit', null, []);
        const sc = Math.min(0.85, (this.W - 24) / (m.cw * (0.55 * (cards.length - 1) + 1)));
        const step = m.cw * sc * 0.58;
        cards.forEach((card, i) => {
          items.push({ key: `m${card}`, card, down: false, x: m.cx + (i - (cards.length - 1) / 2) * step, y: m.cy - m.ch * 0.78 + row * m.ch * 0.62, rot: 0, scale: sc, z: 70 + i, seat, fromRel: this.relOf(seat, v) });
        });
      });
    }

    // ---- other seats
    for (let seat = 0; seat < 4; seat++) {
      if (seat === viewer || (viewer === null && seat === 3 && reveal)) continue;
      const rel = this.relOf(seat, v);
      const hold = ui.upHeld && seat === v.dealer;
      const count = (v.sitOut === seat ? 0 : v.handCounts[seat]) - (hold ? 1 : 0);
      if (!reveal && ui.reveal?.[seat]) continue; // that hand is turned up in the middle of the table instead
      let faces = reveal ? sortHand(reveal[seat], 'suit', trump, []) : null;
      if (faces && hold) faces = faces.filter((c) => c !== v.upcard);
      if (m.oppS <= 0) continue;
      const s = m.oppS;
      const stepO = Math.min(m.cw * s * 0.5, ((rel === 2 || rel === 0 ? this.W * 0.55 : this.H * 0.3)) / Math.max(count, 1));
      for (let i = 0; i < count; i++) {
        const mid = (count - 1) / 2;
        const off = (i - mid) * stepO;
        let x: number, y: number, rot: number;
        if (rel === 2) { x = this.W / 2 + off; y = 6 + (m.ch * s) / 2; rot = 0; }
        else if (rel === 0) { x = this.W / 2 + off; y = this.H - 10 - (m.ch * s) / 2; rot = 0; } // bottom seat with nobody sitting there (watch mode)
        else if (rel === 1) { x = 8 + (m.ch * s) / 2; y = m.cy + off; rot = 90; }
        else { x = this.W - 8 - (m.ch * s) / 2; y = m.cy + off; rot = -90; }
        const card = faces ? faces[i] : null;
        items.push({ key: card !== null ? `c${card}` : `b${seat}.${i}`, card, down: card === null, x, y, rot, scale: s, z: 10 + i, seat, dim: card !== null && offTurn(seat) });
      }
    }

    // ---- centre: kitty / upcard
    // The deck stays put through the bidding and the dealer's pick-up; the dealer's discard then goes onto it, and
    // the whole deck slides off towards the corner between the dealer and the next dealer.
    if ((v.phase === 'bid1' || v.phase === 'discard' || ui.deckHold) && !ui.hideUpcard) {
      let dx = m.cx, dy = m.cy, drot = 0;
      if (ui.deckExit) {
        const a = this.relOf(v.dealer, v), b = (a + 1) % 4;
        const pair = (r1: number, r2: number) => (a === r1 && b === r2) || (a === r2 && b === r1);
        const left = pair(0, 1) || pair(1, 2);          // bottom-left / top-left corners
        const top = pair(1, 2) || pair(2, 3);           // top-left / top-right corners
        dx = left ? -m.cw * 1.5 : this.W + m.cw * 1.5;
        dy = top ? -m.ch * 1.5 : this.H + m.ch * 1.5;
        drot = left === top ? 40 : -40;
      }
      const slide = ui.deckExit ? { toss: true } : {};
      items.push({ key: 'kitty', card: null, down: true, x: dx - m.cw * 0.05, y: dy + 2, rot: drot - 4, scale: 0.92, z: 40, ...slide });
      if ((v.phase === 'bid1' && !ui.deckHold) || (v.phase === 'discard' && ui.upHeld)) items.push({ key: `c${v.upcard}`, card: v.upcard, down: false, x: dx, y: dy, rot: 0, scale: 1, z: 41 });
      else if (v.phase !== 'discard' && (v.turnedDown !== null || v.sitOut === v.dealer)) items.push({ key: `c${v.upcard}`, card: v.upcard, down: ui.upDown, x: dx, y: dy, rot: drot + (ui.upDown ? 6 : 0), scale: 1, z: 41, ...slide });
      if (v.phase === 'discard' && !ui.upHeld && viewer !== null && v.dealer !== viewer && m.oppS <= 0) {
        const a = this.seatAnchor(this.relOf(v.dealer, v), m);
        items.push({ key: `c${v.upcard}`, card: v.upcard, down: false, x: a.x, y: a.y, rot: 0, scale: 0.5, z: 41, opacity: ui.upGone ? 0 : 1, toss: true });
      }
      if (ui.discardFly) {
        const f = ui.discardFly;
        items.push({ key: f.card >= 0 ? `c${f.card}` : `b${f.seat}.5`, card: f.card >= 0 ? f.card : null, down: true, x: dx + m.cw * 0.04, y: dy - 2, rot: drot + 5, scale: 0.92, z: 42, toss: true });
      }
    }

    // ---- the trick
    ui.shownTrick.forEach((p, i) => {
      const rel = this.relOf(p.seat, v);
      const base: Array<[number, number]> = [[0, m.ch * 0.52], [-m.cw * 0.92, 0], [0, -m.ch * 0.52], [m.cw * 0.92, 0]];
      const j1 = seeded(v.handNo, ui.shownTrickNo, p.seat, p.card, 1) * 2 - 1;
      const j2 = seeded(v.handNo, ui.shownTrickNo, p.seat, p.card, 2) * 2 - 1;
      const j3 = seeded(v.handNo, ui.shownTrickNo, p.seat, p.card, 3) * 2 - 1;
      let x = m.cx + base[rel][0] + j1 * m.cw * 0.14;
      let y = m.cy + base[rel][1] + j2 * m.ch * 0.07;
      const spin = seeded(v.handNo, ui.shownTrickNo, p.seat, p.card, 4) < 0.5 ? 360 : -360;
      let rot = j3 * 11 + spin;
      let scale = 1, opacity = 1;
      if (ui.sweepTo !== null) {
        const a = this.seatAnchor(this.relOf(ui.sweepTo, v), m);
        x = a.x; y = a.y; rot = rot + (spin > 0 ? 50 : -50); scale = 0.5; opacity = 0;
      }
      items.push({ key: `c${p.card}`, card: p.card, down: false, x, y, rot, scale, z: 60 + i, opacity, toss: true, fromRel: rel });
    });

    this.apply(items, v, m, resize);
    this.layoutTags(v, ui, m);
    this.layoutSortbar(v, ui, m);
  }

  private apply(items: Item[], v: PublicState, m: ReturnType<Table['metrics']>, resize: boolean): void {
    const dealerRel = this.relOf(v.dealer, v);
    const spawn = this.seatAnchor(dealerRel, m);
    const seen = new Set<string>();
    let spawnIdx = 0;
    // hiding / showing hands swaps card-backs for faces: reuse the old elements so they flip in place instead of flying in from the dealer
    const wanted = new Set(items.map((i) => i.key));
    for (const it of items) {
      if (it.seat === undefined || this.els.has(it.key)) continue;
      for (const [k, e] of this.els) {
        if (!wanted.has(k) && e.dataset.seat === String(it.seat)) { this.rekey(k, it.key); break; }
      }
    }
    for (const it of items) {
      seen.add(it.key);
      let el = this.els.get(it.key);
      const fresh = !el;
      if (!el) {
        el = document.createElement('div');
        el.className = 'card';
        el.innerHTML = '<div class="flip"><div class="face"></div><div class="back"></div></div>';
        this.stage.appendChild(el);
        this.els.set(it.key, el);
        el.dataset.key = it.key;
        const from = it.fromRel !== undefined ? this.seatAnchor(it.fromRel, m) : spawn;
        el.style.transform = `translate(${from.x - m.cw / 2}px, ${from.y - m.ch / 2}px) rotate(0deg) scale(.4)`;
        el.style.opacity = '0';
        void el.offsetWidth;
        if (it.fromRel === undefined) el.style.transitionDelay = `${(spawnIdx++ % 24) * 45}ms`;
        window.setTimeout(() => { if (el) el.style.transitionDelay = ''; }, 1500);
      }
      if (it.card !== null && el.dataset.card !== String(it.card)) {
        el.dataset.card = String(it.card);
        this.fillFace(el, it.card);
      }
      if (it.seat !== undefined) el.dataset.seat = String(it.seat); else delete el.dataset.seat;
      el.classList.toggle('down', it.down);
      el.classList.toggle('dim', !!it.dim);
      el.classList.toggle('glow', !!it.glow);
      el.classList.toggle('mine', !!it.mine);
      el.classList.toggle('toss', !!it.toss);
      el.classList.toggle('dragging', !!it.snap);
      el.classList.toggle('snap', resize && !fresh);
      el.style.zIndex = String(it.z);
      el.style.opacity = String(it.opacity ?? 1);
      el.style.transform = `translate(${it.x - m.cw / 2}px, ${it.y - m.ch / 2}px) rotate(${it.rot}deg) scale(${it.scale})`;
      el.style.pointerEvents = it.mine ? 'auto' : 'none';
    }
    for (const [key, el] of this.els) {
      if (seen.has(key)) continue;
      this.els.delete(key);
      el.style.opacity = '0';
      el.style.pointerEvents = 'none';
      window.setTimeout(() => el.remove(), 450);
    }
  }

  private fillFace(el: HTMLElement, card: number): void {
    const su = suitOf(card), rk = RANK_LABEL[rankOf(card)];
    const red = su === 'H' || su === 'D';
    const face = el.querySelector('.face') as HTMLElement;
    face.className = `face${red ? ' red' : ''}`;
    face.innerHTML = `<div class="corner tl">${rk}<small>${SUIT_SYMBOL[su]}</small></div><div class="pip">${SUIT_SYMBOL[su]}</div><div class="corner br">${rk}<small>${SUIT_SYMBOL[su]}</small></div>`;
  }

  private layoutTags(v: PublicState, ui: UiState, m: ReturnType<Table["metrics"]>): void {
    const turnRel = ui.turnSeat === null ? -1 : this.relOf(ui.turnSeat, v);
    this.glows.forEach((g, i) => g.classList.toggle('on', i === turnRel));
    for (let seat = 0; seat < 4; seat++) {
      const rel = this.relOf(seat, v);
      const t = this.tags[seat];
      const team = seat % 2;
      t.className = `tag t${team}${ui.turnSeat === seat ? ' turn' : ''}`;
      const parts: string[] = [];
      if (v.dealer === seat) parts.push('<span class="chip">D</span>');
      parts.push(ui.names[seat]);
      let sub = '';
      if (v.sitOut === seat) sub = 'sitting out';
      else if (v.maker === seat && v.trump) sub = `${SUIT_SYMBOL[v.trump]} ${v.alone ? 'alone' : 'called'}`;
      else if (m.oppS <= 0 && seat !== v.viewer && v.phase !== 'handOver') sub = `${v.handCounts[seat]} card${v.handCounts[seat] === 1 ? '' : 's'}`;
      t.innerHTML = `${parts.join('')}${sub ? `<small>${sub}</small>` : ''}`;
      let x: number, y: number;
      if (rel === 0 && v.viewer === null) { x = this.W / 2; y = m.handTop - 14; } // spectating: the bottom hand is drawn full size, so the tag goes above it
      else if (rel === 0) { x = Math.max(58, this.W * 0.1); y = m.handTop - 6; }
      else if (rel === 2) { x = this.W / 2; y = m.topBottom + 16; }
      else {
        const half = m.oppS > 0 ? Math.min(m.cw * m.oppS * 0.5 * 2.5, this.H * 0.15) : 0;
        x = rel === 1 ? Math.max(48, 14 + m.ch * m.oppS * 0.5) : this.W - Math.max(48, 14 + m.ch * m.oppS * 0.5);
        y = m.cy - half - 26;
      }
      t.style.left = `${x}px`;
      t.style.top = `${y}px`;
      this.tagPos[seat] = { x, y, rel };
    }
    for (let seat = 0; seat < 4; seat++) this.placeBubble(seat);
  }

  /** a speech bubble next to a player's name tag; it stays about as long as it takes to read */
  bubble(seat: number, text: string): void {
    if (seat < 0 || seat > 3) return;
    this.clearBubble(seat);
    const el = document.createElement('div');
    el.className = 'bub';
    el.textContent = text;
    this.stage.appendChild(el);
    const ms = Math.min(9000, 2800 + text.length * 70);
    const fade = () => { el.classList.add('out'); window.setTimeout(() => { if (this.bubbles[seat]?.el === el) this.bubbles[seat] = null; el.remove(); }, 300); };
    const timer = window.setTimeout(fade, ms);
    // tap it to send it away early
    el.onclick = (e) => { e.stopPropagation(); clearTimeout(timer); fade(); };
    this.bubbles[seat] = { el, timer };
    this.placeBubble(seat);
  }
  clearBubbles(): void { for (let i = 0; i < 4; i++) this.clearBubble(i); }
  private clearBubble(seat: number): void {
    const b = this.bubbles[seat];
    if (b) { clearTimeout(b.timer); b.el.remove(); this.bubbles[seat] = null; }
  }
  private placeBubble(seat: number): void {
    const b = this.bubbles[seat], pos = this.tagPos[seat];
    if (!b || !pos) return;
    const el = b.el, above = pos.rel === 0;
    el.className = `bub ${above ? 'down' : 'up'}${el.classList.contains('out') ? ' out' : ''}`;
    el.style.maxWidth = `${Math.min(this.W - 16, 240)}px`;
    const w = el.offsetWidth, h = el.offsetHeight;
    const left = Math.min(Math.max(pos.x - w / 2, 8), this.W - w - 8);
    el.style.left = `${left}px`;
    el.style.top = `${above ? pos.y - 24 - h : pos.y + 26}px`;
    // the little tail points at the tag even when the bubble was pushed sideways to stay on screen
    el.style.setProperty('--tail', `${Math.min(Math.max(pos.x - left, 14), w - 14)}px`);
  }

  private layoutSortbar(v: PublicState, ui: UiState, m: ReturnType<Table['metrics']>): void {
    const show = v.viewer !== null && v.myHand.length > 1;
    this.sortbar.style.display = show ? 'flex' : 'none';
    this.sortbar.style.right = '10px';
    this.sortbar.style.top = `${m.handTop - 22}px`;
    for (const b of Array.from(this.sortbar.children) as HTMLButtonElement[]) {
      const mode = b.dataset.mode as SortMode;
      b.classList.toggle('on', ui.sort === mode);
      b.disabled = mode === 'mine' && ui.customOrder.length === 0;
    }
  }

  // ------------------------------------------------------------ pointer: tap, drag to reorder, drag up to play
  private local(e: PointerEvent): { x: number; y: number } {
    const r = this.stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  /** forget any half-finished touch (lost pointerup, app switch, system gesture) and redraw the hand normally */
  private abortDrag(): void {
    this.cand = null;
    if (this.last?.ui.drag) { this.last.ui.drag = null; this.render(this.last.v, this.last.ui); }
  }
  private down(e: PointerEvent): void {
    if (this.cand) this.abortDrag(); // a new touch while an old one never ended
    if (!this.last || this.last.v.viewer === null) return;
    const el = (e.target as HTMLElement).closest('.card') as HTMLElement | null;
    if (!el || !el.classList.contains('mine')) return;
    const id = Number((el.dataset.key ?? '').slice(1));
    if (!this.last.v.myHand.includes(id)) return;
    const p = this.local(e);
    const startOrder = sortHand(this.last.v.myHand, this.last.ui.sort, this.last.v.trump, this.last.ui.customOrder);
    this.cand = { id, x0: p.x, y0: p.y, startOrder, pid: e.pointerId };
  }
  private move(e: PointerEvent): void {
    if (!this.cand || !this.last || e.pointerId !== this.cand.pid) return;
    const p = this.local(e);
    const { ui, v } = this.last;
    // a few pixels of finger wobble is still a tap, never a drag
    if (!ui.drag && Math.hypot(p.x - this.cand.x0, p.y - this.cand.y0) < 9) return;
    const { step, x0, n } = this.hg;
    const idx = step > 0 ? clamp(0, Math.round((p.x - x0) / step), n - 1) : 0;
    const rest = this.cand.startOrder.filter((c) => c !== this.cand!.id);
    rest.splice(idx, 0, this.cand.id);
    ui.drag = { id: this.cand.id, x: p.x, y: p.y, tempOrder: rest };
    ui.selected = null;
    this.render(v, ui);
  }
  private up(e: PointerEvent, cancelled = false): void {
    if (!this.cand || e.pointerId !== this.cand.pid) return;
    const cand = this.cand;
    this.cand = null;
    if (!this.last) return;
    const { ui, v } = this.last;
    if (!ui.drag) { if (!cancelled) this.cbs.onTap(cand.id); return; }
    const drag = ui.drag;
    ui.drag = null;
    const startIdx = cand.startOrder.indexOf(cand.id);
    const endIdx = drag.tempOrder.indexOf(cand.id);
    const droppedOnTable = !cancelled && drag.y < this.hg.top - this.ch * 0.35;
    if (droppedOnTable) {
      this.render(v, ui);
      this.cbs.onDropPlay(cand.id);
      return;
    }
    // only a card that lands in a DIFFERENT slot changes the sort mode; a wobble leaves it alone
    if (!cancelled && endIdx !== startIdx) this.cbs.onReorder(drag.tempOrder);
    else this.render(v, ui);
  }
}
