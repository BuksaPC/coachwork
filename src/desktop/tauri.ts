/**
 * Bridge to the Tauri desktop shell (src-tauri). In a plain browser every function reports "not desktop" and the
 * UI falls back to zip download / File System Access.
 */
interface TauriGlobal {
  core: { invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> };
}

function tauri(): TauriGlobal | null {
  const t = (globalThis as { __TAURI__?: TauriGlobal }).__TAURI__;
  return t?.core?.invoke ? t : null;
}

export const isDesktop = (): boolean => tauri() !== null;

/** Existing BeamNG mods folders found on this machine (Windows, Linux native, Steam Proton), most likely first. */
export async function beamngModsDirs(): Promise<string[]> {
  const t = tauri();
  return t ? t.core.invoke<string[]>('beamng_mods_dirs') : [];
}

export async function pickFolder(start?: string): Promise<string | null> {
  const t = tauri();
  if (!t) return null;
  return (await t.core.invoke<string | null>('pick_folder', { start: start ?? null })) ?? null;
}

/**
 * Writes the unpacked mod to <modsDir>/unpacked/<modName>/ (replacing only that folder) and returns its path.
 * `files` are paths inside the mod ("vehicles/<id>/...") with text or binary content.
 */
export async function writeModToMods(modsDir: string, modName: string, files: Record<string, string | Uint8Array>): Promise<string> {
  const t = tauri();
  if (!t) throw new Error('Writing to the mods folder needs the desktop app');
  // Text stays a string (large .dae files would bloat as JSON number arrays); binaries are small previews.
  const payload = Object.entries(files).map(([path, content]) =>
    typeof content === 'string' ? { path, text: content } : { path, bytes: Array.from(content) }
  );
  return t.core.invoke<string>('write_mod', { modsDir, modName, files: payload });
}
