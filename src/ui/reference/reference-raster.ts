import type { ReferenceImage } from '../../core/design';
import type { ReferenceRaster } from '../../body/blueprint-image-fidelity';

/** PNG/JPEG decoding stays out of the pure metric (and the build worker). */
export function referenceRaster(ref: ReferenceImage): Promise<ReferenceRaster> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('Reference image decoding failed'));
    img.onload = () => {
      try {
        if (img.naturalWidth * img.naturalHeight > 4_000_000) throw new Error('Resize this reference below 4 megapixels for measurement');
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Image measurement needs a canvas');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(img, 0, 0);
        const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data, rgb = new Uint8Array(canvas.width * canvas.height * 3);
        for (let p = 0; p < rgb.length / 3; p++) rgb.set(rgba.subarray(p * 4, p * 4 + 3), p * 3);
        resolve({ width: canvas.width, height: canvas.height, rgb });
      } catch (e) { reject(e); }
    };
    img.src = ref.dataUrl;
  });
}

/** Black = retained ink, white = included background, grey = excluded; same convention as CLI mask PNGs. */
export function measurementMaskPreview(mask: Uint8Array, width: number, height: number): string {
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Mask preview needs a canvas');
  const img = ctx.createImageData(width, height);
  for (let p = 0; p < mask.length; p++) {
    const value = mask[p] === 2 ? 0 : mask[p] === 1 ? 255 : 170;
    img.data[p * 4] = img.data[p * 4 + 1] = img.data[p * 4 + 2] = value; img.data[p * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}
