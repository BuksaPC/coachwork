import type { CarDesign } from './design';

/** New-car defaults only; loading an existing design never reapplies these overrides. */
export function openWheelStarter(d: CarDesign): void {
  const type = d.body.template;
  if (!['formula', 'buggy', 'hotrod', 'roadster_cycle'].includes(type)) return;
  d.meta.bodyStyle = type === 'formula' ? 'Formula' : type === 'buggy' ? 'Buggy' : 'Roadster';
  d.meta.name = `Untitled ${type === 'hotrod' ? 'Hot Rod' : d.meta.bodyStyle}`;
  Object.assign(d.chassis, { 'structure.type': type === 'formula' ? 'tub' : 'spaceframe',
    'front.suspension': type === 'formula' ? 'pushrod' : 'double_wishbone',
    'rear.suspension': type === 'formula' ? 'pushrod' : type === 'hotrod' ? 'solid_axle_coil' : 'double_wishbone' });
  if (type === 'formula') {
    Object.assign(d.wheels, { 'front.rimDiameterIn': 13, 'front.tireWidthMm': 245, 'front.aspect': 50,
      'front.rimWidthIn': 9, rearSameAsFront: false, 'rear.rimDiameterIn': 13, 'rear.tireWidthMm': 305,
      'rear.aspect': 45, 'rear.rimWidthIn': 11, 'tire.type': 'slick', 'tire.compound': 'slick', 'rim.style': 'monoblock' });
    Object.assign(d.drivetrain, { 'gearbox.type': 'sequential', 'diff.rear.type': 'lsd' });
  } else if (type === 'buggy') {
    Object.assign(d.wheels, { 'front.rimDiameterIn': 15, 'front.tireWidthMm': 235, 'front.aspect': 75,
      'tire.type': 'offroad', 'rim.style': 'steelie' });
    Object.assign(d.chassis, { 'front.travelBump': 0.18, 'rear.travelBump': 0.18,
      'front.travelDroop': 0.16, 'rear.travelDroop': 0.16 });
  } else if (type === 'hotrod') {
    Object.assign(d.wheels, { 'rim.style': 'steelie', 'tire.whitewall': true });
    d.body.removedPanels = ['hood'];
  } else {
    Object.assign(d.wheels, { 'front.rimDiameterIn': 15, 'front.tireWidthMm': 195, 'front.aspect': 55, 'front.rimWidthIn': 6.5 });
  }
}
