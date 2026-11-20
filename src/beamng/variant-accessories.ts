/** ICE-only parts and registry bookkeeping. EV drive units live entirely in their engine-slot part. */
import type { EngineSpec } from '../core/contracts';
import type { MeshData } from '../core/mesh';
import type { BuildCtx } from './ctx';
import { Part, type Props } from './jbeam';
import { buildFuelTank, buildTransmission, energyType } from './powertrain';

export function buildVariantAccessories(ctx: BuildCtx, active: EngineSpec, meshes: MeshData[][], diffNodes: { F: string | null; R: string | null }) {
  const { vid } = ctx;
  const iceIdx = ctx.engines.findIndex(s => !s.electric);
  const representative = active.electric ? ctx.engines[iceIdx] : active;
  const before = new Map(ctx.nodes);
  const trans = representative ? buildTransmission(ctx, representative, diffNodes, meshes[ctx.engines.indexOf(representative)] ?? []) : null;
  const tank = representative ? buildFuelTank(ctx, representative) : null;
  const nodes = [...ctx.nodes].filter(([id]) => !before.has(id));
  const tankFor = new Map<string, Part>();
  if (tank && representative) {
    tankFor.set(energyType(representative.fuel).type, tank.part);
    for (const spec of ctx.engines.filter(s => !s.electric)) {
      const type = energyType(spec.fuel).type;
      if (tankFor.has(type)) continue;
      const alt = new Part(`${vid}_fueltank_${type}`, `${vid}_fueltank`, { name: `Fuel Tank (${type})`, authors: ctx.design.meta.author || 'Coachwork', value: 300 });
      Object.assign(alt.data, JSON.parse(JSON.stringify(tank.part.data)), { information: alt.data.information, slotType: `${vid}_fueltank` });
      (alt.data.mainTank as Props).energyType = type;
      alt.nodes.push(...tank.part.nodes);
      alt.beams.push(...tank.part.beams);
      tankFor.set(type, alt);
    }
  }
  const partsFor = (spec: EngineSpec): Part[] => spec.electric || !trans ? [] : [trans.part, tankFor.get(energyType(spec.fuel).type)!];
  const select = (spec: EngineSpec) => {
    for (const [id, node] of nodes) {
      if (spec.electric) ctx.nodes.delete(id);
      else ctx.nodes.set(id, node);
    }
  };
  select(active);
  return {
    trans, tankFor, partsFor, select,
    fuelKg: active.electric ? 0 : tank?.fuelKg ?? 0,
    combustionMassKg: (trans?.massKg ?? 0) + (tank?.tankKg ?? 0) + (tank?.fuelKg ?? 0),
    massKg: active.electric ? 0 : (trans?.massKg ?? 0) + (tank?.tankKg ?? 0) + (tank?.fuelKg ?? 0),
    parts: [...(trans ? [trans.part] : []), ...tankFor.values()],
    slotsFor: (spec: EngineSpec): unknown[][] => spec.electric || !trans ? [] : [
      [`${vid}_transmission`, trans.part.name, 'Transmission'],
      [`${vid}_fueltank`, tankFor.get(energyType(spec.fuel).type)!.name, 'Fuel Tank']
    ]
  };
}
