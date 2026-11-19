// Installs one variant from every fixture category on a few body types, exports each mod to out/kit_<type>.zip and checks it.
import { createDefaultDesign, buildCar } from '../src/core/pipeline';
import { FIXTURE_CATEGORIES, FIXTURE_VARIANTS, installFixture } from '../src/parts';
import { lintVehicle, settleTest, dropTest } from '../src/beamng';
import { packageMod } from '../src/export';
import { buildBody } from '../src/body';
import { writeFileSync } from 'node:fs';
for (const t of ['coupe', 'suv', 'supercar']) {
  const d = createDefaultDesign(t);
  const body = buildBody(d);
  for (const c of FIXTURE_CATEGORIES) {
    const v = FIXTURE_VARIANTS.filter((x) => x.category === c.id)[1] ?? FIXTURE_VARIANTS.find((x) => x.category === c.id);
    if (v) d.fixtures.push(...installFixture(v.id, body.surface, d.fixtures));
  }
  const car = buildCar(d);
  const zip = await packageMod(car);
  writeFileSync(`out/kit_${t}.zip`, zip);
  const lint = lintVehicle(car.vehicle).filter((i) => i.level === 'error');
  const s = settleTest(car.vehicle, 2), dr = dropTest(car.vehicle, 0.5);
  console.log(t, 'fixtures', d.fixtures.length, 'tris', car.meshes.reduce((a, m) => a + m.indices.length / 3, 0), 'zip', (zip.length / 1e6).toFixed(1), 'MB', 'lintErr', lint.length, 'settle', s.stable, 'drop broken', dr.brokenBeams, 'endSpeed', dr.maxSpeed.toFixed(2), 'warn', car.warnings.length);
}
