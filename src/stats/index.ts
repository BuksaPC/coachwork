/** Car evaluation stats: fuel economy, 0-100 ratings. Pure functions of a built car. */
import { resolveParams } from '../core/params';
import type { BeamNGVehicle, CarLayout, EngineSpec, PanelInfo, TireSpec } from '../core/contracts';
import type { CarDesign } from '../core/design';
import { chassisParamDefs, drivetrainParamDefs } from '../beamng';
import { interiorParamDefs } from '../parts';
import { analyseCar, type CarLike } from '../analysis';
import type { Analysis } from '../analysis/types';
import { simulateEconomy, type Economy } from './fuel';
import { eraSafetyBonus } from '../core/era';
import { rate, type Rating } from './ratings';

export { simulateEconomy, FUELS, type Economy, type CycleResult } from './fuel';
export { rate, overhangAngles, cargoLitres, type Rating, type Component, type RatingId, RATING_IDS } from './ratings';

export interface StatsCar extends CarLike {
  body: CarLike['body'] & { panels?: PanelInfo[] };
  wheels: { front: TireSpec; rear: TireSpec };
  vehicle: BeamNGVehicle;
}

export interface CarStats {
  economy: Economy;
  ratings: Rating[];
}

export function computeStats(car: StatsCar, a: Analysis = analyseCar(car), emissionsIndex?: number): CarStats {
  const d: CarDesign = car.design;
  const L: CarLayout = car.body.layout ?? car.body.surface!.layout;
  const spec: EngineSpec = car.engine;
  const chassis = resolveParams(chassisParamDefs, d.chassis);
  const drivetrain = resolveParams(drivetrainParamDefs, d.drivetrain);
  const interior = resolveParams(interiorParamDefs, d.interior);
  const panels = car.body.panels ?? [];
  const doors = panels.length ? panels.filter((p) => p.kind === 'door').length : 4;
  const economy = simulateEconomy(a.input, spec, {
    tankL: Number(chassis['fuel.tankLitres']) || 55
  });
  const ratings = rate({ a, design: d, layout: L, spec, wheels: car.wheels, chassis, drivetrain, interior, massKg: car.vehicle.massKg, doors, economy, emissionsIndex });
  // Era realism (off unless design.meta.eraRealism): older cars are judged against lower safety expectations.
  const bonus = eraSafetyBonus(d);
  const era = bonus ? ratings.map((r) => (r.id === 'safety' ? { ...r, value: Math.min(100, Math.round(r.value + bonus)) } : r)) : ratings;
  return { economy, ratings: era };
}
