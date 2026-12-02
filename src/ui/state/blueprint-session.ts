/**
 * Blueprint editing session shared by the side-panel canvas, the guide and the 3D-viewer drawing overlay: the line being
 * drawn, the guide position and the stencil calibration clicks. Pure module state (no DOM), so every surface edits the same
 * data underneath.
 */
import { useStore, Store } from './store';
import type { BlueprintHandle, ReferenceView } from '../../core/design';

/** A line being drawn: placing points, or placed and waiting for its role. `role` is set when drawing a specific role (guide, Missing lines). */
export interface DrawState { stage: 'place' | 'assign'; pts: BlueprintHandle[]; role?: string; /** Straight-line or 3-point arc tool (free-form when absent). */ tool?: 'line' | 'arc'; /** Started as a free line (no tool chosen): straight under the Straight style, but the Draw line button is the one pressed. */ free?: boolean }

export interface SessionState {
  draw: DrawState | null;
  /** The view the editors are drawing in (side panel and 3D viewer). */
  view: ReferenceView;
  /** Guide: null = not chosen yet (on for an empty drawing). */
  guideOn: boolean | null;
  guideStep: number;
  /** Stencil calibration clicks (plane coordinates) while calibrating, else null. */
  stencilPts: { h: number; v: number }[] | null;
  /** Draw in the 3D viewer (orthographic camera aligned to the current view). */
  viewerDraw: boolean;
  /** Snap drawing and handle edits to existing handles, wheel / centre / ground anchors and a 10 mm grid. */
  precisionSnap: boolean;
  /** A full fit is running in the fit worker. */
  fitting: boolean;
}
export const session = new Store<SessionState>({ draw: null, view: 'side', guideOn: null, guideStep: 0, stencilPts: null, viewerDraw: false, precisionSnap: true, fitting: false });

/** Callbacks the Blueprint tab registers while mounted, so the 3D viewer overlay can finish a line the same way the panel does. */
export const sessionActions: { finishDraw?: (dropLast?: boolean, pts?: BlueprintHandle[]) => void; cancelDraw?: () => void } = {};

export const setDraw = (draw: DrawState | null) => session.patch({ draw });
export function useSession<S>(select: (s: SessionState) => S): S { return useStore(session, select); }

/** True while a handle or tangent is being dragged: the automatic refit waits (the drag refits quickly on its own). */
export const dragging = { active: false };
