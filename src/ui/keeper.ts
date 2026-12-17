import type { Suit } from '../engine/types';
import { SUIT_SYMBOL } from '../engine/cards';
import { KEEPER_UNITS as U, PIPS, POSES } from './keeperData';

/** Which two cards keep score for a target: the big card starts on the bottom, the small one covers it. */
export function keeperPlan(target: number): { big: number; small: number | null } {
  switch (target) {
    case 5: return { big: 5, small: null }; // a single 5, uncovered with the back of another card
    case 7: return { big: 4, small: 3 };
    case 11: return { big: 6, small: 5 };
    default: return { big: 6, small: 4 };
  }
}

export interface KeeperPose {
  /** the card lying underneath (face-up) */
  bottom: number;
  /** the card sliding on top; null = a plain card back (5-point game) */
  cover: number | null;
  coverFaceUp: boolean;
  /** which of the two physical cards is on the bottom: 'big' | 'small' */
  bottomIs: 'big' | 'small';
  /** how many whole pips of the bottom card are showing */
  shown: number;
  pose: { dx: number; dy: number; rot: number };
}

/**
 * Score 1..big: the big card is on the bottom, covered by the small card face-DOWN, which slides off to uncover its pips.
 * Then they swap: the small card goes on the bottom and the big card, face-UP, is the cover. Its own pips already count,
 * so score = big + (small card pips uncovered).
 */
export function keeperPoseFor(target: number, score: number): KeeperPose {
  const { big, small } = keeperPlan(target);
  const s = Math.max(0, Math.min(target, score));
  if (small === null || s < big) {
    return { bottom: big, bottomIs: 'big', cover: small, coverFaceUp: false, shown: s, pose: POSES[big][s] };
  }
  // At the big card's own number (6 of 6) the small card has been flipped over and tucked UNDER it: the big card, face-up,
  // lies on top showing all its pips. From there it slides off to uncover the small card's pips, one per point.
  const k = s - big;
  return { bottom: small, bottomIs: 'small', cover: big, coverFaceUp: true, shown: k, pose: POSES[small][k] };
}

/** Geometry check: is a pip fully under the cover ('hidden'), fully clear of it ('visible'), or half and half (null)? */
export function classifyPip(p: [number, number], pose: { dx: number; dy: number; rot: number }): 'hidden' | 'visible' | null {
  const cx = U.W / 2 + pose.dx, cy = U.H / 2 + pose.dy;
  const a = (pose.rot * Math.PI) / 180;
  const x = p[0] - cx, y = p[1] - cy;
  const lx = x * Math.cos(a) + y * Math.sin(a);
  const ly = -x * Math.sin(a) + y * Math.cos(a);
  const inside = Math.max(Math.abs(lx) - U.W / 2, Math.abs(ly) - U.H / 2);
  if (inside <= -U.R) return 'hidden';
  const out = Math.hypot(Math.max(Math.abs(lx) - U.W / 2, 0), Math.max(Math.abs(ly) - U.H / 2, 0));
  return out >= U.R && inside > 0 ? 'visible' : null;
}

export interface KeeperOpts {
  cw: number;
  suit: Suit;
  /** mirror the slide so the cover extends toward the middle of the table */
  mirrorX: boolean;
  mirrorY: boolean;
  /** side the barn card sits on, relative to the keeper */
  barnSide: 'left' | 'right';
}

const BARN_SVG = `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 15 16 4l13 11v13H3Z" fill="#b3261e" stroke="#f4f1e6" stroke-width="1.4" stroke-linejoin="round"/><path d="M11 28V18h10v10M11 18l10 10M21 18 11 28" fill="none" stroke="#f4f1e6" stroke-width="1.2"/></svg>`;

function faceHtml(value: number | null, suit: Suit): string {
  if (value === null) return '';
  const red = suit === 'H' || suit === 'D';
  const pips = (PIPS[value] ?? []).map(([x, y]) => `<i class="kpip" style="left:${x}%;top:${(y / U.H) * 100}%">${SUIT_SYMBOL[suit]}</i>`).join('');
  return `<div class="kface${red ? ' red' : ''}"><b class="kidx">${value}<small>${SUIT_SYMBOL[suit]}</small></b>${pips}</div>`;
}

/** Two playing cards that keep a team's score the traditional way, plus a barn card that flips up one point from winning. */
export class Keeper {
  readonly el: HTMLElement;
  private big: HTMLElement;
  private small: HTMLElement;
  private barn: HTMLElement;
  private opts: KeeperOpts;
  private target = 0;

  constructor(parent: HTMLElement, opts: KeeperOpts) {
    this.opts = opts;
    this.el = document.createElement('div');
    this.el.className = 'keeper';
    const mk = (cls: string) => {
      const c = document.createElement('div');
      c.className = `kcard ${cls}`;
      c.innerHTML = '<div class="kflip"><div class="kfront"></div><div class="kback"></div></div>';
      this.el.appendChild(c);
      return c;
    };
    this.small = mk('small');
    this.big = mk('big');
    this.barn = mk('barn');
    (this.barn.querySelector('.kfront') as HTMLElement).innerHTML = `<div class="kface barnface">${BARN_SVG}</div>`;
    parent.appendChild(this.el);
    this.size(opts.cw);
  }

  size(cw: number): void {
    if (cw === this.opts.cw && this.el.style.width) return;
    this.opts.cw = cw;
    this.el.style.setProperty('--kw', `${cw}px`);
    this.el.style.setProperty('--kh', `${cw * 1.4}px`);
    this.el.style.width = `${cw * 2.15}px`;
    this.el.style.height = `${cw * 1.4}px`;
    this.place();
  }

