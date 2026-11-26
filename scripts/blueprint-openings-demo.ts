// @ts-nocheck -- dev tool; runs under Node. Draws the opening outlines of the Golf Mk1 and Alfa 159 from their reference
// images (pixel coordinates read off the images) and writes <car>-openings designs plus front / rear renders.
//   node --experimental-transform-types --import ./scripts/body-node.mjs scripts/blueprint-openings-demo.ts [outDir]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { normalizeDesign, buildCar } from '../src/core/pipeline';
import { addDrawnLine } from '../src/ui/state/blueprint-ops';
import { syncOpenings } from '../src/body/blueprint-openings';
import { renderPreview } from '../src/export/preview';

const out = process.argv[2] ?? 'artifacts';
mkdirSync(out, { recursive: true });
const circle = (cx, cy, rx, ry = rx, n = 12) => Array.from({ length: n }, (_, i) => [cx + rx * Math.cos((i / n) * 2 * Math.PI), cy + ry * Math.sin((i / n) * 2 * Math.PI)]);

const CARS = {
  golf1: { up: { front: 6, rear: 6, side: 4 }, outlines: {
    opHeadF: ['front', circle(882, 494, 57)],
    opGrille: ['front', [[160, 443], [940, 443], [940, 552], [160, 552]]],
    opBumpF: ['front', [[152, 558], [948, 558], [960, 590], [948, 628], [152, 628], [140, 590]]],
    opTailR: ['rear', [[162, 460], [315, 460], [315, 528], [162, 528]]],
    opPlateR: ['rear', [[405, 478], [710, 478], [710, 560], [405, 560]]],
    opExhaust: ['rear', circle(307, 741, 62, 29)],
    opBumpR: ['rear', [[150, 558], [950, 558], [960, 590], [950, 628], [150, 628], [140, 590]]],
    opSideInd: ['side', [[112, 312], [158, 312], [158, 332], [112, 332]]],
    opBumpFS: ['side', [[32, 368], [120, 366], [200, 368], [205, 400], [190, 420], [60, 420], [38, 408]]],
    opBumpRS: ['side', [[1392, 375], [1490, 372], [1505, 385], [1498, 418], [1395, 420]]],
    opTailS: ['side', [[1378, 298], [1425, 298], [1425, 320], [1378, 320]]]
  } },
  alfa159: { up: { front: 2, rear: 2, side: 1.0695 }, outlines: {
    opHeadF: ['front', [[1000, 713], [1140, 696], [1300, 676], [1445, 660], [1455, 680], [1442, 730], [1420, 775], [1300, 778], [1150, 777], [1000, 775]]],
    opGrille: ['front', [[748, 697], [800, 683], [858, 680], [915, 683], [970, 700], [975, 750], [950, 880], [900, 940], [858, 962], [815, 940], [766, 880], [748, 750]]],
    opIntake: ['front', [[968, 893], [1380, 882], [1405, 900], [1400, 975], [1365, 1000], [1010, 998], [965, 935]]],
    opFogF: ['front', circle(1333, 938, 50)],
    opTailR: ['rear', [[235, 515], [250, 490], [300, 478], [560, 490], [600, 505], [630, 540], [630, 562], [610, 572], [235, 572]]],
    opPlateR: ['rear', [[634, 746], [1050, 746], [1050, 834], [634, 834]]],
    opExhaust: ['rear', circle(437, 988, 32)],
    opSideInd: ['side', [[533, 298], [575, 296], [612, 300], [612, 308], [575, 310], [535, 311]]]
  } }
};

for (const [car, cfg] of Object.entries(CARS)) {
  let d = normalizeDesign(JSON.parse(readFileSync(`artifacts/${car}-blueprint.coachwork.json`, 'utf8')));
  const refs = Object.fromEntries(d.references.map((r) => [r.view, r]));
  const before = d.fixtures.map((f) => f.id);
  const order = Object.keys(cfg.outlines).sort((a, b) => Number(/S$/.test(a)) - Number(/S$/.test(b)));
  for (const role of order) {
    const [view, px] = cfg.outlines[role], r = refs[view], up = cfg.up[view];
    // image pixel -> view plane (h across / y, v up), the editor's coordinates
    const pts = px.map(([x, y]) => ({ h: (x / up - r.width / 2) * r.scale + r.offset[0], v: r.offset[1] - (y / up - r.height / 2) * r.scale }));
    const res = addDrawnLine(d, role, view === 'rear' ? pts : pts, view, true);
    if (res.error) throw new Error(`${car} ${role}: ${res.error}`);
    d = res.design;
  }
  const { design, results } = syncOpenings(d);
  d = design;
  console.log(`== ${car}: fixtures before ${before.join(',')}`);
  for (const r of results) console.log(`${r.role.padEnd(10)} ${r.created ? 'created' : r.adopted ? 'adopted' : 'updated'} ${r.fixtureId.padEnd(18)} ${(r.width * 1000).toFixed(0)}x${(r.height * 1000).toFixed(0)} mm ${r.shape.padEnd(12)} mirror=${r.mirror} miss=${(r.miss * 1000).toFixed(1)}mm nudge=${r.nudge} ${r.warnings.join(' ')}`);
  writeFileSync(`${out}/${car}-openings.coachwork.json`, JSON.stringify(d));
  const built = buildCar(d, { quality: 'preview' });
  for (const [name, view] of [['front', [0.35, -1, 0.12]], ['rear', [-0.35, 1, 0.12]], ['front34', [0.75, -1, 0.3]], ['rear34', [-0.75, 1, 0.3]]]) writeFileSync(`${out}/${car}-openings-${name}.png`, renderPreview(built, 1000, 600, view));
}
