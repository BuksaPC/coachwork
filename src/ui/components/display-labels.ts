import type { ParamDef, ParamValue } from '../../core/params';
import type { FixtureInstance, HingeKind } from '../../core/design';
import { FIXTURE_TYPES } from '../../parts';
import { FIXTURE_VARIANTS } from '../../parts/catalog';

const PART_LABELS: Record<string, string> = {
  body: 'Body shell', hood: 'Hood', roof: 'Roof', trunk: 'Trunk lid', hatch: 'Hatch', underbody: 'Underbody',
  bumper_F: 'Front bumper', bumper_R: 'Rear bumper',
  door_FL: 'Front-left door', door_FR: 'Front-right door', door_RL: 'Rear-left door', door_RR: 'Rear-right door',
  fender_FL: 'Front-left fender', fender_FR: 'Front-right fender', fender_RL: 'Rear-left fender', fender_RR: 'Rear-right fender',
  cycle_fender_FL: 'Front-left cycle fender', cycle_fender_FR: 'Front-right cycle fender',
  cycle_fender_RL: 'Rear-left cycle fender', cycle_fender_RR: 'Rear-right cycle fender',
  pillar_A_L: 'Left A-pillar', pillar_A_R: 'Right A-pillar', pillar_B_L: 'Left B-pillar', pillar_B_R: 'Right B-pillar',
  pillar_C_L: 'Left C-pillar', pillar_C_R: 'Right C-pillar', pillar_D_L: 'Left D-pillar', pillar_D_R: 'Right D-pillar',
  sill_L: 'Left sill', sill_R: 'Right sill'
};

const WORDS: Record<string, string> = {
  fl: 'front-left', fr: 'front-right', rl: 'rear-left', rr: 'rear-right',
  f: 'front', r: 'rear', l: 'left', c: 'centre'
};

/** Last-resort label for extension ids: never expose snake_case or an all-lowercase enum as UI copy. */
export function humanizeIdentifier(value: string): string {
  const words = value.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[._-]+/).filter(Boolean);
  const text = words.map((word) => WORDS[word.toLowerCase()] ?? word).join(' ');
  return text ? text[0].toUpperCase() + text.slice(1) : 'Unnamed';
}

export const partLabel = (id: string): string => PART_LABELS[id] ?? humanizeIdentifier(id);

export const HINGE_LABELS: Record<HingeKind, string> = {
  front: 'Front edge', rear: 'Rear edge', top: 'Top edge', bottom: 'Bottom edge',
  gullwing: 'Gullwing', scissor: 'Scissor', none: 'Fixed (no hinge)'
};

export function fixtureName(fixture: FixtureInstance): string {
  const variant = FIXTURE_VARIANTS.find((v) => v.type === fixture.type && Object.entries(v.values).every(([k, x]) => fixture.values[k] === x));
  return variant?.label ?? FIXTURE_TYPES.find((t) => t.id === fixture.type)?.label ?? humanizeIdentifier(fixture.type);
}

/** Paint charts use internal part/fixture ids. Resolve them to stable, side-aware user copy. */
export function paintTargetLabel(target: string, fixtures: FixtureInstance[] = []): string {
  if (!target.startsWith('fixture_')) return partLabel(target);
  const fixture = [...fixtures].sort((a, b) => b.id.length - a.id.length).find((f) => {
    const root = `fixture_${f.id}`;
    return target === root || target === `${root}_L` || target === `${root}_R`;
  });
  if (!fixture) return humanizeIdentifier(target.replace(/^fixture_/, ''));
  const root = `fixture_${fixture.id}`;
  const side = target === `${root}_L` ? ' — left' : target === `${root}_R` ? ' — right' : '';
  return `${fixtureName(fixture)}${side}`;
}

export function choiceLabel(defs: ParamDef[], id: string, value: unknown): string {
  if (value === undefined || value === null || value === '') return 'Not set';
  const def = defs.find((d) => d.id === id);
  if (def?.kind === 'choice') return def.options.find((o) => o.value === String(value))?.label ?? humanizeIdentifier(String(value ?? ''));
  return humanizeIdentifier(String(value ?? ''));
}

export function formatParamValue(defs: ParamDef[], id: string, value: ParamValue): { label: string; value: string } {
  const def = defs.find((d) => d.id === id);
  const label = def?.label ?? humanizeIdentifier(id);
  if (value === undefined || value === null || value === '') return { label, value: 'Not set' };
  if (!def) return { label, value: typeof value === 'string' ? humanizeIdentifier(value) : Number.isFinite(value) ? String(value) : '—' };
  if (def.kind === 'choice') return { label, value: def.options.find((o) => o.value === value)?.label ?? humanizeIdentifier(String(value)) };
  if (def.kind === 'boolean') return { label, value: value ? 'On' : 'Off' };
  if (def.kind === 'color') return { label, value: String(value) };
  if (value === 'auto') return { label, value: 'Automatic' };
  if (!Number.isFinite(Number(value))) return { label, value: '—' };
  const scale = def.displayScale ?? 1;
  const decimals = Math.max(0, Math.min(4, Math.ceil(-Math.log10(def.step * scale || 1) - 1e-9)));
  return { label, value: `${(Number(value) * scale).toFixed(decimals)}${def.unit ? ` ${def.unit}` : ''}` };
}
