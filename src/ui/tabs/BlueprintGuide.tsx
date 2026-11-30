/** Entry choice (start blank or edit the current car) and the step-by-step drawing guide of the Blueprint tab. */
import { roleColor, roleInfo } from '../../body/blueprint-roles';
import { GUIDE_STEPS, stepDone, undrawnRoles, type GuideStep } from '../../body/blueprint-guide';
import type { BodyBlueprint, ReferenceView } from '../../core/design';
import { BLUEPRINT_TEMPLATES, drawnRoles } from '../state/blueprint-ops';
import { SetupCard } from './BlueprintSetup';

/** The first thing the Blueprint tab shows without a blueprint: two clear ways to begin. */
export function EntryChoice({ onBlank, onCurrent, busy }: { onBlank(): void; onCurrent(): void; busy?: boolean }) {
  return (
    <div class="bp-entry" data-testid="bp-entry">
      <p class="muted">Shape the car body by drawing lines. The body follows as you draw.</p>
      <div class="bp-entry-cards">
        <button class="bp-entry-card primary" data-testid="bp-start-blank" onClick={onBlank}>
          <strong>Start from blank</strong>
          <span>Replaces the body with a plain one and walks you through drawing it. Parts and engine are kept.</span>
        </button>
        <button class="bp-entry-card" data-testid="bp-edit-current" disabled={busy} onClick={onCurrent}>
          <strong>Edit current car</strong>
          <span>Turns the current body into lines you can drag. Nothing changes until you move a handle.</span>
        </button>
      </div>
    </div>
  );
}

/** Start-over choices once a blueprint exists (inside More tools). */
export function StartOver({ onBlank, onCurrent, onTemplate }: { onBlank(): void; onCurrent(): void; onTemplate(id: string): void }) {
  return (
    <div class="stack" data-testid="bp-start-over">
      <span class="field-label">Start over</span>
      <div class="row-actions wrap">
        <button class="btn small" data-testid="bp-restart-blank" onClick={onBlank}>Blank body</button>
        <button class="btn small" data-testid="bp-restart-current" title="Measure the current body again and replace the lines" onClick={onCurrent}>Measure current car</button>
      </div>
      <div class="row-actions wrap" role="list" aria-label="Curve templates">
        {BLUEPRINT_TEMPLATES.map((t) => <button class="btn small" role="listitem" key={t.id} data-testid={`bp-template-${t.id}`} title={`Replace the body with a ${t.label} and its editable curves`} onClick={() => onTemplate(t.id)}>{t.label}</button>)}
      </div>
    </div>
  );
}

const SILHOUETTE: Record<ReferenceView, string> = {
  side: 'M3 30 L8 25 L30 21 L42 8 L64 8 L82 21 L96 25 L97 32 L3 32 Z',
  top: 'M50 3 Q84 3 88 18 L90 28 Q88 41 50 41 Q12 41 10 28 L12 18 Q16 3 50 3 Z',
  front: 'M26 38 L24 26 L32 12 L50 7 L68 12 L76 26 L74 38 Z',
  rear: 'M26 38 L24 26 L32 14 L50 10 L68 14 L76 26 L74 38 Z'
};
const WHEELS_SIDE = [[22, 33], [78, 33]];

