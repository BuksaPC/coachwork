import type { PaintLayer } from '../../parts/paint-design';
import { designStore, ui, notify } from '../state/app';
import { paintTool } from '../state/paint';
import type { SceneController } from './scene';

/** Moves a layer without letting any point leave its panel chart, preserving the stroke/decal shape. */
export function relocatePaintPoints(points: PaintLayer['points'], to: PaintLayer['points'][number]): PaintLayer['points'] {
  if (!points.length) return [[Math.max(0, Math.min(1, to[0])), Math.max(0, Math.min(1, to[1]))]];
  const from = points[0];
  const minX = Math.min(...points.map((p) => p[0])), maxX = Math.max(...points.map((p) => p[0]));
  const minY = Math.min(...points.map((p) => p[1])), maxY = Math.max(...points.map((p) => p[1]));
  const dx = Math.max(-minX, Math.min(1 - maxX, to[0] - from[0]));
  const dy = Math.max(-minY, Math.min(1 - maxY, to[1] - from[1]));
  return points.map((p) => [p[0] + dx, p[1] + dy]);
}
/** Capture before orbit/sculpt listeners. Empty space and right-drag remain camera controls. */
export function attachPaintEditor(scene: SceneController): () => void {
  const el = scene.renderer.domElement;
  let active: {
    layer: PaintLayer;
    base: ReturnType<typeof designStore.state.get>['design'];
    pointer: number;
  } | null = null;
  let frame = 0;
  const consume = (e: PointerEvent) => { e.preventDefault(); e.stopImmediatePropagation(); };
  const preview = () => {
    if (!active)
      return;
    const { base, layer } = active;
    const layers = [...(base.artwork?.layers ?? [])], i = layers.findIndex(l => l.id === layer.id);
    if (i < 0)
      layers.push(layer);
    else
      layers[i] = layer;
    scene.previewPaint({ ...base, artwork: { layers } });
  };
  const schedulePreview = () => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; preview(); });
  };
  const down = (e: PointerEvent) => {
    if (ui.get().tab !== 'paint' || e.button !== 0)
      return;
    const hit = scene.pickAny(e.clientX, e.clientY);
    if (!hit?.paintTarget)
      return;
    const s = paintTool.get();
    paintTool.patch({ target: hit.paintTarget });
    if (s.tool === 'select') {
      consume(e);
      return;
    }
    if (!hit.paintPoint) {
      notify('Drawing needs a body panel. Part colour works on rims, calipers and fixtures.');
      return;
    }
    if (s.tool === 'image' && !s.image) {
      notify('Upload a PNG or SVG first.');
      return;
    }
    const existing = s.tool === 'move' ? designStore.design.artwork?.layers.find(l => l.id === s.selectedLayer) : undefined;
    if (s.tool === 'move' && !existing)
      return;
    const layer: PaintLayer = existing ? { ...existing, target: hit.paintTarget, points: relocatePaintPoints(existing.points, hit.paintPoint) } : {
      id: `paint_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, target: hit.paintTarget, kind: s.tool as PaintLayer['kind'],
      color: s.color, size: s.size, hardness: s.hardness, opacity: s.opacity, mirror: s.mirror, rotation: s.rotation, scale: [...s.scale], text: s.text, image: s.image, points: [hit.paintPoint]
    };
    designStore.endCoalesce();
    active = { layer, base: designStore.design, pointer: e.pointerId };
    scene.controls.enabled = false;
    el.setPointerCapture(e.pointerId);
    consume(e);
    preview();
    paintTool.patch({ selectedLayer: layer.id });
  };
  const move = (e: PointerEvent) => {
    if (!active || e.pointerId !== active.pointer)
      return;
    consume(e);
    const hit = scene.pickAny(e.clientX, e.clientY);
    if (!hit?.paintPoint || hit.paintTarget !== active.layer.target)
      return;
    const l = active.layer, pts = l.points, p = hit.paintPoint;
    if (paintTool.get().tool === 'move') {
      active.layer = { ...l, points: relocatePaintPoints(pts, p) };
    }
    else if (l.kind === 'brush' || l.kind === 'eraser') {
      const last = pts[pts.length - 1];
      if (Math.hypot(last[0] - p[0], last[1] - p[1]) < .002)
        return;
      active.layer = { ...l, points: [...pts, p] };
    }
    else if (l.kind === 'line')
      active.layer = { ...l, points: [pts[0], p] };
    else
      return;
    schedulePreview();
  };
  const finish = (e: PointerEvent) => {
    if (!active || e.pointerId !== active.pointer)
      return;
    if (e.type === 'pointerup') {
      move(e);
      const { base, layer } = active, layers = [...(base.artwork?.layers ?? [])], i = layers.findIndex(l => l.id === layer.id);
      if (i < 0)
        layers.push(layer);
      else
        layers[i] = layer;
      const next = { ...base, artwork: { layers } };
      scene.previewPaint(next);
      active = null;
      designStore.commit(next);
    }
    else
      scene.previewPaint(active.base);
    if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    consume(e);
    active = null;
    scene.controls.enabled = true;
    designStore.endCoalesce();
  };
  const cancel = () => {
    if (!active) return;
    scene.previewPaint(designStore.design);
    active = null;
    scene.controls.enabled = true;
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
  };
  const stop = ui.subscribe(() => { if (ui.get().tab !== 'paint') cancel(); });
  const escape = (e: KeyboardEvent) => { if (e.key === 'Escape' && active) { cancel(); e.preventDefault(); e.stopImmediatePropagation(); } };
  window.addEventListener('keydown', escape);
  const stopDesign = designStore.state.subscribe(cancel);
  el.addEventListener('pointerdown', down, true);
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', finish, true);
  el.addEventListener('pointercancel', finish, true);
  return () => {
    cancel();
    stop();
    stopDesign();
    window.removeEventListener('keydown', escape);
    el.removeEventListener('pointerdown', down, true);
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', finish, true);
    el.removeEventListener('pointercancel', finish, true);
  };
}
