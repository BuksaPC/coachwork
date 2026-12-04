import { HousingPolygon } from '../components/HousingPolygon';
import { useEffect, useRef, useState } from 'preact/hooks';
import { GrilleDesigner } from '../components/GrilleDesigner';
import { fixtureRotation } from '../../parts/fixture-transform';
import { facePlacement, type FacePlacement } from '../../parts/face-placement';
import { FIXTURE_TYPES } from '../../parts';
import { FIXTURE_CATEGORIES, FIXTURE_VARIANTS, fixtureCategoryOf, type FixtureVariant } from '../../parts/catalog';
import type { FixtureInstance } from '../../core/design';
import { ValuesPanel } from '../components/ValuesPanel';
import { buildStore, designStore, notify, service, ui } from '../state/app';
import { variantThumbnail } from '../viewport/thumbnails';
import { duplicateFixture, removeFixture, removeFixturesWhere, withFixture } from '../state/design-ops';
import { useStore } from '../state/store';
import { OpeningsBar } from './OpeningsBar';
import { baseForInstall, withInstalled } from '../state/fixture-install';
import { beginCardDrag, dragStore } from '../state/fixture-drag';
import { blendDefault } from '../../parts/fixture-blend';
import { fixtureName, humanizeIdentifier } from '../components/display-labels';

const DROP_HINT = { none: '', 'off-canvas': 'Drag onto the car', 'off-body': 'Not on body', body: 'Release to install' } as const;

/** Follows the pointer while a catalogue card is dragged; says whether releasing here installs the part. */
function DragChip() {
  const d = useStore(dragStore);
  if (!d.variantId) return null;
  return <div class={`drag-chip ${d.target === 'body' ? 'ok' : ''}`} data-testid="drag-chip" data-target={d.target} style={{ left: `${d.x + 14}px`, top: `${d.y + 14}px` }}>
    <strong>{d.label}</strong> <span>{DROP_HINT[d.target]}</span>
  </div>;
}

function Slider({ label, value, min, max, step, unit, onChange, scale = 1, id }: { label: string; value: number; min: number; max: number; step: number; unit: string; onChange(v: number): void; scale?: number; id: string }) {
  return (
    <div class="param" data-param={id}>
      <div class="param-head"><label class="param-label" for={`f-${id}`}>{label}</label></div>
      <div class="num">
        <input id={`f-${id}`} class="slider" type="range" {...{ min, max, step, value }} onInput={(e) => onChange(+(e.target as HTMLInputElement).value)} onChange={() => designStore.endCoalesce()} />
        <input class="numeric mono" type="number" aria-label={`${label} numeric`} min={min * scale} max={max * scale} step={step * scale} value={+(value * scale).toFixed(4)}
          onInput={(e) => { const n = (e.target as HTMLInputElement).valueAsNumber / scale; if (Number.isFinite(n)) onChange(Math.max(min, Math.min(max, n))); }} onChange={() => designStore.endCoalesce()} />
        <span class="unit mono">{unit}</span>
      </div>
    </div>
  );
}


/** Face-local metres are a view/editor of the legacy u/v anchor, not a second stored position. */
export function FacePlacementControls({ fixture }: { fixture: FixtureInstance }) {
  const car = useStore(buildStore, (s) => s.car);
  const frame = car?.fixtureFrames?.[fixture.id];
  const [local, setLocal] = useState<FacePlacement | null>(null);
  const serial = useRef(0);
  useEffect(() => {
    serial.current++;
    if (frame && car && Math.max(Math.abs(frame.z[0]), Math.abs(frame.z[1])) > 0.5) setLocal(facePlacement(frame.origin, frame.z, car.body.layout));
    else setLocal(null);
  }, [fixture.id, frame]);
  useEffect(() => () => { serial.current++; }, []);
  if (!local || !car) return null;
  const end = local.face === 'front' || local.face === 'rear';
  const { min, max } = car.body.bounds;
  const move = async (next: FacePlacement) => {
    setLocal(next);
    const token = ++serial.current;
    const before = designStore.design;
    const current = before.fixtures.find((f) => f.id === fixture.id);
    const p: [number, number, number] = end ? [next.horizontal, 0, next.height] : [0, next.horizontal + car.body.layout.frontAxleY, next.height];
    let hit;
    try { hit = await service.project(p, next.face); } catch {
      if (token === serial.current) notify('Surface query failed. Try again after the build completes.', 'error');
      return;
    }
    if (token !== serial.current || designStore.design !== before || !current) return;
    if (!hit) {
      if (frame) setLocal(facePlacement(frame.origin, frame.z, car.body.layout));
      return;
    }
    designStore.update((d) => withFixture(d, fixture.id, {
      anchor: { u: hit.u, v: hit.v },
      ...(current.values.shape === 'bodyOpening' ? { values: { ...current.values, fitOpening: false } } : {})
    }), `fx-face:${fixture.id}`);
  };
  return <div data-testid="face-local-placement">
    <p class="muted">{end ? `${humanizeIdentifier(local.face)} face · positive across = car left` : `${humanizeIdentifier(local.face)} side · along = rearward from front axle`}</p>
    <Slider id="face-horizontal" label={end ? 'Across' : 'Along'} value={local.horizontal} min={end ? min[0] : min[1] - car.body.layout.frontAxleY} max={end ? max[0] : max[1] - car.body.layout.frontAxleY} step={0.005} unit="m" onChange={(horizontal) => void move({ ...local, horizontal })} />
    <Slider id="face-height" label="Height above ground" value={local.height} min={min[2]} max={max[2]} step={0.005} unit="m" onChange={(height) => void move({ ...local, height })} />
  </div>;
}

