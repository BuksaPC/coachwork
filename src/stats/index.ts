/** Car evaluation stats: fuel economy, cost and price, quality sliders, 0-100 ratings. Pure functions of a built car. */
import { resolveParams } from '../core/params';
import type { BeamNGVehicle, CarLayout, EngineSpec, PanelInfo, TireSpec } from '../core/contracts';
import type { CarDesign } from '../core/design';
import { chassisParamDefs, drivetrainParamDefs } from '../beamng';
import { interiorParamDefs } from '../parts';
import { analyseCar, type CarLike } from '../analysis';
import type { Analysis } from '../analysis/types';
import { costOf, type CostResult } from './cost';
import { simulateEconomy, type Economy } from './fuel';
import { qv, type Quality } from './quality';
import { eraCostIndex, eraSafetyBonus } from '../core/era';
import { rate, type Rating } from './ratings';

export * from './quality';
export { costOf, formatHours, type CostResult, type SectionCost } from './cost';
export { simulateEconomy, FUELS, type Economy, type CycleResult } from './fuel';
export { rate, overhangAngles, cargoLitres, type Rating, type Component, type RatingId, RATING_IDS } from './ratings';

export interface StatsCar extends CarLike {
  body: CarLike['body'] & { panels?: PanelInfo[] };
  wheels: { front: TireSpec; rear: TireSpec };
  vehicle: BeamNGVehicle;
}

export interface CarStats {
  economy: Economy;
  cost: CostResult;
  ratings: Rating[];
  quality: Quality;
}

/** Share of fuel energy and driveline loss the engine and drivetrain quality sliders change. */
const FUEL_PER_STEP = 0.002;
const LOSS_PER_STEP = 0.01;

export function computeStats(car: StatsCar, a: Analysis = analyseCar(car), emissionsIndex?: number): CarStats {
  const d: CarDesign = car.design;
  const quality = d.quality ?? {};
  const L: CarLayout = car.body.layout ?? car.body.surface!.layout;
  const spec: EngineSpec = car.engine;
  const chassis = resolveParams(chassisParamDefs, d.chassis);
  const drivetrain = resolveParams(drivetrainParamDefs, d.drivetrain);
  const interior = resolveParams(interiorParamDefs, d.interior);
  const panels = car.body.panels ?? [];
  const doors = panels.length ? panels.filter((p) => p.kind === 'door').length : 4;
  const economy = simulateEconomy(a.input, spec, {
    tankL: Number(chassis['fuel.tankLitres']) || 55,
    fuelFactor: 1 - FUEL_PER_STEP * qv(quality, 'engine'),
    lossFactor: 1 - LOSS_PER_STEP * qv(quality, 'drivetrain')
  });
  const cost = costOf({
    design: d, layout: L, spec, chassis, drivetrain, interior, quality,
    tyreRadius: car.wheels.front.radius, peakKw: spec.peakPower.kw, doors, panelCount: Math.max(panels.length, 8)
  });
  const ratings = rate({ a, design: d, layout: L, spec, wheels: car.wheels, chassis, drivetrain, interior, massKg: car.vehicle.massKg, doors, economy, cost, quality, emissionsIndex });
  // Era realism (off unless design.meta.eraRealism): older cars are judged against lower safety expectations and the price is
  // shown in the model year's money. Ratings use the 2026-dollar cost so the economy rating is unchanged.
  const bonus = eraSafetyBonus(d);
  const era = bonus ? ratings.map((r) => (r.id === 'safety' ? { ...r, value: Math.min(100, Math.round(r.value + bonus)) } : r)) : ratings;
  return { economy, cost: scaleCost(cost, eraCostIndex(d)), ratings: era, quality };
}

function scaleCost(c: CostResult, k: number): CostResult {
  if (k === 1) return c;
  const sections = Object.fromEntries(Object.entries(c.sections).map(([n, v]) => [n, { ...v, material: v.material * k, manufacturing: v.manufacturing * k, total: v.total * k }])) as CostResult['sections'];
  return { ...c, sections, partsCost: c.partsCost * k, assembly: c.assembly * k, amortisation: c.amortisation * k, unitCost: c.unitCost * k, price: c.price * k };
}
