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
  // Alternative fuels share a native energy type but not the capacity scale, so a tank is keyed by both.
  const tankKey = (spec: EngineSpec) => { const f = energyType(spec.fuel); return f.capacityScale === 1 ? f.type : `${f.type}_${Math.round(f.capacityScale * 100)}`; };
  if (tank && representative) {
    tankFor.set(tankKey(representative), tank.part);
    for (const spec of ctx.engines.filter(s => !s.electric)) {
      const key = tankKey(spec);
      if (tankFor.has(key)) continue;
      const fuel = energyType(spec.fuel);
      const litres = ctx.chassis['fuel.tankLitres'] as number;
      const alt = new Part(`${vid}_fueltank_${key}`, `${vid}_fueltank`, { name: `Fuel Tank (${fuel.label})`, authors: ctx.design.meta.author || 'Coachwork', value: 300 });
      Object.assign(alt.data, JSON.parse(JSON.stringify(tank.part.data)), { information: alt.data.information, slotType: `${vid}_fueltank` });
      const mt = alt.data.mainTank as Props;
      mt.energyType = fuel.type;
      mt.fuelCapacity = Math.round(litres * fuel.capacityScale * 1000) / 1000;
      mt.startingFuelCapacity = `$=${Math.round(fuel.capacityScale * 1000) / 1000}*$fuel`;
      alt.nodes.push(...tank.part.nodes);
      alt.beams.push(...tank.part.beams);
      tankFor.set(key, alt);
    }
  }
  const partsFor = (spec: EngineSpec): Part[] => spec.electric || !trans ? [] : [trans.part, tankFor.get(tankKey(spec))!];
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
      [`${vid}_fueltank`, tankFor.get(tankKey(spec))!.name, 'Fuel Tank']
    ]
  };
}