const safeCat = (f: FixtureInstance) => {
  try {
    return fixtureCategoryOf(f);
  } catch {
    return null;
  }
};

function Thumb({ variantId }: { variantId: string }) {
  const paint = useStore(designStore.state, (s) => s.design.paint);
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const id = requestAnimationFrame(() => setUrl(variantThumbnail(variantId, paint)));
    return () => cancelAnimationFrame(id);
  }, [variantId, paint]);
  return <div class="thumb">{url ? <img src={url} alt="" /> : <span class="thumb-empty" aria-hidden="true" />}</div>;
}

export function FixturesTab() {
  const design = useStore(designStore.state, (s) => s.design);
  const sel = useStore(ui, (s) => s.selection);
  const place = useStore(ui, (s) => s.placeMode);
  const transform = useStore(ui, (s) => s.fixtureTransform);
  const catSel = useStore(ui, (s) => s.fixtureCategory);
  const [busy, setBusy] = useState<string | null>(null);
  const selected = sel?.kind === 'fixture' ? design.fixtures.find((f) => f.id === sel.id) : undefined;
  const type = selected ? FIXTURE_TYPES.find((t) => t.id === selected.type) : undefined;

  const cats = FIXTURE_CATEGORIES;
  const catId = cats.some((c) => c.id === catSel) ? (catSel as string) : cats[0]?.id;
  const cat = cats.find((c) => c.id === catId);
  // Head- and tail-light layers are intentionally stackable (main lamp, DRL, marker, etc.).
  const exclusive = !!cat?.exclusive && cat.id !== 'front_lights' && cat.id !== 'rear_lights';
  const variants = FIXTURE_VARIANTS.filter((v) => v.category === catId);
  const installedBy = (id: string) => design.fixtures.filter((f) => safeCat(f) === id);
  const variantOf = (f: FixtureInstance) => FIXTURE_VARIANTS.find((v) => v.type === f.type && Object.entries(v.values).every(([k, x]) => f.values[k] === x));
  const nameOf = (f: FixtureInstance) => variantOf(f)?.label ?? fixtureName(f);

  const install = async (v: FixtureVariant) => {
    setBusy(v.id);
    try {
      const base = baseForInstall(design, v.id);
      const created = await service.install(v.id, base.fixtures);
      if (!created.length) return notify('That fixture could not be placed on this body.', 'error');
      designStore.commit(withInstalled(design, v.id, created));
      ui.patch({ selection: { kind: 'fixture', id: created[0].id }, placeMode: true });
    } catch (e) {
      notify(`Install failed: ${e instanceof Error ? e.message : e}`, 'error');
    } finally {
      setBusy(null);
    }
  };
  const removeCat = (id: string) => designStore.commit(removeFixturesWhere(design, (f) => safeCat(f) === id));
  const patch = (p: Parameters<typeof withFixture>[2], key?: string) => selected && designStore.update((d) => withFixture(d, selected.id, p.anchor && selected.values.shape === 'bodyOpening' ? { ...p, values: { ...selected.values, fitOpening: false } } : p), key ? `${key}:${selected.id}` : undefined);

  const groups: { name: string; items: FixtureInstance[] }[] = [];
  for (const f of design.fixtures) {
    const c = safeCat(f);
    const name = cats.find((x) => x.id === c)?.label ?? 'Other';
    (groups.find((g) => g.name === name) ?? (groups.push({ name, items: [] }), groups[groups.length - 1])).items.push(f);
  }

  return (
    <div class="stack" data-testid="fixtures-tab">
      <DragChip />
      <OpeningsBar />
      <details class="oncar" open data-testid="on-car">
        <summary>On this car ({design.fixtures.length})</summary>
      {design.fixtures.length === 0 && <div class="empty">No fixtures installed. Choose a category and select Install, or drag a catalogue card onto the body.</div>}
        <div data-testid="fixture-list">
          {groups.map((g) => (
            <div key={g.name} class="cat">
              <div class="cat-name">{g.name}</div>
              <ul class="list">
                {g.items.map((f, index) => (
                  <li key={f.id} class={selected?.id === f.id ? 'sel' : ''} onMouseEnter={() => ui.patch({ hoverFixture: f.id })} onMouseLeave={() => ui.patch({ hoverFixture: null })}>
                    <button class="list-main" onClick={() => ui.patch({ selection: { kind: 'fixture', id: f.id } })}>
                      <span class="name">{nameOf(f)}</span>
                      <span class="muted">Instance {index + 1}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </details>
      <h3 class="sub">Install fixtures</h3>
      {cats.length === 0 ? (
        <div class="empty" data-testid="fixtures-empty">No fixtures are available to install yet. The parts catalogue is empty.</div>
      ) : (
        <>
          <div class="cat-list" role="tablist" aria-label="Fixture categories" data-testid="fixture-categories">
            {cats.map((c) => {
              const inst = installedBy(c.id);
              return (
                <button key={c.id} role="tab" aria-selected={c.id === catId} class={`cat-btn ${c.id === catId ? 'on' : ''}`} onClick={() => ui.patch({ fixtureCategory: c.id })} data-cat={c.id}>
                  <span class="cat-title">{c.label}</span>
                  <span class="cat-sub">{c.exclusive && c.id !== 'front_lights' && c.id !== 'rear_lights' ? (inst[0] ? nameOf(inst[0]) : 'None') : inst.length ? `${inst.length} installed` : 'None'}</span>
                </button>
              );
            })}
          </div>
          {cat?.description && <p class="muted">{cat.description}</p>}
          <div class="gallery" data-testid="variant-gallery">
            {exclusive && (
              <div class={`vcard ${installedBy(cat.id).length === 0 ? 'installed' : ''}`}>
                <div class="thumb"><span class="thumb-none">None</span></div>
                <div class="vlabel">None</div>
                <button class="btn small" disabled={installedBy(cat.id).length === 0} onClick={() => removeCat(cat.id)}>Remove</button>
              </div>
            )}
            {variants.length === 0 && <div class="empty">No variants in this category yet.</div>}
            {variants.map((v) => {
              const inst = design.fixtures.filter((f) => safeCat(f) === v.category && variantOf(f)?.id === v.id);
              const isOn = inst.length > 0;
              return (
                <div key={v.id} class={`vcard draggable ${isOn ? 'installed' : ''}`} data-variant={v.id} title="Drag onto the car to install it there"
                  onPointerDown={(e) => { if (!(e.target as HTMLElement).closest('button')) beginCardDrag(v.id, v.label, e as unknown as PointerEvent); }}
                  onDragStart={(e) => e.preventDefault()}>
                  <Thumb variantId={v.id} />
                  <div class="vlabel">{v.label} {isOn && <span class="badge ok">installed</span>}</div>
                  {v.description && <div class="vdesc">{v.description}</div>}
                  {isOn && !exclusive ? (
                    <div class="row-actions">
                      <button class="btn small" disabled={busy !== null} onClick={() => install(v)}>Add another</button>
                      <button class="btn small danger" onClick={() => designStore.commit(removeFixturesWhere(design, (f) => inst.includes(f)))}>Remove</button>
                    </div>
                  ) : isOn ? (
                    <button class="btn small danger" onClick={() => removeCat(v.category)}>Remove</button>
                  ) : (
                    <button class="btn small primary" data-testid={`install-${v.id}`} disabled={busy !== null} onClick={() => install(v)}>
                      {busy === v.id ? 'Installing…' : 'Install'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {selected && (
        <div class="selected-box" data-testid="fixture-editor">
          <div class="row-actions wrap">
            <button class={`btn ${place ? 'primary' : ''}`} aria-pressed={place} onClick={() => ui.patch({ placeMode: !place })}>
              {place ? 'Placing: click the body' : 'Place on body'}
            </button>
            <button class="btn" onClick={() => { const r = duplicateFixture(design, selected.id); designStore.commit(r.design); ui.patch({ selection: { kind: 'fixture', id: r.id } }); }}>Duplicate</button>
            <button class="btn danger" onClick={() => { designStore.commit(removeFixture(design, selected.id)); ui.patch({ selection: null, hoverFixture: null }); }}>Delete</button>
          </div>
          <p class="muted">Drag the part to slide over any body panel; it always stays on the surface. Each drag is one undo step.</p>
          <div class="row-actions" role="toolbar" aria-label="Fixture gizmo">
            {(['translate', 'rotate', 'scale'] as const).map((mode) => <button class={`btn ${transform === mode ? 'primary' : ''}`} aria-pressed={transform === mode} onClick={() => ui.patch({ fixtureTransform: mode })}>{mode === 'translate' ? 'Offset gizmo' : mode === 'rotate' ? 'Rotate gizmo' : 'Scale gizmo'}</button>)}
          </div>
          <label class="check"><input type="checkbox" checked={selected.mirror} disabled={type ? !type.mirrorable : false} onChange={(e) => patch({ mirror: (e.target as HTMLInputElement).checked })} /> Mirror to the other side</label>
          <FacePlacementControls key={selected.id} fixture={selected} />
          <details><summary>Advanced surface coordinates (u/v)</summary>
          <Slider id="u" label="Position along car" value={selected.anchor.u} min={0} max={1} step={0.002} unit="%" scale={100} onChange={(u) => patch({ anchor: { ...selected.anchor, u } }, 'fx-u')} />
          <Slider id="v" label="Position around body" value={selected.anchor.v} min={0} max={1} step={0.002} unit="%" scale={100} onChange={(v) => patch({ anchor: { ...selected.anchor, v } }, 'fx-v')} />
          </details>
          <Slider id="offset" label="Offset from surface" value={selected.offset} min={-0.1} max={0.08} step={0.002} unit="mm" scale={1000} onChange={(offset) => patch({ offset }, 'fx-o')} />
          <Slider id="blend" label="Blend into body" value={selected.blend ?? blendDefault(selected.type, type?.conform ?? 0).blend} min={0} max={1} step={0.01} unit="%" scale={100}
            onChange={(blend) => patch({ blend }, 'fx-blend')} />
          {(['X', 'Y'] as const).map((axis, i) => <Slider key={`offset${axis}`} id={`offset${axis}`} label={`Slide on body ${axis === 'X' ? 'across' : 'along'}`} value={selected.localOffset?.[i] ?? 0} min={-5} max={5} step={0.001} unit="mm" scale={1000}
            onChange={(v) => patch({ localOffset: [0, 1, 2].map((k) => k === i ? v : selected.localOffset?.[k] ?? 0) as [number, number, number] }, `fx-offset${i}`)} />)}
          {(['X', 'Y', 'Z'] as const).map((axis, i) => <Slider key={`rotation${axis}`} id={`rotation${axis}`} label={`Rotation ${axis}`} value={fixtureRotation(selected)[i]} min={-180} max={180} step={1} unit="°"
            onChange={(v) => { const r = fixtureRotation(selected).map((x, k) => k === i ? v : x) as [number, number, number]; patch({ rotation3: r, rotation: r[2] }, `fx-r${i}`); }} />)}
          {(['X', 'Y', 'Z'] as const).map((axis, i) => (
            <Slider key={axis} id={`scale${axis}`} label={`Scale ${axis}`} value={selected.scale[i]} min={0.01} max={10} step={0.01} unit="×"
              onChange={(s) => patch({ scale: selected.scale.map((x, k) => (k === i ? s : x)) as [number, number, number] }, `fx-s${i}`)} />
          ))}
          <HousingPolygon fixture={selected} />
          {type && (['grille', 'side_intake'].includes(type.id) ? <GrilleDesigner fixture={selected} defs={type.paramDefs} /> : <ValuesPanel defs={type.paramDefs} target={{ kind: 'fixture', id: selected.id }} id="fixture-params" />)}
        </div>
      )}
    </div>
  );
}
