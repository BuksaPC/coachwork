/** Historical production-class ratings. Source links and modelling approximations: docs/engine.md. */
import type { Values } from '../core/design';

export const electricPresetData: { id: string; label: string; kw: number; nm: number; values: Values }[] = [
  { id: 'ev_leaf', label: '2018 Nissan Leaf-class EV', kw: 110, nm: 320,
    values: { 'electric.power': 110, 'electric.torque': 320, 'electric.placement': 'front', 'electric.maxRpm': 10500, 'electric.battery': 40, 'electric.voltage': 350, 'electric.reduction': 8.193 } },
  { id: 'ev_ioniq5_rwd', label: '2021 Hyundai Ioniq 5 RWD-class EV', kw: 160, nm: 350,
    values: { 'electric.power': 160, 'electric.torque': 350, 'electric.battery': 72.6, 'electric.voltage': 697, 'electric.reduction': 10.65 } },
  { id: 'ev_ioniq5_awd', label: '2021 Hyundai Ioniq 5 AWD-class EV', kw: 225, nm: 605,
    values: { 'electric.motorCount': '2', 'electric.power': 112.5, 'electric.torque': 302.5, 'electric.battery': 72.6, 'electric.voltage': 697, 'electric.reduction': 10.65 } },
  { id: 'ev_taycan4s', label: '2020 Porsche Taycan 4S-class EV', kw: 390, nm: 640,
    values: { 'electric.motorCount': '2', 'electric.power': 195, 'electric.torque': 320, 'electric.battery': 79.2, 'electric.voltage': 800, 'electric.reduction': 8.05 } },
  { id: 'ev_mache', label: '2021 Ford Mustang Mach-E RWD-class EV', kw: 198, nm: 430,
    values: { 'electric.power': 198, 'electric.torque': 430, 'electric.battery': 68, 'electric.voltage': 400, 'electric.reduction': 9.05 } }
];