  private place(): void {
    const cw = this.opts.cw;
    const keeperX = this.opts.barnSide === 'left' ? cw * 1.15 : 0;
    this.base = { keeperX };
    this.barn.style.transform = `translate(${keeperX}px, 0)`;
    this.barn.style.zIndex = '5';
    if (this.target) this.set(this.target, this.last.score, this.last.barn, true);
  }
  private base = { keeperX: 0 };
  private last = { score: 0, barn: false };

  private timer = 0;
  private barnTimer = 0;
  private bigWasBottom: boolean | null = null;

  set(target: number, score: number, inBarn: boolean, force = false): void {
    if (!force && this.target === target && this.last.score === score && this.last.barn === inBarn) return;
    const bigIsBottom = keeperPoseFor(target, score).bottomIs === 'big';
    // reaching the big card's number: the small card flips over and slides under it, in one go
    if (this.bigWasBottom === true && !bigIsBottom && this.target === target && !inBarn && keeperPlan(target).small !== null) {
      this.flipUnder(target, score, inBarn);
      this.bigWasBottom = false;
      return;
    }
    // (any other crossing: square the cards up, flip, then slide again from the new arrangement)
    if (this.bigWasBottom !== null && this.bigWasBottom !== bigIsBottom && this.target === target && !inBarn) {
      window.clearTimeout(this.timer);
      const rest = `translate(${this.base.keeperX}px, 0px) rotate(0deg)`;
      this.big.style.transform = rest; this.small.style.transform = rest;
      // the card that was on top turns over (face-down <-> face-up) while the pair is squared up
      this.big.classList.remove('down');
      this.small.classList.toggle('down', bigIsBottom && keeperPlan(target).small !== null);
      this.timer = window.setTimeout(() => this.apply(target, score, inBarn), 650);
      this.bigWasBottom = bigIsBottom;
      return;
    }
    this.bigWasBottom = bigIsBottom;
    this.apply(target, score, inBarn);
  }

  /**
   * The small card (lying face-down beside the big one) flips over while it swings further out towards the middle of
   * the table, then slides back in UNDER the big card. If the score jumped past the big number, the big card then slides
   * off to show the new points. Left and right keepers mirror each other.
   */
  private flipUnder(target: number, score: number, inBarn: boolean): void {
    window.clearTimeout(this.timer);
    const { cw, mirrorX, mirrorY } = this.opts;
    const s = cw / 100, sx = mirrorX ? -1 : 1, sy = mirrorY ? -1 : 1;
    const { big } = keeperPlan(target);
    // step 1: the small card goes face-up and swings clear of the big card (it stays on top of it for now)
    this.small.classList.remove('down');
    this.small.style.zIndex = '3';
    this.small.style.transform = `translate(${this.base.keeperX + -150 * s * sx}px, ${-60 * s * sy}px) rotate(0deg)`;
    // step 2: it slides under the big card (the big card moves in front of it), landing in the face-up arrangement
    this.timer = window.setTimeout(() => {
      this.apply(target, Math.min(score, big), inBarn);
      if (score > big) this.timer = window.setTimeout(() => this.apply(target, score, inBarn), 650);
    }, 520);
  }

  private apply(target: number, score: number, inBarn: boolean): void {
    this.target = target;
    this.last = { score, barn: inBarn };
    const { suit, cw, mirrorX, mirrorY } = this.opts;
    const plan = keeperPlan(target);
    const p = keeperPoseFor(target, score);
    const s = cw / 100;
    const sx = mirrorX ? -1 : 1, sy = mirrorY ? -1 : 1;
    const rot = p.pose.rot * (mirrorX !== mirrorY ? -1 : 1);
    const move = `translate(${this.base.keeperX + p.pose.dx * s * sx}px, ${p.pose.dy * s * sy}px) rotate(${rot}deg)`;
    const rest = `translate(${this.base.keeperX}px, 0px) rotate(0deg)`;
    const bigIsBottom = p.bottomIs === 'big';
    // fill faces once per plan
    this.fill(this.big, plan.big, suit);
    this.fill(this.small, plan.small, suit);
    this.big.style.transform = bigIsBottom ? rest : move;
    this.small.style.transform = bigIsBottom ? move : rest;
    this.big.style.zIndex = bigIsBottom ? '1' : '2';
    this.small.style.zIndex = bigIsBottom ? '2' : '1';
    // the card on top is face-down in the first half (its pips don't count), face-up in the second
    this.big.classList.toggle('down', !bigIsBottom && !p.coverFaceUp);
    this.small.classList.toggle('down', bigIsBottom && !p.coverFaceUp);
    this.small.style.display = plan.small === null && !bigIsBottom ? 'none' : '';
    this.small.classList.toggle('blank', plan.small === null);
    // one point from winning: both cards square up, flip face-down together and merge into a single barn card
    window.clearTimeout(this.barnTimer);
    if (inBarn) {
      this.big.style.transform = rest; this.small.style.transform = rest;
      this.big.classList.add('down'); this.small.classList.add('down');
      this.barn.style.opacity = '1';
      this.barnTimer = window.setTimeout(() => {
        this.barn.classList.remove('down');
        this.big.style.opacity = '0'; this.small.style.opacity = '0';
      }, 650);
    } else {
      this.barn.classList.add('down');
      this.big.style.opacity = '1'; this.small.style.opacity = '1';
      this.barn.style.opacity = '0';
    }
    this.el.setAttribute('aria-label', `${score} of ${target}`);
  }

  private fill(card: HTMLElement, value: number | null, suit: Suit): void {
    const key = `${value}${suit}`;
    if (card.dataset.k === key) return;
    card.dataset.k = key;
    (card.querySelector('.kfront') as HTMLElement).innerHTML = faceHtml(value, suit);
  }

  destroy(): void { this.el.remove(); }
}
