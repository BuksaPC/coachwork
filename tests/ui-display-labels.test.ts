import { describe, expect, it } from 'vitest';
import { engineParamDefs } from '../src/engine';
import { createDefaultDesign } from '../src/core/pipeline';
import { choiceLabel, formatParamValue, HINGE_LABELS, humanizeIdentifier, paintTargetLabel, partLabel } from '../src/ui/components/display-labels';
import { parseDisplayNumber } from '../src/ui/components/ParamPanel';

describe('user-facing labels', () => {
  it('turns internal panel and enum ids into specific labels', () => {
    expect(partLabel('bumper_F')).toBe('Front bumper');
    expect(partLabel('door_FL')).toBe('Front-left door');
    expect(partLabel('fender_FR')).toBe('Front-right fender');
    expect(HINGE_LABELS.rear).toBe('Rear edge');
    expect(humanizeIdentifier('front_axle')).toBe('Front axle');
  });

  it('labels fixture paint targets without exposing instance ids', () => {
    const design = createDefaultDesign();
    design.fixtures = [{ id: 'fx_17', type: 'badge', values: {}, anchor: { u: .5, v: .5 }, offset: 0, rotation: 0, scale: [1, 1, 1], mirror: true }];
    expect(paintTargetLabel('fixture_fx_17_L', design.fixtures)).toBe('Badge / emblem — left');
    expect(paintTargetLabel('hood', design.fixtures)).toBe('Hood');
  });

  it('formats inferred parameters with their label, display scale and unit', () => {
    const displacement = formatParamValue(engineParamDefs, 'bottom.displacement', 2.5);
    expect(displacement).toEqual({ label: 'Displacement', value: '2.50 L' });
    expect(formatParamValue(engineParamDefs, 'hybrid.kind', 'plugin').value).toBe('Plug-in hybrid');
    expect(choiceLabel(engineParamDefs, 'layout.type', undefined)).toBe('Not set');
    expect(formatParamValue(engineParamDefs, 'bottom.displacement', Number.NaN).value).toBe('—');
  });
});

describe('numeric field parsing', () => {
  it('accepts complete decimal/scientific values and rejects partial or empty input', () => {
    expect(parseDisplayNumber(' 12,5 ')).toBe(12.5);
    expect(parseDisplayNumber('1e3')).toBe(1000);
    expect(parseDisplayNumber('')).toBeNull();
    expect(parseDisplayNumber('12mm')).toBeNull();
    expect(parseDisplayNumber('--2')).toBeNull();
  });
});
