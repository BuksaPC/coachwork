/** Portions derived from engine-sim by AngeTheGreat (Ange Yaghi), MIT. See THIRD_PARTY_NOTICES.md. */
export interface CycleSample {
  angleDeg: number; volumeM3: number; pressurePa: number; temperatureK: number; massKg: number;
  intakePressurePa: number; exhaustPressurePa: number;
}
export interface CyclePoint {
  rpm: number; torque: number; powerKw: number; ve: number; indicatedWorkJ: number; frictionBar: number;
  cycles: number; converged: boolean; convergenceError: number; samples: CycleSample[];
}
export interface DetailedDyno {
  version: 1;
  inputKey: string;
  mode: 'cycle' | 'rotary-fallback' | 'electric-fallback';
  torqueCurve: [number, number][]; powerCurve: [number, number][]; veCurve: [number, number][];
  peakTorque: { rpm: number; nm: number }; peakPower: { rpm: number; kw: number };
  points: CyclePoint[]; warnings: string[];
}
