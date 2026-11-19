/**
 * STUB — replaced by the export module. Public API (keep these names and signatures):
 *   writeCollada(meshes, opts), writeMaterials(built), packageMod(built), writeModToDirectory(dir, built)
 */
import type { BuiltCar } from '../core/contracts';
import type { MeshData } from '../core/mesh';

export interface ColladaOptions {
  /** Prefix for material symbols (the vehicle id), so materials are unique across mods. */
  materialPrefix: string;
}

export function writeCollada(_meshes: MeshData[], _opts: ColladaOptions): string {
  return '';
}

/** main.materials.json text. */
export function writeMaterials(_built: BuiltCar): string {
  return '{}';
}

/** Returns every file of the mod keyed by path inside the zip ("vehicles/<id>/..."), binary or text. */
export function modFiles(_built: BuiltCar): Record<string, string | Uint8Array> {
  return {};
}

export async function packageMod(built: BuiltCar): Promise<Uint8Array> {
  void built;
  return new Uint8Array();
}

/** Writes the unpacked mod into a BeamNG mods folder chosen by the user (File System Access API). */
export async function writeModToDirectory(_dir: FileSystemDirectoryHandle, _built: BuiltCar): Promise<void> {}
