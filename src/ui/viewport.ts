/**
 * Keeps the page usable when a phone keyboard opens (the problem that bit Brummy: the browser pans the page up so the
 * keyboard fits, and when the keyboard went away the top bar stayed off-screen).
 *
 * - `--vv-bottom`: how much of the bottom of the screen is covered (the keyboard); the chat box sits above it.
 * - `--vv-h`: the height that is actually visible.
 * - While the browser has panned the page (`offsetTop > 0`), the app is slid down to follow the visible area, so the
 *   top bar is always on screen. When the keyboard is gone, everything snaps back and the scroll is reset.
 */
export function watchViewport(app: HTMLElement): { resetScroll(): void } {
  const vv = window.visualViewport;
  const root = document.documentElement;
  const apply = () => {
    const h = vv ? vv.height : window.innerHeight;
    const top = vv ? vv.offsetTop : 0;
    const bottom = Math.max(0, window.innerHeight - h - top);
    root.style.setProperty('--vv-h', `${Math.round(h)}px`);
    root.style.setProperty('--vv-bottom', `${Math.round(bottom)}px`);
    if (top > 1) app.style.transform = `translateY(${Math.round(top)}px)`;
    else if (app.style.transform) app.style.transform = '';
    if (bottom < 2 && top < 1) hardReset();
  };
  const hardReset = () => {
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    if (document.scrollingElement && document.scrollingElement.scrollTop) document.scrollingElement.scrollTop = 0;
    document.body.scrollTop = 0;
  };
  // The keyboard's slide-away animation reports its final size late, so check a few times after it was dismissed.
  const resetScroll = () => { for (const ms of [0, 80, 250, 500, 900]) setTimeout(() => { hardReset(); apply(); }, ms); };
  vv?.addEventListener('resize', apply);
  vv?.addEventListener('scroll', apply);
  window.addEventListener('scroll', () => { if (!(document.activeElement instanceof HTMLInputElement)) hardReset(); }, { passive: true });
  window.addEventListener('orientationchange', resetScroll);
  apply();
  return { resetScroll };
}
