import { useState } from 'preact/hooks';
import type { BodyHole } from '../../core/design';
import type { FixtureFace } from '../../parts/face-placement';
import { designStore, service } from '../state/app';
import { withHole } from '../state/design-ops';

export function PocketFacePlacement({ hole }: { hole: BodyHole }) {
  const [face, setFace] = useState<FixtureFace>('front'), [horizontal, setHorizontal] = useState(0), [height, setHeight] = useState(0.6);
  const [missed, setMissed] = useState(false);
  const place = async () => {
    const before = designStore.design;
    const end = face === 'front' || face === 'rear';
    // Side coordinates use vehicle Y; end coordinates use signed vehicle X.
    const p: [number, number, number] = end ? [horizontal, 0, height] : [0, horizontal, height];
    const hit = await service.project(p, face).catch(() => null);
    if (designStore.design !== before) return;
    setMissed(!hit);
    if (hit) designStore.commit(withHole(before, hole.id, { center: { u: hit.u, v: hit.v }, recess: { ...hole.recess!, faceLocal: true } }));
  };
  return <section aria-label="Pocket face placement"><h4 class="sub">Place on a face (metres)</h4><select aria-label="Pocket face" value={face} onChange={(e) => setFace(e.currentTarget.value as FixtureFace)}>{['front', 'rear', 'left', 'right'].map((f) => <option value={f}>{f}</option>)}</select><label class="field"><span>{face === 'front' || face === 'rear' ? 'Across (+ car left)' : 'Along (vehicle Y)'}</span><input class="numeric" type="number" step={0.005} value={horizontal} onChange={(e) => setHorizontal(e.currentTarget.valueAsNumber || 0)} /></label><label class="field"><span>Height above ground</span><input class="numeric" type="number" step={0.005} value={height} onChange={(e) => setHeight(e.currentTarget.valueAsNumber || 0)} /></label><button class="btn" onClick={() => void place()}>Place recess on face</button>{missed && <p class="muted">No surface at that position.</p>}</section>;
}
