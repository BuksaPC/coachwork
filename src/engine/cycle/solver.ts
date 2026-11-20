/** Portions derived from engine-sim by AngeTheGreat (Ange Yaghi), MIT. See THIRD_PARTY_NOTICES.md. */
import type { EngineCfg } from '../config';
import type { PointResult } from '../sim';
import { dieselBurnCompletion } from '../model/combustion';
import { Gas, Pipe, valveFlow, transfer, clamp, R, CV } from './gas';
import { cylinderVolume, camAt, valveLift, valveArea } from './valvetrain';
import type { CyclePoint, CycleSample } from './types';
const ATM = 101325;
const wiebe = (x: number) => 1 - Math.exp(-6.9 * clamp(x, 0, 1) ** 3);

/** A symmetric cylinder with its share of bank plenums/collectors; all work is integrated, never fit to fast torque. */
export function solvePoint(c: EngineCfg, boundary: PointResult, maxCycles = 24, stepDeg = 0.5): CyclePoint {
  if (![0.25, 0.5, 1, 2].includes(stepDeg) || maxCycles < 3 || !Number.isInteger(maxCycles)) throw new RangeError('Invalid cycle integration settings');
  const rpm = boundary.rpm, dt = stepDeg / (6 * rpm), vd = c.dispL / 1000 / c.cyl;
  const cam = camAt(c, rpm), areaI = Math.PI * c.x.runnerD ** 2 / 4, areaE = Math.PI * c.x.primaryD ** 2 / 4;
  const tIn = boundary.boost.t3 - (c.fuelSys === 'direct' ? 8 : c.fuelSys === 'port_direct' ? 5 : 0) - c.fuel.coolK * 0.4;
  const inlet = new Gas(1, ATM * boundary.pr, tIn, 1, true);
  const outlet = new Gas(1, ATM + Math.max(0, boundary.boost.turboPR - 1) * 0.9e5 * (0.7 / c.turboAR) ** 0.7, 850, 0, true);
  const bankCylinders = c.cyl / Math.max(1, c.rows.length);
  const shared = c.intake === 'itb' ? 1 : bankCylinders;
  const plenum = new Gas(vd * (c.intake === 'itb' ? 3 : c.plenum * shared), inlet.pressure, tIn);
  const runner = new Gas(areaI * (c.runner + 0.04), inlet.pressure, tIn);
  const primaryLength = c.manifold === 'cast' ? 0.18 : c.x.primaryL * (c.manifold === 'long' ? 1.15 : c.manifold === 'short' ? 0.8 : 1);
  const exhaust = new Gas(areaE * primaryLength, outlet.pressure, 850, 0);
  const collector = new Gas(vd * bankCylinders * (c.x.collector === '4_1' ? 1 : 1.8), outlet.pressure, 850, 0);
  const cylinder = new Gas(cylinderVolume(c, 0), outlet.pressure, 850, 0);
  const intakePipe = new Pipe(areaI, c.runner + 0.04, 0.6 + 0.025 * c.runner / c.x.runnerD);
  const exhaustPipe = new Pipe(areaE, primaryLength, c.manifold === 'cast' ? 2.5 : c.manifold === 'equal' ? 0.5 : 0.8);
  const feedArea = Math.PI * c.x.throttleD ** 2 / 4 / (c.intake === 'itb' ? 1 : Math.max(1, c.rows.length));
  const exitArea = Math.PI * c.exhD ** 2 / 4;
  const n = Math.round(720 / stepDeg);
  const volumes = new Float64Array(n + 1), ai = new Float64Array(n), ae = new Float64Array(n), burn = new Float64Array(n);
  const speed = c.stroke * rpm / 30;
  const duration = (c.fuel.diesel ? 49 + rpm / 150 : 30 + rpm / 700) / (c.fuel.diesel ? 1 : c.fuel.flame);
  // Wiebe CA50 is near 46.5% of duration. Place unretarded SI CA50 near
  // 8 degrees ATDC, not at TDC; knock retard then moves it later.
  const start = c.fuel.diesel ? 360 - 8 - c.x.dieselTiming : 368 - duration * 0.48 + boundary.knockRetard - (c.timing - 0.25) * 6;
  for (let i = 0; i <= n; i++) {
    const deg = i * stepDeg;
    volumes[i] = cylinderVolume(c, deg);
    if (i === n) break;
    ai[i] = valveArea(c, valveLift(deg + stepDeg / 2, cam.intakeCentre, cam.intakeDuration, cam.lift), false);
    ae[i] = valveArea(c, valveLift(deg + stepDeg / 2, cam.exhaustCentre, cam.exhaustDuration, cam.lift), true);
    burn[i] = wiebe((deg + stepDeg - start) / duration) - wiebe((deg - start) / duration);
  }
  // 0° firing TDC, 180° expansion BDC, 360° exchange TDC, 540° intake BDC, 720° firing TDC.
  // Integrate combustion across the periodic boundary by rotating the Wiebe release 360° below.
  let heat = 0, work = 0, charge = 0, prevWork = 0, prevCharge = 0, error = 1, cycles = 0;
  let samples: CycleSample[] = [];
  let previousState: number[] = [];
  const nodes = [cylinder, runner, plenum, exhaust, collector];
  for (let cycle = 0; cycle < maxCycles; cycle++) {
    samples = [{ angleDeg: 0, volumeM3: cylinder.volume, pressurePa: cylinder.pressure, temperatureK: cylinder.temperature, massKg: cylinder.mass, intakePressurePa: runner.pressure, exhaustPressurePa: exhaust.pressure }]; work = 0;
    for (let i = 0; i < n; i++) {
      const deg = i * stepDeg;
      // Spark occurs near the END of the compression stroke (720°); burn continues through 0°.
      const bi = (i + n / 2) % n;
      if (i === Math.ceil((cam.intakeCentre + cam.intakeDuration / 2) / stepDeg)) {
        charge = cylinder.fresh;
        const fuel = charge / c.fuel.afr * Math.min(boundary.phi, c.fuel.diesel ? 1 : 1.06);
        const mapScale = c.x.map === 'eco' ? 0.85 : c.x.map === 'sport' ? 1.03 : 1;
        const cap = boundary.fuelFlowKgS / mapScale * 120 / rpm / c.cyl;
        // Retain the existing ECU full-load fuel schedule/delivery ceiling (including diesel smoke limits).
        // Air trapping, heat release and work are integrated here; no fast-model torque is used.
        const fuelMass = Math.min(fuel, cap);
        // Effective hot-gas heat release includes load-dependent dissociation/rich-charge cooling.
        // This is a global pressure correction, not a fitted rpm/engine torque curve.
        // The fast mixing window combines incomplete oxidation and late-work
        // recovery. Wiebe + p*dV already resolves the latter here: share only
        // the oxidation half, not the entire fast-model speed loss twice.
        heat = boundary.boost.fuelCut ? 0 : fuelMass * c.fuel.lhv * 1e6 * (0.91 + 0.04 * c.tune) * (c.fuel.diesel ? Math.sqrt(dieselBurnCompletion(c, rpm)) : 1 / (1 + 0.175 * (boundary.pr - 1)));
        cylinder.fresh = 0; // oxygen tracer now belongs to this combustion event
      }
      work += cylinder.resize(volumes[i + 1]);
      cylinder.energy += heat * burn[bi];
      const surface = Math.PI * c.bore ** 2 / 2 + 4 * cylinder.volume / c.bore;
      const h = (c.fuel.diesel ? 140 + 14 * speed : 205 + 14 * speed ** .8) * (cylinder.pressure / ATM) ** 0.6 * (600 / cylinder.temperature) ** 0.3;
      const wallLoss = h * surface * (cylinder.temperature - 440) * dt;
      cylinder.energy -= clamp(wallLoss, -0.05 * cylinder.energy, 0.05 * cylinder.energy);
      valveFlow(inlet, plenum, feedArea * 0.85, dt);
      // Other, phase-staggered cylinders are represented by their mean bank demand.
      const meanFlow = Math.max(0.2, charge / (inlet.mass * vd)) * inlet.mass * vd * rpm / 120;
      transfer(plenum, inlet, meanFlow * (shared - 1) * dt);
      intakePipe.step(plenum, runner, dt);
      valveFlow(runner, cylinder, ai[i], dt);
      valveFlow(cylinder, exhaust, ae[i], dt);
      exhaustPipe.step(exhaust, collector, dt);
      transfer(outlet, collector, meanFlow * (bankCylinders - 1) * dt);
      valveFlow(collector, outlet, exitArea * 0.8, dt);
      // Runner heat soak and exhaust heat rejection, conservative toward fixed wall reservoirs.
      runner.energy += runner.mass * CV * (330 - runner.temperature) * Math.min(1, dt * 8);
      exhaust.energy += exhaust.mass * CV * (650 - exhaust.temperature) * Math.min(1, dt * 12);
      if ((i + 1) % Math.round(2 / stepDeg) === 0) samples.push({ angleDeg: deg + stepDeg, volumeM3: cylinder.volume,
        pressurePa: cylinder.pressure, temperatureK: cylinder.temperature, massKg: cylinder.mass,
        intakePressurePa: runner.pressure, exhaustPressurePa: exhaust.pressure });
    }
    cycles = cycle + 1;
    const state = nodes.flatMap(g => [g.mass, g.energy]);
    state.push(intakePipe.flow, exhaustPipe.flow);
    error = Math.max(Math.abs(work - prevWork) / Math.max(1, Math.abs(work)), Math.abs(charge - prevCharge) / Math.max(1e-9, charge),
      ...state.map((x, i) => Math.abs(x - (previousState[i] ?? 0)) / Math.max(i >= nodes.length * 2 ? inlet.mass * vd * rpm / 30 : 1e-9, Math.abs(x), Math.abs(previousState[i] ?? 0))));
    prevWork = work; prevCharge = charge; previousState = state;
    if (cycles >= 3 && error < 0.01) break;
  }
  // Share hardware friction, but replace its Chen–Flynn firing-pressure term
  // with the pressure actually integrated here (never correct it using IMEP).
  const pmax = Math.max(...samples.map(s => s.pressurePa)) / 1e5;
  const fmep = Math.max(0.05, boundary.fmepBar + .0045 * (pmax - boundary.pcpBar));
  let torque = (work - fmep * 1e5 * vd) * c.cyl / (4 * Math.PI) - boundary.boost.parasiticW / (rpm * Math.PI / 30);
  torque = Math.max(0, torque);
  const mapScale = c.x.map === 'eco' ? 0.85 : c.x.map === 'sport' ? 1.03 : 1;
  torque *= mapScale;
  if (c.x.limiter === 'soft') {
    const x = clamp((rpm - c.redline + 150) / Math.max(150, c.redline * 0.03 + 150), 0, 1);
    torque *= 1 - x * x * (3 - 2 * x);
  } else if (rpm >= Math.round((c.redline + Math.max(150, c.redline * 0.03)) / 50) * 50) torque *= c.x.limiter === 'time' ? 0.08 : 0;
  if (boundary.boost.fuelCut) torque = 0;
  const ve = charge / (inlet.pressure / (R * tIn) * vd);
  return { rpm, torque, powerKw: torque * rpm / 9549, ve, indicatedWorkJ: work, frictionBar: fmep,
    cycles, converged: error < 0.01, convergenceError: error, samples };
}
