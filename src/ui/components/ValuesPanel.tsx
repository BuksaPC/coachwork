import type { ParamDef } from '../../core/params';
import { designStore, ui } from '../state/app';
import { valuesOf, withValue, type ValuesTarget } from '../state/design-ops';
import { useStore } from '../state/store';

/** ParamPanel bound to one of the design's value sets. */
export function ValuesPanel({ defs, target, empty, id, filter, openFirst }: { defs: ParamDef[]; target: ValuesTarget; empty?: string; id?: string; filter?: (d: ParamDef) => boolean; openFirst?: number }) {
  const design = useStore(designStore.state, (s) => s.design);
  void ui;
  const stored = valuesOf(design, target);
  const engine = design.engines.find(e => e.id === design.activeEngine) ?? design.engines[0];
  const electric = engine?.values.type === 'electric';
  const drive = !electric ? design.drivetrain.drive : engine.values['electric.motorCount'] === '2' ? 'AWD' : engine.values['electric.placement'] === 'front' ? 'FWD' : 'RWD';
  const values = target.kind === 'drivetrain' || target.kind === 'chassis' ? { ...stored, 'engine.type': electric ? 'electric' : 'combustion', drive } : stored;
  const tkey = target.kind === 'engine' || target.kind === 'fixture' ? `${target.kind}:${target.id}` : target.kind;
  return (
    <ParamPanelLazy
      defs={filter ? defs.filter(filter) : defs}
      values={values}
      empty={empty}
      id={id}
      openFirst={openFirst}
      onChange={(pid, v) => designStore.update((d) => withValue(d, target, pid, v), `param:${tkey}:${pid}`)}
      onEnd={() => designStore.endCoalesce()}
    />
  );
}
import { ParamPanel as ParamPanelLazy } from './ParamPanel';
