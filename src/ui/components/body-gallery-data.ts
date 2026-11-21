/** Shared gallery catalogue; every BODY_TYPES entry has a group and a short silhouette description. */
export const BODY_GROUPS = ['Cars', 'Sports', 'Utility/Trucks', 'Open-wheel', 'Special'] as const;
export const BODY_GALLERY: Record<string, { group: typeof BODY_GROUPS[number]; description: string }> = {
  coupe: { group: 'Cars', description: 'Two doors, a low roof and flowing rear deck.' },
  hatchback: { group: 'Cars', description: 'Compact proportions with a practical rear hatch.' },
  sedan: { group: 'Cars', description: 'Four doors and a separate three-box trunk.' },
  wagon: { group: 'Cars', description: 'An extended roof with generous cargo space.' },
  kei: { group: 'Cars', description: 'Tiny footprint, upright cabin, light proportions.' },
  microcar: { group: 'Cars', description: 'Ultra-compact city-car silhouette.' },
  hot_hatch: { group: 'Sports', description: 'Short hatchback with a wider sporting stance.' },
  convertible: { group: 'Sports', description: 'Open-top cruising with a sculpted rear deck.' },
  supercar: { group: 'Sports', description: 'Low, wide, mid-engine performance proportions.' },
  prototype: { group: 'Sports', description: 'Endurance-racer canopy and low aero body.' },
  muscle: { group: 'Sports', description: 'Long hood, broad shoulders and a short cabin.' },
  roadster: { group: 'Sports', description: 'Compact two-seat open sports car.' },
  shooting_brake: { group: 'Sports', description: 'Coupe styling meets a long cargo roof.' },
  pickup: { group: 'Utility/Trucks', description: 'Passenger cab with an open cargo bed.' },
  van: { group: 'Utility/Trucks', description: 'Tall enclosed load space and upright cabin.' },
  suv: { group: 'Utility/Trucks', description: 'High-riding, spacious all-purpose wagon.' },
  minibus: { group: 'Utility/Trucks', description: 'Long, tall passenger-carrying body.' },
  cabover_truck: { group: 'Utility/Trucks', description: 'Forward cab and a compact working chassis.' },
  offroader: { group: 'Utility/Trucks', description: 'Boxy utility body with short overhangs.' },
  coupe_utility: { group: 'Utility/Trucks', description: 'Car-like front cabin with a pickup bed.' },
  formula: { group: 'Open-wheel', description: 'Single-seat narrow tub with exposed wheels.' },
  buggy: { group: 'Open-wheel', description: 'Open lightweight tub for rough terrain.' },
  hotrod: { group: 'Open-wheel', description: 'Exposed engine and classic rear-wheel stance.' },
  roadster_cycle: { group: 'Open-wheel', description: 'Open two-seater with separate cycle fenders.' },
  limousine: { group: 'Special', description: 'Stretched four-door luxury proportions.' }
};