/** A 100 x 44 sketch: generic silhouette, the line to draw highlighted in its blueprint colour. */
export function StepExample({ step, role }: { step: GuideStep; role: string }) {
  const d = step.example[role] ?? Object.values(step.example)[0];
  return (
    <svg class="bp-example" viewBox="0 0 100 44" width="100" height="44" role="img" aria-label={`Example of the ${roleInfo(role)?.short ?? role} line`} data-testid="guide-example">
      <path d={SILHOUETTE[step.view]} class="bp-example-body" />
      {step.view === 'side' && WHEELS_SIDE.map(([x, y]) => <circle key={x} cx={x} cy={y} r="7" class="bp-example-wheel" />)}
      <path d={d} fill="none" stroke="#0b0e12" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.7" />
      <path d={d} fill="none" stroke={roleColor(role)} stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

interface GuideProps {
  bp: BodyBlueprint; step: number; drawingRole?: string;
  onGo(i: number): void; onDrawRole(role: string, step: GuideStep): void; onClose(): void; onSetupNext(): void; onReseed(): void;
}

/** The guide card: step chips (done marks), the current step's hint and example, and Back / Skip / Next. */
export function GuidePanel({ bp, step, drawingRole, onGo, onDrawRole, onClose, onSetupNext, onReseed }: GuideProps) {
  const drawn = drawnRoles(bp), cur = GUIDE_STEPS[Math.min(step, GUIDE_STEPS.length - 1)];
  const todo = undrawnRoles(cur, drawn), required = GUIDE_STEPS.filter((s) => !s.optional), left = required.filter((s) => !stepDone(s, drawn)).length;
  const last = step >= GUIDE_STEPS.length - 1;
  return (
    <div class="bp-guide" data-testid="bp-guide">
      <div class="bp-guide-head">
        <strong>{left === 0 ? 'Lines done' : `Step ${step} of ${GUIDE_STEPS.length - 1}`}</strong>
        <div class="bp-guide-steps" role="list" aria-label="Guide steps">
          {GUIDE_STEPS.map((s, i) => <button key={s.id} role="listitem" class={`bp-step ${i === step ? 'on' : ''} ${!s.setup && stepDone(s, drawn) ? 'done' : ''}`} data-testid={`guide-step-${s.id}`} data-done={!s.setup && stepDone(s, drawn) ? 'true' : 'false'} title={`${s.title}${s.optional ? ' (optional)' : ''}`} aria-current={i === step ? 'step' : undefined} onClick={() => onGo(i)}>{!s.setup && stepDone(s, drawn) ? '\u2713' : i}</button>)}
        </div>
        <button class="btn small" data-testid="guide-close" onClick={onClose} title="Hide the guide (your lines stay)">Hide</button>
      </div>
      {cur.setup && <>
        <div class="bp-guide-text"><strong data-testid="guide-title" title={cur.why}>{cur.title}</strong><span class="muted" data-testid="guide-hint">{cur.hint}</span></div>
        <SetupCard onContinue={onSetupNext} onReseed={onReseed} />
      </>}
      {!cur.setup && <div class="bp-guide-card">
        <div class="bp-guide-text">
          <strong data-testid="guide-title" title={cur.why}>{cur.title}{cur.optional ? ' (optional)' : ''}</strong>
          <span class="muted" data-testid="guide-hint">{cur.hint}</span>
        </div>
        <StepExample step={cur} role={drawingRole && cur.roles.includes(drawingRole) ? drawingRole : todo[0] ?? cur.roles[0]} />
      </div>}
      {!cur.setup && <div class="row-actions wrap">
        {cur.roles.map((r) => <button key={r} class={`btn small ${drawingRole === r ? 'on' : ''}`} data-testid={`guide-draw-${r}`} onClick={() => onDrawRole(r, cur)} title={drawn.has(r) ? 'Draw this line again (replaces it)' : 'Draw this line'}>
          <span class="bp-dot" style={{ background: roleColor(r) }} />{drawn.has(r) ? '\u2713 ' : ''}{roleInfo(r)?.short ?? r}</button>)}
        <button class="btn small" data-testid="guide-back" disabled={step === 0} title={step === 0 ? 'This is the first step' : 'Go back one step'} onClick={() => onGo(step - 1)}>Back</button>
        <button class="btn small" data-testid="guide-skip" disabled={last} title={last ? 'This is the last step' : todo.length ? 'Leave this step for now (its lines stay undrawn)' : 'Go to the next step'} onClick={() => onGo(step + 1)}>{todo.length ? 'Skip' : 'Next'}</button>
      </div>}
    </div>
  );
}
