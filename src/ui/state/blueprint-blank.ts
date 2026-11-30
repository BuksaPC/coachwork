/**
 * A blank guided build starts with no car at all: the viewer shows the ground and the wheels (and the stencil), the body
 * appears once wheels, roofline and rocker are drawn and fitted, and fixtures, interior, engine and chassis stay hidden (kept
 * in the design) until the guide is finished, hidden, or the user leaves the Blueprint tab.
 */
import type { CarDesign } from '../../core/design';
import { GUIDE_STEPS, stepDone } from '../../body/blueprint-guide';
import { curveSig } from './blueprint-ops';
import { designStore, ui } from './app';
import { useSession } from './blueprint-session';
import { useStore } from './store';

export type BlankBuild = 'off' | 'wheels' | 'body';
/** Lines that must be drawn (and fitted) before the body shows. */
export const BODY_READY_ROLES = ['archF', 'archR', 'top', 'rocker'];

export function blankBuildMode(d: CarDesign, tab: string, guideOn: boolean | null): BlankBuild {
  const bp = d.body.blueprint;
  if (tab !== 'blueprint' || d.body.template !== 'blank' || !bp || guideOn === false) return 'off';
  const drawn = new Set(bp.curves.map((c) => c.id));
  if (GUIDE_STEPS.filter((s) => !s.optional).every((s) => stepDone(s, drawn))) return 'off';
  return BODY_READY_ROLES.every((r) => drawn.has(r)) && !!bp.fit && bp.fit.sig === curveSig(bp) ? 'body' : 'wheels';
}

export function useBlankBuild(): BlankBuild {
  const tab = useStore(ui, (s) => s.tab);
  const guideOn = useSession((s) => s.guideOn);
  const bp = useStore(designStore.state, (s) => s.design.body.blueprint);
  const tpl = useStore(designStore.state, (s) => s.design.body.template);
  void bp; void tpl;
  return blankBuildMode(designStore.design, tab, guideOn);
}

/** Warnings that only matter once the car exists: not shown during a blank build. */
export const hiddenInBlank = (w: string) => /doesn't fit|not fitted yet/.test(w);
