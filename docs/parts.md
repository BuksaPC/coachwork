# Parts module (src/parts)

Pure TypeScript generators for wheels, fixtures, interior and paint. No DOM / three.js.

## Public API (src/parts/index.ts)
- `wheelParamDefs`, `interiorParamDefs`, `paintParamDefs`: slider definitions (wheel size ids from src/core/wheels.ts).
- `buildWheels(design, layout)`: per corner `tire_XX`, `tirewall_XX` (white wall, material `plate`), `rim_XX`, `lugs_XX`, `disc_XX` on part `wheel_XX`; `caliper_XX`, `pistons_XX`, `knuckle_XX` on `hub_XX`. Sizes come from `tireDims()`, positions from the layout hub points; the rim face points outward on both sides. `TireSpec.grip` = compound x tyre type; `brakeDiscRadius` is fitted inside the rim.
- `FIXTURE_TYPES`, `buildFixtures(design, surface, panels?)`, `defaultFixtures(template, surface?)`, `fixtureFrame(surface, u, v, rotation, offset)`. Passing `BodyResult.panels` lets fixture placement reject anchors on template panels listed in `design.body.removedPanels`; user `body.cuts` are checked directly.
- `buildInterior(design, layout)`: part `interior`, plus the steering wheel as mesh `steering_wheel` (and `steering_wheel_hub`, `steering_wheel_trim_chrome`) on part `steer`.
- `materialLook(id, paint)`: PBR values for every MaterialId. Upholstery colour is `paint.seatColor`, dash colour `paint.interiorColor`, rim colour `paint.rimColor`, caliper `paint.caliperColor`.

