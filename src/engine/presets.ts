/** Generic production-comparable engine presets. Unlisted parameters take their defaults. */
import type { Values } from '../core/design';
import { defaultsOf } from '../core/params';
import { engineParamDefs } from './params';
import { electricPresetData } from './electric-presets';

export interface EnginePreset {
  id: string;
  label: string;
  values: Values;
  reference: { label: string; kw: number; nm: number };
}

const base = defaultsOf(engineParamDefs);
const P = (id: string, label: string, kw: number, nm: number, v: Values): EnginePreset => {
  const ref = { label: `Comparable to a ${label}`, kw, nm };
  const values: Values = { ...base, ...v, 'reference.enabled': true, 'reference.label': ref.label, 'reference.kw': kw, 'reference.nm': nm };
  if (values.type !== 'electric' && values['layout.type'] !== 'rotary') {
    const cyl = Number(values['layout.cylinders']);
    const bore = Number(values['bottom.bore']);
    const stroke = Number(values['bottom.stroke']);
    values['bottom.sizing'] = 'displacement';
    values['bottom.displacement'] = Math.PI / 4 * bore * bore * stroke * cyl * 1000;
    values['bottom.ratio'] = bore / stroke;
  }
  return { id, label, values, reference: ref };
};

export const ENGINE_PRESETS: EnginePreset[] = [
  P('i3_turbo_1_0', '1.0 turbo I3', 85, 200, {
    'layout.type': 'inline', 'layout.cylinders': 3, 'bottom.bore': 0.0745, 'bottom.stroke': 0.0767, 'bottom.compression': 10,
    'bottom.block': 'aluminium', 'bottom.pistons': 'forged', 'bottom.rods': 'forged', 'bottom.crank': 'forged', 'bottom.balance': true, 'top.vvt': 'both', 'top.cam': 'economy',
    'ind.aspiration': 'twin_scroll', 'ind.turboSize': 0.034, 'ind.turboAR': 0.48, 'ind.boost': 1.5,
    'ind.intercooler': 'air_air', 'intake.runner': 0.36, 'fuel.system': 'direct', 'fuel.type': 'gas100',
    'exh.manifold': 'cast', 'exh.diameter': 0.048, 'misc.redline': 5000, 'misc.flywheel': 7
  }),
  P('i4_na_1_6', '1.6 naturally aspirated I4', 90, 155, {
    'layout.type': 'inline', 'layout.cylinders': 4, 'bottom.bore': 0.0795, 'bottom.stroke': 0.0805, 'bottom.compression': 11,
    'top.vvt': 'both', 'top.cam': 'road', 'intake.runner': 0.34, 'fuel.system': 'port', 'fuel.type': 'gas95',
    'exh.manifold': 'short', 'exh.diameter': 0.048, 'misc.redline': 6800, 'misc.flywheel': 7.5
  }),
  P('i4_na_highrev_2_0', '2.0 high-rev naturally aspirated I4', 155, 215, {
    'layout.type': 'inline', 'layout.cylinders': 4, 'bottom.bore': 0.086, 'bottom.stroke': 0.086, 'bottom.compression': 12.5,
    'bottom.pistons': 'forged', 'bottom.rods': 'forged', 'top.vvt': 'both', 'top.vvl': true, 'top.cam': 'race', 'top.springs': 'race',
    'intake.type': 'itb', 'intake.runner': 0.23, 'intake.filter': 'foam', 'fuel.system': 'port_direct', 'fuel.type': 'gas100',
    'exh.manifold': 'equal', 'exh.diameter': 0.058, 'exh.cats': 1, 'exh.muffler': 'sport', 'misc.redline': 8500, 'misc.flywheel': 5.5
  }),
  P('i4_turbo_2_0', '2.0 turbo I4', 180, 370, {
    'layout.type': 'inline', 'layout.cylinders': 4, 'bottom.bore': 0.086, 'bottom.stroke': 0.086, 'bottom.compression': 9.6,
    'bottom.pistons': 'forged', 'top.vvt': 'both', 'top.cam': 'economy', 'ind.aspiration': 'twin_scroll',
    'ind.turboSize': 0.045, 'ind.turboAR': 0.55, 'ind.boost': 1.1, 'ind.intercooler': 'air_air', 'ind.intercoolerSize': 1.1,
    'intake.runner': 0.34, 'fuel.system': 'direct', 'fuel.type': 'gas98', 'exh.manifold': 'short', 'exh.diameter': 0.06,
    'misc.redline': 6500, 'misc.flywheel': 8
  }),
  P('flat4_turbo_2_5', '2.5 turbo flat-4', 220, 390, {
    'layout.type': 'flat', 'layout.cylinders': 4, 'bottom.bore': 0.0995, 'bottom.stroke': 0.079, 'bottom.compression': 9,
    'bottom.pistons': 'forged', 'top.vvt': 'both', 'top.cam': 'road', 'ind.aspiration': 'turbo',
    'ind.turboSize': 0.052, 'ind.turboAR': 0.65, 'ind.boost': 0.85, 'ind.intercooler': 'air_air',
    'intake.runner': 0.31, 'fuel.system': 'direct', 'fuel.type': 'gas98', 'exh.manifold': 'long', 'exh.diameter': 0.062,
    'misc.redline': 6000, 'misc.flywheel': 8
  }),
  P('i6_twinturbo_3_0', '3.0 twin-turbo I6', 285, 500, {
    'layout.type': 'inline', 'layout.cylinders': 6, 'bottom.bore': 0.084, 'bottom.stroke': 0.0894, 'bottom.compression': 10.2,
    'bottom.pistons': 'forged', 'top.vvt': 'both', 'top.cam': 'economy', 'ind.aspiration': 'twin_turbo',
    'ind.turboSize': 0.042, 'ind.turboAR': 0.55, 'ind.boost': 1.0, 'ind.intercooler': 'air_air', 'ind.intercoolerSize': 1.2,
    'intake.runner': 0.35, 'fuel.system': 'direct', 'fuel.type': 'gas98', 'exh.manifold': 'equal', 'exh.diameter': 0.064,
    'misc.redline': 6000, 'misc.flywheel': 9
  }),
  P('v6_na_3_5', '3.5 naturally aspirated V6', 210, 360, {
    'layout.type': 'v', 'layout.cylinders': 6, 'layout.bankAngle': 60, 'bottom.bore': 0.0945, 'bottom.stroke': 0.0833, 'bottom.compression': 11.3,
    'top.vvt': 'both', 'top.cam': 'road', 'intake.runner': 0.36, 'intake.plenum': 1.2, 'fuel.system': 'port_direct',
    'fuel.type': 'gas95', 'exh.manifold': 'short', 'exh.diameter': 0.055, 'misc.redline': 6800, 'misc.flywheel': 9
  }),
  P('v6_twinturbo_3_0', '3.0 twin-turbo V6', 300, 550, {
    'layout.type': 'v', 'layout.cylinders': 6, 'layout.bankAngle': 60, 'bottom.bore': 0.086, 'bottom.stroke': 0.086, 'bottom.compression': 9.5,
    'bottom.pistons': 'forged', 'bottom.rods': 'forged', 'top.vvt': 'both', 'top.cam': 'economy', 'ind.aspiration': 'twin_turbo',
    'ind.turboSize': 0.044, 'ind.turboAR': 0.55, 'ind.boost': 1.25, 'ind.intercooler': 'water_air', 'ind.intercoolerSize': 1.2,
    'intake.runner': 0.34, 'fuel.system': 'direct', 'fuel.type': 'gas98', 'exh.manifold': 'short', 'exh.diameter': 0.064,
    'misc.redline': 6000, 'misc.flywheel': 9, 'misc.cooling': 1.2
  }),
  P('v8_cross_5_0', '5.0 naturally aspirated V8', 300, 530, {
    'layout.type': 'v', 'layout.cylinders': 8, 'layout.bankAngle': 90, 'layout.crank': 'crossplane', 'bottom.bore': 0.0925, 'bottom.stroke': 0.092,
    'bottom.compression': 12, 'bottom.pistons': 'forged', 'top.vvt': 'both', 'top.cam': 'sport', 'intake.runner': 0.34,
    'intake.plenum': 1.3, 'fuel.system': 'port_direct', 'fuel.type': 'gas98', 'exh.manifold': 'equal', 'exh.diameter': 0.062,
    'exh.muffler': 'sport', 'misc.redline': 7200, 'misc.flywheel': 11
  }),
  P('v8_pushrod_6_2', '6.2 naturally aspirated pushrod V8', 320, 570, {
    'layout.type': 'v', 'layout.cylinders': 8, 'layout.bankAngle': 90, 'layout.crank': 'crossplane', 'bottom.bore': 0.1033, 'bottom.stroke': 0.092,
    'bottom.deck': 0.25, 'bottom.compression': 10.7, 'top.valvetrain': 'ohv', 'top.valves': 2, 'top.cam': 'sport', 'top.springs': 'stiff',
    'intake.runner': 0.35, 'fuel.system': 'port_direct', 'fuel.type': 'gas98', 'exh.manifold': 'long', 'exh.diameter': 0.068,
    'exh.muffler': 'sport', 'misc.redline': 6000, 'misc.flywheel': 12
  }),
  P('v8_supercharged_6_2', '6.2 supercharged pushrod V8', 520, 880, {
    'layout.type': 'v', 'layout.cylinders': 8, 'layout.bankAngle': 90, 'layout.crank': 'crossplane', 'bottom.bore': 0.1033, 'bottom.stroke': 0.092,
    'bottom.deck': 0.25, 'bottom.compression': 9.5, 'bottom.pistons': 'forged', 'bottom.crank': 'forged', 'bottom.rods': 'forged',
    'top.valvetrain': 'ohv', 'top.valves': 2, 'top.cam': 'sport', 'top.springs': 'stiff', 'ind.aspiration': 'twin_screw',
    'ind.blowerSize': 2.3, 'ind.blowerPulley': 2.05, 'ind.boost': 1.0, 'ind.intercooler': 'water_air', 'ind.intercoolerSize': 1.1,
    'intake.runner': 0.28, 'fuel.system': 'port', 'fuel.type': 'gas98', 'exh.manifold': 'long', 'exh.diameter': 0.07,
    'exh.muffler': 'sport', 'misc.redline': 6500, 'misc.flywheel': 12, 'misc.cooling': 1.4
  }),
  P('v8_flat_tt_4_0', '4.0 twin-turbo flat-plane V8', 530, 770, {
    'layout.type': 'v', 'layout.cylinders': 8, 'layout.bankAngle': 90, 'layout.crank': 'flatplane', 'bottom.bore': 0.0866, 'bottom.stroke': 0.0847,
    'bottom.compression': 9.6, 'bottom.pistons': 'forged', 'bottom.crank': 'forged', 'bottom.rods': 'forged', 'top.vvt': 'both', 'top.cam': 'sport',
    'ind.aspiration': 'twin_turbo', 'ind.turboSize': 0.052, 'ind.turboAR': 0.65, 'ind.boost': 1.25, 'ind.intercooler': 'water_air',
    'ind.intercoolerSize': 1.2, 'intake.runner': 0.26, 'fuel.system': 'direct', 'fuel.type': 'gas98', 'exh.manifold': 'equal',
    'exh.diameter': 0.064, 'misc.redline': 7500, 'misc.flywheel': 9, 'misc.cooling': 1.3, 'misc.lube': 'dry'
  }),
  P('v8_flat_na_4_5', '4.5 naturally aspirated flat-plane V8', 420, 540, {
    'layout.type': 'v', 'layout.cylinders': 8, 'layout.bankAngle': 90, 'layout.crank': 'flatplane', 'bottom.bore': 0.094, 'bottom.stroke': 0.081,
    'bottom.compression': 13, 'bottom.pistons': 'forged', 'bottom.crank': 'billet', 'bottom.rods': 'titanium', 'top.vvt': 'both', 'top.vvl': true,
    'top.cam': 'race', 'top.springs': 'race', 'intake.type': 'itb', 'intake.runner': 0.21, 'intake.filter': 'none', 'fuel.system': 'port_direct',
    'fuel.type': 'gas100', 'exh.manifold': 'equal', 'exh.diameter': 0.061, 'exh.cats': 1, 'exh.muffler': 'sport', 'misc.redline': 9000,
    'misc.flywheel': 8, 'misc.lube': 'dry'
  }),
  P('v12_na_6_5', '6.5 naturally aspirated V12', 560, 690, {
    'layout.type': 'v', 'layout.cylinders': 12, 'layout.bankAngle': 60, 'bottom.bore': 0.095, 'bottom.stroke': 0.0764, 'bottom.compression': 13,
    'bottom.pistons': 'forged', 'bottom.crank': 'billet', 'bottom.rods': 'titanium', 'top.vvt': 'both', 'top.vvl': true, 'top.cam': 'race',
    'top.springs': 'race', 'intake.type': 'itb', 'intake.runner': 0.2, 'intake.runnerDiameter': 0.046, 'intake.filter': 'foam', 'fuel.system': 'port_direct', 'fuel.type': 'gas100',
    'exh.manifold': 'equal', 'exh.diameter': 0.061, 'exh.cats': 1, 'exh.muffler': 'sport', 'misc.redline': 8800, 'misc.flywheel': 11,
    'misc.cooling': 1.3, 'misc.lube': 'dry'
  }),
  P('rotary_1_3', '1.3 twin-rotor turbo', 206, 294, {
    'layout.type': 'rotary', 'rotary.rotors': 2, 'rotary.size': 0.654, 'bottom.compression': 9, 'bottom.block': 'aluminium',
    'ind.aspiration': 'twin_scroll', 'ind.turboSize': 0.052, 'ind.turboAR': 0.6, 'ind.boost': 0.97, 'ind.intercooler': 'air_air',
    'intake.runner': 0.24, 'fuel.system': 'port', 'fuel.type': 'gas98', 'exh.manifold': 'short', 'exh.diameter': 0.06,
    'misc.redline': 8500, 'misc.flywheel': 6
  }),
  P('w16_quad_8_0', '8.0 W16 quad-turbo', 1100, 1600, {
    'layout.type': 'w', 'layout.cylinders': 16, 'layout.bankAngle': 90, 'bottom.bore': 0.086, 'bottom.stroke': 0.0864, 'bottom.compression': 8.8,
    'bottom.pistons': 'forged', 'bottom.crank': 'forged', 'bottom.rods': 'forged', 'top.vvt': 'both', 'top.cam': 'sport',
    'ind.aspiration': 'quad_turbo', 'ind.turboSize': 0.056, 'ind.turboAR': 0.7, 'ind.boost': 1.6, 'ind.intercooler': 'water_air',
    'ind.intercoolerSize': 1.8, 'intake.runner': 0.28, 'fuel.system': 'direct', 'fuel.type': 'gas100', 'exh.manifold': 'equal',
    'exh.diameter': 0.07, 'misc.redline': 6800, 'misc.flywheel': 12, 'misc.cooling': 3, 'misc.lube': 'dry'
  }),
  P('i4_diesel_2_0', '2.0 diesel I4', 110, 340, {
    'layout.type': 'inline', 'layout.cylinders': 4, 'bottom.bore': 0.084, 'bottom.stroke': 0.0902, 'bottom.compression': 16.5, 'bottom.block': 'cgi',
    'top.cam': 'economy', 'ind.aspiration': 'twin_scroll', 'ind.turboSize': 0.042, 'ind.turboAR': 0.5, 'ind.boost': 1.5,
    'ind.intercooler': 'air_air', 'intake.runner': 0.38, 'fuel.system': 'direct', 'fuel.type': 'diesel', 'exh.diameter': 0.058,
    'misc.redline': 3500, 'misc.flywheel': 13
  }),
  P('i6_diesel_3_0', '3.0 diesel I6', 195, 560, {
    'layout.type': 'inline', 'layout.cylinders': 6, 'bottom.bore': 0.082, 'bottom.stroke': 0.0948, 'bottom.compression': 16.5, 'bottom.block': 'cgi',
    'bottom.crank': 'forged', 'bottom.pistons': 'forged', 'bottom.rods': 'forged', 'top.cam': 'economy', 'ind.aspiration': 'twin_scroll',
    'ind.turboSize': 0.049, 'ind.turboAR': 0.52, 'ind.boost': 1.75, 'ind.intercooler': 'air_air', 'ind.intercoolerSize': 1.2,
    'intake.runner': 0.38, 'fuel.system': 'direct', 'fuel.type': 'diesel', 'bottom.deck': 0.24, 'exh.diameter': 0.065,
    'misc.redline': 5000, 'misc.flywheel': 14, 'misc.cooling': 1.1
  }),
  P('v8_diesel_4_4', '4.4 diesel V8', 250, 760, {
    'layout.type': 'v', 'layout.cylinders': 8, 'layout.bankAngle': 90, 'bottom.bore': 0.086, 'bottom.stroke': 0.0945, 'bottom.compression': 16,
    'bottom.block': 'cgi', 'bottom.crank': 'forged', 'bottom.pistons': 'forged', 'bottom.rods': 'forged', 'top.cam': 'economy',
    'ind.aspiration': 'twin_turbo', 'ind.turboSize': 0.045, 'ind.turboAR': 0.52, 'ind.boost': 1.8, 'ind.intercooler': 'water_air',
    'intake.runner': 0.38, 'fuel.system': 'direct', 'fuel.type': 'diesel', 'exh.diameter': 0.068, 'misc.redline': 3500,
    'misc.flywheel': 16, 'misc.cooling': 1.4
  }),
  P('i6_truck_diesel_6_7', '6.7 truck diesel I6', 300, 1300, {
    'layout.type': 'inline', 'layout.cylinders': 6, 'bottom.bore': 0.107, 'bottom.stroke': 0.124, 'bottom.deck': 0.34, 'bottom.compression': 17.3,
    'bottom.block': 'cgi', 'bottom.crank': 'forged', 'bottom.pistons': 'forged', 'bottom.rods': 'forged', 'top.valvetrain': 'ohv',
    'top.valves': 2, 'top.cam': 'economy', 'top.springs': 'stiff', 'ind.aspiration': 'compound', 'ind.turboSize': 0.052,
    'ind.turboAR': 0.55, 'ind.boost': 2.1, 'ind.intercooler': 'air_air', 'ind.intercoolerSize': 1.8, 'intake.runner': 0.45,
    'fuel.system': 'direct', 'fuel.type': 'diesel', 'exh.diameter': 0.09, 'misc.redline': 2800, 'misc.flywheel': 28, 'misc.cooling': 2
  }),
  P('i4_mild_hybrid_1_5', '1.5 turbo I4 mild hybrid', 115, 250, {
    'layout.type': 'inline', 'layout.cylinders': 4, 'bottom.bore': 0.0745, 'bottom.stroke': 0.0859, 'bottom.compression': 10.5,
    'bottom.pistons': 'forged', 'bottom.rods': 'forged', 'bottom.crank': 'forged', 'top.vvt': 'both', 'top.cam': 'economy', 'ind.aspiration': 'twin_scroll', 'ind.turboSize': 0.039, 'ind.turboAR': 0.5,
    'ind.boost': 0.95, 'fuel.system': 'direct', 'fuel.type': 'gas98', 'misc.redline': 5000,
    'hybrid.kind': 'mild', 'hybrid.power': 12, 'hybrid.torque': 55, 'hybrid.maxRpm': 12000, 'hybrid.battery': 0.5,
    'hybrid.voltage': 48, 'hybrid.chemistry': 'lto', 'hybrid.regen': 0.35
  }),
  P('i4_full_hybrid_2_0', '2.0 naturally aspirated I4 full hybrid', 110, 190, {
    'layout.type': 'inline', 'layout.cylinders': 4, 'bottom.bore': 0.084, 'bottom.stroke': 0.0902, 'bottom.compression': 13,
    'top.vvt': 'both', 'top.cam': 'economy', 'intake.runner': 0.38, 'fuel.system': 'direct', 'fuel.type': 'gas98', 'misc.redline': 6200,
    'hybrid.kind': 'full', 'hybrid.placement': 'crank', 'hybrid.power': 80, 'hybrid.torque': 210, 'hybrid.maxRpm': 13500,
    'hybrid.battery': 1.8, 'hybrid.voltage': 300, 'hybrid.chemistry': 'nimh', 'hybrid.regen': 0.7, 'hybrid.strategy': 'balanced'
  }),
  P('i4_plugin_hybrid_2_0', '2.0 turbo I4 plug-in hybrid', 200, 400, {
    'layout.type': 'inline', 'layout.cylinders': 4, 'bottom.bore': 0.082, 'bottom.stroke': 0.0947, 'bottom.compression': 10,
    'top.vvt': 'both', 'top.cam': 'economy', 'ind.aspiration': 'twin_scroll', 'ind.turboSize': 0.046, 'ind.turboAR': 0.55,
    'ind.boost': 1.4, 'ind.intercooler': 'water_air', 'bottom.pistons': 'forged', 'bottom.rods': 'forged', 'bottom.crank': 'forged', 'fuel.system': 'direct', 'fuel.type': 'gas98', 'misc.redline': 6500,
    'hybrid.kind': 'plugin', 'hybrid.placement': 'rear_axle', 'hybrid.power': 150, 'hybrid.torque': 330, 'hybrid.maxRpm': 16000,
    'hybrid.battery': 22, 'hybrid.voltage': 400, 'hybrid.chemistry': 'nmc', 'hybrid.regen': 0.8, 'hybrid.strategy': 'ev'
  }),
  ...electricPresetData.map(p => P(p.id, p.label, p.kw, p.nm, { type: 'electric', ...p.values }))
];
