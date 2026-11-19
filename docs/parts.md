# Parts module (src/parts)

Pure TypeScript generators for wheels, fixtures, interior and paint. No DOM / three.js.

## Public API (src/parts/index.ts)
- `wheelParamDefs`, `interiorParamDefs`, `paintParamDefs`: slider definitions (wheel size ids from src/core/wheels.ts).
- `buildWheels(design, layout)`: per corner `tire_XX`, `tirewall_XX` (white wall, material `plate`), `rim_XX`, `lugs_XX`, `disc_XX` on part `wheel_XX`; `caliper_XX`, `pistons_XX`, `knuckle_XX` on `hub_XX`. Sizes come from `tireDims()`, positions from the layout hub points; the rim face points outward on both sides. `TireSpec.grip` = compound x tyre type; `brakeDiscRadius` is fitted inside the rim.
- `FIXTURE_TYPES`, `buildFixtures(design, surface, panels?)`, `defaultFixtures(template, layout?)`, `fixtureFrame(surface, u, v, rotation, offset)`. Passing `BodyResult.panels` lets fixture placement reject anchors on template panels listed in `design.body.removedPanels`; user `body.cuts` are checked directly.
- `buildInterior(design, layout)`: part `interior`, plus the steering wheel as mesh `steering_wheel` (and `steering_wheel_hub`, `steering_wheel_trim_chrome`) on part `steer`.
- `materialLook(id, paint)`: PBR values for every MaterialId. Upholstery colour is `paint.seatColor`, dash colour `paint.interiorColor`, rim colour `paint.rimColor`, caliper `paint.caliperColor`.

## Fixture frame
Local frame: origin at the anchor, +Z = surface normal, +Y = along u (rearwards), +X = Y x Z. On end faces (|normal.y| > 0.7) Y is "up the face" instead, so lamps keep their height axis vertical (on rear faces local +X therefore points to the car's right). Rotation turns X/Y about Z, `offset` moves along Z, `scale` stretches the local axes.

Mirrored copies are the local mesh with x negated (winding flipped), placed at (u, 1-v) with rotation negated. Mesh names: `fx_<instanceId>_<suffix>` and `fx_<instanceId>_m_<suffix>`.

Fixtures whose saved anchor lies inside a `BodyHole` outline are omitted. Circle/rectangle/slot sizes and rotation are evaluated in the surface's local metric; polygon loops are tested directly in `(u,v)`, including mirrored holes. When only the generated mirrored copy falls in a cut-out, the primary copy remains.

`FixtureType.conform` (additive field): height (m) over which the part's base follows the surface curvature (heights sampled on a 6x6 grid with `surface.project`). Aero parts and mirrors are rigid.

## Fixture types
Lights: headlight, taillight, indicator, foglight, reverselight, brakelight3. Intakes: grille, side_intake, hood_scoop, naca_duct, fender_vent, louvres. Details: mirror, door_handle, wiper, exhaust_tip, license_plate, badge. Aero (part `aero`): spoiler (lip / ducktail / pedestal / swan-neck / biplane), splitter, canard, diffuser, side_skirt. Accessories: roof_rack, antenna, light_bar, bull_bar, tow_hook.

## Files
geom.ts (mesh builder, lathe/sweep/slab/extrude), wheels.ts, fixture-lib.ts, fixtures-{lights,details,aero}.ts, fixtures.ts (registry, placement, defaults), interior.ts, paint.ts. `npx vite-node scripts/snapshot-parts.ts` renders PNG sheets to out/snapshots/ (needs Playwright chromium).

## Limitations
- Door handles and mirrors are part `body` (doors belong to the body module; the integrator may reassign by position).
- Default anchors are tuned on the analytic mock surface; the real body may need nudging.
- Brake/tyre/rim meshes are single-sided where hidden (hole walls, disc hat interior).

## Catalogue (src/parts/catalog.ts)
16 ordered categories (exclusive flags) and ~135 variants, each a FIXTURE_TYPES id plus parameters. Front lights, rear lights, and indicators/fog lights are non-exclusive. `installFixture(variantId, surface, existing)` places a variant semantically by ray casts at the nose, tail, flanks, wheel arches and roof (returns 1-2 instances with unique ids; `values._variant` records the variant, builders ignore it). Additional end-face lights are packed inboard, outboard, then below/above existing lights using their generated mesh footprints, and remain mirrored pairs without overlap. `fixtureCategoryOf` maps instances back; `variantPreviewMeshes` gives local-frame meshes for thumbnails. Widths are fractions of body width. `scripts/snapshot-parts.ts` renders one gallery sheet per category, `KIT=a|b|c npx vite-node scripts/snapshot-car.ts [types]` renders cars with many fixtures installed.
