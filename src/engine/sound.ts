/** STUB — replaced by the engine module. Live engine sound preview built from the firing order. */
import type { EngineSpec } from '../core/contracts';
import type { Values } from '../core/design';

export interface EngineSoundController {
  setRpm(rpm: number): void;
  setThrottle(throttle: number): void;
  stop(): void;
}

export function createEngineSound(_ctx: AudioContext, _spec: EngineSpec, _values: Values): EngineSoundController {
  return { setRpm() {}, setThrottle() {}, stop() {} };
}
