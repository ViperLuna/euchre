/** mulberry32 as a pure step: returns [value in 0..1, next state]. State is one number so it saves with the game. */
export function nextRand(state: number): [number, number] {
  let t = (state + 0x6d2b79f5) >>> 0;
  const next = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, next];
}

export function shuffled<T>(arr: T[], state: number): [T[], number] {
  const a = arr.slice();
  let s = state;
  for (let i = a.length - 1; i > 0; i--) {
    const [r, n] = nextRand(s);
    s = n;
    const j = Math.floor(r * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return [a, s];
}
