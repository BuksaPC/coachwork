import { describe, expect, it } from 'vitest';
import { ENGINE_PRESETS, buildEngineMeshes, buildFiringWaveform, engineDetails, engineParamDefs, resolveCfg, simulateEngine } from '../src/engine';
import { defaultsOf } from '../src/core/params';
import { assertValidMesh, meshBounds } from '../src/core/mesh';
import type { Values } from '../src/core/design';

const base = defaultsOf(engineParamDefs);
const sim = (v: Values = {}) => simulateEngine({ ...base, ...v });
const detail = (v: Values = {}) => engineDetails({ ...base, ...v });
const torque = (v: Values, rpm: number) => sim(v).torqueCurve.find(p => p[0] === rpm)![1];
const point = (v: Values, rpm = 4000) => detail(v).points.find(p => p.rpm === rpm)!;
const boosted: Values = { 'ind.aspiration': 'turbo', 'bottom.compression': 9, 'fuel.type': 'race110', 'ind.boost': 1.2 };
const cams: Values = { 'top.customCam': true, 'misc.redline': 9500, 'top.springs': 'race', 'bottom.pistons': 'forged', 'intake.runner': 0.2 };
const diesel = ENGINE_PRESETS.find(p => p.id === 'i6_diesel_3_0')!.values;

