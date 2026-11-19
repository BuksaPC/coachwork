// Prints whether a few engines fit every body type at every placement (front/mid/rear) and orientation.
import { createDefaultDesign, buildCar } from '../src/core/pipeline';
import { BODY_TYPES } from '../src/body';
import { ENGINE_PRESETS } from '../src/engine';
const engines = ENGINE_PRESETS.filter((p) => /I4|V8 Cross|V12|W16/.test(p.label)).slice(0, 4);
for (const t of BODY_TYPES) for (const place of ['front', 'mid', 'rear']) for (const orient of ['longitudinal', 'transverse']) {
  const row: string[] = [];
  for (const e of engines) {
    const d = createDefaultDesign(t.id);
    d.body.values['layout.enginePlacement'] = place; d.drivetrain['engine.orientation'] = orient;
    d.engines = [{ id: 'e', name: e.label, values: { ...d.engines[0].values, ...e.values } }]; d.activeEngine = 'e';
    const c = buildCar(d, { quality: 'preview' });
    const w = c.warnings.find((x) => /doesn't fit/.test(x));
    row.push(w ? w.replace(/Engine "(.*?)" doesn't fit: /, '').replace(/\s*\(.*?\)/g, '') : 'ok');
  }
  console.log(t.id.padEnd(12), place.padEnd(5), orient.slice(0, 5), engines.map((e, i) => `${e.label.split(' ').slice(0, 3).join(' ')}: ${row[i]}`).join(' | '));
}
