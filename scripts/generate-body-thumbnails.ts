/** Node-only, deterministic, no browser/dev server: npm run thumbnails:body */
import { mkdir, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { BODY_TYPES } from '../src/body';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { renderPreview } from '../src/export/preview';
import { setDeflate } from '../src/export/png';

setDeflate((data) => new Uint8Array(deflateSync(data)));
await mkdir(new URL('../public/body-types/', import.meta.url), { recursive: true });
for (const type of BODY_TYPES) {
  const built = buildCar(createDefaultDesign(type.id));
  const png = renderPreview(built, 320, 180, [1, -1.25, 0.55]);
  if (png.length >= 30_000) throw new Error(`${type.id}: thumbnail exceeds 30 KB`);
  await writeFile(new URL(`../public/body-types/${type.id}.png`, import.meta.url), png);
  console.log(`${type.id}: ${png.length} bytes`);
}
