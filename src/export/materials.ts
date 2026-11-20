import { isPlateFixtureMesh } from '../parts/light-meshes';
import type { BuiltCar } from '../core/contracts';
import type { MaterialId } from '../core/mesh';
import { materialLook } from '../parts';
import { LIGHT_MATERIALS, materialName, stableUuid } from './names';

type Json = Record<string, unknown>;

/** Every material id used by any mesh of the car (active body + all engine variants), sorted. */
export function usedMaterials(built: BuiltCar): MaterialId[] {
  const s = new Set<MaterialId>();
  for (const m of built.meshes) if (!isPlateFixtureMesh(built.design.fixtures, m)) s.add(m.material);
  for (const v of built.engineVariants) for (const m of v.meshes) s.add(m.material);
  return [...s].sort();
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * main.materials.json (BeamNG material format version 1.5, 4 "Stages").
 *  - paint: white baseColorFactor + instanceDiffuse, so the colour chosen by the config's paint is the colour shown.
 *  - glass*: translucent, double-sided, alpha in baseColorFactor.
 *  - light_*: "<name>" (lens off) and "<name>_on" (emissive) so lights can be switched by swapping materials.
 */
export function writeMaterials(built: BuiltCar): string {
  const prefix = built.design.meta.vehicleId;
  const out: Record<string, Json> = {};
  const add = (name: string, stage: Json, extra: Json = {}) => {
    out[name] = {
      name,
      mapTo: name,
      class: 'Material',
      persistentId: stableUuid(name),
      Stages: [stage, {}, {}, {}],
      version: 1.5,
      ...extra
    };
  };
  for (const id of usedMaterials(built)) {
    const name = materialName(prefix, id);
    const look = materialLook(id, built.design.paint);
    const [r, g, b] = look.color.map(r3);
    const stage: Json = {
      baseColorFactor: [r, g, b, r3(look.opacity)],
      metallicFactor: r3(look.metalness),
      roughnessFactor: r3(look.roughness),
      useAnisotropic: true
    };
    const extra: Json = {};
    if (look.clearcoat) {
      stage.clearCoatFactor = r3(look.clearcoat);
      stage.clearCoatRoughnessFactor = 0.05;
    }
    if (id === 'paint') {
      stage.baseColorFactor = [1, 1, 1, 1]; // instanceDiffuse multiplies by the config's paint colour
      stage.instanceDiffuse = true;
      extra.dynamicCubemap = true;
    }
    if (look.metalness > 0.5 || look.clearcoat) extra.dynamicCubemap = true;
    if (look.opacity < 1) {
      extra.translucent = true;
      extra.translucentBlendOp = 'PreMulAlpha';
      extra.castShadows = false;
      extra.doubleSided = true;
      extra.dynamicCubemap = true;
    }
    if (id === 'grille_mesh' || id === 'interior_seat') extra.doubleSided = true;
    if (LIGHT_MATERIALS.has(id)) {
      add(name, stage, extra);
      const e = look.emissive ?? look.color;
      add(`${name}_on`, { ...stage, emissiveFactor: [r3(e[0]), r3(e[1]), r3(e[2]), 1], emissiveIntensityNits: 2500 }, extra);
      add(`${name}_on_intense`, { ...stage, emissiveFactor: [r3(e[0]), r3(e[1]), r3(e[2]), 1], emissiveIntensityNits: 15000 }, extra);
    } else {
      if (look.emissive) {
        stage.emissiveFactor = [...look.emissive.map(r3), 1];
        stage.emissiveIntensityNits = 5000;
      }
      add(name, stage, extra);
    }
  }
  return JSON.stringify(out, null, 2) + '\n';
}
