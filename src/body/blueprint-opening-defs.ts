/**
 * "Openings" line roles of the Blueprint editor: outlines of lamps, grille, plates, intake, fog lamps, side indicators,
 * exhaust tips and bumpers. Outlines are body guides in the Blueprint tab; the Fixtures tab places the matching fixtures from them (blueprint-openings.ts). Pure data, no runtime imports,
 * so the role registry, the curve list and the overlay can share it without import cycles.
 *
 * Handle coordinates follow the other loops: front (x, z), rear (world x, z), side (y, z). Pair roles are drawn on ONE
 * side and the fixture is mirrored; centre roles (grille, plates, bumpers) are drawn across the centre line.
 */
import type { FixtureInstance, ReferenceView } from '../core/design';

export interface OpeningDef {
  id: string;
  label: string;
  view: ReferenceView;
  /** Which end of the car the fixture is on ('side' = flank). */
  end: 'front' | 'rear' | 'side';
  /** Fixture type this outline drives. */
  type: string;
  /** Catalogue variant used when the fixture has to be created. */
  variant: string;
  /** Drawn on one side, fixture mirrored (off-centre outlines only). */
  pair: boolean;
  /** A side-view outline that only refines another role's fixture (height / depth) and creates nothing itself. */
  feeds?: string;
}

export const OPENINGS: OpeningDef[] = [
  { id: 'opHeadF', label: 'Headlamp outline (front)', view: 'front', end: 'front', type: 'headlight', variant: 'hl_rect', pair: true },
  { id: 'opHeadS', label: 'Headlamp outline (side)', view: 'side', end: 'front', type: 'headlight', variant: 'hl_rect', pair: true, feeds: 'opHeadF' },
  { id: 'opGrille', label: 'Grille outline (front)', view: 'front', end: 'front', type: 'grille', variant: 'grille_bars', pair: false },
  { id: 'opPlateF', label: 'Front number plate', view: 'front', end: 'front', type: 'license_plate', variant: 'plate_front_eu', pair: false },
  { id: 'opIntake', label: 'Lower intake outline (front)', view: 'front', end: 'front', type: 'side_intake', variant: 'intake_recessed', pair: true },
  { id: 'opFogF', label: 'Fog lamp outline (front)', view: 'front', end: 'front', type: 'foglight', variant: 'fog_round_chrome', pair: true },
  { id: 'opBumpF', label: 'Front bumper outline (front)', view: 'front', end: 'front', type: 'bumper', variant: 'bumper_front_rubber', pair: false },
  { id: 'opBumpFS', label: 'Front bumper outline (side)', view: 'side', end: 'front', type: 'bumper', variant: 'bumper_front_rubber', pair: false, feeds: 'opBumpF' },
  { id: 'opSideInd', label: 'Side indicator outline (side)', view: 'side', end: 'side', type: 'indicator', variant: 'ind_side_marker', pair: true },
  { id: 'opTailR', label: 'Tail lamp outline (rear)', view: 'rear', end: 'rear', type: 'taillight', variant: 'tl_cluster', pair: true },
  { id: 'opTailS', label: 'Tail lamp outline (side)', view: 'side', end: 'rear', type: 'taillight', variant: 'tl_cluster', pair: true, feeds: 'opTailR' },
  { id: 'opPlateR', label: 'Rear number plate', view: 'rear', end: 'rear', type: 'license_plate', variant: 'plate_rear_eu', pair: false },
  { id: 'opExhaust', label: 'Exhaust tip outline (rear)', view: 'rear', end: 'rear', type: 'exhaust_tip', variant: 'exh_round', pair: true },
  { id: 'opBumpR', label: 'Rear bumper outline (rear)', view: 'rear', end: 'rear', type: 'bumper', variant: 'bumper_rear_rubber', pair: false },
  { id: 'opBumpRS', label: 'Rear bumper outline (side)', view: 'side', end: 'rear', type: 'bumper', variant: 'bumper_rear_rubber', pair: false, feeds: 'opBumpR' }
];
export const openingDef = (id: string): OpeningDef | undefined => OPENINGS.find((o) => o.id === id);
export const isOpeningId = (id: string): boolean => OPENINGS.some((o) => o.id === id);

const PLATE: Record<string, [number, number]> = { eu: [0.52, 0.11], us: [0.305, 0.152], jp: [0.33, 0.165] };

/** Width and height (metres) a fixture covers on the body, from its own parameters: what the overlay draws. */
export function fixtureDims(f: FixtureInstance): [number, number] {
  const v = f.values, num = (k: string, d: number) => (typeof v[k] === 'number' ? (v[k] as number) : d);
  const sx = f.scale?.[0] ?? 1, sy = f.scale?.[1] ?? 1;
  if (f.type === 'license_plate') { const [w, h] = PLATE[String(v.size)] ?? PLATE.eu; return [w * sx, h * sy]; }
  if (f.type === 'foglight') { const s = num('size', 0.1); return [s * sx, (v.style === 'rect' ? s * 0.6 : s) * sy]; }
  if (f.type === 'exhaust_tip') { const r = num('radius', 0.04); return v.style === 'oval' ? [r * 2.7 * sx, r * 1.2 * sy] : [r * 2 * sx, r * 2 * sy]; }
  return [num('width', 0.2) * sx, num('height', 0.1) * sy];
}
export { PLATE as PLATE_SIZES };
