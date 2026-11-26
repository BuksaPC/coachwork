/** Ripple + defect report and renders. Usage:
 *  OUT=dir [BLANKS=proofDir] node --experimental-transform-types --import ./scripts/body-node.mjs scripts/blueprint-ripple-check.ts [nameFilter] */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createDefaultDesign, normalizeDesign, buildCar } from '../src/core/pipeline';
import { buildShape } from '../src/body/build';
import { blueprintRipples, blueprintDefects } from '../src/body/blueprint-defects';
import { fitDesign, startFromTemplate } from '../src/ui/state/blueprint-ops';
import { changeBodyType } from '../src/ui/state/design-ops';
import { blueprintFidelity } from '../src/body/blueprint-fidelity';
import { renderPreview } from '../src/export/preview';
const out = process.env.OUT ?? '/tmp/rp/out'; mkdirSync(out, { recursive: true });
const load = (f: string) => normalizeDesign(JSON.parse(readFileSync(f, 'utf8')));
const cases: Record<string, () => any> = {};
for (const t of ['sedan', 'hatchback', 'coupe', 'wagon', 'suv']) cases['tpl-' + t] = () => changeBodyType(createDefaultDesign(), t);
for (const n of ['golf1', 'alfa159']) {
  cases[n + '-refit'] = () => fitDesign(load(`tests/fixtures/designs/${n}-blueprint.coachwork.json`)).design;
  if (process.env.BLANKS) cases[n + '-blank'] = () => load(`${process.env.BLANKS}/${n}-blank.coachwork.json`);
}
for (const t of ['sedan', 'hatchback', 'coupe', 'wagon', 'suv', 'pickup', 'van']) cases['bp-' + t] = () => startFromTemplate(createDefaultDesign(t), t);
for (const [k, f] of Object.entries(JSON.parse(process.env.FILES ?? '{}') as Record<string, string>)) cases[k] = () => load(f);
const want = process.argv.slice(2), render = !!process.env.RENDER;
for (const [name, mk] of Object.entries(cases)) {
  if (want.length && !want.some((w) => name.includes(w))) continue;
  const d = mk(); const sb = buildShape(d, 2);
  const hits = blueprintRipples(d, sb); hits.sort((a, b) => b.amp - a.amp);
  const bp = d.body.blueprint?.enabled; const dr = bp ? blueprintDefects(d, sb).defects : []; const def = dr.filter((x) => x.kind !== 'ripple').length + '+' + dr.filter((x) => x.kind === 'ripple').length + 'r';
  const fid = bp ? blueprintFidelity(d).map((r) => r.rms) : [];
  console.log(name.padEnd(14), 'defects', def, 'ripples', hits.length, 'max', (hits[0]?.amp * 1000 || 0).toFixed(2), 'fidRms', fid.length ? (fid.reduce((a, b) => a + b, 0) / fid.length).toFixed(2) : '-', hits.slice(0, 3).map((h) => `${h.dir}@${h.position.map((x) => x.toFixed(2))} ${(h.amp * 1000).toFixed(1)}`).join(' | '));
  if (process.env.DETAIL) for (const x of dr) console.log('   ', x.kind, x.area, x.magnitude.toFixed(1), x.cells, x.position.map((v) => v.toFixed(2)).join(','));
  if (process.env.BASE && bp) { const b = { ...d, body: { ...d.body, blueprint: undefined } }; const bh = blueprintRipples(b).sort((x, y) => y.amp - x.amp); console.log('   baseline(no blueprint, same sliders) ripples', bh.length, 'max', (bh[0]?.amp * 1000 || 0).toFixed(2), bh[0]?.position.map((v) => v.toFixed(2)).join(',')); }
  writeFileSync(`${out}/${name}.json`, JSON.stringify(d));
  if (render && !name.startsWith('tpl-') || /^bp-(sedan|hatch|coupe|wagon|suv)/.test(name)) {
    const car = buildCar(d, { quality: 'preview' });
    const W = 1600, H = 900;
    writeFileSync(`${out}/${name}-side.png`, renderPreview(car, W, H, [1, 0, 0.12]));
    writeFileSync(`${out}/${name}-front.png`, renderPreview(car, W, H));
    writeFileSync(`${out}/${name}-rear.png`, renderPreview(car, W, H, [0.8, 1, 0.4]));
    writeFileSync(`${out}/${name}-graze.png`, renderPreview(car, W, H, [0.9, -0.55, 0.1], undefined, [0.9, -0.2, 0.25]));
  }
}
