/**
 * Cost model: parts and manufacturing cost per section, engineering time and a price estimate, all from what is built.
 * Plain formulas; every constant is documented in docs/stats.md. Currency is USD at 2026 levels, an estimate not a quote.
 */
import type { CarLayout, EngineSpec } from '../core/contracts';
import type { CarDesign } from '../core/design';

export const SECTIONS = ['body', 'chassis', 'engine', 'drivetrain', 'suspension', 'interior', 'fixtures'] as const;
export type Section = (typeof SECTIONS)[number];
export const SECTION_LABEL: Record<Section, string> = {
  body: 'Body', chassis: 'Chassis', engine: 'Engine', drivetrain: 'Drivetrain', suspension: 'Suspension', interior: 'Interior', fixtures: 'Fixtures'
};

export interface SectionCost {
  /** Raw materials and bought-in parts, USD. */
  material: number;
  /** Machining, forming, assembly of the section, USD. */
  manufacturing: number;
  /** material + manufacturing. */
  total: number;
  /** Engineering effort, hours. */
  engineeringHours: number;
}

export interface CostResult {
  sections: Record<Section, SectionCost>;
  partsCost: number;
  assembly: number;
  /** Development and tooling cost spread over the planned volume, per car. */
  amortisation: number;
  unitCost: number;
  margin: number;
  price: number;
  engineeringHours: number;
  /** Development time in months for a 500-engineer team. */
  developmentMonths: number;
}

/** Planned production at 120 kW; faster cars sell fewer (units = 100000 / (kW/120)^1.5, never below 1500). */
export const PLANNED_UNITS = 100_000;
export const plannedUnits = (kw: number) => Math.max(1500, PLANNED_UNITS / Math.pow(Math.max(1, kw / 120), 1.5));
/** Global calibration of the bottom-up part costs to 2026 supplier prices. */
const COST_SCALE = 0.85;
const ENGINEER_RATE = 85; // USD per hour, fully loaded
const TEAM_HOURS_PER_MONTH = 500 * 150;

export interface CostInput {
  design: CarDesign;
  layout: CarLayout;
  spec: EngineSpec;
  /** Active drivetrain/chassis values with defaults resolved. */
  chassis: Record<string, unknown>;
  drivetrain: Record<string, unknown>;
  interior: Record<string, unknown>;
  tyreRadius: number;
  peakKw: number;
  doors: number;
  panelCount: number;
}

const n = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const s = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
const pick = (t: Record<string, number>, k: string, d: number) => t[k] ?? d;
const box = (b: { min: number[]; max: number[] }) => Math.max(0, (b.max[0] - b.min[0]) * (b.max[1] - b.min[1]) * (b.max[2] - b.min[2]));

