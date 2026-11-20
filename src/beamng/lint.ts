/**
 * lintVehicle: loads the generated files back (as BeamNG would) and checks them.
 */
import type { BeamNGVehicle, Issue } from '../core/contracts';
import type { Vec3 } from '../core/mesh';
import { DT, stabilityIndex, v3 } from './ctx';
import { generatedWheelMass, loadVehicle, type LoadedVehicle } from './jbeam';
import { lintElectric } from './lint-electric';

const DEVICE_TYPES = new Set([
  'combustionEngine',
  'electricMotor',
  'frictionClutch',
  'viscousClutch',
  'torqueConverter',
  'manualGearbox',
  'sequentialGearbox',
  'dctGearbox',
  'automaticGearbox',
  'cvtGearbox',
  'differential',
  'shaft',
  'splitShaft',
  'rangeBox',
  'torsionReactor'
]);
const GEARBOXES = new Set(['manualGearbox', 'sequentialGearbox', 'dctGearbox', 'automaticGearbox', 'cvtGearbox']);

export function defaultConfig(files: Record<string, string>): string | undefined {
  if ('default.pc' in files) return 'default.pc';
  return Object.keys(files).find((f) => f.endsWith('.pc'));
}

export function vehicleMass(vehicle: BeamNGVehicle, configPath = defaultConfig(vehicle.files)) {
  return massOf(loadVehicle(vehicle.files, configPath));
}

export function fuelKgOf(lv: LoadedVehicle): number {
  let kg = 0;
  for (const es of lv.energyStorage) {
    if (es.type !== 'fuelTank') continue;
    const t = lv.sections[es.name];
    if (!t) continue;
    const litres = Number(t.startingFuelCapacity ?? t.fuelCapacity ?? 0);
    kg += litres * (t.energyType === 'diesel' ? 0.84 : 0.74);
  }
  return kg;
}

export function massOf(lv: LoadedVehicle): { totalKg: number; cg: Vec3; frontFraction: number; wheelKg: number; fuelKg: number } {
  let m = 0;
  let c: Vec3 = [0, 0, 0];
  for (const n of lv.nodes.values()) {
    m += n.mass;
    c = v3.add(c, v3.scale(n.pos, n.mass));
  }
  let wheelKg = 0;
  for (const w of lv.wheels) {
    const g = generatedWheelMass(w);
    const a = lv.nodes.get(w.node1),
      b = lv.nodes.get(w.node2);
    if (!a || !b) continue;
    const wm = g.tire + g.hub;
    wheelKg += wm;
    m += wm;
    c = v3.add(c, v3.scale(v3.scale(v3.add(a.pos, b.pos), 0.5), wm));
  }
  const fuelKg = fuelKgOf(lv);
  const fuelNodes = [...lv.nodes.values()].filter((n) => n.engineGroups.includes('fuel'));
  for (const n of fuelNodes) {
    c = v3.add(c, v3.scale(n.pos, fuelKg / fuelNodes.length));
  }
  if (fuelNodes.length) m += fuelKg;
  const cg = v3.scale(c, 1 / Math.max(1e-6, m));
  const fy = lv.wheels.filter((w) => w.name.startsWith('F')).map((w) => lv.nodes.get(w.node1)?.pos[1] ?? 0);
  const ry = lv.wheels.filter((w) => w.name.startsWith('R')).map((w) => lv.nodes.get(w.node1)?.pos[1] ?? 0);
  const yf = fy.length ? fy.reduce((a, b) => a + b, 0) / fy.length : -1;
  const yr = ry.length ? ry.reduce((a, b) => a + b, 0) / ry.length : 1;
  const frontFraction = (yr - cg[1]) / Math.max(0.1, yr - yf);
  return { totalKg: m, cg, frontFraction, wheelKg, fuelKg };
}

