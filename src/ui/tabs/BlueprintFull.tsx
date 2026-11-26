import { useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';

export type FullLayout = 'grid' | 'row';

/**
 * Full-screen shell of the blueprint editor: a toolbar, the four views in a 2x2 grid whose dividers can be dragged (or four
 * across), and a footer for messages and pickers. The views themselves are rendered by BlueprintTab (shared state).
 */
export function FullShell({ toolbar, panes, footer, layout }: { toolbar: ComponentChildren; panes: ComponentChildren[]; footer?: ComponentChildren; layout: FullLayout }) {
  const [cx, setCx] = useState(0.5), [cy, setCy] = useState(0.5);
  const grid = useRef<HTMLDivElement>(null);
  const drag = (axis: 'x' | 'y') => (e: PointerEvent) => {
    const el = grid.current;
    if (!el) return;
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const r = el.getBoundingClientRect();
    const move = (m: PointerEvent) => {
      if (axis === 'x') setCx(Math.min(0.85, Math.max(0.15, (m.clientX - r.left) / r.width)));
      else setCy(Math.min(0.85, Math.max(0.15, (m.clientY - r.top) / r.height)));
    };
    const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };
  const style = layout === 'grid' ? { gridTemplateColumns: `minmax(0,${cx}fr) minmax(0,${1 - cx}fr)`, gridTemplateRows: `minmax(0,${cy}fr) minmax(0,${1 - cy}fr)` } : { gridTemplateColumns: 'repeat(4,minmax(0,1fr))', gridTemplateRows: 'minmax(0,1fr)' };
  return (
    <div class="bp-full" role="dialog" aria-modal="true" aria-label="Full-screen blueprint editor" data-testid="blueprint-full">
      <div class="bp-full-bar">{toolbar}</div>
      <div class="bp-full-grid" ref={grid} style={style} data-layout={layout}>
        {panes.map((p, i) => <div class="bp-full-pane" key={i}>{p}</div>)}
        {layout === 'grid' && <>
          <div class="bp-split bp-split-v" style={{ left: `calc(${cx * 100}% - 4px)` }} onPointerDown={drag('x')} role="separator" aria-orientation="vertical" aria-label="Resize columns" />
          <div class="bp-split bp-split-h" style={{ top: `calc(${cy * 100}% - 4px)` }} onPointerDown={drag('y')} role="separator" aria-orientation="horizontal" aria-label="Resize rows" />
        </>}
      </div>
      {footer && <div class="bp-full-foot">{footer}</div>}
    </div>
  );
}
