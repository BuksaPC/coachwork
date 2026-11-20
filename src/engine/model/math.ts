export const P0 = 101325;
export const RGAS = 287;
export const CP = 1005;

export const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
export const smooth = (x: number): number => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};
export const interp = (tab: number[], i: number): number => {
  const x = clamp(i, 0, tab.length - 1);
  const k = Math.min(tab.length - 2, Math.floor(x));
  return tab[k] + (tab[k + 1] - tab[k]) * (x - k);
};
export const pick = <T>(map: Record<string, T>, key: string, fallback: T): T => (key in map ? map[key] : fallback);