/** kg per m2 of skin, USD per kg, forming labour per m2, engineering factor. */
export const BODY_MATERIAL: Record<string, { kgm2: number; usdKg: number; labour: number; eng: number; frame: number }> = {
  mild_steel: { kgm2: 6.3, usdKg: 1.1, labour: 55, eng: 1, frame: 0.8 },
  hss: { kgm2: 5.2, usdKg: 1.7, labour: 60, eng: 1.05, frame: 1 },
  aluminium: { kgm2: 3.1, usdKg: 5.5, labour: 90, eng: 1.25, frame: 2.2 },
  carbon: { kgm2: 2.5, usdKg: 45, labour: 380, eng: 1.8, frame: 7 }
};
const STRUCTURE_BASE: Record<string, number> = { monocoque: 900, ladder: 700, spaceframe: 2800, tub: 6500 };
const STRUCTURE_ENG: Record<string, number> = { monocoque: 1, ladder: 0.6, spaceframe: 1.2, tub: 1.7 };
const SUSP_COST: Record<string, number> = { macpherson: 240, double_wishbone: 520, multilink: 640, torsion_beam: 170, solid_axle_coil: 220, solid_axle_leaf: 190, pushrod: 1400 };
const SUSP_ENG: Record<string, number> = { macpherson: 1, double_wishbone: 1.3, multilink: 1.5, torsion_beam: 0.6, solid_axle_coil: 0.7, solid_axle_leaf: 0.6, pushrod: 2.5 };
const SPRING_COST: Record<string, number> = { auto: 0, coil: 0, leaf: 0, torsion_bar: 60, air: 900, hydropneumatic: 1800 };
const DAMPER_COST: Record<string, number> = { twin_tube: 0, monotube: 60, coilover: 180 };
const BOX_COST: Record<string, number> = { manual: 520, sequential: 1500, dct: 2300, automatic: 1500, cvt: 1100 };
const BOX_ENG: Record<string, number> = { manual: 60e3, sequential: 90e3, dct: 190e3, automatic: 140e3, cvt: 120e3 };
const DIFF_COST: Record<string, number> = { open: 120, lsd: 380, torsen: 650, viscous: 300, locked: 220, ediff: 250, tvec: 1400 };
const COMPOUND: Record<string, number> = { eco: 0.9, standard: 1, sport: 1.4, semislick: 2, slick: 3 };
const SEAT_FRONT: Record<string, number> = { bucket: 220, comfort: 260, bench: 180, racing: 400, none: 0 };
const SEAT_REAR: Record<string, number> = { bench: 180, comfort: 300, bucket: 350, racing: 450, none: 0 };
const FIXTURE_COST: Record<string, number> = {
  bumper: 140, spoiler: 120, splitter: 90, canard: 40, diffuser: 130, side_skirt: 90, headlight: 70, taillight: 45, indicator: 8, foglight: 25,
  reverselight: 10, brakelight3: 15, mirror: 55, door_handle: 15, wiper: 40, exhaust_tip: 35, license_plate: 3, badge: 4, hood_scoop: 80, naca_duct: 20,
  fender_vent: 25, louvres: 35, snorkel: 140, spare_wheel: 160, tow_hitch: 90, rear_ladder: 110, roof_box: 280, roof_rails: 70, roof_rack: 160, antenna: 12,
  fuel_filler: 12, wind_deflector: 50, hood_pin: 15, driving_pod: 90, ditch_light: 80, light_bar: 220, bull_bar: 340, nudge_bar: 260, bumper_guard: 120,
  running_board: 180, fender_flare: 90, mud_flap: 18, window_louvres: 85, tow_hook: 25
};

