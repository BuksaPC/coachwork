/** Peak cylinder pressure capacities (bar, before the diesel/rotary scale) of the parts that contain it. Shared by the failure analysis and the build warnings. */
export const PCP_BLOCK: Record<string, number> = { iron: 180, aluminium: 160, cgi: 200, magnesium: 110 };
/** Head gasket: composite fibre (stock economy), multi-layer steel (modern production / tuned), copper-ringed (race, O-ringed deck). */
export const PCP_GASKET: Record<string, number> = { composite: 140, mls: 185, copper: 260 };
export const PCP_PISTON: Record<string, number> = { cast: 100, hypereutectic: 150, forged: 190 };
export const PCP_ROD: Record<string, number> = { cast: 110, forged: 175, titanium: 175 };
export const PCP_CRANK: Record<string, number> = { cast: 115, forged: 180, billet: 240 };

/** What contains the cylinder pressure at the top of the engine: the weaker of the block and the head gasket. */
export const sealPressure = (block: string, gasket: string): number =>
  Math.min(PCP_BLOCK[block] ?? 170, PCP_GASKET[gasket] ?? PCP_GASKET.mls);

/** Assembly mean piston speed ratings (m/s) of the crank, rods and pistons. Cast about 20, forged about 24-26, billet/titanium higher. */
export const SP_CRANK: Record<string, number> = { cast: 20.5, forged: 28, billet: 30 };
export const SP_ROD: Record<string, number> = { cast: 20.5, forged: 26, titanium: 29 };
export const SP_PISTON: Record<string, number> = { cast: 20.5, hypereutectic: 24, forged: 26 };
