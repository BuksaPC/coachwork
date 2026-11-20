import type { LoadedVehicle } from './jbeam';

/** Electric roots need the same curve/storage checks as combustion, but no idle speed or liquid fuel. */
export function lintElectric(lv: LoadedVehicle, err: (where: string, message: string) => void): void {
  for (const device of lv.devices.filter(d => d.type === 'electricMotor')) {
    const m = lv.sections[device.name];
    if (!m) { err(device.name, 'electricMotor section missing'); continue; }
    const table = m.torque;
    if (!Array.isArray(table) || table.length < 3) err(device.name, 'motor torque table missing or too short');
    else {
      const rows = table.slice(1) as number[][];
      if (rows.some((r, i) => !Number.isFinite(r[0]) || !Number.isFinite(r[1]) || r[1] < 0 || (i > 0 && r[0] <= rows[i - 1][0]))) err(device.name, 'motor torque table must be finite, nonnegative and increasing in rpm');
      if (rows[0][0] !== 0 || rows[rows.length - 1][0] < Number(m.maxRPM)) err(device.name, 'motor torque table must cover zero to maxRPM');
    }
    if (!(Number(m.maxRPM) > 0 && Number(m.inertia) > 0)) err(device.name, 'motor maxRPM and inertia must be positive');
    const stores = ([] as unknown[]).concat(m.energyStorage ?? []).map(String);
    if (!stores.length) err(device.name, 'motor needs an electricBattery energyStorage');
    for (const name of stores) {
      if (!lv.energyStorage.some(s => s.name === name && s.type === 'electricBattery')) err(device.name, `electricBattery ${name} does not exist`);
    }
    for (const name of (m['torqueReactionNodes:'] as string[] | undefined) ?? []) if (!lv.nodes.has(name)) err(device.name, `torqueReactionNode ${name} missing`);
  }
  for (const store of lv.energyStorage.filter(s => s.type === 'electricBattery')) {
    const b = lv.sections[store.name];
    if (!b || b.energyType !== 'electricEnergy') { err(store.name, 'battery must store electricEnergy'); continue; }
    const capacity = Number(b.batteryCapacity ?? b.energyCapacity);
    const start = Number(b.startingCapacity ?? b.startingEnergyCapacity ?? capacity);
    if (!(capacity > 0 && start >= 0 && start <= capacity)) err(store.name, 'battery charge must be within its positive capacity');
  }
}
