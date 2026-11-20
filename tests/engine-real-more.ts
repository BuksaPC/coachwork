// Additional real production engines, described only by published hardware (bore, stroke, compression ratio, induction and
// peak boost, injection, valvetrain, redline, cams/springs/headers as fitted). Figures are manufacturer peak kW / Nm.
// Inputs must never be tuned to hit the figures: fix the physics in src/engine instead.
export interface RealEngine {
  name: string;
  kw: number;
  nm: number;
  /** published peak-power rpm */
  pkRpm: number;
  /** published peak-torque rpm band [from, to] (flat plateau / single published point) */
  band?: [number, number];
  /** turbo or diesel engines get the curve-shape checks */
  hw: Record<string, unknown>;
}
const I = (n: number) => ({ 'layout.type': 'inline', 'layout.cylinders': n });
const V = (n: number, a = 90) => ({ 'layout.type': 'v', 'layout.cylinders': n, 'layout.bankAngle': a });
const FL = (n: number) => ({ 'layout.type': 'flat', 'layout.cylinders': n });
const SPORT = { 'top.cam': 'sport', 'top.springs': 'stiff' };

export const MORE_ENGINES: RealEngine[] = [
  // ---- downsized / modern turbo petrol
  { name: 'VW 1.4 TSI EA211 150 PS I4', kw: 110, nm: 250, pkRpm: 5500, band: [1500, 3500],
    hw: { ...I(4), 'bottom.bore': .0745, 'bottom.stroke': .08, 'bottom.compression': 10.0, 'ind.aspiration': 'turbo', 'ind.turboSize': .038, 'ind.boost': 1.2, 'top.vvt': 'intake', 'fuel.system': 'direct', 'misc.redline': 6200 } },
  { name: 'Ford 1.5 EcoBoost 182 PS I4', kw: 134, nm: 240, pkRpm: 6000, band: [1600, 5000],
    hw: { ...I(4), 'bottom.bore': .079, 'bottom.stroke': .0764, 'bottom.compression': 10.0, 'ind.aspiration': 'turbo', 'ind.turboSize': .040, 'ind.boost': 1.3, 'top.vvt': 'both', 'fuel.system': 'direct', 'misc.redline': 6500 } },
  { name: 'Peugeot EB2DT 1.2 PureTech 110 I3', kw: 81, nm: 205, pkRpm: 5500, band: [1500, 3500],
    hw: { ...I(3), 'bottom.bore': .075, 'bottom.stroke': .0905, 'bottom.compression': 10.5, 'ind.aspiration': 'turbo', 'ind.turboSize': .036, 'ind.boost': 1.0, 'top.vvt': 'intake', 'fuel.system': 'direct', 'misc.redline': 6000 } },
  { name: 'PSA/BMW EP6DTS 1.6 THP (Mini Cooper S R56)', kw: 128, nm: 240, pkRpm: 5500, band: [1600, 5000],
    hw: { ...I(4), 'bottom.bore': .077, 'bottom.stroke': .0858, 'bottom.compression': 10.5, 'ind.aspiration': 'twin_scroll', 'ind.turboSize': .040, 'ind.boost': 1.0, 'top.vvt': 'both', 'fuel.system': 'direct', 'misc.redline': 6500 } },
  { name: 'Hyundai Gamma 1.6 T-GDI (Veloster Turbo)', kw: 150, nm: 265, pkRpm: 6000, band: [1500, 4500],
    hw: { ...I(4), 'bottom.bore': .077, 'bottom.stroke': .0854, 'bottom.compression': 9.5, 'ind.aspiration': 'twin_scroll', 'ind.turboSize': .042, 'ind.boost': 1.0, 'top.vvt': 'both', 'fuel.system': 'direct', 'misc.redline': 6500 } },
  { name: 'Hyundai Theta II 2.0 T-GDI (Sonata 2011)', kw: 204, nm: 365, pkRpm: 6000, band: [1750, 4500],
    hw: { ...I(4), 'bottom.bore': .086, 'bottom.stroke': .086, 'bottom.compression': 9.5, 'ind.aspiration': 'twin_scroll', 'ind.turboSize': .048, 'ind.boost': 1.0, 'top.vvt': 'both', 'fuel.system': 'direct', 'misc.redline': 6500 } },
  { name: 'GM LNF 2.0T (Cobalt SS)', kw: 191, nm: 353, pkRpm: 5300, band: [2500, 5300],
    hw: { ...I(4), 'bottom.bore': .086, 'bottom.stroke': .086, 'bottom.compression': 9.2, 'bottom.pistons': 'forged', 'ind.aspiration': 'twin_scroll', 'ind.turboSize': .048, 'ind.boost': 1.2, 'top.vvt': 'both', 'fuel.system': 'direct', 'misc.redline': 6500 } },
  { name: 'Mazda SkyActiv 2.5T (CX-9)', kw: 170, nm: 420, pkRpm: 5000, band: [2000, 4000],
    hw: { ...I(4), 'bottom.bore': .089, 'bottom.stroke': .1, 'bottom.compression': 10.5, 'ind.aspiration': 'turbo', 'ind.turboSize': .050, 'ind.boost': 1.0, 'top.vvt': 'both', 'fuel.system': 'direct', 'misc.redline': 6000 } },
  { name: 'BMW B58 3.0T I6 (M340i)', kw: 275, nm: 500, pkRpm: 5500, band: [1900, 5000],
    hw: { ...I(6), 'bottom.bore': .082, 'bottom.stroke': .0946, 'bottom.compression': 11.0, 'ind.aspiration': 'twin_scroll', 'ind.turboSize': .054, 'ind.boost': 1.2, 'top.vvt': 'both', 'top.vvl': false, 'fuel.system': 'direct', 'fuel.type': 'gas98', 'misc.redline': 7000 } },
  { name: 'Audi 4.0 TFSI twin-turbo V8 (RS6 C7)', kw: 412, nm: 700, pkRpm: 6000, band: [1750, 5500],
    hw: { ...V(8), 'bottom.bore': .0845, 'bottom.stroke': .089, 'bottom.compression': 10.1, 'ind.aspiration': 'twin_turbo', 'ind.turboSize': .048, 'ind.boost': 1.1, 'top.vvt': 'both', 'fuel.system': 'direct', 'fuel.type': 'gas98', 'misc.redline': 7000 } },
  { name: 'Porsche 996 Turbo M96/70 flat-6', kw: 309, nm: 560, pkRpm: 6000, band: [2700, 4600],
    hw: { ...FL(6), 'bottom.bore': .1, 'bottom.stroke': .0764, 'bottom.compression': 9.4, 'ind.aspiration': 'twin_turbo', 'ind.turboSize': .045, 'ind.boost': .8, 'top.vvt': 'intake', 'fuel.system': 'port', 'fuel.type': 'gas98', 'misc.redline': 6750 } },
  // ---- older port-injected high-boost petrol
  { name: 'Toyota 3S-GTE 2.0T (ST205 Celica GT-Four)', kw: 183, nm: 304, pkRpm: 6000, band: [3200, 4400],
    hw: { ...I(4), 'bottom.bore': .086, 'bottom.stroke': .086, 'bottom.compression': 8.5, 'ind.aspiration': 'turbo', 'ind.turboSize': .046, 'ind.boost': .85, 'fuel.system': 'port', 'misc.redline': 7500 } },
  { name: 'Nissan SR20DET 2.0T (S15 Silvia)', kw: 184, nm: 275, pkRpm: 6400, band: [4800, 4800],
    hw: { ...I(4), 'bottom.bore': .086, 'bottom.stroke': .086, 'bottom.compression': 8.5, 'ind.aspiration': 'turbo', 'ind.turboSize': .046, 'ind.boost': .8, 'ind.bearing': 'ball', 'top.vvt': 'intake', 'fuel.system': 'port', 'misc.redline': 7500 } },
  { name: 'Nissan RB26DETT 2.6 twin-turbo I6', kw: 206, nm: 363, pkRpm: 6800, band: [4400, 4400],
    hw: { ...I(6), 'bottom.bore': .086, 'bottom.stroke': .0737, 'bottom.compression': 8.5, 'ind.aspiration': 'twin_turbo', 'ind.turboSize': .040, 'ind.boost': .7, 'fuel.system': 'port', 'misc.redline': 8000 } },
  { name: 'Subaru EJ257 2.5T (WRX STI 2008)', kw: 227, nm: 393, pkRpm: 6000, band: [4000, 4000],
    hw: { ...FL(4), 'bottom.bore': .0995, 'bottom.stroke': .079, 'bottom.compression': 8.2, 'ind.aspiration': 'twin_scroll', 'ind.turboSize': .050, 'ind.boost': 1.0, 'top.vvt': 'intake', 'fuel.system': 'port', 'misc.redline': 6700 } },
  // ---- kei turbo
  { name: 'Suzuki K6A 660 turbo I3 (Jimny JB23)', kw: 47, nm: 103, pkRpm: 6000, band: [3500, 3500],
    hw: { ...I(3), 'bottom.bore': .068, 'bottom.stroke': .0604, 'bottom.compression': 9.0, 'ind.aspiration': 'turbo', 'ind.turboSize': .030, 'ind.boost': .7, 'fuel.system': 'port', 'misc.redline': 7500 } },
  { name: 'Honda S07A 660 turbo I3 (S660)', kw: 47, nm: 104, pkRpm: 6000, band: [2600, 4000],
    hw: { ...I(3), 'bottom.bore': .0600, 'bottom.stroke': .0776, 'bottom.compression': 9.5, 'ind.aspiration': 'turbo', 'ind.turboSize': .030, 'ind.boost': .8, 'top.vvt': 'intake', 'fuel.system': 'port_direct', 'misc.redline': 7000 } },
  // ---- diesels
  { name: 'Mercedes OM651 2.1 diesel (C220 CDI)', kw: 125, nm: 400, pkRpm: 3800, band: [1400, 2800],
    hw: { ...I(4), 'ind.vgt': true, 'bottom.bore': .083, 'bottom.stroke': .099, 'bottom.compression': 16.2, 'ind.aspiration': 'turbo', 'ind.turboSize': .042, 'ind.boost': 1.6, 'fuel.system': 'direct', 'fuel.type': 'diesel', 'misc.redline': 5000 } },
  { name: 'PSA DW10 2.0 HDi 136 hp', kw: 100, nm: 320, pkRpm: 4000, band: [2000, 2750],
    hw: { ...I(4), 'ind.vgt': true, 'bottom.bore': .085, 'bottom.stroke': .088, 'bottom.compression': 17.6, 'ind.aspiration': 'turbo', 'ind.turboSize': .038, 'ind.boost': 1.4, 'fuel.system': 'direct', 'fuel.type': 'diesel', 'misc.redline': 4800 } },
  { name: 'BMW M57 3.0d I6 (330d)', kw: 170, nm: 500, pkRpm: 4000, band: [2000, 2750],
    hw: { ...I(6), 'ind.vgt': true, 'bottom.bore': .084, 'bottom.stroke': .09, 'bottom.compression': 17.0, 'ind.aspiration': 'turbo', 'ind.turboSize': .048, 'ind.boost': 1.6, 'fuel.system': 'direct', 'fuel.type': 'diesel', 'misc.redline': 4800 } },
  { name: 'Ford 6.7 Power Stroke V8 diesel (2011)', kw: 291, nm: 997, pkRpm: 2800, band: [1600, 1900],
    hw: { ...V(8), 'ind.vgt': true, 'bottom.bore': .099, 'bottom.stroke': .108, 'bottom.compression': 15.8, 'bottom.block': 'cgi', 'ind.aspiration': 'turbo', 'ind.turboSize': .060, 'ind.boost': 1.8, 'fuel.system': 'direct', 'fuel.type': 'diesel', 'misc.redline': 3600 } },
  { name: 'Volvo D13K500 12.8 diesel I6 (truck)', kw: 368, nm: 2500, pkRpm: 1600, band: [1050, 1400],
    hw: { ...I(6), 'bottom.bore': .131, 'bottom.stroke': .158, 'bottom.compression': 17.0, 'bottom.block': 'iron', 'ind.aspiration': 'turbo', 'ind.turboSize': .085, 'ind.boost': 2.0, 'fuel.system': 'direct', 'fuel.type': 'diesel', 'misc.redline': 2200 } },
  // ---- high-rev NA
  { name: 'BMW S65B40 4.0 V8 (M3 E92)', kw: 309, nm: 400, pkRpm: 8300,
    hw: { ...V(8), 'bottom.bore': .092, 'bottom.stroke': .0752, 'bottom.compression': 12.0, ...SPORT, 'top.vvt': 'both', 'intake.type': 'itb', 'fuel.system': 'port', 'fuel.type': 'gas98', 'exh.manifold': 'equal', 'exh.diameter': .06, 'misc.redline': 8400 } },
  { name: 'BMW S85B50 5.0 V10 (M5 E60)', kw: 373, nm: 520, pkRpm: 7750,
    hw: { ...V(10, 90), 'bottom.bore': .0945, 'bottom.stroke': .0752, 'bottom.compression': 12.0, ...SPORT, 'top.vvt': 'both', 'intake.type': 'itb', 'fuel.system': 'port', 'fuel.type': 'gas98', 'exh.manifold': 'equal', 'exh.diameter': .06, 'misc.redline': 8250 } },
  { name: 'Honda B18C 1.8 Type R (USDM)', kw: 145, nm: 178, pkRpm: 8000,
    hw: { ...I(4), 'bottom.bore': .081, 'bottom.stroke': .0872, 'bottom.compression': 10.6, 'bottom.pistons': 'forged', 'top.vvl': true, ...SPORT, 'fuel.system': 'port', 'fuel.type': 'gas98', 'exh.manifold': 'equal', 'misc.redline': 8400 } },
  { name: 'Honda F22C1 2.2 (S2000 AP2 USDM)', kw: 177, nm: 218, pkRpm: 7800,
    hw: { ...I(4), 'bottom.bore': .087, 'bottom.stroke': .091, 'bottom.compression': 11.1, 'bottom.pistons': 'forged', 'top.vvl': true, ...SPORT, 'fuel.system': 'port', 'fuel.type': 'gas98', 'exh.manifold': 'equal', 'misc.redline': 8200 } },
  { name: 'Porsche 997.1 GT3 3.6 flat-6 (M97/76)', kw: 305, nm: 405, pkRpm: 7600,
    hw: { ...FL(6), 'bottom.bore': .1, 'bottom.stroke': .0764, 'bottom.compression': 12.0, 'bottom.rods': 'titanium', 'top.vvt': 'intake', 'top.cam': 'race', 'top.springs': 'stiff', 'fuel.system': 'port', 'fuel.type': 'gas98', 'exh.manifold': 'equal', 'misc.lube': 'dry', 'misc.redline': 8400 } },
  { name: 'Yamaha YZF-R1 (2009) 998 cc crossplane I4', kw: 133, nm: 115, pkRpm: 12500,
    hw: { ...I(4), 'bottom.bore': .078, 'bottom.stroke': .0522, 'bottom.compression': 12.7, 'bottom.pistons': 'forged', 'bottom.rods': 'titanium', 'top.cam': 'race', 'top.springs': 'race', 'intake.type': 'itb', 'intake.runner': 0.1, 'fuel.system': 'port', 'fuel.type': 'gas98', 'exh.manifold': 'equal', 'misc.flywheel': 1.5, 'misc.redline': 13500 } },
  { name: 'Ducati 1098 V-twin desmo', kw: 119, nm: 122, pkRpm: 9750,
    hw: { ...V(2, 90), 'bottom.bore': .104, 'bottom.stroke': .0647, 'bottom.compression': 12.5, 'top.valvetrain': 'desmo', 'top.cam': 'race', 'intake.runner': 0.15, 'fuel.system': 'port', 'fuel.type': 'gas98', 'exh.manifold': 'short', 'misc.flywheel': 2.5, 'misc.redline': 10500 } },
  // ---- mainstream NA
  { name: 'Honda K24Z 2.4 I4 (Accord 2008)', kw: 132, nm: 218, pkRpm: 6500,
    hw: { ...I(4), 'bottom.bore': .087, 'bottom.stroke': .099, 'bottom.compression': 11.0, 'top.vvt': 'intake', 'fuel.system': 'port', 'misc.redline': 6800 } },
  { name: 'Toyota 2AR-FE 2.5 I4 (Camry 2010)', kw: 133, nm: 232, pkRpm: 6000,
    hw: { ...I(4), 'bottom.bore': .09, 'bottom.stroke': .098, 'bottom.compression': 10.4, 'top.vvt': 'both', 'fuel.system': 'port', 'misc.redline': 6500 } },
  { name: 'Nissan VQ35DE 3.5 V6 (350Z 2005)', kw: 214, nm: 371, pkRpm: 6200,
    hw: { ...V(6, 60), 'bottom.bore': .0955, 'bottom.stroke': .0814, 'bottom.compression': 10.3, 'top.vvt': 'intake', 'fuel.system': 'port', 'fuel.type': 'gas98', 'misc.redline': 6600 } },
  { name: 'GM LS1 5.7 V8 (Corvette C5 1997)', kw: 257, nm: 475, pkRpm: 5600,
    hw: { ...V(8), 'top.valvetrain': 'ohv', 'top.valves': 2, 'bottom.bore': .099, 'bottom.stroke': .092, 'bottom.compression': 10.1, 'fuel.system': 'port', 'exh.manifold': 'short', 'misc.redline': 6000 } },
  { name: 'Chrysler 5.7 Hemi V8 (Charger R/T 2009)', kw: 276, nm: 535, pkRpm: 5000,
    hw: { ...V(8), 'top.valvetrain': 'ohv', 'top.valves': 2, 'bottom.bore': .0995, 'bottom.stroke': .0909, 'bottom.compression': 10.5, 'bottom.block': 'iron', 'fuel.system': 'port', 'misc.redline': 5800 } },
  // ---- old / carburetted
  { name: 'VW Type 1 1600 dual-port flat-4 (carb)', kw: 44, nm: 108, pkRpm: 4400,
    hw: { ...FL(4), 'top.valvetrain': 'ohv', 'top.valves': 2, 'bottom.bore': .0855, 'bottom.stroke': .069, 'bottom.compression': 7.5, 'bottom.block': 'magnesium', 'top.head': 'aluminium', 'intake.type': 'carbs', 'intake.carbCount': 1, 'intake.barrels': 1, 'fuel.system': 'carb', 'fuel.type': 'gas91', 'top.cam': 'economy', 'misc.redline': 5000 } },
  // ---- supercharged
  { name: 'Mercedes M113K 5.5 SC V8 (SL55 AMG)', kw: 350, nm: 700, pkRpm: 6100, band: [2650, 4500],
    hw: { ...V(8), 'top.valvetrain': 'sohc', 'top.valves': 3, 'bottom.bore': .097, 'bottom.stroke': .092, 'bottom.compression': 9.0, 'ind.aspiration': 'twin_screw', 'ind.blowerSize': 1.9, 'ind.blowerPulley': 2.2, 'ind.boost': .85, 'fuel.system': 'port', 'fuel.type': 'gas98', 'misc.redline': 6200 } },
  { name: 'Ford 5.4 Shelby GT500 V8 (Roots TVS 2300)', kw: 373, nm: 651, pkRpm: 6000, band: [4500, 4500],
    hw: { ...V(8), 'bottom.bore': .0902, 'bottom.stroke': .1058, 'bottom.compression': 8.4, 'ind.aspiration': 'roots', 'ind.blowerSize': 2.3, 'ind.blowerPulley': 2.0, 'ind.boost': .65, 'fuel.system': 'port', 'fuel.type': 'gas95', 'misc.redline': 6500 } },
  { name: 'Audi 3.0 TFSI supercharged V6 (S4 B8)', kw: 245, nm: 440, pkRpm: 5800, band: [2900, 5300],
    hw: { ...V(6, 90), 'bottom.bore': .0845, 'bottom.stroke': .089, 'bottom.compression': 10.5, 'ind.aspiration': 'roots', 'ind.blowerSize': 1.0, 'ind.blowerPulley': 3.0, 'ind.boost': .8, 'top.vvt': 'intake', 'fuel.system': 'direct', 'fuel.type': 'gas98', 'misc.redline': 6800 } },
  { name: 'Mercedes M271 1.8 Kompressor I4 (C200K)', kw: 120, nm: 240, pkRpm: 5500, band: [3000, 4000],
    hw: { ...I(4), 'bottom.bore': .082, 'bottom.stroke': .0851, 'bottom.compression': 9.5, 'ind.aspiration': 'roots', 'ind.blowerSize': .75, 'ind.blowerPulley': 2.2, 'ind.boost': .6, 'top.vvt': 'intake', 'fuel.system': 'port', 'fuel.type': 'gas95', 'misc.redline': 6200 } },
  // ---- additional hold-out engines (from the reviewer's earlier file)
  { name: 'Subaru FA24 2.4T flat-4 (WRX 2022)', kw: 202, nm: 350, pkRpm: 5600, band: [2000, 5200],
    hw: { ...FL(4), 'bottom.bore': .094, 'bottom.stroke': .086, 'bottom.compression': 10.6, 'ind.aspiration': 'turbo', 'ind.turboSize': .046, 'ind.boost': 1.2, 'top.vvt': 'both', 'fuel.system': 'direct', 'misc.redline': 6000 } },
  { name: 'GM LS7 7.0 V8 (Corvette Z06 C6)', kw: 376, nm: 637, pkRpm: 6300,
    hw: { ...V(8), 'top.valvetrain': 'ohv', 'top.valves': 2, 'bottom.bore': .1048, 'bottom.stroke': .1016, 'bottom.compression': 11.0, 'bottom.rods': 'titanium', 'bottom.pistons': 'forged', 'top.cam': 'sport', 'top.springs': 'stiff', 'fuel.system': 'port', 'exh.manifold': 'short', 'exh.diameter': .07, 'misc.lube': 'dry', 'misc.redline': 7000 } },
  { name: 'Audi 2.5 TFSI I5 (RS3 8V)', kw: 294, nm: 480, pkRpm: 6000, band: [1700, 5850],
    hw: { ...I(5), 'bottom.bore': .0825, 'bottom.stroke': .0928, 'bottom.compression': 10.0, 'bottom.pistons': 'forged', 'ind.aspiration': 'turbo', 'ind.turboSize': .054, 'ind.boost': 1.35, 'top.vvt': 'intake', 'top.vvl': true, 'top.springs': 'stiff', 'fuel.system': 'port_direct', 'fuel.type': 'gas98', 'exh.diameter': .07, 'misc.redline': 7000 } },
  { name: 'Ford 3.5 EcoBoost V6 (F-150 2017)', kw: 280, nm: 637, pkRpm: 5000, band: [3500, 3500],
    hw: { ...V(6, 60), 'bottom.bore': .0924, 'bottom.stroke': .0867, 'bottom.compression': 10.5, 'ind.aspiration': 'twin_turbo', 'ind.turboSize': .046, 'ind.boost': 1.3, 'top.vvt': 'both', 'fuel.system': 'port_direct', 'misc.redline': 6000 } },
];
