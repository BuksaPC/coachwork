/**
 * buildVehicle: orchestrates the generators and writes every BeamNG file for vehicles/<vehicleId>/.
 */
import { buildCycleFenderParts, suspensionFlex } from './open-wheel';
import { openWheels } from '../body/open-wheel';
import type { BeamNGVehicle, EngineSpec } from '../core/contracts';
import type { MeshData, Vec3 } from '../core/mesh';
import { materialLook } from '../parts';
import { anchors, applyStabilityBudget, makeCtx, MATERIALS, STRUCTURES, nearest, v3, type BuildCtx, type MaterialKey, type StructureKey } from './ctx';
import { buildAxle, type AxleBuild, type SpringInfo } from './chassis';
import { FLT_MAX, Part, loadVehicle, writeJbeam, stringifyCompactRows, type Props } from './jbeam';
import { simulateLoaded } from './sim';
import { buildPanels, isPanelPart, type PanelBuild } from './panels';
import { calibrateAero } from './aero';
import { aeroOfFixtures, bodyCdA } from '../analysis/aero';
import type { JTri } from './jbeam';
import { buildFixtures, groupOfFixtureMesh } from './fixtures';
import { buildEngine, buildNitrous, energyType, type EngineBuild } from './powertrain';
import { buildBodyStructure } from './structure';
import { electricDrive } from './electric';
import { buildVariantAccessories } from './variant-accessories';
import { addDriverAids } from './driver-aids';
import type { DriveType } from './params';
import { buildProps } from './props';
import { resolveTrim } from '../core/trims';
import type { Trim } from '../core/design';
import type { VehicleBuildInput } from './index';
import { buildLightGlowMap, lightElectrics } from './lights';
import { buildLicensePlates } from './licenseplates';
import { isPlateFixtureMesh } from '../parts/light-meshes';
import { lintVehicle, vehicleMass } from './lint';

const G = 9.81;
const GLASS = new Set(['glass', 'glass_tinted', 'glass_clear', 'glass_optical', 'glass_tinted_optical']);

