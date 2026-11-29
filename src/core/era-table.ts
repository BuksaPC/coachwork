/**
 * Era realism: the year each technology became available in (roughly) series production, one entry per row.
 * `source` is a short note on the reference car or event used for the date; dates are approximate on purpose (first
 * mass-market availability, not first prototype). Edit this file to retune; src/core/era.ts reads it and nothing else.
 * `test` gets the resolved design and returns true when the design uses the technology.
 */
import type { CarDesign } from './design';

export interface EraEntry {
  id: string;
  /** Shown in the warning: "<label> was not available in <year> (from <since>)". */
  label: string;
  since: number;
  source: string;
  test: (d: CarDesign) => boolean;
}

const ch = (d: CarDesign, k: string) => d.chassis[k];
const dt = (d: CarDesign, k: string) => d.drivetrain[k];
const activeEngine = (d: CarDesign) => (d.engines.find((e) => e.id === d.activeEngine) ?? d.engines[0])?.values ?? {};
const TURBO = ['turbo', 'twin_turbo', 'twin_scroll', 'sequential', 'compound', 'quad_turbo', 'twincharge'];
const diffs = ['front', 'rear', 'centre'].map((a) => `diff.${a}.type`);

export const ERA_TABLE: EraEntry[] = [
  { id: 'dct', label: 'A dual-clutch gearbox', since: 2003, source: 'VW/Audi DSG, Golf R32 (2003)', test: (d) => dt(d, 'gearbox.type') === 'dct' },
  { id: 'cvt', label: 'A CVT', since: 1987, source: 'Subaru Justy ECVT (1987), first mass-production steel-belt CVT', test: (d) => dt(d, 'gearbox.type') === 'cvt' },
  { id: 'carbon_ceramic', label: 'Carbon-ceramic brake discs', since: 2001, source: 'Porsche PCCB, 911 GT2 (2001)', test: (d) => ch(d, 'brakes.rotor') === 'carbon_ceramic' },
  { id: 'abs', label: 'ABS', since: 1978, source: 'Mercedes-Benz W116 S-Class with Bosch ABS 2 (1978)', test: (d) => ch(d, 'brakes.abs') !== false },
  { id: 'tcs', label: 'Traction control', since: 1987, source: 'Mercedes ASR and Toyota TRC (1987)', test: (d) => d.chassis['tcs.enabled'] !== false },
  { id: 'esc', label: 'Electronic stability control', since: 1995, source: 'Mercedes-Benz S600 coupe ESP (1995)', test: (d) => d.chassis['esc.enabled'] !== false },
  { id: 'adaptive_dampers', label: 'Adaptive dampers', since: 1983, source: 'Toyota Soarer TEMS (1983)', test: (d) => ch(d, 'dampers.adaptive') === true },
  { id: 'torque_vectoring', label: 'Torque-vectoring differentials', since: 1996, source: 'Honda Prelude ATTS (1996)', test: (d) => diffs.some((k) => dt(d, k) === 'tvec') },
  { id: 'power_steering', label: 'Power steering', since: 1951, source: 'Chrysler Imperial Hydraguide (1951)', test: (d) => ch(d, 'steering.power') === true },
  { id: 'multilink', label: 'Multilink suspension', since: 1982, source: 'Mercedes-Benz 190 E rear axle (1982)', test: (d) => ch(d, 'front.suspension') === 'multilink' || ch(d, 'rear.suspension') === 'multilink' },
  { id: 'macpherson', label: 'MacPherson strut suspension', since: 1949, source: 'Ford Consul/Zephyr (1950)', test: (d) => ch(d, 'front.suspension') === 'macpherson' || ch(d, 'rear.suspension') === 'macpherson' },
  { id: 'low_profile_tyres', label: 'Low-profile (under 50 series) tyres', since: 1974, source: 'Pirelli P7, first 50-series radial (1974)', test: (d) => Number(d.wheels['front.aspect']) < 50 || (d.wheels.rearSameAsFront === false && Number(d.wheels['rear.aspect']) < 50) },
  { id: 'turbo', label: 'A production turbocharger', since: 1962, source: 'Oldsmobile Jetfire and Chevrolet Corvair Monza Spyder (1962)', test: (d) => TURBO.includes(String(activeEngine(d)['ind.aspiration'])) },
  { id: 'multi_turbo', label: 'Sequential/twin/compound turbos', since: 1986, source: 'Porsche 959 sequential twin-turbo (1986)', test: (d) => ['twin_turbo', 'sequential', 'compound', 'twincharge'].includes(String(activeEngine(d)['ind.aspiration'])) },
  { id: 'quad_turbo', label: 'Quad turbochargers', since: 1991, source: 'Bugatti EB110 (1991)', test: (d) => activeEngine(d)['ind.aspiration'] === 'quad_turbo' },
  { id: 'tbi', label: 'Throttle-body injection', since: 1980, source: 'GM Cross-Fire / Bosch Mono-Jetronic era (early 1980s)', test: (d) => activeEngine(d)['fuel.system'] === 'tbi' },
  { id: 'port_injection', label: 'Electronic port injection', since: 1967, source: 'Volkswagen Type 3 with Bosch D-Jetronic (1967)', test: (d) => activeEngine(d)['fuel.system'] === 'port' },
  { id: 'direct_injection', label: 'Gasoline direct injection', since: 1996, source: 'Mitsubishi Galant GDI (1996); the 1954 Mercedes 300SL mechanical system was not electronic', test: (d) => ['direct', 'port_direct'].includes(String(activeEngine(d)['fuel.system'])) && activeEngine(d)['fuel.type'] !== 'diesel' },
  { id: 'vvt', label: 'Variable valve timing', since: 1980, source: 'Alfa Romeo Spider 2.0 (1980)', test: (d) => ['intake', 'both'].includes(String(activeEngine(d)['top.vvt'])) },
  { id: 'vvl', label: 'Variable valve lift', since: 1989, source: 'Honda VTEC, Integra/Civic (1989)', test: (d) => activeEngine(d)['top.vvl'] === true },
  { id: 'mild_hybrid', label: 'A mild hybrid', since: 1999, source: 'Honda Insight IMA (1999)', test: (d) => activeEngine(d)['hybrid.kind'] === 'mild' },
  { id: 'full_hybrid', label: 'A full hybrid', since: 1997, source: 'Toyota Prius NHW10 (1997)', test: (d) => activeEngine(d)['hybrid.kind'] === 'full' },
  { id: 'plugin_hybrid', label: 'A plug-in hybrid', since: 2008, source: 'BYD F3DM (2008), Chevrolet Volt (2010)', test: (d) => activeEngine(d)['hybrid.kind'] === 'plugin' },
  { id: 'electric', label: 'A battery-electric powertrain', since: 1996, source: 'GM EV1 (1996); earlier electric cars used lead-acid and were not mass produced', test: (d) => activeEngine(d)['type'] === 'electric' },
  { id: 'led_lights', label: 'Slim LED light units', since: 2004, source: 'Audi A8 W12 LED running lights (2004)', test: (d) => d.fixtures.some((f) => f.type === 'headlight' && f.values.style === 'led_strip') },
  { id: 'digital_dash', label: 'A digital instrument display', since: 1978, source: 'Cadillac Seville digital dash (1978)', test: (d) => d.interior['dash.gauges'] === 'digital' },
  { id: 'dash_screen', label: 'A centre infotainment screen', since: 1986, source: 'Buick Riviera CRT touchscreen (1986)', test: (d) => d.interior['dash.screen'] === true }
];
