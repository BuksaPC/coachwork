/** Dedicated worker for the full Blueprint fit (1-3 s): keeps the UI and the build worker free while lines are drawn. */
import type { CarDesign } from '../../core/design';
import { fitDesign } from './blueprint-ops';

const ctx = self as unknown as { postMessage(m: unknown): void; onmessage: ((e: MessageEvent<{ id: number; design: CarDesign }>) => void) | null };
ctx.onmessage = (e) => {
  const { id, design } = e.data;
  try {
    const r = fitDesign(design);
    ctx.postMessage({ id, ok: true, design: r.design, result: r.result });
  } catch (err) {
    ctx.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
