/** Vanilla common plate meshes retain their `licenseplate` material and UVs for generated player text. */
import type { MeshData, Vec3 } from '../core/mesh';
import { meshBounds } from '../core/mesh';
import { instanceOfMesh } from '../parts/light-meshes';
import { Part } from './jbeam';
import type { BuildCtx } from './ctx';
import type { PanelBuild } from './panels';

export function buildLicensePlates(ctx: BuildCtx, meshes: MeshData[], panels: PanelBuild[], bodyGroup: string): Part[] {
  const parts: Part[] = [];
  for (const side of ['F', 'R'] as const) {
    const rear = side === 'R', slot = `${ctx.vid}_licenseplate_${side}`;
    const fixture = ctx.design.fixtures.find((f) => f.type === 'license_plate' && (f.anchor.u >= 0.5) === rear && meshes.some((m) => instanceOfMesh(ctx.design.fixtures, m.name) === f));
    const lenses = fixture ? meshes.filter((m) => instanceOfMesh(ctx.design.fixtures, m.name) === fixture && m.material === 'plate') : [];
    const bumper = panels.find((p) => p.partName === `bumper_${side}`);
    // Vanilla puts the plate slot on its bumper: removing that parent must unload the plate too.
    if (bumper) {
      const slots = (bumper.part.data.slots ?? [['type', 'default', 'description']]) as unknown[][];
      slots.push([slot, slot, `${rear ? 'Rear' : 'Front'} Licence Plate`]);
      bumper.part.data.slots = slots;
    }
    const bumperMeshes = meshes.filter((m) => m.part === `bumper_${side}`);
    const bounds = meshBounds(lenses.length ? lenses : bumperMeshes.length ? bumperMeshes : meshes.filter((m) => m.part === 'body'));
    const position: Vec3 = lenses.length ? bounds.min.map((v, k) => (v + bounds.max[k]) / 2) as Vec3 : [0,
      rear ? bounds.max[1] + 0.008 : bounds.min[1] - 0.008, (bounds.min[2] + bounds.max[2]) / 2];
    // Place just outside the old lens/bumper face, not inside its holder.
    if (lenses.length) position[1] = rear ? bounds.max[1] + 0.003 : bounds.min[1] - 0.003;
    const eu = !fixture || fixture.values.size === undefined || fixture.values.size === 'eu';
    const part = new Part(slot, slot, { name: `${rear ? 'Rear' : 'Front'} Licence Plate`, authors: ctx.design.meta.author || 'Coachwork', value: 15 });
    part.data.licenseplateFormat = eu ? '52-11' : '30-15';
    part.data.flexbodies = [
      ['mesh', '[group]:', 'nonFlexMaterials'],
      [eu ? 'licenseplate-52-11' : 'licenseplate', [bumper?.group ?? bodyGroup], [], {
        pos: { x: position[0], y: position[1], z: position[2] }, rot: { x: 0, y: 0, z: rear ? 180 : 0 },
        scale: { x: fixture?.values.size === 'jp' ? 0.33 / 0.305 : 1, y: 1, z: fixture?.values.size === 'jp' ? 0.165 / 0.152 : 1 }
      }]
    ];
    parts.push(part, new Part(`${slot}_none`, slot, { name: 'None', authors: 'Coachwork', value: 0 }));
  }
  return parts;
}
