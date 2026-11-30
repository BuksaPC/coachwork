import { resolveCfg, withSyncedSize } from '../../engine/config';
import type { ComponentChildren } from 'preact';
import type { GroupPreset, ParamDef } from '../../core/params';
import { designStore, ui } from '../state/app';
import { valuesOf, withValue, type ValuesTarget } from '../state/design-ops';
import { useStore } from '../state/store';
import { setParamFocus } from '../viewport/param-region';

/** ParamPanel bound to one of the design's value sets. */
export function ValuesPanel({ essentials, afterParam, defs, target, empty, id, filter, openFirst, derived, groupPresets, searchFrom, highlight }: { searchFrom?: number; highlight?: boolean; essentials?: string[]; afterParam?: (def: ParamDef) => ComponentChildren; derived?: Record<string, number>; groupPresets?: GroupPreset[]; defs: ParamDef[]; target: ValuesTarget; empty?: string; id?: string; filter?: (d: ParamDef) => boolean; openFirst?: number }) {
  const design = useStore(designStore.state, (s) => s.design);
  void ui;
  const stored = valuesOf(design, target);
  const engine = design.engines.find(e => e.id === design.activeEngine) ?? design.engines[0];
  const electric = engine?.values.type === 'electric';
  const drive = !electric ? design.drivetrain.drive : engine.values['electric.motorCount'] === '2' ? 'AWD' : engine.values['electric.placement'] === 'front' ? 'FWD' : 'RWD';
  const display = target.kind === 'engine' && stored.type !== 'electric' ? { ...withSyncedSize(stored), 'layout.cylinders': resolveCfg(stored).cyl } : stored;
  const values = target.kind === 'drivetrain' || target.kind === 'chassis' ? { ...stored, 'engine.type': electric ? 'electric' : 'combustion', drive } : display;
  const tkey = target.kind === 'engine' || target.kind === 'fixture' ? `${target.kind}:${target.id}` : target.kind;
  return (
    <ParamPanelLazy
      defs={filter ? defs.filter(filter) : defs}
      values={values}
      empty={empty}
      id={id}
      openFirst={openFirst}
      derived={derived}
      essentials={essentials}
      afterParam={afterParam}
      groupPresets={groupPresets}
      searchFrom={searchFrom}
      onFocusParam={(highlight ?? target.kind === 'body') ? setParamFocus : undefined}
      onChangeMany={(changes) => designStore.update((d) => Object.entries(changes).reduce((acc, [pid, v]) => withValue(acc, target, pid, v), d))}
      onChange={(pid, v) => designStore.update((d) => withValue(d, target, pid, v), `param:${tkey}:${pid}`)}
      onEnd={() => designStore.endCoalesce()}
    />
  );
}
import { ParamPanel as ParamPanelLazy } from './ParamPanel';
