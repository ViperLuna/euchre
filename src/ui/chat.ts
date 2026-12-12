import { CHAT_MAX } from '../net/session';

export interface ChatLine { name: string; seat: number; text: string; mine: boolean }

/**
 * The chat box for online games. It lives outside #app, fixed to the bottom of the VISIBLE screen (above the keyboard),
 * and has its own close button, so it can always be closed no matter where the browser has scrolled the page.
 */
export class Chat {
  readonly el: HTMLElement;
  private logEl: HTMLElement;
  private input: HTMLInputElement;
  private lines: ChatLine[] = [];
  unread = 0;
  open = false;

  constructor(private cb: { onSend(text: string): void; onChange(): void; resetScroll(): void }) {
    this.el = document.createElement('div');
    this.el.id = 'chat';
    this.el.hidden = true;
    this.el.innerHTML = `<div class="chat-head"><b>Chat</b><button type="button" class="chat-x" aria-label="Close chat">✕</button></div>
      <div class="chat-log"></div>
      <form class="chat-form" autocomplete="off"><input type="text" enterkeyhint="send" maxlength="${CHAT_MAX}" placeholder="Say something…" aria-label="Chat message" /><button class="btn small primary" type="submit">Send</button></form>`;
    document.body.append(this.el);
    this.logEl = this.el.querySelector('.chat-log')!;
    this.input = this.el.querySelector('input')!;
    (this.el.querySelector('.chat-x') as HTMLElement).onclick = () => this.close();
    const form = this.el.querySelector('form') as HTMLFormElement;
    form.onsubmit = (e) => {
      e.preventDefault();
      const t = this.input.value.trim();
      if (t) this.cb.onSend(t);
      this.input.value = '';
      this.input.focus();
    };
    this.input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') this.close(); });
    // keyboard dismissed with "Done" / swipe: the page may be left scrolled, so put it back
    this.input.addEventListener('blur', () => this.cb.resetScroll());
    this.render();
  }

  add(line: ChatLine): void {
    this.lines.push(line);
    if (this.lines.length > 100) this.lines.shift();
    if (!this.open && !line.mine) this.unread++;
    this.render();
    this.cb.onChange();
  }

  toggle(): void { if (this.open) this.close(); else this.show(); }

  show(): void {
    this.open = true; this.unread = 0; this.el.hidden = false;
    this.render();
    this.input.focus();
    this.cb.onChange();
  }

  close(): void {
    this.open = false; this.el.hidden = true;
    this.input.blur();
    this.cb.resetScroll();
    this.cb.onChange();
  }

  /** leaving the room: forget the conversation */
  reset(): void {
    this.lines = []; this.unread = 0;
    if (this.open) this.close(); else this.cb.onChange();
    this.render();
  }

  private render(): void {
    this.logEl.textContent = '';
    if (!this.lines.length) { const e = document.createElement('div'); e.className = 'cm empty'; e.textContent = 'No messages yet.'; this.logEl.append(e); }
    for (const l of this.lines) {
      const d = document.createElement('div'); d.className = `cm${l.mine ? ' mine' : ''}`;
      const b = document.createElement('b'); b.textContent = l.name;
      b.style.color = l.seat < 0 ? '#b9c2bd' : l.seat % 2 === 0 ? 'var(--t0)' : 'var(--t1)';
      d.append(b, document.createTextNode(` ${l.text}`));
      this.logEl.append(d);
    }
    this.logEl.scrollTop = this.logEl.scrollHeight;
  }
}
