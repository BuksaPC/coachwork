import { BuildHost } from './host';
import type { Request, Response } from './types';

const host = new BuildHost();
const ctx = self as unknown as { postMessage(m: unknown, t?: Transferable[]): void; onmessage: ((e: MessageEvent<Request>) => void) | null };

ctx.onmessage = async (e) => {
  const req = e.data;
  try {
    const r = host.handle(req, true);
    let result = r.result;
    if (req.type === 'package') result = await (r.result as unknown as Promise<Uint8Array>);
    const res: Response = { id: req.id, ok: true, result, ms: r.ms };
    ctx.postMessage(res, r.transfer);
  } catch (err) {
    const res: Response = { id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) };
    ctx.postMessage(res);
  }
};
ctx.postMessage({ id: -1, ok: true, result: 'ready', ms: 0 } satisfies Response);