## Fixture frame
Local frame: origin at the anchor, +Z = surface normal, +Y = along u (rearwards), +X = Y x Z. On end faces (|normal.y| > 0.7) Y is "up the face" instead, so lamps keep their height axis vertical (on rear faces local +X therefore points to the car's right). Legacy `rotation` turns X/Y about Z; optional `rotation3` supplies local XYZ Euler degrees and overrides it.
`offset` moves along the unrotated normal; optional `localOffset` adds tangent-X/tangent-Y/normal displacement
in metres before rotation, and `scale` stretches the local axes.

Mirrored copies reflect the final placed mesh across vehicle x=0 (winding flipped), including all three rotation
axes, scale and local offsets. Cut-away checks still use the mirrored (u, 1-v) anchor. Mesh names: `fx_<instanceId>_<suffix>` and `fx_<instanceId>_m_<suffix>`.

Fixtures whose saved anchor lies inside a `BodyHole` outline are omitted. Circle/rectangle/slot sizes and rotation are evaluated in the surface's local metric; polygon loops are tested directly in `(u,v)`, including mirrored holes. When only the generated mirrored copy falls in a cut-out, the primary copy remains.

`FixtureType.conform` (additive field) is now only the fallback for types without an entry in `src/parts/fixture-blend.ts`, which holds each type's default wrap depth (`conform`), strength (`blend`) and sweep (`reach`). Surface-mounted parts (lights, badges, plates, vents, scoops, flares, skirts...) wrap around the panel; free-standing parts (wings, racks, bars, mirrors, exhausts...) conform only their mounting feet. `FixtureInstance.blend` (0..1, optional) overrides the strength per instance; undefined means the type default so older designs load unchanged. `place()` samples the surface under the footprint on a grid whose density scales with the footprint (about 2.5 cm cells, capped), by rays along the frame's -z with a nearest-point fallback, limits the slope followed (no wrapping round creases) and keeps the part's seat on the panel (base vertices within about 1 mm on typical panels).

## Fixture types
Lights: headlight, taillight, indicator, foglight, reverselight, brakelight3. Intakes: grille, side_intake, hood_scoop, naca_duct, fender_vent, louvres. Details: mirror, door_handle, wiper, exhaust_tip, license_plate, badge. Aero (part `aero`): spoiler (lip / ducktail / pedestal / swan-neck / biplane), splitter, canard, diffuser, side_skirt. Accessories: roof_rack, antenna, light_bar, bull_bar, tow_hook.

## Files
geom.ts (mesh builder, lathe/sweep/slab/extrude), wheels.ts, fixture-lib.ts, fixtures-{lights,details,aero}.ts, fixtures.ts (registry, placement, defaults), interior.ts, paint.ts. `npx vite-node scripts/snapshot-parts.ts` renders PNG sheets to out/snapshots/ (needs Playwright chromium).

## Limitations
- Local builders use part `body`; BeamNG assigns each fixture half to the nearest actual panel/body skin group.
  Breakable aero retains its own cage, with mounts to that supporting panel.
- End-face catalogue/default anchors query the real surface; extreme custom sculpt shapes may need nudging.
- Brake/tyre/rim meshes are single-sided where hidden (hole walls, disc hat interior).

## Catalogue (src/parts/catalog.ts)
16 ordered categories (exclusive flags) and ~135 variants, each a FIXTURE_TYPES id plus parameters. Front lights, rear lights, and indicators/fog lights are non-exclusive. `installFixture(variantId, surface, existing)` places a variant semantically by ray casts at the nose, tail, flanks, wheel arches and roof (returns 1-2 instances with unique ids; `values._variant` records the variant, builders ignore it). Additional end-face lights are packed inboard, outboard, then below/above existing lights using their generated mesh footprints, and remain mirrored pairs without overlap. `fixtureCategoryOf` maps instances back; `variantPreviewMeshes` gives local-frame meshes for thumbnails. Widths are fractions of body width. `scripts/snapshot-parts.ts` renders one gallery sheet per category, `KIT=a|b|c npx vite-node scripts/snapshot-car.ts [types]` renders cars with many fixtures installed.

## Grille designer (`src/parts/grille.ts`)

The `grille` and `side_intake` fixture types use the same designer (including bumper/lower intakes).
`GRILLE_SHAPES`, `GRILLE_PATTERNS` and `grilleOutline()` expose stable value/label tiles and local-metre outline
loops for UI previews. Shapes are `rect`, `rounded`, `oval`, `hex`, `trapezoid`, `shield`, `twin` (split kidney),
`splitHorizontal`, `freeform` and `bodyOpening`. `freeformPoints` is a JSON string of 3–32 normalized `[-1,1]`
XY points, editable individually in the UI; the builder accepts concave simple polygons, normalizes winding and
falls back to `DEFAULT_GRILLE_POINTS` for malformed, degenerate or intersecting loops.

Infill `style` choices: `bars` (horizontal), `slats` (vertical), `honeycomb`, `diamond`, `square`, `crosshatch`,
`truck` (large vertical bars), `studs`, `solid` and `open`. Legacy `mesh`, `eggcrate`, all original outline ids,
`finish`, `frame`, `recess`, `count`, width and height remain readable. `count` sets pattern density; `thickness`,
`depth`, `angle` and `recess` control the bars/cells. Dense honeycomb and stud grids use a cell limit rather than
an unbounded width × height loop. All pattern segments are clipped to the outline, including concave freeform.
`open` deliberately has no backing panel, and `solid` includes a badge placeholder. Optional `badge`, `badgeX`,
`badgeY` and `badgeSize` control the placeholder independently for every other pattern.

`frameStyle` is none/thin/thick/chrome/body; `frame` gives surround thickness and `radius` gives rounded corners.
`splitGap` separates twin or upper/lower loops. `material` selects black gloss (`grille_mesh`), black matte
(`trim_black`), chrome, body paint or carbon, with `legacy` retaining the older finish mapping. These use existing
material slots, so both viewport and Collada/BeamNG material export use the same look.

`resolveGrillePlacement()` enriches `bodyOpening` fixtures using the same cage dimensions as the nose recess:
width = body width × (0.18 + 0.45 × grille size), height = 0.05 + 0.17 × grille size, and the centre follows
`nose.grilleHeight`. With `fitOpening` enabled this shape is anchored to the opening centre; local offset, rotation
and non-uniform scale still apply. Surface dragging or editing u/v turns off `fitOpening`, preserving the manual
anchor while the opening size still follows body sliders. Re-enable it to recenter. Other shapes use the user's freely movable surface anchor. No saved design values are mutated.
`resolveGrilleConform()` maps curvature 0–1 to the placement conform height (zero is rigid). Long faces are
subdivided before surface bending so a broad slat follows the nose instead of bridging it at its endpoints.

Output is merged by material (no mesh per cell), with at most 24,000 triangles per fixture before scaling and
placement. Both intake types use the normal fixture placement/panel-hosting and exported flexbody paths. Tests
cover every shape × pattern at default and maximum density, triangle/mesh budgets, concave and malformed
freeform outlines, legacy styles, finishes, badge controls, real-nose opening fit and surface conformity.
## Part paint and artwork

`paint-design.ts` owns optional additive `CarDesign.partPaint` (target → colour/finish), `artwork.layers`
and `exportQuality`. Version-1 designs without these fields retain their original material settings.
`normalizeDesign` validates the additions; JSON/autosave and ordinary undo/redo retain them.
Finishes are gloss, metallic, pearl, matte, satin, chrome and carbon. Satin includes a rougher clearcoat;
carbon is a dark clearcoated PBR finish, not a woven normal-map simulation.

`paint-meshes.ts` assigns semantic targets without changing physical `MeshData.part`. Rims and calipers
are per corner; fixture targets use the instance id and L/R suffix for independently paintable generated mirror copies. Lamps,
glass, tyres and licence plates are not repainted by a fixture override. The fixed shell and door-frame
skin are partitioned into roof, sill and A–D pillar **zones** around the cabin; these are colour zones,
not additional mechanical cuts or separately breakable pillars. All shared source normals are retained.
Lower-trim skin is paintable too; the underfloor/well skin has its own underbody target, while seals, recesses and panel-gap bottoms retain their materials.
Similar-part application groups corner/side suffixes; the UI groups fixtures by fixture type.

`paint-texture.ts` is a pure deterministic rasterizer used by the viewport, software thumbnails and export.
Brush/eraser polylines, straight stripes, panel fills and text are stored in local panel coordinates, with
colour, opacity, hardness, width, scale, rotation and symmetry. The eraser removes previous artwork, not
panel paint. Mirror pairs use separate chart targets, not overlapping mirrored UVs. Centre-panel mirrors
reflect within the chart, with coverage combined rather than doubling opacity along the mirror plane.
Text uses an embedded 5×7 signwriter alphabet (A–Z, digits, spaces, dash, dot), independent of OS fonts.
PNG/SVG uploads retain their source data URL and a bounded RGBA decode cache (longest edge ≤1024); SVG
uploads must be self-contained paths/shapes, not scripts, external references or embedded documents.
Image transforms remain editable; imported bitmap detail is limited by its source/cache resolution.
The source SVG is retained but is not reinterpreted by the DOM-free export worker.

## Real-car fixture fit and era parts

New catalogue installs use the measured end-face height and width; tall lamps shrink on a low nose, round
headlights retain their diameter, and the full footprint is packed inside the face. Default hatchback round
headlamps are full-size rather than shallow dots. Grilles sit between the lights, plates at bumper height,
and mirror placement searches near the cabin firewall/cowl, not a wheel-arch rise. These are install-time
choices only: saved u/v anchors and explicit sizes are retained when loading or rebuilding.

`face-placement.ts` exposes `facePlacement(position, normal, layout)` and `facePlacementAnchor(surface, coords)`.
Front/rear **across** is signed vehicle X (+ = car left), **height** is ground-relative Z; side **along** is
rearward metres from `layout.frontAxleY`. A directional ray converts these metres back to the existing u/v
anchor, refined at degenerate caps. Misses return null, not a projection onto a different panel. No new
position field or design migration is needed. See the Fixtures tab's advanced u/v controls for roof/hood parts.

New styles: headlight `triple_round` (three bezel/reflector/lens assemblies in a shaped cover); taillights
`rect_segments` (1970s horizontal red/amber/white blocks), `round_in_rect` and `wraparound`. Round lamps expose
a wider bezel and reflector annulus. `overGrille` adds a 55 mm lamp stand-off, off for existing designs.

Grille visibility is a bug fix: non-open patterns have an opaque back panel just outside the uncut body skin,
raised infill, and a lip with the requested relative recess depth. Bars/slats span the entire outline in their
rotated basis rather than spacing a few bars across an oversized bounding circle. The `grille_scudetto` catalogue
preset is a chrome-framed shield with diamond mesh. `open` still has no back panel or infill.

`bumper` is a non-mirrored, full-width front/rear fixture. Styles `chrome_blade`, `rubber`, `sculpted` include
rubber strips/end caps, black plastic, or a paint-matched shell/lower lip respectively. Width, height, thickness,
normal protrusion, corner wrap, overriders and a genuine stepped plate recess are editable. It follows the normal
fixture surface transform and exports through the breakable fixture cage/mount path (not a new fixed body panel).

Wheel style `steel_hubcap` adds a broad domed chrome hubcap to the steel wheel. `WHEEL_ERA_PRESETS` offers
175/70 R13 on 5-inch steel wheels, 1980s 15-inch cross-lace and 2000s 17-inch multi-spoke. These are explicit
apply-only UI actions, never implicit changes to saved wheel values. The R13 tyre's outer diameter is 575.2 mm.

New mirror installs carry `doorFrame: true`, rotating the housing cross-section to stay upright on a flank while
the optical face still points rearward. The optional flag defaults false so existing saved mirror meshes retain
their orientation. New plate installs have a 45 mm stand-off to clear the stock bumper's plate recess.

Software-rendered Golf/Alfa fit checks and the updated recreation spec are in
[`fixtures-fit/`](fixtures-fit/README.md). These are preview-quality visual checks; mesh/export/unit tests cover
all body types, styles, old opt-in defaults, face-coordinate round-trips, and lint-clean bumper mount groups.

## Body-integrated fixtures (opt-in)

Headlight and taillight values accept `housing: true`. `housingShape` is `teardrop` (angular swept-back), `almond`,
`rectangle`, `trapezoid` or `polygon`; `housingPoints` is a simple normalized XY polygon JSON string, sharing the
grille validator/fallback. `housingLamps` is `single`, `twin`, `triple`, `projector` or `led`. Width/height still size
the whole footprint; `housingDepth` (default 65 mm) and `housingEdge` control the pocket. The builder places the
optical assemblies on its floor, not above a black plate stuck to the skin. Optional tail reverse/indicator centres
and head indicator strips keep dedicated light materials. Housing mode ignores the legacy over-grille stand-off.

The body mesher clips a cover from the original surface at a 1 mm stand-off, including curved tail/side wraps.
`glass_clear` is a dedicated 10%-opacity clear cover, independent of cabin/privacy glass tint, exported as
translucent glass and protected from fixture repaint. Cover names `fx_<id>[_m]_flush_lens` use normal fixture
category removal/host attachment. Pocket walls/floors remain body geometry when a fixture category is removed.
The original `style` lamp assemblies are unchanged with housing off.

`grille` and `side_intake` accept `cutIntoBody: true`, `cutDepth` (default 70 mm). Both use the *same* outline for
skin trimming, closed floor/walls and their infill. The surround conforms to the skin; bars/mesh sit down inside
the opening. `shape: 'scudetto'` adds a tall inverted triangle with rounded upper shoulders and a deep point,
separate from the legacy five-sided `shield`. Existing patterns (including vertical `slats` and honeycomb) and
chrome/body-colour frame finishes work unchanged. The catalogue adds **Recessed lower intake** in a stackable Lower & side intakes category, so it can coexist with the main grille; the old
scudetto preset is retained unchanged, and its outline/cut mode can be edited explicitly.

`terminateHoodLines` on a front cut-in grille optionally binds the noseward endpoints of nearby hood ridges to
the top centre/shoulders. This is a rebuild-time endpoint adjustment: saved points are unchanged, remote/side
lines are left alone, and dragging/resizing the shield moves the termination. Fixture frame, rotation3, local
translation, positive non-uniform scale and mirroring feed both cuts and fixtures through the shared pose.
These are surface-footprint cuts, not a general solid Boolean modeller; overlapping openings use body-op priority.

See [the pocket Alfa recreation](fixtures-fit/README.md#body-pocket-revision) for updated specs and inspected views.
