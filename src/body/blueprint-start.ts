/** Neutral drawing workspace, independent of the selected template and its authored styling. */
import type { CarDesign, Values } from '../core/design';
import { defaultsOf } from '../core/params';
import { bodyParamDefs } from './params';
import { wheelParamDefs } from '../parts/wheels';

export function neutralBodyValues(): Values {
  return { ...defaultsOf(bodyParamDefs), 'nose.hoodBulge': 0, 'nose.fenderPeak': 0, 'rear.haunch': 0,
    'rear.ducktail': 0, 'nose.grilleSize': 0, 'nose.intakeSize': 0, 'layout.lowerTrim': false,
    'size.rake': 0, 'cabin.cowlRise': 0, 'rear.deckLength': 0.02 };
}

/** References, paint, metadata and mechanical choices remain; all template body geometry is discarded. */
export function startFromBlank(d: CarDesign): CarDesign {
  return { ...d, fixtures: [], wheels: defaultsOf(wheelParamDefs), body: {
    template: 'blank', values: neutralBodyValues(), sculpt: { topology: '', offsets: {} },
    cuts: [], removedPanels: [], holes: [], blueprint: { enabled: true, curves: [], inferGlobals: true }
  } };
}
