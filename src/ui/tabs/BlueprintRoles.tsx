/**
 * Role-related parts of the Blueprint tab: colour swatch, legend, role picker for a just-drawn line, role dropdown for a
 * selected line and the "Missing lines" checklist. All colours and names come from src/body/blueprint-roles.ts.
 */
import { useState } from 'preact/hooks';
import { CATEGORIES, DASH, HALO, importantRoles, roleColor, roleInfo, roleStyle, rolesInCategory, viewName } from '../../body/blueprint-roles';
import type { BodyBlueprint, ReferenceView } from '../../core/design';
import { allCurves, drawnRoles } from '../state/blueprint-ops';
import { helpFor } from '../help-text';

/** Full description of a role: what it is, where to draw it, what it controls and tips. */
export function RoleDescription({ id, testid }: { id: string; testid?: string }) {
  const r = roleInfo(id);
  if (!r) return null;
  const d = r.doc;
  return (
    <div class="role-desc" data-testid={testid ?? `role-desc-${id}`}>
      <p><strong>What it is.</strong> {d.what}</p>
      <p><strong>Where to draw it ({viewName(r.views[0])} view).</strong> {d.where}</p>
      <p><strong>What it controls.</strong> {d.controls}</p>
      <div><strong>Tips.</strong><ul>{d.tips.map((t) => <li key={t}>{t}</li>)}</ul></div>
    </div>
  );
}

const COLLAPSE_KEY = 'coachwork.blueprint.roleDescCollapsed';
const readCollapsed = (): boolean => { try { return localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { return false; } };
const writeCollapsed = (v: boolean) => { try { localStorage.setItem(COLLAPSE_KEY, v ? '1' : '0'); } catch { /* storage unavailable */ } };

/** Collapsible description panel of the selected line (collapsed state remembered in localStorage). */
export function SelectedDescription({ id }: { id: string }) {
  const [open, setOpen] = useState(() => !readCollapsed());
  const r = roleInfo(id);
  if (!r) return null;
  return (
    <details class="role-desc-panel" data-testid="selected-role-desc" open={open} onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; setOpen(o); writeCollapsed(!o); }}>
      <summary>About this line: {r.label}</summary>
      <p class="muted">{r.doc.summary}</p>
      <RoleDescription id={id} />
    </details>
  );
}

/** Small (i) toggle button that opens a role's full description. */
function InfoToggle({ id, open, onToggle }: { id: string; open: boolean; onToggle(): void }) {
  const r = roleInfo(id)!;
  return <button type="button" class="bp-info-btn" data-testid={`info-${id}`} aria-expanded={open} aria-label={`Full description of ${r.short}`} title="Show the full description" onClick={onToggle}>{open ? '\u25BE' : 'i'}</button>;
}

export function Hint({ id }: { id: string }) {
  const t = helpFor({ id } as never);
  return t ? <span class="muted" title={`${t.what}${t.typical ? ` Typical: ${t.typical}` : ''}${t.effect ? ` ${t.effect}` : ''}`}> (i)</span> : null;
}

/** A short sample of a role's line: colour, style and dark casing, as the editor draws it. */
export function Swatch({ id }: { id: string }) {
  return (
    <svg class="bp-swatch" width="28" height="10" viewBox="0 0 28 10" aria-hidden="true" data-role={id}>
      <line x1="3" x2="25" y1="5" y2="5" stroke={HALO} stroke-opacity="0.6" stroke-width="5" stroke-linecap="round" />
      <line x1="3" x2="25" y1="5" y2="5" stroke={roleColor(id)} stroke-width="2.6" stroke-linecap="round" stroke-dasharray={DASH[roleStyle(id)]} />
    </svg>
  );
}

interface LegendProps { bp: BodyBlueprint | undefined; view: ReferenceView; selId: string | null; onPick(roleId: string): void }

