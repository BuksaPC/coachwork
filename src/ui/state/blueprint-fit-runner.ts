/** Runs the full Blueprint fit off the main thread; a newer edit cancels the one in flight (the worker is terminated). */
import type { CarDesign } from '../../core/design';
import type { BlueprintSolveResult } from '../../body/blueprint-solve';
import { stripReferences } from '../reference/reference';
import { fitDesign } from './blueprint-ops';

export interface FitOutcome { design: CarDesign; result: BlueprintSolveResult | null }
let worker: Worker | null = null, job: { id: number; resolve(v: FitOutcome | 'cancelled'): void; reject(e: Error): void } | null = null, next = 0;

/** Fixtures and pictures play no part in the fit: leave them out of the message. */
const lean = (d: CarDesign): CarDesign => ({ ...stripReferences(d), fixtures: [] });

export function cancelFit(): void {
  job?.resolve('cancelled'); job = null;
  worker?.terminate(); worker = null;
}
export const fitRunning = () => job !== null;

export function runFit(design: CarDesign): Promise<FitOutcome | 'cancelled'> {
  cancelFit();
  if (typeof Worker === 'undefined') return Promise.resolve().then(() => fitDesign(design));
  return new Promise((resolve, reject) => {
    const id = ++next;
    try {
      const w = worker = new Worker(new URL('./blueprint-fit-worker.ts', import.meta.url), { type: 'module' });
      job = { id, resolve, reject };
      w.onmessage = (e: MessageEvent<{ id: number; ok: boolean; design?: CarDesign; result?: BlueprintSolveResult | null; error?: string }>) => {
        const m = e.data;
        if (!job || job.id !== m.id) return;
        job = null;
        if (m.ok) resolve({ design: m.design!, result: m.result ?? null }); else reject(new Error(m.error));
      };
      w.onerror = (ev) => { if (job?.id === id) { job = null; worker = null; try { resolve(fitDesign(design)); } catch (e) { reject(e as Error); } void ev; } };
      w.postMessage({ id, design: lean(design) });
    } catch (e) {
      job = null;
      try { resolve(fitDesign(design)); } catch (err) { reject(err as Error); }
      void e;
    }
  });
}
