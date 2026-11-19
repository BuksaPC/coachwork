// @ts-nocheck -- dev tool
import { BODY_TYPES, buildBody } from '../src/body';
import { createDefaultDesign } from '../src/core/pipeline';
import { FIXTURE_VARIANTS, buildFixtures, installFixture } from '../src/parts';
for (const { id } of BODY_TYPES) {
  const d = createDefaultDesign(id); const s = buildBody(d).surface; const probs = [];
  for (const v of FIXTURE_VARIANTS) {
    const insts = installFixture(v.id, s, []);
    if (!insts.length) { probs.push(v.id + ':none'); continue; }
    for (const inst of insts) {
      let minD = Infinity;
      for (const m of buildFixtures({ ...d, fixtures: [inst] }, s)) for (let i = 0; i < m.positions.length; i += 3) { const q = s.project([m.positions[i], m.positions[i+1], m.positions[i+2]]); minD = Math.min(minD, Math.hypot(m.positions[i]-q.position[0], m.positions[i+1]-q.position[1], m.positions[i+2]-q.position[2])); }
      if (minD > 0.04) probs.push(`${inst.id}:${minD.toFixed(2)}`);
    }
  }
  console.log(id, probs.join(' '));
}