/** Collapsible legend: roles grouped by category; bold = drawn in this view, dimmed = belongs to another view. */
export function Legend({ bp, view, selId, onPick }: LegendProps) {
  const [open, setOpen] = useState(true);
  const [info, setInfo] = useState<string | null>(null);
  const drawn = drawnRoles(bp);
  return (
    <details class="bp-legend" data-testid="blueprint-legend" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Legend: line colours<Hint id="blueprint.legend" /></summary>
      {CATEGORIES.map((cat) => (
        <div class="bp-legend-cat" key={cat.id}>
          <span class="bp-legend-title" title={cat.family}>{cat.label}</span>
          <div class="bp-legend-items">
            {rolesInCategory(cat.id).map((r) => {
              const here = r.views.includes(view), isDrawn = drawn.has(r.id);
              return (
                <span class="bp-legend-entry" key={r.id}>
                  <button type="button" data-testid={`legend-${r.id}`} class={`bp-legend-item ${here && isDrawn ? 'present' : ''} ${here ? '' : 'other'} ${selId === r.id ? 'sel' : ''}`}
                    title={`${r.label} (${r.views.map(viewName).join(' / ')} view, ${r.closed ? 'closed outline' : r.half ? 'half curve, mirrored' : 'open line'}, ${r.style}). ${r.doc.what} ${r.doc.where} ${isDrawn ? 'Click to select it.' : 'Not drawn yet: click to draw it.'}`}
                    onClick={() => onPick(r.id)}>
                    <Swatch id={r.id} />{r.short}
                  </button>
                  <InfoToggle id={r.id} open={info === r.id} onToggle={() => setInfo(info === r.id ? null : r.id)} />
                </span>
              );
            })}
          </div>
          {rolesInCategory(cat.id).some((r) => r.id === info) && info && <div class="role-desc-inline" data-testid="legend-desc"><strong>{roleInfo(info)!.label}</strong><RoleDescription id={info} /></div>}
        </div>
      ))}
      <p class="muted">Bold = drawn in the {view} view; dimmed = belongs to another view. Click a drawn entry to select it, an undrawn one to draw it.</p>
    </details>
  );
}

/** Grouped, colour-coded menu of the roles valid for a view. */
function RoleOptions({ view, used }: { view: ReferenceView; used: Set<string> }) {
  return <>{CATEGORIES.map((cat) => {
    const rs = rolesInCategory(cat.id, view);
    return rs.length ? <optgroup key={cat.id} label={cat.label}>{rs.map((r) => <option key={r.id} value={r.id} style={{ color: r.color }}>{`● ${r.short}${used.has(r.id) ? ' (drawn)' : ''} \u2013 ${r.doc.summary}`}</option>)}</optgroup> : null;
  })}</>;
}

interface PickerProps { view: ReferenceView; bp: BodyBlueprint | undefined; points: number; error: string; onPick(roleId: string, replace: boolean): void; onCancel(): void }