describe('custom engine hardware physics', () => {
  it('hides specialist controls for irrelevant hardware and fuel', () => {
    const visible = (v: Values) => engineParamDefs.filter(d => !d.visible || d.visible({ ...base, ...v })).map(d => d.id);
    expect(visible({})).not.toContain('top.lift');
    expect(visible(cams)).toContain('top.lift');
    expect(visible({})).not.toContain('diesel.railPressure');
    expect(visible(diesel)).not.toContain('ignition.knockSensor');
    expect(visible(diesel)).not.toContain('nitrous.kind');
    expect(visible({ 'layout.type': 'rotary' })).not.toContain('bottom.rodLength');
    expect(visible({ 'ind.aspiration': 'na' })).not.toContain('ind.trim');
    expect(visible({})).not.toContain('nitrous.shotKw');
    expect(visible({ 'intake.type': 'single' })).not.toContain('intake.stacks');
  });

  it('retained inactive settings do not silently affect a different hardware mode', () => {
    expect(sim({ 'top.lift': 0.018, 'top.lsa': 100 }).peakPower).toEqual(sim().peakPower);
    expect(sim({ 'bottom.rodLength': 0.22 }).size).toEqual(sim().size);
    expect(sim({ 'exh.primaryLength': 1.2, 'exh.primaryDiameter': 0.08 }).peakPower).toEqual(sim().peakPower);
    expect(sim({ 'layout.type': 'inline', 'exh.crossover': 'x_pipe' }).peakPower).toEqual(sim().peakPower);
    expect(sim({ 'intake.type': 'single', 'intake.stacks': true }).peakPower).toEqual(sim().peakPower);
    expect(sim({ 'nitrous.shotKw': 200 }).peakPower).toEqual(sim().peakPower);
  });

  it('rod length sets deck packaging, dwell/peak speed, side friction and rpm capability', () => {
    const short = { 'bottom.customRod': true, 'bottom.rodLength': 0.12 };
    const long = { 'bottom.customRod': true, 'bottom.rodLength': 0.19 };
    expect(resolveCfg(long).deck).toBeCloseTo(0.19 + 0.043 + 0.032);
    expect(sim(long).size[2]).toBeGreaterThan(sim(short).size[2]);
    expect(detail(long).peakPistonSpeed).toBeLessThan(detail(short).peakPistonSpeed);
    expect(detail(long).mechLimit).toBeGreaterThan(detail(short).mechLimit);
    expect(sim(long).friction).toBeLessThan(sim(short).friction);
    expect(sim(long).massKg).toBeGreaterThan(sim(short).massKg);
    expect(sim({ 'bottom.crankPreset': 'stroker' }).displacementL).toBeCloseTo(sim().displacementL * 1.1, 2);
    expect(sim({ 'bottom.crankPreset': 'destroked' }).displacementL).toBeCloseTo(sim().displacementL * 0.9, 2);
    expect(detail({ 'bottom.crankPreset': 'stroker' }).mechLimit).toBeLessThan(detail().mechLimit);
  });

  it('piston skirts, ring tension and balance shafts incur real friction and mass costs', () => {
    expect(sim({ 'bottom.pistonType': 'slipper' }).friction).toBeLessThan(sim().friction);
    expect(sim({ 'bottom.pistonType': 'racing' }).massKg).toBeLessThan(sim().massKg);
    expect(sim({ 'bottom.ringTension': 0.6 }).peakPower.kw).toBeGreaterThan(sim({ 'bottom.ringTension': 1.4 }).peakPower.kw);
    expect(sim({ 'bottom.balance': true }).massKg).toBeGreaterThan(sim().massKg);
    expect(sim({ 'bottom.balance': true }).friction).toBeGreaterThan(sim().friction);
  });

  it('long-duration cams move the torque/power band up and lose low-speed vacuum and economy', () => {
    const mild = { ...cams, 'top.intakeDuration': 200, 'top.exhaustDuration': 204 };
    const wild = { ...cams, 'top.intakeDuration': 270, 'top.exhaustDuration': 274 };
    expect(sim(wild).peakTorque.rpm).toBeGreaterThan(sim(mild).peakTorque.rpm);
    expect(sim(wild).peakPower.rpm).toBeGreaterThan(sim(mild).peakPower.rpm);
    expect(torque(wild, 2000)).toBeLessThan(torque(mild, 2000));
    expect(detail(wild).idleVacuumKpa).toBeLessThan(detail(mild).idleVacuumKpa);
    expect(sim(wild).idleRPM).toBeGreaterThan(sim(mild).idleRPM);
    expect(sim(wild).fuelUse!.mixed).toBeGreaterThan(sim(mild).fuelUse!.mixed);
    expect(detail(wild).emissionsIndex).toBeGreaterThan(detail(mild).emissionsIndex);
  });

  it('LSA determines overlap, lift trades flow for float, springs raise the float limit', () => {
    const narrow = { ...cams, 'top.lsa': 100, 'top.intakeDuration': 250, 'top.exhaustDuration': 254 };
    const wide = { ...narrow, 'top.lsa': 120 };
    expect(detail(narrow).overlapDeg).toBeGreaterThan(detail(wide).overlapDeg);
    expect(detail(narrow).idleVacuumKpa).toBeLessThan(detail(wide).idleVacuumKpa);
    expect(torque(narrow, 2000)).toBeLessThan(torque(wide, 2000));
    expect(detail({ ...cams, 'top.lift': 0.016 }).floatLimit).toBeLessThan(detail({ ...cams, 'top.lift': 0.008 }).floatLimit);
    expect(detail({ ...cams, 'top.lift': 0.016, 'top.springs': 'race' }).floatLimit).toBeGreaterThan(detail({ ...cams, 'top.lift': 0.016, 'top.springs': 'stock' }).floatLimit);
    expect(point({ ...cams, 'top.lift': 0.014 }, 7000).ve).toBeGreaterThan(point({ ...cams, 'top.lift': 0.006 }, 7000).ve);
    expect(detail({ ...cams, 'top.exhaustDuration': 280 }).overlapDeg).toBeGreaterThan(detail(cams).overlapDeg);
  });

  it('VVT phasing widens the cam band and VVL changes lobe only at its configured switch', () => {
    const vvt = { ...cams, 'top.vvt': 'both', 'top.intakeDuration': 260 };
    expect(torque({ ...vvt, 'top.vvtRange': 60 }, 2500)).toBeGreaterThan(torque({ ...vvt, 'top.vvtRange': 0 }, 2500));
    const vvl = { ...cams, 'top.vvl': true, 'top.intakeDuration': 240 };
    expect(point({ ...vvl, 'top.vvlRpm': 3500 }, 4500).ve).not.toBe(point({ ...vvl, 'top.vvlRpm': 6000 }, 4500).ve);
  });

  it('runner resonance, runner/throttle restriction, stacks, plenum and cold air change filling', () => {
    expect(sim({ 'intake.runner': 0.5 }).peakTorque.rpm).toBeLessThan(sim({ 'intake.runner': 0.15 }).peakTorque.rpm);
    expect(sim({ 'intake.runnerDiameter': 0.05 }).peakPower.kw).toBeGreaterThan(sim({ 'intake.runnerDiameter': 0.025 }).peakPower.kw);
    expect(sim({ 'intake.throttleDiameter': 0.08 }).peakPower.kw).toBeGreaterThan(sim({ 'intake.throttleDiameter': 0.03 }).peakPower.kw);
    expect(sim({ 'intake.type': 'itb', 'intake.stacks': true }).peakPower.kw).toBeGreaterThan(sim({ 'intake.type': 'itb' }).peakPower.kw);
    expect(point({ 'intake.plenum': 1 }).ve).toBeGreaterThan(point({ 'intake.plenum': 0.1 }).ve);
    expect(sim({ 'intake.coldAir': true }).peakPower.kw).toBeGreaterThan(sim().peakPower.kw);
    expect(sim({ 'intake.temperature': 10 }).peakPower.kw).toBeGreaterThan(sim({ 'intake.temperature': 50 }).peakPower.kw);
    expect(sim({ 'intake.filter': 'foam' }).peakPower.kw).toBeGreaterThan(sim({ 'intake.filter': 'paper' }).peakPower.kw);
    const v8 = { 'layout.type': 'v', 'layout.cylinders': 8 };
    expect(torque({ ...v8, 'intake.manifold': 'dual_plane' }, 2000)).toBeGreaterThan(torque(v8, 2000));
    expect(torque({ ...v8, 'intake.manifold': 'dual_plane' }, 6500)).toBeLessThan(torque(v8, 6500));
  });

  it('large/short header primaries raise the tuned rpm, staged collectors favour midrange', () => {
    const h = { 'exh.manifold': 'long' };
    expect(sim({ ...h, 'exh.primaryDiameter': 0.055 }).peakTorque.rpm).toBeGreaterThan(sim({ ...h, 'exh.primaryDiameter': 0.03 }).peakTorque.rpm);
    expect(sim({ ...h, 'exh.primaryLength': 0.9 }).peakTorque.rpm).toBeLessThan(sim({ ...h, 'exh.primaryLength': 0.3 }).peakTorque.rpm);
    expect(torque({ ...h, 'exh.collector': 'tri_y' }, 2500)).toBeGreaterThan(torque({ ...h, 'exh.collector': '4_1' }, 2500));
    expect(torque({ ...h, 'exh.collector': '4_2_1' }, 2500)).toBeGreaterThan(torque({ ...h, 'exh.collector': '4_1' }, 2500));
  });

  it('exhaust treatment restricts flow and bank crossovers affect torque and sound', () => {
    expect(point({ 'exh.catType': 'oem' }).backPressureBar).toBeGreaterThan(point({ 'exh.catType': 'high_flow' }).backPressureBar);
    expect(sim({ 'exh.catType': 'none' }).peakPower.kw).toBeGreaterThan(sim().peakPower.kw);
    expect(point({ 'exh.diameter': 0.04 }).backPressureBar).toBeGreaterThan(point({ 'exh.diameter': 0.08 }).backPressureBar);
    expect(sim({ 'exh.muffler': 'none' }).peakPower.kw).toBeGreaterThan(sim().peakPower.kw);
    const v = { 'layout.type': 'v', 'layout.cylinders': 8, 'exh.manifold': 'long' };
    expect(torque({ ...v, 'exh.crossover': 'h_pipe' }, 2000)).toBeGreaterThan(torque(v, 2000));
    expect(torque({ ...v, 'exh.crossover': 'x_pipe' }, 6000)).toBeGreaterThan(torque(v, 6000));
    const a = buildFiringWaveform(sim(v), v), b = buildFiringWaveform(sim(v), { ...v, 'exh.crossover': 'x_pipe' });
    expect(Array.from(a.real)).not.toEqual(Array.from(b.real));
  });

  it('injector flow/count/pressure and pump delivery impose hard power ceilings', () => {
    const small = { ...boosted, 'fuel.injectorSize': 100 };
    expect(sim(small).peakPower.kw).toBeLessThan(sim(boosted).peakPower.kw * 0.6);
    expect(sim(small).warnings.join(' ')).toMatch(/injector.*pump.*lean/i);
    expect(sim({ ...small, 'fuel.injectorCount': 8 }).peakPower.kw).toBeGreaterThan(sim(small).peakPower.kw);
    expect(sim({ ...small, 'fuel.pressure': 6 }).peakPower.kw).toBeGreaterThan(sim(small).peakPower.kw);
    expect(sim({ ...boosted, 'fuel.pump': 20 }).peakPower.kw).toBeLessThan(sim(boosted).peakPower.kw * 0.5);
    expect(point(small).fuelDelivery).toBeLessThan(1);
    const capped = { ...boosted, 'ecu.map': 'sport', 'fuel.pump': 20 };
    expect(Math.max(...detail(capped).points.map(p => p.fuelFlowKgS))).toBeLessThanOrEqual(20 * 0.745 / 3600 + 1e-9);
  });

  it('richer WOT lambda cools knock but consumes more fuel; overly rich mixtures lose power', () => {
    const hot = { ...boosted, 'fuel.type': 'gas95', 'bottom.compression': 10.5 };
    const rich = { ...hot, 'fuel.lambda': 0.85 };
    expect(point(rich).knockRetard).toBeLessThan(point(hot).knockRetard);
    expect(sim(rich).fuelUse!.mixed).toBeGreaterThan(sim(hot).fuelUse!.mixed);
    expect(point(rich).fuelFlowKgS).toBeGreaterThan(point(hot).fuelFlowKgS);
    expect(sim({ ...boosted, 'fuel.lambda': 0.65 }).peakPower.kw).toBeLessThan(sim({ ...boosted, 'fuel.lambda': 0.9 }).peakPower.kw);
  });

  it('diesel rail atomisation, timing, VGT and aftertreatment have distinct effects', () => {
    expect(sim({ ...diesel, 'diesel.railPressure': 2400 }).peakPower.kw).toBeGreaterThan(sim({ ...diesel, 'diesel.railPressure': 600 }).peakPower.kw);
    expect(sim({ ...diesel, 'diesel.timing': 2 }).peakPower.kw).toBeGreaterThan(sim({ ...diesel, 'diesel.timing': -8 }).peakPower.kw);
    expect(point({ ...diesel, 'diesel.vgt': true }, 2000).boost.pr).toBeGreaterThan(point(diesel, 2000).boost.pr);
    expect(sim({ ...diesel, 'diesel.egr': 0.3 }).fuelUse!.cruise100).toBeGreaterThan(sim(diesel).fuelUse!.cruise100);
    expect(detail({ ...diesel, 'diesel.egr': 0.3 }).emissionsIndex).toBeLessThan(detail(diesel).emissionsIndex);
    expect(sim({ ...diesel, 'diesel.dpf': true }).peakPower.kw).toBeLessThan(sim(diesel).peakPower.kw);
    expect(point({ ...diesel, 'diesel.dpf': true }).backPressureBar).toBeGreaterThan(point(diesel).backPressureBar);
    expect(detail({ ...diesel, 'diesel.dpf': true }).emissionsIndex).toBeLessThan(detail(diesel).emissionsIndex);
    expect(sim({ ...diesel, 'ignition.knockSensor': false, 'nitrous.kind': 'wet' }).nitrous).toBeUndefined();
  });

  it('timing and knock sensing trade protected output for detonation life; coils matter at high rpm', () => {
    const hot = { ...boosted, 'fuel.type': 'gas91', 'bottom.compression': 12 };
    expect(point(hot).knockRetard).toBeGreaterThan(0);
    expect(point({ ...hot, 'ignition.knockSensor': false }).knockRetard).toBe(0);
    expect(sim({ ...hot, 'ignition.knockSensor': false }).reliability).toBeLessThan(sim(hot).reliability);
    expect(point({ ...hot, 'fuel.timing': 0.8 }).knockDeficit).toBeGreaterThan(point({ ...hot, 'fuel.timing': -0.3 }).knockDeficit);
    expect(sim({ 'ignition.coil': 'distributor' }).peakPower.kw).toBeLessThan(sim({ 'ignition.coil': 'coil_on_plug' }).peakPower.kw);
  });

  it('compressor trim, A/R, spring and rpm-based electronic targets alter boost', () => {
    expect(sim({ ...boosted, 'ind.trim': 75 }).turbo!.spoolFactor).toBeLessThan(sim({ ...boosted, 'ind.trim': 35 }).turbo!.spoolFactor);
    expect(point({ ...boosted, 'ind.turboAR': 0.4 }, 2500).boost.pr).toBeGreaterThan(point({ ...boosted, 'ind.turboAR': 1.2 }, 2500).boost.pr);
    expect(sim({ ...boosted, 'ind.controller': false, 'ind.wastegateSpring': 0.3 }).turbo!.maxBoostBar).toBeLessThan(sim(boosted).turbo!.maxBoostBar);
    expect(sim({ ...boosted, 'ind.controller': false, 'ind.wastegateSpring': 0.8 }).peakPower.kw).toBeGreaterThan(sim({ ...boosted, 'ind.controller': false, 'ind.wastegateSpring': 0.3 }).peakPower.kw);
    expect(point({ ...boosted, 'ind.lowBoost': 0.5 }, 3000).pr).toBeLessThan(point(boosted, 3000).pr);
    expect(point({ ...boosted, 'ind.highBoost': 0.5 }, 6500).pr).toBeLessThan(point(boosted, 6500).pr);
  });

  it('intercooling reduces charge heat, pipe volume slows response, BOV and anti-lag affect life', () => {
    expect(point({ ...boosted, 'ind.icEfficiency': 1.2 }).boost.t3).toBeLessThan(point({ ...boosted, 'ind.icEfficiency': 0.5 }).boost.t3);
    expect(point({ ...boosted, 'ind.intercoolerSize': 2 }).boost.t3).toBeLessThan(point({ ...boosted, 'ind.intercoolerSize': 0.5 }).boost.t3);
    expect(sim({ ...boosted, 'ind.chargeVolume': 15 }).turbo!.spoolFactor).toBeLessThan(sim({ ...boosted, 'ind.chargeVolume': 1 }).turbo!.spoolFactor);
    expect(sim({ ...boosted, 'ind.bov': false }).reliability).toBeLessThan(sim(boosted).reliability);
    expect(point({ ...boosted, 'ind.antiLag': true }, 2500).boost.pr).toBeGreaterThan(point(boosted, 2500).boost.pr);
    expect(sim({ ...boosted, 'ind.antiLag': true }).reliability).toBeLessThan(sim(boosted).reliability);
    const blower = { 'ind.aspiration': 'roots', 'ind.blowerSize': 0.8, 'ind.boost': 1.5, 'fuel.type': 'race110' };
    expect(sim({ ...blower, 'ind.blowerPulley': 3 }).supercharger!.maxBoostBar).toBeGreaterThan(sim({ ...blower, 'ind.blowerPulley': 1.5 }).supercharger!.maxBoostBar);
  });

  it('nitrous adds the rated kW only above activation and needs fuel and sensible timing', () => {
    const plain = { 'fuel.type': 'race110' };
    for (const kind of ['dry', 'wet', 'direct_port']) {
      const v = { ...plain, 'nitrous.kind': kind, 'nitrous.shotKw': 40, 'nitrous.minRpm': 3500 };
      expect(sim(v).peakPower.kw - sim(plain).peakPower.kw).toBeCloseTo(kind === 'dry' ? 39.2 : 40, 0);
      expect(torque(v, 3000)).toBe(torque(plain, 3000));
      expect(sim(v).nitrous).toEqual({ kind, shotKw: 40, bottleKg: 4.5, minRpm: 3500, massKg: expect.any(Number) }); // massKg: audit #10 metadata
      expect(sim(v).reliability).toBeLessThan(sim(plain).reliability);
    }
    const wet = { ...plain, 'nitrous.kind': 'wet' };
    expect(detail({ ...wet, 'nitrous.bottleKg': 9 }).nitrousDurationSeconds).toBeCloseTo(detail(wet).nitrousDurationSeconds * 2);
    expect(sim({ ...wet, 'nitrous.bottleKg': 9 }).peakPower.kw).toBe(sim(wet).peakPower.kw);
    expect(sim({ ...wet, 'nitrous.bottleKg': 9 }).massKg).toBeGreaterThan(sim(wet).massKg);
    expect(sim({ ...wet, 'fuel.timing': 0.9, 'fuel.pump': 20 }).warnings.join(' ')).toMatch(/nitrous detonation/i);
  });

  it('flywheel and lightweight pulley affect inertia/rev response, never steady-state peak power', () => {
    expect(sim({ 'misc.flywheel': 20 }).inertia).toBeGreaterThan(sim({ 'misc.flywheel': 3 }).inertia);
    expect(sim({ 'misc.flywheel': 20 }).peakPower.kw).toBe(sim({ 'misc.flywheel': 3 }).peakPower.kw);
    expect(sim({ 'misc.lightPulley': true }).inertia).toBeLessThan(sim().inertia);
    expect(sim({ 'misc.lightPulley': true }).peakPower.kw).toBe(sim().peakPower.kw);
  });

  it('oil viscosity trades friction for protection; cooler, sump, radiator and fan change thermal capability', () => {
    expect(sim({ 'misc.oilViscosity': 60 }).friction).toBeGreaterThan(sim({ 'misc.oilViscosity': 10 }).friction);
    expect(sim({ 'misc.oilViscosity': 10 }).peakPower.kw).toBeGreaterThan(sim({ 'misc.oilViscosity': 60 }).peakPower.kw);
    expect(sim({ 'misc.oilViscosity': 10 }).reliability).toBeLessThan(sim({ 'misc.oilViscosity': 30 }).reliability);
    expect(sim({ 'misc.oilCooler': true }).thermal.oilLitres).toBeGreaterThan(sim().thermal.oilLitres);
    expect(sim({ 'misc.lube': 'dry' }).size[2]).toBeLessThan(sim().size[2]);
    expect(sim({ 'misc.lube': 'dry' }).peakPower.kw).toBeGreaterThan(sim().peakPower.kw);
    expect(sim({ 'misc.radiator': 2 }).thermal.radiatorArea).toBeGreaterThan(sim({ 'misc.radiator': 0.5 }).thermal.radiatorArea);
    expect(sim({ ...boosted, 'misc.radiator': 0.3 }).warnings.join(' ')).toMatch(/overheat/i);
    expect(sim({ 'misc.electricFan': false }).warnings.join(' ')).toMatch(/traffic/i);
  });

  it('ECU limiter/launch/maps are exported and limiter shapes differ above redline', () => {
    const v = { ...boosted, 'ecu.launchRpm': 3500, 'ind.antiLag': true, 'ecu.limiter': 'time' };
    expect(sim(v).ecu).toMatchObject({ launchControlRpm: 3500, revLimiter: 'time', antiLag: true });
    expect(sim().ecu!.maps!.map(m => m.name)).toEqual(['eco', 'normal', 'sport']);
    expect(sim({ 'ecu.map': 'eco' }).ecu!.maps!.find(m => m.name === 'eco')!.torqueScale).toBe(1);
    expect(sim({ 'ecu.map': 'eco' }).peakPower.kw).toBeLessThan(sim().peakPower.kw);
    expect(sim({ 'ecu.map': 'sport' }).peakPower.kw).toBeGreaterThan(sim().peakPower.kw);
    expect(torque({ 'ecu.limiter': 'soft' }, 6750)).toBeLessThan(torque({}, 6750));
    expect(torque({ 'ecu.limiter': 'hard' }, 7250)).toBe(0);
    expect(torque({ 'ecu.limiter': 'time' }, 7250)).toBeGreaterThan(0);
    expect(sim({ 'misc.tune': 1 }).peakPower.kw).toBeGreaterThan(sim({ 'misc.tune': 0.6 }).peakPower.kw);
  });

  it('reports BSFC-derived reference consumption in volume or CNG mass without hybrid/nitrous double counting', () => {
    for (const p of ENGINE_PRESETS.filter(p => p.values.type !== 'electric')) {
      const s = simulateEngine(p.values);
      expect(s.warnings, p.id).toEqual([]);
      expect(s.fuelUse!.cruise100, p.id).toBeGreaterThan(2);
      expect(s.fuelUse!.mixed, p.id).toBeGreaterThan(s.fuelUse!.cruise100);
    }
    const cng = sim({ 'fuel.type': 'cng' });
    expect(cng.fuelUse!.cruise100).toBeGreaterThan(2);
    expect(cng.fuelUse!.cruise100).toBeLessThan(10);
  });
});