export function buildVehicleImpl(input: VehicleBuildInput): BeamNGVehicle {
  const { design, body } = input;
  const removedPanels = new Set(design.body.removedPanels ?? []);
  // Be defensive at this module boundary: older/synthetic body producers may still hand us meshes for a removed
  // panel. A removed panel must never acquire a part, nodes, slot, or flexbody in the exported vehicle.
  const visibleNames = new Set(input.meshes.map(m => m.name));
  const meshes = [...input.meshes, ...(input.accessoryMeshes ?? []).filter(m => !visibleNames.has(m.name))].filter((m) => !removedPanels.has(m.part) && !isPlateFixtureMesh(design.fixtures, m));
  const layout = body.surface.layout;
  const ctx = makeCtx(design, layout, { front: input.wheels.front, rear: input.wheels.rear }, input.engines);
  const { vid } = ctx;
  const activeIdx = Math.max(0, design.engines.findIndex((e) => e.id === design.activeEngine));
  const activeSpec: EngineSpec = input.engines[activeIdx] ?? input.engines[0];
  if (!activeSpec) throw new Error('beamng: no engine spec');

  // ---- mass budget (structure); other masses come from their generators ----
  const mat = MATERIALS[ctx.chassis['structure.material'] as MaterialKey] ?? MATERIALS.hss;
  const st = STRUCTURES[ctx.chassis['structure.type'] as StructureKey] ?? STRUCTURES.monocoque;
  const volume = layout.length * layout.width * layout.height;
  const biw = 26 * volume * mat.density * st.mass;
  const glassKg = 10 + 18 * ((layout.cabin.max[1] - layout.cabin.min[1]) / 2);
  const interiorKg = input.meshes.some((m) => m.part === 'interior') ? 95 : 40;
  const miscKg = 85; // wiring, exhaust, cooling, battery, lights
  const structureKg = biw + glassKg + interiorKg + miscKg;

  const bodyS = buildBodyStructure(ctx, body.surface, structureKg);
  ctx.parts.push(bodyS.part);
  // Animated needles are body-anchored props, not physical panels. Avoid an unused gauge cage in low tubs;
  // preserve the historical enclosed export byte-for-byte.
  const panelMeshes = openWheels(design.body.values) ? meshes.filter(m => !m.prop) : meshes;
  const panels = buildPanels(ctx, body.surface, body.panels.filter((p) => !removedPanels.has(p.id)), panelMeshes);
  ctx.parts.push(...panels.map((p) => p.part));
  const fixtureParts = buildFixtures(ctx, meshes, panels, bodyS.group);
  ctx.parts.push(...fixtureParts.map((f) => f.part));
  const plates = buildLicensePlates(ctx, input.meshes.filter((m) => !removedPanels.has(m.part)), panels, bodyS.group);

  // Axle torque-reaction interfaces must exist for every selectable powertrain, including inactive EV layouts.
  const drives = input.engines.map(s => electricDrive(s, ctx.drivetrain.drive as DriveType));
  const axles: Record<'F' | 'R', AxleBuild> = {
    F: buildAxle(ctx, 'F', drives.some(d => d !== 'RWD')),
    R: buildAxle(ctx, 'R', drives.some(d => d !== 'FWD'))
  };
  ctx.parts.push(axles.F.part, axles.R.part);
  const cycleParts = buildCycleFenderParts(ctx, axles, meshes);
  ctx.parts.push(...cycleParts.map(p => p.part));

  // engines: every variant is its own part in the engine slot. Variants share node ids (only one is ever loaded),
  // so non-active variants are built against a registry snapshot and removed again.
  const engineBuilds: EngineBuild[] = [];
  const snapshot = new Map(ctx.nodes);
  const variantNodes: Map<string, Map<string, (typeof snapshot extends Map<string, infer V> ? V : never)>> = new Map();
  design.engines.forEach((variant, i) => {
    const spec = input.engines[i] ?? activeSpec;
    const before = new Map(ctx.nodes);
    const eb = buildEngine(ctx, variant, spec, i, input.engineMeshes[i] ?? []);
    const own = new Map([...ctx.nodes].filter(([id]) => !before.has(id)));
    variantNodes.set(variant.id, own);
    engineBuilds.push(eb);
    for (const id of own.keys()) ctx.nodes.delete(id);
  });
  void snapshot;
  const activeEngine = engineBuilds[activeIdx];
  for (const [id, n] of variantNodes.get(activeEngine.variantId)!) ctx.nodes.set(id, n);
  ctx.parts.push(activeEngine.part);

  const accessories = buildVariantAccessories(ctx, activeSpec, input.engineMeshes, { F: axles.F.diffNode, R: axles.R.diffNode });
  ctx.parts.push(...accessories.partsFor(activeSpec));
  const n2o = buildNitrous(ctx, design.engines.map((_, i) => input.engines[i] ?? activeSpec));
  if (n2o) ctx.parts.push(...n2o.parts.map((p) => p.part));
  // ICE-only slots live under the engine part, so selecting an EV also removes its fuel tank/transmission.
  engineBuilds.forEach((eb, i) => {
    const slots = accessories.slotsFor(input.engines[i] ?? activeSpec);
    if (slots.length) eb.part.data.slots = [['type', 'default', 'description'], ...slots];
  });

  // ---- main part ----
  const main = new Part(vid, 'main', { name: design.meta.name, authors: design.meta.author || 'Coachwork', value: 30000 });
  const slots: unknown[] = [['type', 'default', 'description']];
  slots.push([`${vid}_body`, bodyS.part.name, 'Body', { coreSlot: true }]);
  for (const p of panels) slots.push([p.slot, p.part.name, p.partName.replace(/_/g, ' ')]);
  for (const f of fixtureParts) slots.push([f.slot, f.part.name, `${f.category.replace(/_/g, ' ')} (fixture)`]);
  for (const p of cycleParts) slots.push([p.slot, p.part.name, p.part.name]);
  slots.push([`${vid}_engine`, activeEngine.part.name, 'Engine']);
  slots.push([`${vid}_suspension_F`, axles.F.part.name, 'Front Suspension']);
  slots.push([`${vid}_suspension_R`, axles.R.part.name, 'Rear Suspension']);
  const n2oFor = (i: number) => n2o?.parts.find((p) => p.index === i)?.part.name ?? '';
  if (n2o) slots.push([n2o.slot, n2oFor(activeIdx), 'Nitrous Oxide System']);
  for (const side of ['F', 'R'])
    if (!panels.some((p) => p.partName === `bumper_${side}`))
      slots.push([`${vid}_licenseplate_${side}`, `${vid}_licenseplate_${side}`, `${side === 'F' ? 'Front' : 'Rear'} Licence Plate`]);
  slots.push(['licenseplate_design_2_1', '', 'Licence Plate Design']);
  slots.push(['paint_design', '', 'Paint Design']);
  main.data.slots = slots;
  main.data.controller = [['fileName'], ['vehicleController', {}]];
  if (ctx.chassis['steering.power'] === true)
    main.data.controller = [['fileName'], ['vehicleController', {}], ['powerSteering', { strengthFast: 1, strengthSlow: 0.1, speedSlow: 2, speedFast: 20, constantOffset: -0.05 }]];
  main.data.variables = [
    ['name', 'type', 'unit', 'category', 'default', 'min', 'max', 'title', 'description'],
    ['$brakebias', 'range', '', 'Brakes', ctx.chassis['brakes.bias'], 0, 1, 'Front Brake Bias', 'Fraction of braking torque on the front wheels', { minDis: 0, maxDis: 100 }],
    ['$brakestrength', 'range', '', 'Brakes', 1, 0.6, 1.4, 'Brake Force Multiplier', 'Scales the braking torque', { minDis: 60, maxDis: 140 }]
  ];
  addDriverAids(ctx, main);
  main.data.scaledragCoef = 1;
  const glow = buildLightGlowMap(vid, meshes, ctx.chassis['lights.wigwag'] === true);
  if (Object.keys(glow).length) main.data.glowMap = glow;
  main.data.electrics = lightElectrics();
  main.data.cameraExternal = { distance: round(layout.length + 1.6), distanceMin: 2.5, offset: { x: 0, y: 0, z: round(layout.height * 0.5) }, fov: 65 };
  main.data.cameraChase = { distance: round(layout.length + 1.6), distanceMin: 2.5, defaultRotation: { x: 0, y: -12, z: 0 }, offset: { x: 0, y: 0, z: round(layout.height * 0.75) }, fov: 65 };

  // refNodes: ref on the right floor at the firewall, back toward +y, left toward +x, up toward +z
  const fi = Math.min(bodyS.firewallIndex + 1, bodyS.stations.length - 2);
  bodyS.part.data.refNodes = [
    ['ref:', 'back:', 'left:', 'up:', 'leftCorner:', 'rightCorner:'],
    [`f${fi}r`, `f${fi + 1}r`, `f${fi}l`, `t${fi}r`, 's0l', 's0r']
  ];
  // driver camera at the eye point, held by six nearby structure nodes
  const eye = layout.driverEye;
  const camNodes = anchors(ctx.bodyNodes, eye, 6).map((n) => n.id);
  bodyS.part.data.camerasInternal = [
    ['type', 'x', 'y', 'z', 'fov', 'id1:', 'id2:', 'id3:', 'id4:', 'id5:', 'id6:'],
    { nodeWeight: 1.5 },
    { selfCollision: false },
    { collision: false },
    { beamSpring: 30000, beamDamp: 150 },
    ['dash', round(eye[0]), round(eye[1]), round(eye[2]), 70, ...camNodes, { beamDeform: 5001000, beamStrength: FLT_MAX }]
  ];

  // ---- flexbodies ----
  const flexbodies: Record<string, string> = {};
  const flexRows = new Map<Part, unknown[]>();
  const addFlex = (p: Part, mesh: MeshData, groups: string[]) => {
    let rows = flexRows.get(p);
    if (!rows) flexRows.set(p, (rows = [['mesh', '[group]:', 'nonFlexMaterials']]));
    if (GLASS.has(mesh.material)) {
      const dg = mesh.part === 'glass' || mesh.part === 'body' ? bodyS.glassDeformGroup : panels.find((x) => x.partName === mesh.part)?.deformGroup ?? bodyS.glassDeformGroup;
      rows.push({ deformGroup: dg, deformMaterialBase: `${vid}_${mesh.material}`, deformMaterialDamaged: 'invis' });
      rows.push([mesh.name, groups]);
      rows.push({ deformGroup: '' });
    } else {
      const panel = mesh.paintChart && panels.find(p => p.partName === mesh.part);
      if (panel) {
        rows.push({ deformGroup: panel.deformGroup, deformMaterialBase: `${vid}_${mesh.material}`, deformMaterialDamaged: `${vid}_${mesh.material}_damaged` });
        rows.push([mesh.name, groups]);
        rows.push({ deformGroup: '' });
      } else rows.push([mesh.name, groups]);
    }
    flexbodies[mesh.name] = groups[0];
  };
  const panelOf = new Map<string, PanelBuild>(panels.map((p) => [p.partName, p]));
  const engineMeshNames = new Set(input.engineMeshes.flat().map((m) => m.name));
  const corners = new Set([...axles.F.wheelNames, ...axles.R.wheelNames]);
  for (const mesh of meshes) {
    if (mesh.prop) continue; // animated props (steering wheel, gauge needles) are written by buildProps
    if (mesh.part === 'engine' && engineMeshNames.has(mesh.name)) continue; // written by its variant part
    const fx = fixtureParts.find((f) => f.meshes.has(mesh.name));
    if (fx) {
      // removable fixture part; aero pieces ride on their own breakable node box, the rest on the nearest actual body/panel group
      addFlex(fx.part, mesh, [groupOfFixtureMesh(fx, mesh.name) ?? bodyS.group]);
      continue;
    }
    const cycle = cycleParts.find(p => p.mesh === mesh.name);
    if (cycle) { addFlex(cycle.part, mesh, [cycle.group]); continue; }
    const suspension = suspensionFlex(ctx, axles, mesh);
    if (suspension) { addFlex(suspension.part, mesh, [suspension.group]); continue; }
    const wm = /^(wheel|hub)_(.+)$/.exec(mesh.part);
    if (wm) {
      const corner = wm[2];
      if (!corners.has(corner)) {
        ctx.issues.push({ level: 'warning', where: `flexbody ${mesh.name}`, message: `unknown wheel corner ${corner}; attached to the body` });
        addFlex(bodyS.part, mesh, [bodyS.group]);
        continue;
      }
      const ax = corner.startsWith('F') ? axles.F : axles.R;
      if (wm[1] === 'hub') addFlex(ax.part, mesh, [ax.hubGroups[corner]]);
      else if (mesh.material === 'rubber' || mesh.name.startsWith('tire')) addFlex(ax.part, mesh, [`wheel_${corner}`, `tire_${corner}`]);
      else addFlex(ax.part, mesh, [`wheel_${corner}`, `wheelhub_${corner}`]);
      continue;
    }
    if (mesh.part === 'fueltank') {
      for (const tank of accessories.tankFor.values()) addFlex(tank, mesh, [`${vid}_fueltank`]);
      continue;
    }
    if (mesh.part === 'exhaust' || mesh.part.startsWith('driveshaft_')) {
      if (accessories.trans) {
        const group = `${vid}_${mesh.name}`;
        const candidates = mesh.part === 'exhaust' ? ctx.bodyNodes :
          [...ctx.nodes.values()].filter(n => n.id === 'tra1' || n.part === axles[mesh.part.endsWith('F') ? 'F' : 'R'].part.name);
        const supports = new Set<string>();
        // Sample along the component: local supports prevent a rear crash dragging the entire pipe forward.
        for (let i=0;i<mesh.positions.length;i+=Math.max(3,Math.floor(mesh.positions.length/72/3)*3)) {
          const pos = Array.from(mesh.positions.slice(i,i+3)) as Vec3;
          for (const n of anchors(candidates,pos,4)) supports.add(n.id);
        }
        if (mesh.part.startsWith('driveshaft_')) supports.add('tra1');
        for (const p of [bodyS.part, axles.F.part, axles.R.part, accessories.trans.part]) for (const n of p.nodes) if (supports.has(n.id)) {
          const groups = Array.isArray(n.props.group) ? n.props.group : [n.props.group];
          n.props.group = [...groups, group];
        }
        addFlex(accessories.trans.part, mesh, [group]);
      }
      continue;
    }
    if (mesh.part === 'engine') {
      addFlex(activeEngine.part, mesh, [activeEngine.group]);
      continue;
    }
    if (isPanelPart(mesh.part)) {
      const pb = panelOf.get(mesh.part);
      if (pb) {
        addFlex(pb.part, mesh, [pb.group]);
        continue;
      }
    }
    if (!['body', 'glass', 'interior', 'steer', 'aero'].includes(mesh.part))
      ctx.issues.push({ level: 'warning', where: `flexbody ${mesh.name}`, message: `part "${mesh.part}" has no node group; attached to the body` });
    addFlex(bodyS.part, mesh, [bodyS.group]);
  }
  input.engineMeshes.forEach((list, i) => {
    const eb = engineBuilds[i];
    if (!eb) return;
    for (const mesh of list) addFlex(eb.part, mesh, [eb.group]);
  });
  for (const [p, rows] of flexRows) p.data.flexbodies = rows;

  // ---- manual target mass: rescale the structure ----
  const wheelKg = (ax: AxleBuild) => {
    let s = 0;
    for (const r of (ax.part.data.pressureWheels as unknown[]).slice(1)) {
      const pr = (r as unknown[])[8] as Props;
      s += 2 * Number(pr.numRays) * (Number(pr.nodeWeight) + Number(pr.hubNodeWeight));
    }
    return s;
  };
  const sumNodes = () => [...ctx.nodes.values()].reduce((a, n) => a + n.mass, 0) + 1.5 + wheelKg(axles.F) + wheelKg(axles.R) + accessories.fuelKg;
  if (ctx.chassis['mass.mode'] === 'manual') {
    const target = ctx.chassis['mass.targetKg'] as number;
    const bodyIds = new Set(bodyS.part.nodes.map((n) => n.id));
    const bodyKg = [...bodyIds].reduce((a, id) => a + ctx.nodes.get(id)!.mass, 0);
    const rest = sumNodes() - bodyKg;
    let f = (target - rest) / bodyKg;
    if (f < 0.15 || f > 6) {
      ctx.issues.push({ level: 'warning', where: 'mass', message: `target ${target} kg is not reachable by scaling the structure (other parts weigh ${Math.round(rest)} kg)` });
      f = Math.min(6, Math.max(0.15, f));
    }
    for (const n of bodyS.part.nodes) {
      const m = Math.max(0.8, ctx.nodes.get(n.id)!.mass * f);
      n.props.nodeWeight = Math.round(m * 1000) / 1000;
      ctx.nodes.get(n.id)!.mass = m;
    }
  }

  // ---- static loads → spring preload ----
  const cg = centreOfMass(ctx, accessories.fuelKg, [axles.F, axles.R]);
  const totalKg = sumNodes();
  const wb = layout.rearAxleY - layout.frontAxleY;
  const frontFrac = Math.min(0.95, Math.max(0.05, (layout.rearAxleY - cg[1]) / wb));
  const unsprungOf = (ax: AxleBuild) => ax.unsprungKg + wheelKg(ax);
  const preload = new Map<SpringInfo, number>();
  const writePreload = () => {
    for (const ax of [axles.F, axles.R])
      for (const s of ax.springs) s.beam.props.precompressionRange = `$=${round(preload.get(s) ?? 0, 10)}/$spring_${ax.axle}+$springheight_${ax.axle}`;
  };
  for (const ax of [axles.F, axles.R]) {
    const axleKg = totalKg * (ax.axle === 'F' ? frontFrac : 1 - frontFrac);
    const sprungCorner = Math.max(20, (axleKg - unsprungOf(ax)) / 2);
    for (const s of ax.springs) {
      // lateral CG offset shifts load between sides
      const side = s.corner.endsWith('L') ? 1 : -1;
      const track = ax.axle === 'F' ? layout.trackFront : layout.trackRear;
      const lat = 1 + (2 * side * cg[0]) / Math.max(0.5, track);
      preload.set(s, (sprungCorner * lat * G) / s.motionRatio);
    }
  }

  writePreload();

  // ---- animated props: steering wheel and gauge needles (own meshes, `props` rows on the body part) ----
  const propRows = buildProps(ctx, meshes, {
    steeringWheelLock: Math.round((ctx.chassis['steering.ratio'] as number) * (ctx.chassis['steering.lock'] as number)),
    topSpeedMs: performance(ctx, activeSpec, totalKg, electricDrive(activeSpec, ctx.drivetrain.drive as DriveType), frontFrac).topSpeed,
    engine: activeSpec
  });
  if (propRows) bodyS.part.data.props = propRows;

  // ---- 2000 Hz stability budget (active configuration, then each inactive engine against it) ----
  // More local shell modes need a little more damping after densification. K + C <= 0.54 stays well
  // below the explicit-integration limit of 1; tuning-driven springs/dampers remain protected.
  applyStabilityBudget(ctx, 0.26, 0.28);
  engineBuilds.forEach((eb, i) => {
    if (i === activeIdx) return;
    const saved = new Map(ctx.nodes);
    for (const id of variantNodes.get(activeEngine.variantId)!.keys()) ctx.nodes.delete(id);
    for (const [id, n] of variantNodes.get(eb.variantId)!) ctx.nodes.set(id, n);
    const parts = ctx.parts;
    accessories.select(input.engines[i] ?? activeSpec);
    ctx.parts = [eb.part, ...accessories.partsFor(input.engines[i] ?? activeSpec)];
    applyStabilityBudget(ctx, 0.26, 0.28);
    ctx.parts = parts;
    ctx.nodes.clear();
    for (const [id, n] of saved) ctx.nodes.set(id, n);
  });

  // ---- aero: tie the per-triangle dragCoef / liftCoef to the analysis Cd*A and downforce ----
  {
    const pos = new Map<string, Vec3>();
    const boxTris = new Set<JTri>();
    for (const f of fixtureParts) for (const b of f.aeroBoxes) for (const t of b.tris) boxTris.add(t);
    const bodyTris: JTri[] = [];
    for (const p of ctx.parts) {
      for (const n of p.nodes) pos.set(n.id, n.pos);
      for (const t of p.triangles) if (!boxTris.has(t)) bodyTris.push(t);
    }
    const fx = aeroOfFixtures(design.fixtures ?? [], layout.width);
    const cal = calibrateAero({
      bodyTris,
      boxes: fixtureParts.flatMap((f) => f.aeroBoxes),
      nodes: pos,
      targetCdA: bodyCdA(design.body.template, layout.width, layout.height) + fx.dCdA,
      frontY: layout.frontAxleY,
      rearY: layout.rearAxleY
    });
    for (const w of cal.warnings) ctx.issues.push({ level: 'warning', where: 'aero', message: w });
  }

  // ---- files ----
  const files: Record<string, string> = {};
  files[`${vid}.jbeam`] = writeJbeam([main]);
  files[`${vid}_body.jbeam`] = writeJbeam([bodyS.part]);
  if (panels.length) files[`${vid}_panels.jbeam`] = writeJbeam(panels.map((p) => p.part));
  if (fixtureParts.length) files[`${vid}_fixtures.jbeam`] = writeJbeam(fixtureParts.map((f) => f.part));
  files[`${vid}_licenseplates.jbeam`] = writeJbeam(plates);
  files[`${vid}_suspension.jbeam`] = writeJbeam([axles.F.part, axles.R.part]);
  if (cycleParts.length) files[`${vid}_cycle_fenders.jbeam`] = writeJbeam(cycleParts.map(p => p.part));
  files[`${vid}_engine.jbeam`] = writeJbeam(engineBuilds.map((e) => e.part));
  files[`${vid}_drivetrain.jbeam`] = writeJbeam([...accessories.parts, ...(n2o?.parts.map((p) => p.part) ?? [])]);

  const baseParts: Record<string, string> = {};
  for (const row of slots.slice(1) as unknown[][]) baseParts[String(row[0])] = String(row[1]);
  const paint = materialLook('paint', design.paint);
  const paint2 = materialLook('paint2', design.paint);
  const paintOf = (l: typeof paint) => ({ baseColor: [r3(l.color[0]), r3(l.color[1]), r3(l.color[2]), 1], metallic: r3(l.metalness), roughness: r3(l.roughness), clearcoat: r3(l.clearcoat ?? 0.8), clearcoatRoughness: r3(l.clearcoatRoughness ?? 0.05) });
  const gbLabel = accessories.trans ? { manual: 'Manual', sequential: 'Sequential', dct: 'DCT', automatic: 'Automatic', cvt: 'CVT' }[accessories.trans.gearbox] : 'Automatic';
  const configs: { name: string; idx: number; trim?: Trim; vars?: Record<string, number> }[] = [{ name: 'default', idx: activeIdx }];
  design.engines.forEach((e, i) => {
    if (i !== activeIdx) configs.push({ name: e.id, idx: i });
  });
  // One extra .pc per trim (the design is the base trim here, see exportDesign): the trim's engine part, plus the brake
  // bias tuning variable. Other overrides (chassis geometry, wheels, interior, fixtures) shape the shared jbeam and
  // cannot differ per config, see docs/trims.md.
  for (const t of design.trims ?? []) {
    const r = resolveTrim(design, t.id);
    const bias = Number(r.chassis['brakes.bias']);
    configs.push({
      name: `trim_${t.id}`,
      idx: Math.max(0, design.engines.findIndex((e) => e.id === r.activeEngine)),
      trim: t,
      vars: Number.isFinite(bias) && bias !== Number(ctx.chassis['brakes.bias']) ? { $brakebias: Math.min(1, Math.max(0, bias)) } : {}
    });
  }
  for (const c of configs) {
    const spec = input.engines[c.idx] ?? activeSpec;
    const configDrive = electricDrive(spec, ctx.drivetrain.drive as DriveType);
    const parts = {
      ...baseParts,
      [`${vid}_engine`]: engineBuilds[c.idx].part.name,
      ...(n2o ? { [n2o.slot]: n2oFor(c.idx) } : {}),
      ...Object.fromEntries(accessories.slotsFor(spec).map(s => [String(s[0]), String(s[1])]))
    };
    files[`${c.name}.pc`] = JSON.stringify({ format: 2, model: vid, parts, vars: c.vars ?? {}, paints: [paintOf(paint), paintOf(paint2), paintOf(paint)] }, null, 2);
    const perf = performance(ctx, spec, totalKg - activeEngine.massKg + (spec.electric ? spec.massKg : Math.max(40, spec.massKg)) - accessories.massKg + (spec.electric ? 0 : accessories.combustionMassKg), configDrive, frontFrac);
    files[`info_${c.name}.json`] = JSON.stringify(
      {
        Configuration: c.trim ? c.trim.name : c.name === 'default' ? (design.trims?.length ? design.baseTrimName || 'Base' : `${design.engines[c.idx]?.name ?? 'Base'}`) : design.engines[c.idx].name,
        Description: `${design.meta.name}${c.trim ? ` ${c.trim.name} trim` : ''} with the ${design.engines[c.idx]?.name ?? 'base'} engine (generated by Coachwork).`,
        'Config Type': 'Factory',
        Value: Math.round(20000 + perf.powerKw * 120),
        Drivetrain: configDrive,
        Transmission: spec.electric ? 'Automatic' : gbLabel,
        'Fuel Type': spec.electric ? 'Electricity' : energyType(spec.fuel).label,
        'Induction Type': spec.electric ? 'Electric' : spec.turbo && spec.supercharger ? 'Turbo + SC' : spec.turbo ? 'Turbo' : spec.supercharger ? 'SC' : 'NA',
        Propulsion: spec.electric ? 'Electric' : spec.hybrid ? 'Hybrid' : 'ICE',
        'Body Style': design.meta.bodyStyle,
        Years: { min: design.meta.year, max: design.meta.year },
        defaultPaintName1: 'Design Paint',
        defaultPaintName2: 'Design Paint 2',
        defaultPaintName3: 'Design Paint',
        Power: Math.round((spec.hybrid?.systemPeakKw ?? perf.powerKw) * 1.341),
        PowerPeakRPM: String(Math.round(spec.peakPower.rpm)),
        Torque: Math.round(spec.hybrid?.systemPeakNm ?? spec.peakTorque.nm),
        TorquePeakRPM: String(Math.round(spec.peakTorque.rpm)),
        Weight: Math.round(perf.massKg),
        'Weight/Power': r3(perf.massKg / Math.max(1, perf.powerKw * 1.341)),
        'Top Speed': r3(perf.topSpeed),
        '0-100 km/h': r3(perf.t100)
      },
      null,
      2
    );
  }
  files['info.json'] = stringifyCompactRows({
    Name: design.meta.name,
    Brand: design.meta.brand,
    Author: design.meta.author || 'Coachwork',
    Country: 'Unknown',
    'Body Style': design.meta.bodyStyle,
    Type: 'Car',
    Years: { min: design.meta.year, max: design.meta.year },
    default_pc: 'default',
    defaultPaintName1: 'Design Paint',
    defaultPaintName2: 'Design Paint 2',
    defaultPaintName3: 'Design Paint',
    paints: { 'Design Paint': paintOf(paint), 'Design Paint 2': paintOf(paint2) }
  });

  // ---- ride-height trim: the analytic motion ratio ignores link geometry, so settle the car once and add the
  // missing spring preload per axle (pure statics; carries over to BeamNG) ----
  if (input.trimRideHeight !== false) {
    // Per-axle root find on sag(t), t = extra preload in "sag units" (preload += kBeam * motionRatio * t). The analytic
    // motion ratio is only a first guess and the response is non-linear (progressive spring, bump stop and shell flex
    // shift the real gain), so a fixed-gain correction oscillated on heavy/rear-biased layouts. Take the analytic step
    // until the root is bracketed, then regula falsi with bisection safeguard.
    const base = new Map<SpringInfo, number>(preload);
    type Pt = { t: number; sag: number };
    const st: Record<string, { t: number; lo?: Pt; hi?: Pt; last?: Pt }> = { F: { t: 0 }, R: { t: 0 } };
    let best: { worst: number; t: Record<string, number> } | undefined;
    for (let iter = 0; iter < 12; iter++) {
      const r = simulateLoaded(loadVehicle(files, 'default.pc'), { seconds: 2, brakes: true });
      if (!r.ok) break;
      const sags: Record<string, number> = { F: r.axleSag.front, R: r.axleSag.rear };
      const worst = Math.max(Math.abs(sags.F), Math.abs(sags.R));
      if (!best || worst < best.worst) best = { worst, t: { F: st.F.t, R: st.R.t } };
      if (worst < 0.002) break;
      for (const ax of [axles.F, axles.R]) {
        const e = st[ax.axle];
        const pt: Pt = { t: e.t, sag: sags[ax.axle] };
        // sag decreases as t grows: sag > 0 means the car sits low, so the lower bracket end has positive sag
        if (pt.sag > 0) e.lo = pt;
        else e.hi = pt;
        let next: number;
        if (e.lo && e.hi) {
          const w = e.lo.sag / (e.lo.sag - e.hi.sag);
          next = e.lo.t + Math.min(0.85, Math.max(0.15, w)) * (e.hi.t - e.lo.t);
        } else next = pt.t + pt.sag * 1.05 * (e.last && Math.sign(e.last.sag) === Math.sign(pt.sag) ? 2 : 1);
        e.last = pt;
        e.t = next;
      }
      const apply = (t: Record<string, number>) => {
        for (const ax of [axles.F, axles.R]) for (const sp of ax.springs) preload.set(sp, Math.max(0, (base.get(sp) ?? 0) + sp.kBeam * sp.motionRatio * t[ax.axle]));
        writePreload();
        files[`${vid}_suspension.jbeam`] = writeJbeam([axles.F.part, axles.R.part]);
      };
      apply({ F: st.F.t, R: st.R.t });
      if (iter === 11 && best) apply(best.t);
    }
  }

  const vehicle: BeamNGVehicle = { files, flexbodies, massKg: 0, issues: [] };
  const lm = vehicleMass(vehicle);
  vehicle.massKg = Math.round(lm.totalKg * 10) / 10;
  vehicle.frontWeightFraction = round(lm.frontFraction);
  vehicle.centerOfGravity = [round(lm.cg[0]), round(lm.cg[1]), round(lm.cg[2])];
  vehicle.issues = [...ctx.issues, ...lintVehicle(vehicle)];
  return vehicle;
}