/** "What is this line?" menu shown after a line is drawn. Roles already drawn ask before replacing. */
const DETAIL_CATS = new Set<string>(['seams', 'openings']);
export function RolePicker({ view, bp, points, error, onPick, onCancel }: PickerProps) {
  const used = drawnRoles(bp);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [look, setLook] = useState<string | null>(null);
  return (
    <div class="stack selected-box" data-testid="role-picker" role="group" aria-label="What is this line?">
      <div class="row-actions wrap">
        <strong>What is this line?</strong><span class="muted">{points} points, {viewName(view)} view</span><Hint id="blueprint.rolePicker" />
        <button class="btn small" onClick={onCancel}>Discard line</button>
      </div>
      {error && <p class="warn-text" role="status" data-testid="role-picker-error">{error}</p>}
      {confirm && <div class="row-actions wrap" data-testid="role-replace">
        <span>Replace the existing {roleInfo(confirm)?.short}?</span>
        <button class="btn small primary" data-testid="role-replace-yes" onClick={() => { onPick(confirm, true); setConfirm(null); }}>Replace</button>
        <button class="btn small" onClick={() => setConfirm(null)}>Back</button>
      </div>}
      {CATEGORIES.filter((cat) => !DETAIL_CATS.has(cat.id)).map((cat) => {
        const rs = rolesInCategory(cat.id, view);
        return rs.length ? (
          <div class="bp-legend-cat" key={cat.id}>
            <span class="bp-legend-title">{cat.label}</span>
            <div class="bp-pick-list">
              {rs.map((r) => (
                <button key={r.id} type="button" class={`bp-legend-item pick ${look === r.id ? 'sel' : ''}`} data-testid={`role-pick-${r.id}`} title={`${r.label}. ${r.doc.summary}${used.has(r.id) ? ' (already drawn: asks before replacing)' : ''}`}
                  onMouseEnter={() => setLook(r.id)} onFocus={() => setLook(r.id)}
                  onClick={() => (used.has(r.id) ? setConfirm(r.id) : onPick(r.id, false))}>
                  <Swatch id={r.id} /><span class="bp-pick-name">{r.short}{used.has(r.id) && <span class="muted"> (drawn)</span>}</span><span class="muted bp-pick-sum">{r.doc.summary}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null;
      })}
      {CATEGORIES.some((cat) => DETAIL_CATS.has(cat.id) && rolesInCategory(cat.id, view).length > 0) && <details class="bp-more" data-testid="role-picker-details" open={!!look && DETAIL_CATS.has(roleInfo(look)?.category as string)}>
        <summary>Details (optional: add after the body is clean)</summary>
      {CATEGORIES.filter((cat) => DETAIL_CATS.has(cat.id)).map((cat) => {
        const rs = rolesInCategory(cat.id, view);
        return rs.length ? (
          <div class="bp-legend-cat" key={cat.id}>
            <span class="bp-legend-title">{cat.label}</span>
            <div class="bp-pick-list">
              {rs.map((r) => (
                <button key={r.id} type="button" class={`bp-legend-item pick ${look === r.id ? 'sel' : ''}`} data-testid={`role-pick-${r.id}`} title={`${r.label}. ${r.doc.summary}${used.has(r.id) ? ' (already drawn: asks before replacing)' : ''}`}
                  onMouseEnter={() => setLook(r.id)} onFocus={() => setLook(r.id)}
                  onClick={() => (used.has(r.id) ? setConfirm(r.id) : onPick(r.id, false))}>
                  <Swatch id={r.id} /><span class="bp-pick-name">{r.short}{used.has(r.id) && <span class="muted"> (drawn)</span>}</span><span class="muted bp-pick-sum">{r.doc.summary}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null;
      })}
      </details>}
      {look && roleInfo(look)?.views.includes(view) && <div class="role-desc-inline" data-testid="picker-desc"><strong>{roleInfo(look)!.label}</strong><RoleDescription id={look} testid="picker-role-desc" /></div>}
    </div>
  );
}

interface RoleBoxProps { bp: BodyBlueprint; selId: string; error: string; onReassign(roleId: string, replace: boolean): void; onDelete(): void }

/** Role dropdown for the selected line (what the line is), with delete. */
export function RoleBox({ bp, selId, error, onReassign, onDelete }: RoleBoxProps) {
  const c = allCurves(bp).find((x) => x.id === selId);
  const [ask, setAsk] = useState<string | null>(null);
  if (!c) return null;
  const used = drawnRoles(bp);
  return (
    <div class="stack selected-box" data-testid="blueprint-role-box">
      <div class="row-actions wrap">
        <Swatch id={c.id} />
        <label class="field"><span>Role<Hint id="blueprint.role" /></span>
          <select data-testid="blueprint-role-select" value={c.id} onChange={(e) => { const to = e.currentTarget.value; if (to !== c.id && used.has(to)) { setAsk(to); e.currentTarget.value = c.id; } else onReassign(to, false); }}>
            <RoleOptions view={c.view} used={used} />
          </select></label>
        <button class="btn small" data-testid="blueprint-delete-line" onClick={onDelete}>Delete line</button>
      </div>
      {ask && <div class="row-actions wrap" data-testid="role-replace">
        <span>Replace the existing {roleInfo(ask)?.short} with this line?</span>
        <button class="btn small primary" data-testid="role-replace-yes" onClick={() => { onReassign(ask, true); setAsk(null); }}>Replace</button>
        <button class="btn small" onClick={() => setAsk(null)}>Cancel</button>
      </div>}
      {error && <p class="warn-text" role="status" data-testid="role-error">{error}</p>}
      <SelectedDescription id={c.id} />
    </div>
  );
}

/** "Missing lines" checklist: important roles of the body type that are not drawn yet; clicking starts drawing one. */
export function MissingLines({ bp, template, onDraw }: { bp: BodyBlueprint; template: string; onDraw(roleId: string): void }) {
  const [more, setMore] = useState<string | null>(null);
  const drawn = drawnRoles(bp);
  // body design only: doors, panel seams and lamps are details added later (Panels / Fixtures tabs)
  const missing = importantRoles(template).filter((id) => !drawn.has(id) && ['body', 'glass', 'arches'].includes(roleInfo(id)?.category ?? ''));
  return (
    <div class="stack" data-testid="blueprint-missing">
      <span class="field-label">Missing lines<Hint id="blueprint.missing" /></span>
      {missing.length === 0 ? <p class="muted">All the main body lines are drawn. Doors, panel seams and lamps are details: add them later in the Panels and Fixtures tabs.</p> : (
        <div class="bp-missing-list" role="list" aria-label="Missing lines">
          {missing.map((id) => { const r = roleInfo(id)!; return (
            <div class="bp-missing-item" role="listitem" key={id}>
              <button type="button" class="bp-legend-item pick" data-testid={`missing-${id}`} title={`${r.label}: click, then draw it in the ${viewName(r.views[0])} view. ${r.doc.summary}`} onClick={() => onDraw(id)}>
                <Swatch id={id} />{r.short} <span class="muted">({viewName(r.views[0])})</span>
              </button>
              <span class="muted bp-pick-sum">{r.doc.summary}</span>
              <button type="button" class="bp-link-btn" data-testid={`missing-info-${id}`} aria-expanded={more === id} onClick={() => setMore(more === id ? null : id)}>{more === id ? 'Hide details' : 'Details'}</button>
              {more === id && <div class="role-desc-inline" data-testid="missing-desc"><RoleDescription id={id} /></div>}
            </div>
          ); })}
        </div>
      )}
    </div>
  );
}
