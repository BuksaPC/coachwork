import type { EngineSpec } from '../core/contracts';
import type { EngineSoundController } from './sound';

/** Quiet rotor/inverter whine, without firing pulses, exhaust or idle rumble. */
export function createElectricSound(ctx: AudioContext, spec: EngineSpec): EngineSoundController {
  const oscillator = ctx.createOscillator(), gain = ctx.createGain();
  oscillator.type = 'sine';
  gain.gain.value = 0;
  oscillator.connect(gain);
  gain.connect(ctx.destination);
  let rpm = 0, throttle = 0.4, stopped = false;
  const update = () => {
    if (stopped) return;
    oscillator.frequency.setTargetAtTime(80 + rpm / 60 * 6, ctx.currentTime, 0.03);
    gain.gain.setTargetAtTime(Math.min(1, rpm / 1000) * (0.012 + throttle * 0.035), ctx.currentTime, 0.05);
  };
  oscillator.start();
  return {
    setRpm(r) { rpm = Math.max(0, Math.min(spec.maxRPM, r)); update(); },
    setThrottle(t) { throttle = Math.max(0, Math.min(1, t)); update(); },
    stop() { if (stopped) return; stopped = true; oscillator.stop(); oscillator.disconnect(); gain.disconnect(); }
  };
}
