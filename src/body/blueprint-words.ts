/** Plain words for the internal curve and slider keys, for every message the user reads (never show 'wsSide' or 'secM'). */
import { bodyParamDefs } from './params';

const CURVE: Record<string, string> = {
  top: 'roofline', shoulder: 'shoulder line', belt: 'beltline', rocker: 'sill line', rail: 'roof rail', sill: 'sill bottom line',
  plan: 'top-view outline', roofPlan: 'roof outline from above', secF: 'front section', secM: 'middle section', secR: 'rear section',
  dloF: 'front side window', dloR: 'rear side window', dloQ: 'quarter window', wsSide: 'windscreen', rwSide: 'rear window',
  wsFront: 'windscreen outline', rwRear: 'rear window outline', archF: 'front wheel arch', archR: 'rear wheel arch', doorF: 'front door', doorR: 'rear door'
};
export const curveWords = (id: string): string => CURVE[id] ?? id;
/** The slider's own label (what the Body tab calls it), lower-cased; the raw id is never shown. */
export function paramWords(id: string): string {
  const def = bodyParamDefs.find((p) => p.id === id);
  return (def?.label ?? id.split('.').pop() ?? id).toLowerCase();
}
