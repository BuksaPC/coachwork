/** Era/class engine choices use the real engine model parameter IDs, not a visual scaling fudge. */
import type { CarDesign, Values } from '../core/design';
import type { PackageFloor } from './blueprint';
import { sampleCurve } from './blueprint';
import { ENGINE_PRESETS } from '../engine/presets';
export interface PackagingEnginePreset { id: string; label: string; values: Values; orientation: 'transverse' | 'longitudinal'; drive: 'FWD' | 'RWD'; era: string; class: string }
const engine = (id: string) => ENGINE_PRESETS.find(p => p.id === id)!.values;
export const PACKAGING_ENGINES: PackagingEnginePreset[] = [
  { id: 'classic-small', label: '1970s–80s small hatch · 1.6 SOHC I4 · transverse FWD', era: '1970–1989', class: 'small hatch', orientation: 'transverse', drive: 'FWD', values: {
    ...engine('i4_na_1_6'), 'top.valvetrain': 'sohc', 'top.valves': 2, 'top.vvt': 'none', 'top.vvl': false,
    'bottom.block': 'iron', 'bottom.deck': 0.2, 'bottom.compression': 9, 'fuel.system': 'carb', 'misc.redline': 6000
  } },
  { id: 'classic-saloon', label: '1970s–80s saloon · 2.0 SOHC I4 · longitudinal RWD', era: '1970–1989', class: 'saloon', orientation: 'longitudinal', drive: 'RWD', values: {
    ...engine('i4_na_1_6'), 'bottom.displacement': 2, 'top.valvetrain': 'sohc', 'top.valves': 2, 'top.vvt': 'none', 'bottom.compression': 9, 'misc.redline': 6000
  } },
  { id: 'modern-small', label: '1990s–2000s compact · 1.6 DOHC I4 · transverse FWD', era: '1990–2009', class: 'compact', orientation: 'transverse', drive: 'FWD', values: { ...engine('i4_na_1_6') } },
  { id: 'modern-saloon', label: '2000s–present saloon · 2.0 turbo I4 · transverse FWD', era: '2000–present', class: 'saloon', orientation: 'transverse', drive: 'FWD', values: { ...engine('i4_turbo_2_0') } }
];
export function packagingEngineChoices(d: CarDesign): PackagingEnginePreset[] {
  const small = Number(d.body.values['size.length']) < 4.25;
  const preferred = d.meta.year < 1990 ? (small ? 'classic-small' : 'classic-saloon') : (small ? 'modern-small' : 'modern-saloon');
  return [...PACKAGING_ENGINES].sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred));
}
export function applyPackagingEngine(d: CarDesign, id: string): CarDesign {
  const p = PACKAGING_ENGINES.find(p => p.id === id);
  if (!p) return d;
  const e = { id: d.activeEngine, name: p.label, values: { ...p.values } };
  const engines = d.engines.some(e => e.id === d.activeEngine) ? d.engines.map(old => old.id === d.activeEngine ? e : old) : [...d.engines, e];
  return { ...d, engines, drivetrain: { ...d.drivetrain, 'engine.orientation': p.orientation, drive: p.drive } };
}
export function packagingClamps(d: CarDesign, floors: PackageFloor[]): { label: string; miss: number }[] {
  const top = d.body.blueprint?.curves.find(c => c.id === 'top');
  if (!top) return [];
  const misses = new Map<string, number>();
  for (const [y, z] of sampleCurve(top.points, 30)) for (const f of floors) if (y >= f.y0 && y <= f.y1 && f.z > z)
    misses.set(f.label, Math.max(misses.get(f.label) ?? 0, f.z - z));
  return [...misses].map(([label, miss]) => ({ label, miss }));
}