describe('custom engine hardware meshes', () => {
  it('renders hardware options with matched bounds and valid meshes', () => {
    const v = { ...boosted, 'intake.type': 'itb', 'intake.stacks': true, 'nitrous.kind': 'direct_port', 'misc.oilCooler': true, 'misc.lube': 'dry', 'exh.manifold': 'long', 'exh.collector': 'tri_y' };
    const meshes = buildEngineMeshes(v);
    for (const m of meshes) assertValidMesh(m);
    const names = meshes.map(m => m.name).join(' ');
    for (const group of ['nitrous_bottle', 'nitrous_solenoid', 'nitrous_port_line', 'dry_sump_pump', 'oil_cooler']) expect(names).toContain(group);
    const bounds = meshBounds(meshes), spec = sim(v);
    expect(bounds.min[2]).toBeCloseTo(0, 5);
    for (let i = 0; i < 3; i++) expect(bounds.max[i] - bounds.min[i]).toBeCloseTo(spec.size[i], 3);
    expect(spec.massKg).toBeGreaterThan(sim(boosted).massKg);
  });

  it('changes geometry for stacks, collectors, turbo/core size, pulley and oil/nitrous hardware', () => {
    const signature = (v: Values) => buildEngineMeshes(v).map(m => `${m.name}:${Array.from(m.positions).join(',')}`).join('|');
    const variants: [Values, Values][] = [
      [{ 'intake.type': 'itb' }, { 'intake.type': 'itb', 'intake.stacks': true }],
      [{ 'exh.manifold': 'long' }, { 'exh.manifold': 'long', 'exh.collector': '4_2_1' }],
      [boosted, { ...boosted, 'ind.turboSize': 0.075 }],
      [boosted, { ...boosted, 'ind.intercoolerSize': 2 }],
      [{ 'ind.aspiration': 'roots' }, { 'ind.aspiration': 'roots', 'ind.blowerPulley': 3 }],
      [{}, { 'misc.oilCooler': true }], [{}, { 'nitrous.kind': 'wet' }]
    ];
    for (const [a, b] of variants) expect(signature(a)).not.toBe(signature(b));
  });
});
