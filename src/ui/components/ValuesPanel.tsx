import type { ParamDef } from '../../core/params';
import { designStore, ui } from '../state/app';
import { valuesOf, withValue, type ValuesTarget } from '../state/design-ops';
import { useStore } from '../state/store';

/** ParamPanel bound to one of the design's value sets. */
export function ValuesPanel({ defs, target, empty, id, filter, openFirst }: { defs: ParamDef[]; target: ValuesTarget; empty?: string; id?: string; filter?: (d: ParamDef) => boolean; openFirst?: number }) {
  const design = useStore(designStore.state, (s) => s.design);
  void ui;
  const values = valuesOf(design, target);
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
