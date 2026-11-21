import type { ComponentChildren } from 'preact';

/** Small SVG previews for choice params shown as visual tiles instead of a drop-down (see ParamPanel ChoiceControl). */
const C = 20;
const polar = (r: number, a: number) => [C + r * Math.cos(a), C + r * Math.sin(a)] as const;
const spokes = (n: number, r0: number, r1: number, w?: number, twist = 0) =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    const [x0, y0] = polar(r0, a), [x1, y1] = polar(r1, a + twist);
    return <line key={i} x1={x0} y1={y0} x2={x1} y2={y1} stroke-width={w} />;
  });

function Wheel({ children, face = false }: { children?: ComponentChildren; face?: boolean }) {
  return (
    <svg viewBox="0 0 40 40" width="44" height="44" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true">
      <circle cx={C} cy={C} r="18" stroke-width="3.4" opacity="0.45" />
      <circle cx={C} cy={C} r="12.5" stroke-width="1.6" fill={face ? 'currentColor' : 'none'} fill-opacity={face ? 0.22 : 0} />
      {children}
      <circle cx={C} cy={C} r="2.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

const RIMS: Record<string, () => ComponentChildren> = {
  fivespoke: () => <Wheel><g stroke-width="3">{spokes(5, 2, 12)}</g></Wheel>,
  multispoke: () => <Wheel><g stroke-width="1.2">{spokes(14, 3, 12.5)}</g></Wheel>,
  split: () => <Wheel><g stroke-width="1.8">{spokes(5, 3, 12, 1.8, 0.12)}{spokes(5, 3, 12, 1.8, -0.12)}</g></Wheel>,
  mesh: () => <Wheel><g stroke-width="1">{spokes(12, 3, 12.5, 1, 0.45)}{spokes(12, 3, 12.5, 1, -0.45)}<circle cx={C} cy={C} r="7" /></g></Wheel>,
  turbine: () => <Wheel><g stroke-width="2">{spokes(9, 3, 12, 2, 0.7)}</g></Wheel>,
  steelie: () => (
    <Wheel face>
      <g fill="var(--surface-1, #111)" stroke="none">
        {Array.from({ length: 6 }, (_, i) => { const [x, y] = polar(8, (i / 6) * Math.PI * 2); return <circle key={i} cx={x} cy={y} r="2" />; })}
      </g>
      <g fill="none" stroke-width="1">{Array.from({ length: 5 }, (_, i) => { const [x, y] = polar(4.5, (i / 5) * Math.PI * 2); return <circle key={i} cx={x} cy={y} r="1" />; })}</g>
    </Wheel>
  ),
  dished: () => <Wheel><g stroke-width="1.2"><circle cx={C} cy={C} r="9.5" /><circle cx={C} cy={C} r="6.5" />{spokes(5, 3, 6.5, 2)}</g></Wheel>,
  monoblock: () => <Wheel><g stroke-width="4.6">{spokes(6, 3, 11.5)}</g></Wheel>,
  wire: () => <Wheel><g stroke-width="0.7">{spokes(28, 3, 12.5, 0.7, 0.35)}</g></Wheel>
};

function Tyre({ children }: { children?: ComponentChildren }) {
  return (
    <svg viewBox="0 0 40 40" width="44" height="44" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true">
      <rect x="8" y="4" width="24" height="32" rx="6" stroke-width="2" opacity="0.5" />
      <g stroke-width="1.6">{children}</g>
    </svg>
  );
}
const rows = (n: number, f: (y: number, i: number) => ComponentChildren) => Array.from({ length: n }, (_, i) => f(8 + (i * 24) / Math.max(1, n - 1), i));

const TYRES: Record<string, () => ComponentChildren> = {
  road: () => <Tyre><line x1="15" y1="6" x2="15" y2="34" /><line x1="20" y1="6" x2="20" y2="34" /><line x1="25" y1="6" x2="25" y2="34" /></Tyre>,
  sport: () => <Tyre>{rows(5, (y, i) => <g key={i}><line x1="20" y1={y} x2="13" y2={y - 4} /><line x1="20" y1={y} x2="27" y2={y - 4} /></g>)}</Tyre>,
  slick: () => <Tyre><rect x="12" y="8" width="16" height="24" rx="3" stroke-width="0.8" opacity="0.35" /></Tyre>,
  allterrain: () => <Tyre>{rows(5, (y, i) => <g key={i}><rect x="11" y={y - 2} width="5" height="3.4" stroke-width="1.2" /><rect x="24" y={y - 2} width="5" height="3.4" stroke-width="1.2" /><line x1="18" y1={y} x2="22" y2={y} /></g>)}</Tyre>,
  offroad: () => <Tyre>{rows(4, (y, i) => <g key={i}><rect x="10" y={y - 3} width="8" height="6" stroke-width="2.2" /><rect x="22" y={y - 3} width="8" height="6" stroke-width="2.2" /></g>)}</Tyre>
};

export const CHOICE_TILES: Record<string, Record<string, () => ComponentChildren>> = {
  'rim.style': RIMS,
  'tire.type': TYRES
};
