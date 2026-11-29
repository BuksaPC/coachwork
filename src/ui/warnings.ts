/** Groups build warnings by area (with the tab that fixes them) and spots the active engine's "doesn't fit" warning. */
import type { TabId } from './state/app';

export interface WarningGroup { area: string; tab: TabId; items: string[] }

const RULES: { area: string; tab: TabId; re: RegExp }[] = [
  { area: 'Engine', tab: 'engine', re: /^engine\b|\bengine\b|\bturbo|\bsupercharg|\bECU\b|\bdyno\b|\bredline\b|\bbattery\b|\bmotor\b/i },
  { area: 'Wheels & tyres', tab: 'wheels', re: /\bwheels?\b|\btyres?\b|\btires?\b|\brim\b|\bbrake disc/i },
  { area: 'Drivetrain', tab: 'drivetrain', re: /drivetrain|gearbox|transmission|clutch|differential|\bdiff\b|driveshaft|\bgear\b/i },
  { area: 'Chassis', tab: 'chassis', re: /chassis|suspension|spring|damper|\bbrakes?\b|steering|mass|weight|\bnode|\bbeam/i },
  { area: 'Fixtures', tab: 'fixtures', re: /fixture|light|grille|mirror|exhaust|\bprop\b|scoop|spoiler|wing/i },
  { area: 'Panels', tab: 'panels', re: /panel|hole|\bdoor|\bhood\b|\btrunk\b|bumper|fender|\bcut\b/i },
  { area: 'Interior', tab: 'interior', re: /interior|seat|dashboard|steering wheel/i },
  { area: 'Paint', tab: 'paint', re: /paint|livery|artwork|decal/i },
  { area: 'Body', tab: 'body', re: /body|cabin|pillar|roof|sculpt|cage|template|topology|wheelbase|overhang|track|morph|line/i }
];

export function classifyWarning(w: string): { area: string; tab: TabId } {
  if (/^Era:/.test(w)) return { area: 'Era', tab: 'summary' };
  if (/^Body wheel clearance:/i.test(w)) return { area: 'Body', tab: 'body' };
  if (/^Wheel clearance from (line|morph|base sculpt)/i.test(w)) return { area: 'Body', tab: 'sculpt' };
  for (const r of RULES) if (r.re.test(w)) return { area: r.area, tab: r.tab };
  return { area: 'Other', tab: 'summary' };
}

export function groupWarnings(warnings: string[]): WarningGroup[] {
  const map = new Map<string, WarningGroup>();
  for (const w of warnings) {
    const { area, tab } = classifyWarning(w);
    const g = map.get(area) ?? { area, tab, items: [] };
    if (!g.items.includes(w)) g.items.push(w);
    map.set(area, g);
  }
  const order = [...RULES.map((r) => r.area), 'Era', 'Other'];
  return [...map.values()].sort((a, b) => order.indexOf(a.area) - order.indexOf(b.area));
}

export interface EngineFitNotice { short: string; full: string }

/** "Engine doesn't fit: 1 cm too tall - fix" for the active engine, from the full build warning. */
export function engineFitNotice(warnings: string[], activeName: string | undefined): EngineFitNotice | null {
  const full = warnings.find((w) => activeName !== undefined ? w.startsWith(`Engine "${activeName}" doesn't fit`) : /^Engine ".*" doesn't fit/.test(w));
  if (!full) return null;
  const body = full.replace(/^Engine ".*?" doesn't fit:\s*/, '').replace(/\.$/, '');
  const bits = body.split('; ').map((p) => {
    const m = /^(\d+) cm (taller|too long|too wide)/.exec(p);
    if (!m) return p.replace(/\s*\(.*$/, '');
    return `${m[1]} cm ${m[2] === 'taller' ? 'too tall' : m[2]}`;
  });
  return { short: `Engine doesn't fit: ${bits.join(', ')} - fix`, full };
}
