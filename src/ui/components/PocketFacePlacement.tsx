import { useState } from 'preact/hooks';
import type { BodyHole } from '../../core/design';
import type { FixtureFace } from '../../parts/face-placement';
import { designStore, service } from '../state/app';
import { withHole } from '../state/design-ops';
import { humanizeIdentifier } from './display-labels';

export function PocketFacePlacement({ hole }: { hole: BodyHole }) {
  const [face, setFace] = useState<FixtureFace>('front'), [horizontal, setHorizontal] = useState(0), [height, setHeight] = useState(0.6);
  const [message, setMessage] = useState('');
  const place = async () => {
    const before = designStore.design;
    const end = face === 'front' || face === 'rear';
    // Side coordinates use vehicle Y; end coordinates use signed vehicle X.
    const p: [number, number, number] = end ? [horizontal, 0, height] : [0, horizontal, height];
    let hit;
    try { hit = await service.project(p, face); }
    catch { if (designStore.design === before) setMessage('Surface query failed. Wait for the build to finish, then try again.'); return; }
    if (designStore.design !== before) return;
    setMessage(hit ? '' : 'No body surface exists at those coordinates. Adjust the position and try again.');
    if (hit) designStore.commit(withHole(before, hole.id, { center: { u: hit.u, v: hit.v }, recess: { ...hole.recess!, faceLocal: true } }));
  };
  return <section aria-label="Pocket face placement"><h4 class="sub">Place on a face</h4><select aria-label="Pocket face" value={face} onChange={(e) => { setFace(e.currentTarget.value as FixtureFace); setMessage(''); }}>{(['front', 'rear', 'left', 'right'] as FixtureFace[]).map((f) => <option value={f}>{humanizeIdentifier(f)} face</option>)}</select><label class="field"><span>{face === 'front' || face === 'rear' ? 'Across (+ car left)' : 'Along (vehicle Y)'}</span><div class="num"><input class="numeric" type="number" step={0.005} value={horizontal} onChange={(e) => { const n=e.currentTarget.valueAsNumber; if(Number.isFinite(n))setHorizontal(n); }} /><span class="unit mono">m</span></div></label><label class="field"><span>Height above ground</span><div class="num"><input class="numeric" type="number" step={0.005} value={height} onChange={(e) => { const n=e.currentTarget.valueAsNumber; if(Number.isFinite(n))setHeight(n); }} /><span class="unit mono">m</span></div></label><button class="btn" onClick={() => void place()}>Place recess on face</button>{message && <p class="muted" role="status">{message}</p>}</section>;
}