export function lintVehicle(vehicle: BeamNGVehicle): Issue[] {
  const issues: Issue[] = [];
  const err = (where: string, message: string) => issues.push({ level: 'error', where, message });
  const warn = (where: string, message: string) => issues.push({ level: 'warning', where, message });
  const files = vehicle.files;
  for (const [path, text] of Object.entries(files)) {
    if (!/\.(jbeam|pc|json)$/.test(path)) continue;
    try {
      JSON.parse(text);
    } catch (e) {
      err(path, `not valid JSON: ${(e as Error).message}`);
    }
  }
  if (!('info.json' in files)) err('info.json', 'missing');
  const configs = Object.keys(files).filter((f) => f.endsWith('.pc'));
  if (!configs.length) warn('configs', 'no .pc configuration');
  const main = defaultConfig(files);
  for (const cfg of configs.length ? configs : [undefined]) {
    const lv = loadVehicle(files, cfg);
    const tag = cfg ?? 'default slots';
    if (cfg && !(`info_${cfg.replace(/\.pc$/, '')}.json` in files)) warn(cfg, 'no matching info_<config>.json');
    // full checks for the default configuration; the others mostly differ by the engine part
    lintLoaded(lv, tag, err, warn, cfg === main || !cfg);
  }
  // every mesh has a flexbody in some part
  const all = new Set<string>();
  for (const [path, text] of Object.entries(files))
    if (path.endsWith('.jbeam'))
      try {
        for (const part of Object.values(JSON.parse(text) as Record<string, Record<string, unknown>>)) {
          const fb = part.flexbodies;
          if (Array.isArray(fb)) for (const r of fb.slice(1)) if (Array.isArray(r)) all.add(String(r[0]));
        }
      } catch {
        /* reported above */
      }
  for (const mesh of Object.keys(vehicle.flexbodies)) if (!all.has(mesh)) err('flexbodies', `mesh ${mesh} has no flexbody row`);
  // de-duplicate identical messages from several configs
  const seen = new Set<string>();
  return issues.filter((i) => {
    const k = `${i.level}|${i.where}|${i.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

type Report = (where: string, message: string) => void;

function lintLoaded(lv: LoadedVehicle, tag: string, err: Report, warn: Report, full: boolean): void {
  lintElectric(lv, err);
  for (const e of lv.errors) err(`${tag}: ${e.where}`, e.message);
  const has = (id: unknown) => typeof id === 'string' && lv.nodes.has(id);

  // references, zero length, duplicates
  const pairs = new Map<string, number>();
  for (const b of lv.beams) {
    if (!has(b.a) || !has(b.b)) {
      if (!b.optional) err(`${b.part}.${b.section}`, `beam ${b.a}-${b.b} references a missing node`);
      continue;
    }
    const L = v3.dist(lv.nodes.get(b.a)!.pos, lv.nodes.get(b.b)!.pos);
    if (b.a === b.b || L < 0.001) err(`${b.part}.${b.section}`, `zero-length beam ${b.a}-${b.b}`);
    else if (L < 0.01) warn(`${b.part}.${b.section}`, `very short beam ${b.a}-${b.b} (${(L * 1000).toFixed(1)} mm)`);
    for (const [k, v] of Object.entries({ k: b.k, c: b.c, deform: b.deform, strength: b.strength, precompression: b.precompression }))
      if (!Number.isFinite(v)) err(`${b.part}.${b.section}`, `beam ${b.a}-${b.b} has a non-numeric ${k}`);
    if (b.k > 0 && b.section === 'beams') {
      const key = [b.a, b.b].sort().join('|');
      pairs.set(key, (pairs.get(key) ?? 0) + 1);
    }
    if (b.kind === 'HYDRO' && b.factor === undefined) warn(`${b.part}.hydros`, `hydro ${b.a}-${b.b} has no factor`);
  }
  for (const [k, n] of pairs) if (n > 1) warn('beams', `duplicate beam ${k.replace('|', '-')} (${n}×)`);
  for (const t of lv.triangles) {
    if (![t.a, t.b, t.c].every(has)) {
      err(`${t.part}.triangles`, `triangle ${t.a}-${t.b}-${t.c} references a missing node`);
      continue;
    }
    const [a, b, c] = [t.a, t.b, t.c].map((id) => lv.nodes.get(id)!.pos);
    if (v3.len(v3.cross(v3.sub(b, a), v3.sub(c, a))) < 1e-6) warn(`${t.part}.triangles`, `degenerate triangle ${t.a}-${t.b}-${t.c}`);
  }
  for (const tb of lv.torsionbars) if (!tb.ids.every(has)) err(`${tb.part}.torsionbars`, `torsionbar ${tb.ids.join('-')} references a missing node`);

  for (const [name, r] of Object.entries(lv.rails)) {
    if (r.links.length < 2) err(`${r.part}.rails`, `rail ${name} needs at least two link nodes`);
    for (const id of r.links) if (!has(id)) err(`${r.part}.rails`, `rail ${name} references missing node ${id}`);
  }
  for (const sn of lv.slidenodes) {
    if (!has(sn.node)) err(`${sn.part}.slidenodes`, `slidenode ${sn.node} is not a node`);
    if (!lv.rails[sn.rail]) err(`${sn.part}.slidenodes`, `slidenode ${sn.node} uses unknown rail ${sn.rail}`);
  }

  // stability at 2000 Hz
  if (full) {
    for (const n of lv.nodes.values()) if (n.mass < 0.1) warn(`${n.part}.nodes`, `node ${n.id} weighs ${n.mass} kg (very light nodes destabilise beams)`);
    for (const b of lv.beams) {
      const na = lv.nodes.get(b.a),
        nb = lv.nodes.get(b.b);
      if (!na || !nb) continue;
      const inv = 1 / na.mass + 1 / nb.mass;
      const k = b.kind === 'BOUNDED' ? Math.max(b.k, b.limitK) : b.k;
      const c = Math.max(b.c, b.cRebound, b.kind === 'BOUNDED' ? Math.max(b.limitC, b.limitCRebound) : 0);
      const w = Math.sqrt(k * inv) * DT;
      const z = c * inv * DT;
      if (w > 1.9 || z > 1.9) err(`${b.part}.${b.section}`, `beam ${b.a}-${b.b} is unstable at 2000 Hz (ω·dt=${w.toFixed(2)}, c·dt/μ=${z.toFixed(2)})`);
      else if (w > 1.3 || z > 1.3) warn(`${b.part}.${b.section}`, `beam ${b.a}-${b.b} is close to the 2000 Hz limit (ω·dt=${w.toFixed(2)}, c·dt/μ=${z.toFixed(2)})`);
    }
    const s = stabilityIndex(
      lv.nodes,
      lv.beams
        .filter((b) => has(b.a) && has(b.b))
        .map((b) => ({
          a: b.a,
          b: b.b,
          k: b.kind === 'BOUNDED' ? Math.max(b.k, b.limitK) : b.k,
          c: Math.max(b.c, b.cRebound, b.kind === 'BOUNDED' ? Math.max(b.limitC, b.limitCRebound) : 0)
        }))
    );
    let worst = 0,
      worstId = '';
    for (const [id, v] of s)
      if (v > worst) {
        worst = v;
        worstId = id;
      }
    const bad = [...s].filter(([, v]) => v > 0.95).map(([id]) => id);
    if (bad.length) err('stability', `${bad.length} node(s) exceed the explicit-integration limit at 2000 Hz, e.g. ${bad.slice(0, 5).join(', ')}`);
    else if (worst > 0.85) warn('stability', `node ${worstId} has stability index ${worst.toFixed(2)} (limit 1.0)`);
  }

  // groups and flexbodies
  const groups = new Map<string, number>();
  for (const n of lv.nodes.values()) for (const g of n.groups) groups.set(g, (groups.get(g) ?? 0) + 1);
  for (const w of lv.wheels) {
    const rays = Number(w.props.numRays ?? 10);
    groups.set(w.hubGroup, (groups.get(w.hubGroup) ?? 0) + rays * 2);
    groups.set(w.group, (groups.get(w.group) ?? 0) + rays * 2);
  }
  for (const f of lv.flexbodies) {
    if (!f.groups.length) err(`${f.part}.flexbodies`, `${f.mesh} has no node group`);
    const total = f.groups.reduce((a, g) => a + (groups.get(g) ?? 0), 0);
    for (const g of f.groups) if (!groups.has(g)) err(`${f.part}.flexbodies`, `${f.mesh} uses node group "${g}" which has no nodes`);
    if (total > 0 && total < 3) warn(`${f.part}.flexbodies`, `${f.mesh}: groups have only ${total} node(s); flexbodies need at least 3`);
  }

  // wheels
  if (lv.wheels.length < 3) err('pressureWheels', `only ${lv.wheels.length} wheel(s)`);
  const wheelNames = new Set<string>();
  for (const w of lv.wheels) {
    const where = `${w.part}.pressureWheels`;
    if (wheelNames.has(w.name)) err(where, `duplicate wheel ${w.name}`);
    wheelNames.add(w.name);
    if (!has(w.node1) || !has(w.node2)) {
      err(where, `wheel ${w.name} axle nodes missing`);
      continue;
    }
    if (!has(w.nodeArm)) err(where, `wheel ${w.name} nodeArm ${w.nodeArm} missing`);
    for (const k of ['torqueCoupling:', 'torqueArm:', 'torqueArm2:', 'steerAxisUp:', 'steerAxisDown:']) if (k in w.props && !has(w.props[k])) err(where, `wheel ${w.name} ${k} ${String(w.props[k])} missing`);
    const a = lv.nodes.get(w.node1)!.pos,
      b = lv.nodes.get(w.node2)!.pos;
    if (v3.dist(a, b) < 0.05) err(where, `wheel ${w.name} axle nodes are only ${v3.dist(a, b).toFixed(3)} m apart`);
    const expect = Math.sign(b[0] - a[0]);
    if (w.wheelDir !== expect) err(where, `wheel ${w.name} wheelDir ${w.wheelDir} does not match its axle direction (expected ${expect})`);
    const rays = Number(w.props.numRays);
    if (!Number.isInteger(rays) || rays % 2 || rays < 6) err(where, `wheel ${w.name} numRays must be even (got ${rays})`);
    const r = Number(w.props.radius),
      hr = Number(w.props.hubRadius);
    if (!(r > 0.1) || !(hr > 0.05) || hr >= r) err(where, `wheel ${w.name} radius ${r} / hubRadius ${hr} invalid`);
    const tn = Number(w.props.nodeWeight),
      hn = Number(w.props.hubNodeWeight),
      hk = Number(w.props.hubTreadBeamSpring);
    if (full && hn > 0 && Math.sqrt((hk * 2) / hn) * DT > 1.3) warn(where, `wheel ${w.name} hub beams are stiff for ${hn} kg hub nodes`);
    if (!(tn > 0.05)) warn(where, `wheel ${w.name} tyre nodes weigh ${tn} kg`);
    if (!(Number(w.props.pressurePSI) >= 0)) err(where, `wheel ${w.name} pressurePSI is not a number`);
  }

  // powertrain
  const devs = lv.devices;
  const names = new Map<string, number>();
  for (const d of devs) names.set(d.name, (names.get(d.name) ?? 0) + 1);
  for (const [n, c] of names) if (c > 1) err('powertrain', `duplicate device name ${n}`);
  const roots = devs.filter((d) => d.input === 'dummy');
  if (roots.length < 1) err('powertrain', 'expected at least one root device (input "dummy")');
  const outputs = new Map<string, Set<number>>();
  for (const d of devs) {
    if (!DEVICE_TYPES.has(d.type)) err('powertrain', `unknown device type ${d.type}`);
    if (d.input === 'dummy') continue;
    if (!names.has(d.input)) err('powertrain', `${d.name} takes input from missing device ${d.input}`);
    const used = outputs.get(d.input) ?? new Set();
    if (used.has(d.index)) err('powertrain', `${d.input} output ${d.index} is used twice`);
    used.add(d.index);
    outputs.set(d.input, used);
  }
  // reachability / cycles
  const reach = new Set<string>();
  const walk = (n: string, depth: number) => {
    if (depth > 50) return err('powertrain', 'device chain cycle');
    reach.add(n);
    for (const d of devs) if (d.input === n) walk(d.name, depth + 1);
  };
  for (const r of roots) walk(r.name, 0);
  for (const d of devs) if (!reach.has(d.name)) err('powertrain', `${d.name} is not connected to a power source`);
  for (const d of devs) {
    if (d.type === 'differential') {
      const o = outputs.get(d.name);
      if (!o || !o.has(1) || !o.has(2)) err('powertrain', `differential ${d.name} needs outputs 1 and 2`);
      const t = d.props.diffType;
      const ok = (x: unknown) => ['open', 'lsd', 'viscous', 'locked'].includes(String(x));
      if (!(Array.isArray(t) ? t.every(ok) : ok(t))) err('powertrain', `differential ${d.name} has diffType ${JSON.stringify(t)}`);
      if (!(Number(d.props.gearRatio ?? 1) > 0)) err('powertrain', `differential ${d.name} gearRatio is not positive`);
      if ('diffTorqueSplit' in d.props) {
        const s = Number(d.props.diffTorqueSplit);
        if (!(s >= 0 && s <= 1)) err('powertrain', `${d.name} diffTorqueSplit ${s} outside 0..1`);
      }
    }
    if (d.type === 'shaft' && 'connectedWheel' in d.props && !wheelNames.has(String(d.props.connectedWheel)))
      err('powertrain', `${d.name} drives missing wheel ${String(d.props.connectedWheel)}`);
    if (d.type === 'shaft' && typeof d.props.breakTriggerBeam === 'string' && !lv.beams.some((b) => b.name === d.props.breakTriggerBeam))
      warn('powertrain', `${d.name} breakTriggerBeam "${d.props.breakTriggerBeam}" matches no named beam`);
    if (d.type === 'combustionEngine') {
      const me = lv.sections[d.name];
      if (!me) err('powertrain', `engine ${d.name} has no "${d.name}" section`);
      else {
        const tq = me.torque as unknown[];
        if (!Array.isArray(tq) || tq.length < 4) err(d.name, 'torque table missing or too short');
        else {
          const rows = tq.slice(1) as number[][];
          const maxRpm = Math.max(...rows.map((r) => r[0]));
          if (rows.some((r, i) => i > 0 && r[0] <= rows[i - 1][0])) err(d.name, 'torque table rpm not increasing');
          if (maxRpm < Number(me.maxRPM)) err(d.name, `torque table ends at ${maxRpm} rpm, below maxRPM ${me.maxRPM}`);
          if (rows.some((r) => !Number.isFinite(r[1]) || r[1] < 0)) err(d.name, 'torque table has negative or invalid torque');
        }
        for (const k of ['idleRPM', 'maxRPM', 'inertia', 'friction'])
          if (!(Number(me[k]) > 0)) err(d.name, `${k} must be positive (got ${String(me[k])})`);
        if (Number(me.idleRPM) >= Number(me.maxRPM)) err(d.name, 'idleRPM ≥ maxRPM');
        const tanks = ([] as unknown[]).concat(me.energyStorage ?? []).map(String);
        if (!tanks.length) err(d.name, 'no energyStorage');
        for (const t of tanks) {
          const tank = lv.energyStorage.find((e) => e.name === t);
          if (!tank) err(d.name, `energyStorage ${t} does not exist`);
          else if (tank.type === 'n2oTank') continue;
          else if (lv.sections[t]?.energyType !== me.requiredEnergyType) err(d.name, `tank ${t} holds ${String(lv.sections[t]?.energyType)} but the engine needs ${String(me.requiredEnergyType)}`);
        }
        if (typeof me.nitrousOxideInjection === 'string' && !lv.sections[me.nitrousOxideInjection]) err(d.name, `nitrousOxideInjection section "${me.nitrousOxideInjection}" missing`);
        for (const fi of ['turbocharger', 'supercharger'])
          if (typeof me[fi] === 'string' && !lv.sections[me[fi] as string]) err(d.name, `${fi} section "${String(me[fi])}" missing`);
        const trn = me['torqueReactionNodes:'];
        if (Array.isArray(trn)) for (const n of trn) if (!has(n)) err(d.name, `torqueReactionNode ${String(n)} missing`);
      }
    }
    if (GEARBOXES.has(d.type)) {
      const g = lv.sections[d.name];
      if (!g) err('powertrain', `gearbox ${d.name} has no section`);
      else if (d.type === 'cvtGearbox') {
        if (!(Number(g.minGearRatio) > 0 && Number(g.maxGearRatio) > Number(g.minGearRatio))) err(d.name, 'CVT needs 0 < minGearRatio < maxGearRatio');
      } else {
        const r = g.gearRatios as number[];
        if (!Array.isArray(r) || r.length < 3) err(d.name, 'gearRatios missing');
        else {
          if (!(r[0] < 0) || r[1] !== 0) err(d.name, 'gearRatios must start with [reverse<0, 0 (neutral), ...]');
          if (r.slice(2).some((x) => !(x > 0))) err(d.name, 'forward gear ratios must be positive');
        }
        const gn = g['gearboxNode:'];
        if (Array.isArray(gn)) for (const n of gn) if (!has(n)) err(d.name, `gearboxNode ${String(n)} missing`);
      }
    }
  }
  if (devs.length && !devs.some((d) => d.type === 'shaft' && 'connectedWheel' in d.props)) err('powertrain', 'no wheel is driven');
  if (!lv.controllers.includes('vehicleController')) err('controller', 'vehicleController is missing (needed for gears and inputs)');

  // refNodes
  if (!lv.refNodes) err('refNodes', 'missing');
  else {
    const r = lv.refNodes;
    for (const k of ['ref', 'back', 'left', 'up']) if (!has(r[k])) err('refNodes', `${k} node ${r[k]} missing`);
    if (['ref', 'back', 'left', 'up'].every((k) => has(r[k]))) {
      const p = (k: string) => lv.nodes.get(r[k])!.pos;
      if (!(p('back')[1] > p('ref')[1])) err('refNodes', 'back: must be behind ref: (+Y)');
      if (!(p('left')[0] > p('ref')[0])) err('refNodes', 'left: must be left of ref: (+X)');
      if (!(p('up')[2] > p('ref')[2])) err('refNodes', 'up: must be above ref: (+Z)');
    }
  }

  // mass / CG sanity
  if (full) {
    const m = massOf(lv);
    if (m.totalKg < 200 || m.totalKg > 12000) err('mass', `total mass ${Math.round(m.totalKg)} kg is implausible`);
    else if (m.totalKg < 450 || m.totalKg > 4500) warn('mass', `total mass ${Math.round(m.totalKg)} kg is unusual for a car`);
    if (m.cg[2] < 0.12 || m.cg[2] > 1.2) err('mass', `centre of gravity height ${m.cg[2].toFixed(2)} m is implausible`);
    if (m.frontFraction < 0.15 || m.frontFraction > 0.85) warn('mass', `${Math.round(m.frontFraction * 100)}% of the weight on the front axle`);
    if (m.frontFraction < 0 || m.frontFraction > 1) err('mass', 'centre of gravity lies outside the wheelbase');
    if (Math.abs(m.cg[0]) > 0.15) warn('mass', `centre of gravity is ${m.cg[0].toFixed(2)} m off-centre`);
  }
}