export function costOf(i: CostInput): CostResult {
  const { layout: L, spec: e, design: d } = i;
  const mat = BODY_MATERIAL[s(i.chassis['structure.material'], 'hss')] ?? BODY_MATERIAL.hss;
  const structure = s(i.chassis['structure.type'], 'monocoque');
  const area = 0.55 * 2 * (L.length * L.width + L.length * L.height + L.width * L.height);
  const raw: Record<Section, { m: number; f: number; h: number }> = {} as never;

  // body: skin, glass, paint, closures
  {
    const skin = area * mat.kgm2 * mat.usdKg * 1.4;
    const glass = 0.22 * area * 80;
    const paint = area * 28;
    const closures = i.doors * 180 + 180;
    const forming = area * mat.labour * (1 + 0.015 * i.panelCount);
    raw.body = { m: skin + glass + paint + closures, f: forming, h: 180e3 * (1 + i.panelCount / 20) * mat.eng };
  }
  // chassis: structure, brakes, steering, wheels and tyres, aids, tank
  {
    const struct = (STRUCTURE_BASE[structure] ?? 900) * (structure === 'tub' ? mat.frame / 2.2 : mat.frame) * ((L.length * L.width) / 8);
    const brakes = 450 * Math.pow(n(i.chassis['brakes.torque'], 5200) / 5200, 0.8) * Math.pow(n(i.chassis['brakes.discScale'], 1), 1.2) + (i.chassis['brakes.abs'] === false ? 0 : 150);
    const steering = 260 + (i.chassis['steering.power'] === false ? 0 : 180);
    const comp = COMPOUND[s(d.wheels['tire.compound'], 'standard')] ?? 1;
    const wheel = (r: number, w: number) => (60 + Math.max(0, 1000 * (r - 0.25))) * (0.6 + 0.4 * comp) * (0.7 + 0.3 * (w / 0.205));
    const wheels = 2 * wheel(L.wheelRadiusFront, L.wheelWidthFront) + 2 * wheel(L.wheelRadiusRear, L.wheelWidthRear);
    const aids = (i.chassis['esc.enabled'] === false ? 0 : 220) + (i.chassis['tcs.enabled'] === false ? 0 : 60);
    const tank = e.electric ? 0 : 40 + 1.5 * n(i.chassis['fuel.tankLitres'], 55);
    raw.chassis = { m: struct * 0.7 + brakes * 0.7 + steering * 0.6 + wheels + aids * 0.8 + tank, f: struct * 0.3 + brakes * 0.3 + steering * 0.4 + aids * 0.2 + 350, h: 90e3 * (STRUCTURE_ENG[structure] ?? 1) * mat.eng };
  }
  // engine (or motors and battery)
  {
    let m: number, f: number, h: number;
    if (e.electric) {
      const el = e.electric;
      const battery = el.batteryKWh * (el.chemistry === 'lfp' ? 90 : 115) * 1.25;
      m = el.motorCount * (el.motorKw * 16 + 300) + el.motorCount * el.motorKw * 7 + battery + 400;
      f = 0.18 * m + 250;
      h = 240e3 + 1.2e3 * el.batteryKWh + 40e3 * (el.motorCount - 1);
    } else {
      const idx = e.nvh?.hardwareCostIndex ? Math.min(1.3, Math.max(0.9, e.nvh.hardwareCostIndex / (e.cylinders * 10))) : 1;
      const diesel = e.fuel === 'diesel';
      const turbos = e.turbo ? e.turbo.count : 0;
      let base = (700 + 135 * e.cylinders + 360 * e.displacementL) * idx + 6 * Math.max(0, i.peakKw - 80);
      base += turbos * 520 + (e.turbo ? 150 : 0) + (e.supercharger ? 750 : 0) + (diesel ? 0.3 * base + 900 : 350);
      if (e.hybrid) base += e.hybrid.motorKw * 18 + e.hybrid.batteryKWh * 180 + 400;
      m = base * 0.65;
      f = base * 0.35;
      h = 220e3 + 25e3 * e.cylinders + 60e3 * turbos + (e.supercharger ? 40e3 : 0) + (diesel ? 50e3 : 0) + (e.hybrid ? 90e3 : 0);
    }
    raw.engine = { m, f, h };
  }
  // drivetrain
  {
    const dt = i.drivetrain;
    const type = s(dt['gearbox.type'], 'manual');
    const drive = s(dt['drive'], 'RWD');
    const gears = n(dt['gearbox.gears'], 6);
    const torque = Math.min(1.8, Math.max(0.8, 0.8 + e.peakTorque.nm / 1500));
    let box_ = e.electric ? 150 : (BOX_COST[type] ?? 520) + (type === 'cvt' ? 0 : 55 * Math.max(0, gears - 4));
    if (!e.electric && (type === 'manual' || type === 'sequential') && s(dt['clutch.type']) === 'twin') box_ += 400;
    box_ *= torque;
    const diff = (k: string) => DIFF_COST[s(dt[`diff.${k}.type`], 'open')] ?? 120;
    let diffs = drive === 'FWD' ? diff('front') : drive === 'RWD' ? diff('rear') : diff('front') + diff('rear') + diff('centre');
    diffs += drive === 'AWD' ? 700 : drive === 'RWD' ? 150 : 100;
    diffs += dt['transfer.lowRange'] === true ? 750 : 0;
    const total = box_ + diffs * torque + 120;
    raw.drivetrain = { m: total * 0.7, f: total * 0.3, h: (e.electric ? 30e3 : pick(BOX_ENG, type, 60e3)) + (drive === 'AWD' ? 40e3 : 0) + (dt['transfer.lowRange'] === true ? 25e3 : 0) + 20e3 };
  }
  // suspension
  {
    let m = 0, h = 0;
    for (const a of ['front', 'rear']) {
      const t = s(i.chassis[`${a}.suspension`], 'macpherson');
      m += (SUSP_COST[t] ?? 300) + (SPRING_COST[s(i.chassis[`${a}.springType`], 'auto')] ?? 0) + (DAMPER_COST[s(i.chassis[`${a}.damperType`], 'twin_tube')] ?? 0) + (i.chassis[`${a}.antiRollBarOn`] === false ? 0 : 35);
      h += 45e3 * (SUSP_ENG[t] ?? 1) * (SPRING_COST[s(i.chassis[`${a}.springType`], 'auto')] > 500 ? 1.8 : 1);
    }
    if (i.chassis['dampers.adaptive'] === true) { m += 700; h += 40e3; }
    raw.suspension = { m: m * 0.75, f: m * 0.25, h };
  }
  // interior
  {
    const ix = i.interior;
    const cab = box(i.layout.cabin as never);
    const seats = 2 * pick(SEAT_FRONT, s(ix['seats.front'], 'comfort'), 220) + (pick(SEAT_REAR, s(ix['seats.rear'], 'bench'), 180) * (s(ix['seats.rear']) === 'none' ? 0 : 1.5));
    const dash = 500 + 150 * cab + (ix['dash.gauges'] === 'digital' ? 280 : ix['dash.gauges'] === 'none' ? 0 : 90) + (ix['dash.screen'] === false ? 0 : 360) + (ix['console.show'] === false ? 0 : 90);
    const controls = ({ manual: 40, sequential: 120, auto: 70, none: 0 } as Record<string, number>)[s(ix['shifter'], 'manual')] + ({ round: 60, flat: 80, racing: 160, yoke: 260 } as Record<string, number>)[s(ix['steering.style'], 'round')];
    const cage = ix['cage'] === 'full' ? 1800 : ix['cage'] === 'half' ? 650 : 0;
    const total = seats + dash + (controls || 0) + cage + (ix['floor.carpet'] === false ? 0 : 70) + 380; // 380: belts, airbags, pedals
    raw.interior = { m: total * 0.75, f: total * 0.25, h: 110e3 + (ix['dash.screen'] === false ? 0 : 25e3) + (ix['dash.gauges'] === 'digital' ? 20e3 : 0) + (cage ? 15e3 : 0) };
  }
  // fixtures: lights, mirrors, aero parts, accessories
  {
    let m = 0;
    for (const f of d.fixtures) m += (FIXTURE_COST[f.type] ?? 40) * (f.mirror ? 2 : 1);
    raw.fixtures = { m: (m + 150) * 0.8, f: (m + 150) * 0.2, h: 3e3 * d.fixtures.length + 10e3 };
  }

  const sections = {} as Record<Section, SectionCost>;
  let parts = 0, hours = 0;
  for (const k of SECTIONS) {
    const mm = raw[k].m * COST_SCALE, ff = raw[k].f * COST_SCALE;
    sections[k] = { material: mm, manufacturing: ff, total: mm + ff, engineeringHours: raw[k].h };
    parts += mm + ff;
    hours += sections[k].engineeringHours;
  }
  const assemblyHours = 8 + (parts / 1000) * 1.1;
  const assembly = assemblyHours * 38 * 1.8;
  const tooling = 1.6e6 * (6 + i.panelCount) * (mat.eng > 1.5 ? 0.6 : mat.eng > 1.2 ? 1.3 : 1);
  const amortisation = (hours * ENGINEER_RATE + tooling) / plannedUnits(i.peakKw);
  const unitCost = parts * 1.03 + assembly + amortisation; // 3 % freight and warranty reserve
  const carbon = s(i.chassis['structure.material']) === 'carbon' ? 0.15 : 0;
  const margin = 1.3 + 0.004 * Math.max(0, i.peakKw - 100) + carbon;
  return { sections, partsCost: parts, assembly, amortisation, unitCost, margin, price: unitCost * margin * 1.1, engineeringHours: hours, developmentMonths: hours / TEAM_HOURS_PER_MONTH };
}

/** Engineering effort for display: 850 hours, 12.4k hours, 1.1 M hours. */
export function formatHours(h: number): string {
  if (!Number.isFinite(h)) return '0 hours';
  if (h >= 1e6) return `${(h / 1e6).toFixed(1)} M hours`;
  if (h >= 1e4) return `${Math.round(h / 1e3)}k hours`;
  if (h >= 1e3) return `${(h / 1e3).toFixed(1)}k hours`;
  return `${Math.round(h)} hours`;
}
