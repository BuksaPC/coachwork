/**
 * Synthetic drive cycles at 1 Hz (speed in m/s). They are shaped like the WLTC class 3 and the EPA highway cycle
 * (same duration, distance, top speeds and phase averages) but are not the official traces.
 */
export interface Cycle {
  id: 'wltp' | 'highway';
  label: string;
  /** Speed per second, m/s. */
  speed: number[];
  /** Share of the run that counts as cold start (WLTP is a cold-start test). */
  coldStart: boolean;
}

const KMH = 1 / 3.6;
const ACCEL = 0.8; // m/s2 typical cycle acceleration
const DECEL = 0.9;

/** One stop-to-stop trip: accelerate, cruise (length found from the total), brake, idle. */
function trip(vKmh: number, totalS: number, idleS: number): number[] {
  const v = vKmh * KMH;
  const ta = Math.round(v / ACCEL), td = Math.round(v / DECEL);
  const cruise = Math.max(0, totalS - idleS - ta - td);
  const out: number[] = [];
  for (let i = 0; i < ta; i++) out.push((v * (i + 1)) / ta);
  for (let i = 0; i < cruise; i++) out.push(v * (1 + 0.04 * Math.sin(i / 4)) );
  for (let i = 0; i < td; i++) out.push((v * (td - 1 - i)) / td);
  for (let i = 0; i < idleS; i++) out.push(0);
  return out;
}

const dist = (s: number[]) => s.reduce((a, b) => a + b, 0) / 1000; // km at 1 Hz

/** A phase of fixed duration whose trips share a scale factor, solved so the distance matches `km`. */
function phase(km: number, seconds: number, trips: [number, number, number][]): number[] {
  const durations = trips.map(([, w]) => w);
  const sumW = durations.reduce((a, b) => a + b, 0);
  const build = (k: number) => {
    const out: number[] = [];
    trips.forEach(([v, w, idle]) => out.push(...trip(v * k, Math.round((w / sumW) * seconds), idle)));
    while (out.length < seconds) out.push(0);
    return out.slice(0, seconds);
  };
  let lo = 0.5, hi = 1.6;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (dist(build(mid)) < km) lo = mid;
    else hi = mid;
  }
  return build((lo + hi) / 2);
}

/** WLTC class 3 shaped: low 589 s / 3.10 km (max 56.5), medium 433 s / 4.76 km (76.6), high 455 s / 7.16 km (97.4), extra high 323 s / 8.25 km (131.3). */
export function wltp(): Cycle {
  const speed = [
    ...phase(3.095, 589, [[32, 150, 14], [56, 130, 12], [45, 120, 22], [28, 100, 30], [50, 89, 20]]),
    ...phase(4.756, 433, [[60, 120, 8], [76, 130, 6], [55, 95, 10], [70, 88, 0]]),
    ...phase(7.162, 455, [[80, 120, 4], [97, 130, 4], [70, 105, 4], [90, 100, 0]]),
    ...phase(8.254, 323, [[131, 200, 0], [112, 123, 0]])
  ];
  return { id: 'wltp', label: 'WLTP-like (1800 s, 23.3 km)', speed, coldStart: true };
}

/** EPA highway shaped: 765 s, about 16.5 km, mean 77.7 km/h, max 96 km/h, one stop at each end. */
export function highway(): Cycle {
  const pts: [number, number][] = [[0, 0], [20, 60], [45, 80], [110, 90], [170, 96], [230, 82], [300, 92], [370, 80], [440, 94], [510, 86], [570, 96], [630, 78], [690, 90], [735, 55], [765, 0]];
  const scale = (k: number) => {
    const out: number[] = [];
    for (let t = 0; t <= 765; t++) {
      let i = 1;
      while (i < pts.length - 1 && pts[i][0] < t) i++;
      const [t0, v0] = pts[i - 1], [t1, v1] = pts[i];
      const v = v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
      out.push(v * KMH * (t > 25 && t < 740 ? k : 1));
    }
    return out;
  };
  let lo = 0.7, hi = 1.3;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (dist(scale(mid)) < 16.45) lo = mid;
    else hi = mid;
  }
  return { id: 'highway', label: 'Highway-like (765 s, 16.5 km)', speed: scale((lo + hi) / 2), coldStart: false };
}
