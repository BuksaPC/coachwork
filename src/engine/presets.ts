/** Generic engine presets (no brand or model names). Unlisted parameters take their defaults. */
import type { Values } from '../core/design';
import { defaultsOf } from '../core/params';
import { engineParamDefs } from './params';

const base = defaultsOf(engineParamDefs);
const P = (id: string, label: string, v: Values): { id: string; label: string; values: Values } => ({ id, label, values: { ...base, ...v } });

export const ENGINE_PRESETS: { id: string; label: string; values: Values }[] = [
  P('i3_turbo_1_0', '1.0 I3 Turbo', {
    'layout.type': 'inline', 'layout.cylinders': 3, 'bottom.bore': 0.0745, 'bottom.stroke': 0.0767, 'bottom.compression': 10, 'bottom.block': 'aluminium', 'bottom.balance': true,
    'top.valvetrain': 'dohc', 'top.valves': 4, 'top.vvt': 'both', 'top.cam': 'road',
    'ind.aspiration': 'turbo', 'ind.turboSize': 0.038, 'ind.turboAR': 0.55, 'ind.boost': 0.9, 'ind.intercooler': 'air_air', 'ind.intercoolerSize': 0.9,
    'intake.runner': 0.28, 'fuel.system': 'direct', 'fuel.type': 'gas95', 'exh.manifold': 'cast', 'exh.diameter': 0.05, 'misc.redline': 6500, 'misc.flywheel': 7
  }),
  P('i4_na_1_6', '1.6 I4 NA', {
    'layout.type': 'inline', 'layout.cylinders': 4, 'bottom.bore': 0.0795, 'bottom.stroke': 0.0805, 'bottom.compression': 11, 'bottom.pistons': 'hypereutectic',
    'top.valvetrain': 'dohc', 'top.valves': 4, 'top.vvt': 'intake', 'top.cam': 'road', 'intake.runner': 0.3, 'fuel.system': 'port', 'fuel.type': 'gas95',
    'exh.manifold': 'cast', 'exh.diameter': 0.048, 'misc.redline': 6800, 'misc.flywheel': 7.5
  }),
  P('i4_turbo_2_0', '2.0 Turbo I4', {
    'layout.type': 'inline', 'layout.cylinders': 4, 'bottom.bore': 0.086, 'bottom.stroke': 0.086, 'bottom.compression': 9.6, 'bottom.pistons': 'forged', 'bottom.block': 'aluminium',
    'top.valvetrain': 'dohc', 'top.valves': 4, 'top.vvt': 'both', 'top.cam': 'road',
    'ind.aspiration': 'twin_scroll', 'ind.turboSize': 0.048, 'ind.turboAR': 0.6, 'ind.boost': 1.1, 'ind.intercooler': 'air_air', 'ind.intercoolerSize': 1.1,
    'intake.runner': 0.3, 'fuel.system': 'direct', 'fuel.type': 'gas98', 'exh.manifold': 'short', 'exh.diameter': 0.06, 'misc.redline': 6800, 'misc.flywheel': 8
  }),
  P('flat4_turbo_2_5', '2.5 Flat-4 Turbo', {
    'layout.type': 'flat', 'layout.cylinders': 4, 'bottom.bore': 0.0995, 'bottom.stroke': 0.079, 'bottom.compression': 9, 'bottom.pistons': 'forged', 'bottom.block': 'aluminium',
    'top.valvetrain': 'dohc', 'top.valves': 4, 'top.vvt': 'both', 'top.cam': 'road',
    'ind.aspiration': 'turbo', 'ind.turboSize': 0.052, 'ind.turboAR': 0.7, 'ind.boost': 1.0, 'ind.intercooler': 'air_air', 'ind.intercoolerSize': 1.0,
    'intake.runner': 0.3, 'fuel.system': 'direct', 'fuel.type': 'gas98', 'exh.manifold': 'long', 'exh.diameter': 0.062, 'misc.redline': 6800, 'misc.flywheel': 8
  }),
  P('i6_twinturbo_3_0', '3.0 I6 Twin-Turbo', {
    'layout.type': 'inline', 'layout.cylinders': 6, 'bottom.bore': 0.084, 'bottom.stroke': 0.0894, 'bottom.compression': 10.2, 'bottom.pistons': 'forged', 'bottom.crank': 'forged', 'bottom.block': 'aluminium',
    'top.valvetrain': 'dohc', 'top.valves': 4, 'top.vvt': 'both', 'top.cam': 'road',
    'ind.aspiration': 'twin_turbo', 'ind.turboSize': 0.045, 'ind.turboAR': 0.6, 'ind.boost': 1.0, 'ind.intercooler': 'air_air', 'ind.intercoolerSize': 1.2,
    'intake.runner': 0.3, 'fuel.system': 'direct', 'fuel.type': 'gas98', 'exh.manifold': 'equal', 'exh.diameter': 0.064, 'misc.redline': 7000, 'misc.flywheel': 9, 'misc.cooling': 1.15
  }),
  P('v6_na_3_5', '3.5 V6 NA', {
    'layout.type': 'v', 'layout.cylinders': 6, 'layout.bankAngle': 60, 'layout.fire': 'even', 'bottom.bore': 0.0945, 'bottom.stroke': 0.0833, 'bottom.compression': 11.3,
    'top.valvetrain': 'dohc', 'top.valves': 4, 'top.vvt': 'both', 'top.cam': 'road', 'intake.runner': 0.32, 'intake.plenum': 1.2, 'fuel.system': 'port_direct', 'fuel.type': 'gas95',
    'exh.manifold': 'short', 'exh.diameter': 0.055, 'misc.redline': 6800, 'misc.flywheel': 9
  }),
  P('v8_cross_5_0', '5.0 V8 Crossplane NA', {
    'layout.type': 'v', 'layout.cylinders': 8, 'layout.bankAngle': 90, 'layout.crank': 'crossplane', 'bottom.bore': 0.0925, 'bottom.stroke': 0.092, 'bottom.compression': 11.5, 'bottom.pistons': 'forged', 'bottom.crank': 'forged',
    'top.valvetrain': 'dohc', 'top.valves': 4, 'top.vvt': 'both', 'top.cam': 'sport', 'intake.runner': 0.3, 'intake.plenum': 1.3, 'fuel.system': 'port_direct', 'fuel.type': 'gas98',
    'exh.manifold': 'short', 'exh.diameter': 0.062, 'exh.muffler': 'sport', 'misc.redline': 7200, 'misc.flywheel': 11
  }),
  P('v8_flat_tt_4_0', '4.0 V8 Flatplane Twin-Turbo', {
    'layout.type': 'v', 'layout.cylinders': 8, 'layout.bankAngle': 90, 'layout.crank': 'flatplane', 'bottom.bore': 0.0866, 'bottom.stroke': 0.0847, 'bottom.compression': 9.6, 'bottom.pistons': 'forged', 'bottom.crank': 'forged', 'bottom.rods': 'forged',
    'top.valvetrain': 'dohc', 'top.valves': 4, 'top.vvt': 'both', 'top.cam': 'sport', 'ind.aspiration': 'twin_turbo', 'ind.turboSize': 0.052, 'ind.turboAR': 0.65, 'ind.boost': 1.2,
    'ind.intercooler': 'water_air', 'ind.intercoolerSize': 1.2, 'intake.runner': 0.26, 'fuel.system': 'direct', 'fuel.type': 'gas98', 'exh.manifold': 'equal', 'exh.diameter': 0.064, 'misc.redline': 7500, 'misc.flywheel': 9, 'misc.cooling': 1.2, 'misc.lube': 'dry'
  }),
  P('v12_na_6_5', '6.5 V12 NA', {
    'layout.type': 'v', 'layout.cylinders': 12, 'layout.bankAngle': 60, 'bottom.bore': 0.0895, 'bottom.stroke': 0.0868, 'bottom.compression': 11.8, 'bottom.pistons': 'forged', 'bottom.crank': 'billet', 'bottom.rods': 'titanium',
    'top.valvetrain': 'dohc', 'top.valves': 4, 'top.vvt': 'both', 'top.cam': 'race', 'intake.runner': 0.22, 'intake.plenum': 1.5, 'fuel.system': 'direct', 'fuel.type': 'gas98',
    'exh.manifold': 'equal', 'exh.diameter': 0.058, 'exh.muffler': 'sport', 'misc.redline': 8500, 'misc.flywheel': 11, 'misc.cooling': 1.1, 'misc.lube': 'dry'
  }),
  P('rotary_1_3', '1.3 Twin-Rotor', {
    'layout.type': 'rotary', 'rotary.rotors': 2, 'rotary.size': 0.654, 'bottom.compression': 10, 'bottom.block': 'aluminium', 'intake.runner': 0.22, 'intake.plenum': 1.0, 'fuel.system': 'port', 'fuel.type': 'gas95',
    'exh.manifold': 'short', 'exh.diameter': 0.058, 'misc.redline': 9000, 'misc.flywheel': 6
  }),
  P('i6_diesel_3_0', '3.0 I6 Diesel Turbo', {
    'layout.type': 'inline', 'layout.cylinders': 6, 'bottom.bore': 0.082, 'bottom.stroke': 0.0948, 'bottom.compression': 16.5, 'bottom.block': 'cgi', 'bottom.crank': 'forged', 'bottom.pistons': 'forged', 'bottom.rods': 'forged',
    'top.valvetrain': 'dohc', 'top.valves': 4, 'top.vvt': 'none', 'top.cam': 'economy', 'ind.aspiration': 'turbo', 'ind.turboSize': 0.05, 'ind.turboAR': 0.55, 'ind.boost': 1.7, 'ind.intercooler': 'air_air', 'ind.intercoolerSize': 1.2,
    'intake.runner': 0.35, 'fuel.system': 'direct', 'fuel.type': 'diesel', 'bottom.deck': 0.24, 'exh.manifold': 'cast', 'exh.diameter': 0.065, 'exh.cats': 1, 'misc.redline': 5000, 'misc.flywheel': 14, 'misc.cooling': 1.1
  }),
  P('w16_quad_8_0', '8.0 W16 Quad-Turbo', {
    'layout.type': 'w', 'layout.cylinders': 16, 'layout.bankAngle': 90, 'bottom.bore': 0.086, 'bottom.stroke': 0.0864, 'bottom.compression': 8.8, 'bottom.pistons': 'forged', 'bottom.crank': 'forged', 'bottom.rods': 'forged',
    'top.valvetrain': 'dohc', 'top.valves': 4, 'top.vvt': 'both', 'top.cam': 'sport', 'ind.aspiration': 'quad_turbo', 'ind.turboSize': 0.05, 'ind.turboAR': 0.7, 'ind.boost': 1.4, 'ind.intercooler': 'water_air', 'ind.intercoolerSize': 1.8,
    'intake.runner': 0.28, 'fuel.system': 'direct', 'fuel.type': 'gas100', 'exh.manifold': 'equal', 'exh.diameter': 0.07, 'exh.cats': 2, 'misc.redline': 6800, 'misc.flywheel': 12, 'misc.cooling': 2.8, 'misc.lube': 'dry'
  }),
  P('v8_blown_7_0', '7.0 V8 Pushrod Supercharged', {
    'layout.type': 'v', 'layout.cylinders': 8, 'layout.bankAngle': 90, 'layout.crank': 'crossplane', 'bottom.bore': 0.1041, 'bottom.stroke': 0.103, 'bottom.deck': 0.25, 'bottom.compression': 9.6, 'bottom.block': 'aluminium', 'bottom.pistons': 'forged', 'bottom.crank': 'forged', 'bottom.rods': 'forged',
    'top.head': 'aluminium', 'top.valvetrain': 'ohv', 'top.valves': 2, 'top.vvt': 'none', 'top.cam': 'sport', 'top.springs': 'stiff', 'ind.aspiration': 'roots', 'ind.blowerSize': 2.3, 'ind.blowerPulley': 1.9, 'ind.boost': 0.9, 'ind.intercooler': 'water_air', 'ind.intercoolerSize': 1.0,
    'intake.runner': 0.25, 'fuel.system': 'port', 'fuel.type': 'gas98', 'exh.manifold': 'long', 'exh.diameter': 0.07, 'exh.muffler': 'sport', 'misc.redline': 6500, 'misc.flywheel': 12, 'misc.cooling': 1.3
  })
];
