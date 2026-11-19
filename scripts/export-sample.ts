// Builds the default design (or a body type given as argv[2]) and writes the mod zip to out/<id>.zip.
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { lintVehicle, settleTest } from '../src/beamng';
import { packageMod, modFiles } from '../src/export';

const t0 = performance.now();
const design = createDefaultDesign(process.argv[2]);
const car = buildCar(design);
const t1 = performance.now();
const files = modFiles(car);
const zip = await packageMod(car);
mkdirSync('out', { recursive: true });
writeFileSync(`out/${design.meta.vehicleId}.zip`, zip);
const lint = lintVehicle(car.vehicle);
const settle = settleTest(car.vehicle, 2);
console.log(JSON.stringify({
  buildMs: Math.round(t1 - t0),
  meshes: car.meshes.length,
  triangles: car.meshes.reduce((s, m) => s + m.indices.length / 3, 0),
  massKg: Math.round(car.vehicle.massKg),
  front: car.vehicle.frontWeightFraction,
  files: Object.keys(files).map((p) => `${p} (${typeof files[p] === 'string' ? (files[p] as string).length : (files[p] as Uint8Array).length} B)`),
  zipBytes: zip.length,
  lintErrors: lint.filter((i) => i.level === 'error'),
  warnings: car.warnings.slice(0, 10),
  settle
}, null, 1));