function centreOfMass(ctx: BuildCtx, fuelKg: number, axles: AxleBuild[]): Vec3 {
  let m = 0;
  let c: Vec3 = [0, 0, 0];
  for (const n of ctx.nodes.values()) {
    c = v3.add(c, v3.scale(n.pos, n.mass));
    m += n.mass;
  }
  const fuelNodes = [...ctx.nodes.values()].filter((n) => /^ft\d$/.test(n.id));
  for (const n of fuelNodes) {
    c = v3.add(c, v3.scale(n.pos, fuelKg / fuelNodes.length));
    m += fuelKg / fuelNodes.length;
  }
  for (const ax of axles)
    for (const r of (ax.part.data.pressureWheels as unknown[]).slice(1)) {
      const row = r as unknown[];
      const pr = row[8] as Props;
      const wm = 2 * Number(pr.numRays) * (Number(pr.nodeWeight) + Number(pr.hubNodeWeight));
      const p = v3.scale(v3.add(ctx.nodes.get(String(row[3]))!.pos, ctx.nodes.get(String(row[4]))!.pos), 0.5);
      c = v3.add(c, v3.scale(p, wm));
      m += wm;
    }
  return v3.scale(c, 1 / Math.max(1, m));
}

function performance(ctx: BuildCtx, spec: EngineSpec, massKg: number, drive: string, frontFrac: number) {
  const L = ctx.layout;
  const powerKw = spec.peakPower.kw;
  const P = powerKw * 1000 * 0.88;
  const cda = 0.32 * L.width * L.height * 0.85;
  let v = 30;
  for (let i = 0; i < 60; i++) v = Math.cbrt(Math.max(1, P - 0.012 * massKg * G * v) / (0.5 * 1.2 * cda));
  const d = ctx.drivetrain;
  const top = d['gearbox.type'] === 'cvt' ? (d['gearbox.cvtHigh'] as number) : (d[`gearbox.gear${Math.round(d['gearbox.gears'] as number)}`] as number);
  const ratio = spec.electric?.reductionRatio ?? top * (d['gearbox.finalDrive'] as number);
  const radius = drive === 'FWD' ? ctx.tires.front.radius : ctx.tires.rear.radius;
  const vGear = (((spec.maxRPM * 2 * Math.PI) / 60) * radius) / Math.max(0.1, ratio);
  const topSpeed = Math.min(v, vGear);
  const driven = drive === 'AWD' ? 1 : drive === 'FWD' ? frontFrac : 1 - frontFrac;
  const grip = Math.min(ctx.tires.front.grip, ctx.tires.rear.grip);
  const v100 = 27.78;
  const tPower = (massKg * v100 * v100) / (2 * P * 0.55);
  const tGrip = v100 / (grip * G * driven * 0.95);
  return { powerKw, massKg, topSpeed, t100: Math.max(tPower, tGrip) + 0.3 };
}

const round = (v: number, d = 1000) => Math.round(v * d) / d;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
