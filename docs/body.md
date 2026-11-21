# Body module (src/body)

A subdivision-surface car body driven by ~155 sliders plus freeform sculpt, split into panels with gaps, glass,
recesses, removable panels and user-cut openings. Pure TypeScript (no three.js, no DOM): runs in Node tests and
in the UI's Web Worker.

```
values ──► cage.ts (42 x 26 control cage + crease sharpness)
             └─► subdiv.ts (Catmull-Clark, 2 levels preview / 3 export)
                   └─► build.ts (+ sculpt offsets in local frames, wheel clearance push)
                         ├─► panels.ts (cut loops, glass openings, recesses, trim regions in (u,v))
                         │     └─► mesher.ts (field clipping → per-part meshes, gaps, flanges, seals, glass)
                         ├─► surface.ts (BodySurface: pointAt / project / raycast / section)
                         └─► layout.ts (CarLayout)
```

## Public API (src/body/index.ts)

| Export | Notes |
|---|---|
| `BODY_TYPES` | coupe (default, first), hatchback, sedan, wagon, convertible, pickup, van, suv, supercar, prototype, kei, then minibus, cabover_truck, muscle, roadster, shooting_brake, offroader, limousine, microcar, hot_hatch, coupe_utility, formula, buggy, hotrod, roadster_cycle (open-wheel) (each has a starter drivetrain and engine list in `STARTERS`, src/core/pipeline.ts), formula, buggy, hotrod, roadster_cycle |
| `bodyParamDefs` | ParamDefs in Layout, Size, Nose, Cabin, Pillars, Engine bay, Rear, Sides, Arches, Underbody, Details and Panels |
| `bodyPreset(type)` | full value set for a type (defaults + the type's deltas) |
| `buildBody(design, opts?)` | `opts.quality: 'preview' \| 'export'` (export = one more subdivision level, ~4x triangles) |
| `applyBrush(design, body, stroke)` | returns a new `SculptLayer` |
| `moveCagePoints(design, body, indices, delta, symmetric)` | drags control-cage points (indices into `body.cage.positions / 3`), returns a `SculptLayer` |
| `smartSelect(grid, feature, side?, coarse?, bPillar?)` | level-2 ids derived from cage row/station roles; `FEATURES` lists the named regions |
| `selectionDomain`, `editSelection`, `selectionRing`, `visibleVertex` | pure sampling, set operations, grow/shrink and camera-facing/nearest-shell occlusion helpers |
| `softWeights(grid, ids, radius, curve)` | multi-source surface-edge Dijkstra falloff, radius in metres |
| `transformSelection(design, shape, ids, radius, curve, transform)` | cumulative translate/rotate/scale/normal transform; returns the base sculpt layer |
| `combineSculpt(body, topology)`, `saveMorph(design, before, name, id)` | layer composition and capture of the latest transform delta as an independent slider |
| `pillarHandles(design, body)` | A/B/C top/base handles on both sides, plus D on wagon/van/SUV; ids such as `A_L_top` |
| `movePillar(design, body, handleId, delta, symmetric)` | converts a 3D drag to clamped pillar/body values without rebuilding (well below 5 ms) |
| `holeOutline(design, body, hole)` | primary world-space outline of a `BodyHole` for the editor overlay |
| `defaultCuts(design)` | the default `PanelCut`s; `design.body.cuts`, when non-empty, replaces them |
| `BrushKind`, `BrushStroke` | as in the stub |
| `SCULPT_TOPOLOGY`, `TAIL_TYPES` | additions: the current sculpt topology id; the tail type ids |

`CarLayout.firewallY` is the one additive optional contract field used by this module.

## Coordinates and surface parameters

BeamNG convention: metres, +Z up, ground z = 0, car faces −Y, y = 0 at mid-wheelbase, +X = left.

`u` and `v` are fixed per cage station / ring index (part of the topology), frozen from the reference coupe:

* `u ≈ (y − front) / length` (0 = nose, 1 = tail); the nose and tail faces occupy u ∈ [0, 0.02] and [0.98, 1].
* `v` = angle around the section centre: 0 bottom centreline, ≈0.25 left side (+x), 0.5 roof centreline,
  ≈0.75 right side; `v` and `1 − v` are mirror images. Rows: 0.09 floor, ~0.14 arch lip / sill, ~0.18 rocker,
  ~0.23 character line, ~0.28 beltline, ~0.35 roof rail, 0.5 roof.

Because `u`/`v` are attached to the cage, a fixture anchored at (u, v) or a cut line follows slider changes.

## Representation

### Control cage (cage.ts)

* **42 stations × 26 ring points**, open along the car, periodic around it. Ring index m: 0 bottom centre,
  1..12 rows k1..k12 on the left, 13 roof centre, 14..25 mirrored right rows.
* **Rows** have fixed roles: k0–k2 floor, k3 sill bottom, **k4 sill corner / arch lip**, k5 rocker / door
  bottom, **k6 character line**, k7 shoulder, **k8 beltline / fender top**, k9 glass base / hood or deck edge,
  k10 glass middle, **k11 roof rail / A-pillar**, k12 roof side, k13 roof centre.
* **Stations** have fixed roles on two "plans":
  * the *lower plan* is pinned to the wheels: nose cap (0–2), overhang, arch support, **7 arch stations** whose
    lip row follows the arch outline by arc length (vertical segments, superellipse top), support, middle,
    rear arch (same), tail cap (39–41);
  * the *upper plan* is pinned to the cabin: hood front (3), **cowl (15)**, **header (18)**, **roof end (26)**,
    **deck start (30)**, tail top (38).
  Rows k0–k5 use the lower plan, k8–k13 the upper plan, k6/k7 blend. So a van can put its windscreen over the
  front wheels without any topology change.
* **One topology for all body types.** Types differ by values and a few switches that change what the upper rows
  do per station: *top surface* (hood / deck), *greenhouse* (glass and roof), *tub* (open cockpit for
  `layout.roof = open`, pickup bed for `rear.tailType = bed`; the rows dive into the tub). Box/wagon tails run the
  greenhouse out to the tail face.
* **Caps**: the first/last three stations shrink each ring onto the vertical centreline (flat front/rear face with
  plan-view corner radius, lean, bluntness and a side-view top-edge bend). Face rows stay horizontal.
* **Wheel wells**: at arch stations the lip row (k4) runs over the tyre at `radius + wheelGap`, the row below
  (k3) is the well ceiling at the liner's inner x (+`wellDepth` for suspension travel) and k2 drops to the floor:
  the well liner is part of the surface, so the shell is closed and you cannot look into the body. Rows above the
  lip lift smoothly over the arch; everything outboard of the liner stays above the well ceiling (fender humps on
  low hoods). Arch flares can auto-grow to cover wide tyres.

### Open-wheel bodies

`layout.wheels` selects `enclosed` (the default, including older saved designs), `open`, or `cycle_fenders`.
All three use the same `cw-body-1:42x26:L2` sculpt topology. Open modes disable the arch/well row overrides,
arch creases, auto-cover flares, well-liner materials and shell fender panels. The rows instead describe a
continuous narrow tub. A conservative half-width limit uses the narrower of the rear tyre inner face and the
front tyre's ±24° swept envelope, with a clearance margin; it runs on the cage, sculpted grid and final panel
meshes. Sculpt can still reshape the tub but cannot push it into the wheels. Enclosed generation is unchanged.

Cycle fenders are generated separately from the shell in `src/beamng/open-wheel.ts`, using the actual wheel
centres, radii and widths. **Cycle fenders** sliders control coverage (degrees), extra width, tyre gap and
round/flat crown style. Each wheel gets a closed sheet mesh and stays. Rear coverage is 90% of the front
coverage. The gap is static; allow for rear suspension bump when reducing it because rear fenders are
body-mounted. Their BeamNG cages, steering attachments and break groups are described in [beamng.md](beamng.md).

New-car defaults in `src/core/open-wheel-presets.ts` select a pushrod tub and slick tyres for formula,
long-travel wishbones and off-road tyres for buggy, wishbone/solid-axle whitewalls for hot rod, and compact
wishbones for roadster. These defaults apply only on creation, not to loaded designs. Formula has a central
driver, single seat, mid engine, tapered nose and inboard sidepod/side-intake surfacing. Hot rod starts with its
hood removed: engine protrusion through the open skin is advisory, while wheel, end and firewall clearance
remain enforced. Formula front wing and endplate rear wing are installable catalogue fixtures, not mandatory
equipment on a new car.

### Subdivision (subdiv.ts)

On a regular grid Catmull-Clark is exactly the tensor product of the 1D cubic B-spline rules, so refinement is
two separable passes per level. The open ends use the boundary rule. **Creases are per vertex and per
direction** (`sharpV`: the row through the vertex, e.g. beltline, character line, arch lip, glass base, roof rail;
`sharpU`: the station ring through it, e.g. cowl, header, ducktail, arch ends), semi-sharp with fractional
blending and decrement per level, as in CC semi-sharp creases. Crease strengths come from sliders
(`shoulderSharpness`, `charSharpness`, `lipSharpness`, `creaseSharpness` global multiplier, `headerRadius` ...).
Preview: level 2 (165 × 104 vertices). Export: level 3.

### Wheel clearance (grid.ts `pushClear`)

After sculpting, every vertex is pushed out of the tyre in all clearance poses: straight, steered ±12°/±24°
(front), and at bump travel. The same push runs over the final mesh vertices (cut points interpolated along cell
edges could otherwise dip a few mm into a tyre). Tests check every body type at ride height, ±22° steer and
20 mm bump.

## Sliders

Units are SI (metres, degrees); small lengths display in mm (`displayScale`). Vertical shape values are measured
from the floor, so ride height lifts the whole body (wheels and arches stay with the hubs). Hard limits are wide;
`softMin/softMax` mark the realistic range.

- **Layout**: `wheels` (enclosed/open/cycle_fenders), `enginePlacement`, `driverSide` (lhd/rhd/centre), `doors` (2/4/none), `doorStyle` (conventional/gullwing/scissor),
  `seatRows`, `roof` (hardtop/open), `lowerTrim` (black sills and lower bumpers), `twoToneRoof` (paint2)
- **Size** (10): `length`, `width`, `height` (floor to roof), `wheelbase`, `frontOverhang` (rear overhang is the
  rest), `trackFront`, `trackRear`, `rideHeight`, `rake`, `rearWidth`
- **Nose** (14): `height` (nose tip), `length` (taper length), `bluntness`, `hoodSlope`, `hoodBulge`, `hoodCamber`,
  `fenderPeak`, `grilleSize`, `grilleHeight`, `intakeSize`, `splitter`, `planTaper`, `faceLean`, `chin`
- **Cabin** (19): `windscreenAngle`, `aPillar` (windscreen base from the front axle), `position`, `roofLength`,
  `roofCrown`, `roofCamber`, `roofWidth`, `roofTaper`, `tumblehome`, `baseWidth`, `bPillar`, `aPillarWidth`,
  `bPillarWidth`, `cPillarWidth`, `sideGlassCurve`, `windscreenCurve`, `cowlRise`, `headerRadius`, `quarterWindow`
- **Rear** (16): `tailType` (fastback/notchback/hatch/kammback/wagon/bed/box), `windowAngle`, `deckHeight`,
  `deckLength` (minimum), `ducktail`, `taper`, `tailLength`, `tailDrop`, `bumperHeight`, `faceLean`, `chin`,
  `tailHeight`, `bluntness`, `haunch`, `deckCamber`, `bedDepth`
- **Sides** (16): `beltline`, `beltRise`, `shoulderWidth`, `shoulderDrop`, `shoulderSharpness`, `charHeight`,
  `charDepth`, `charSharpness`, `charRise`, `doorCurvature`, `sillHeight`, `sillFlare`, `sideIntake`,
  `intakeLength`, `waist`, `tuckUnder`
- **Arches** (9): `flareFront`, `flareRear`, `shape` (round/square/flattop), `lipSharpness`, `wheelGap`, `band`,
  `wellDepth`, `steerClearance`, `autoCover`
- **Underbody** (6): `floorTuck`, `flatness`, `frontLip`, `diffuserAngle`, `diffuserLength`, `rearLip`
- **Details** (8): `cornerFront`, `cornerRear`, `creaseSharpness`, `panelGap`, `edgeTop`, `edgeTopRear`,
  `grilleDepth`, `flangeDepth`
- **Panels** (6): `doorFront`, `doorRear`, `doorBottom`, `bumperLineFront`, `trunkFace`, `frameless`
- **Pillars**: per A/B/C/D pillar fore/aft base and top/rake offsets and thickness adjustment. Advanced L/R trims
  preserve one-sided handle edits; `bPillarless` closes the gap between adjoining panes for a hardtop treatment.
- **Engine bay**: `hoodLength`, `hoodHeightCowl`, `hoodHeightFront`, `noseLength`, `frontOverhang`, `bulge`.
  The cowl, windscreen, hood skin and reported package box move together.

Over-constrained inputs are resolved, not rejected: roof length + rear window angle place the rear glass and
`deckLength` acts as a minimum (the glass steepens); pins (cowl, header, roof end, deck start, tail top) are kept
ordered; a too-short length grows to wheelbase + minimal overhangs. Each case adds a warning.

## Nose face, rounded tail and greenhouse forms

18 additive sliders in **Nose face**, **Rounded tail**, **Greenhouse** and **Fender shoulder** provide split
bumper-centred nose rake, hood edge roll/height, plan curvature, a body-integrated bonnet V, rounded/tucked
convex tails, independent daylight/rail shape, rear-pillar rake, quarter glass sizing and front shoulder pressing.
All default to zero and preserve existing body cages/creases byte-for-byte on every body type. See
[body-forms.md](body-forms.md) for ids, units, constraints, regression tests and the inspected 159 recreation PNGs.

## Sculpt

* Stored in `design.body.sculpt` at **subdivision level 2** (165 × 104 vertices). `offsets[vertexIndex] =
  [along normal, along u-tangent, along v-tangent]` in metres, in the local frame of the **unsculpted** surface.
  When sliders change, the offsets are re-applied in the new frames, so sculpt follows the shape (tested with a
  wheelbase change). Export (level 3) upsamples the offsets bilinearly in grid space.
* `topology` = `cw-body-1:42x26:L2`. A layer with another topology is ignored with a warning.
* Brushes work in world space with a spherical falloff `(1 − (d/r)²)²` around the 3D hit point, so they behave the
  same from any camera angle and across panel seams. `symmetric` applies the mirrored stroke too.
  * `grab`: moves by `delta` (call with the design/body from the stroke start and the cumulative delta)
  * `inflate` / invert deflate: along the vertex normal
  * `smooth` / invert sharpen: toward the 4-neighbour average
  * `flatten` / invert: toward the weighted average plane
  * `pinch` / invert spread: tangentially toward the hit point
  * `crease` / invert ridge: pinch plus a groove along the stroke normal
  Vertices facing away from the stroke (normal · stroke normal < −0.3) are skipped (e.g. the far side of a thin
  lip). A dab takes < 3 ms on the default car.
* `moveCagePoints` refines a displacement on the cage with the same creased subdivision (it is linear) and stores
  the result as sculpt, so the cage handles move the surface smoothly. `body.cage.positions` shows the handles
  moved by the sculpt (approximately).

### Select & Morph

This fourth Sculpt mode leaves Brush, Cage points and Pillars available. Selection lives on the **level-2 surface**
(17,160 vertices), not the rendered panel fragments. Coarse mode samples the same surface at the 1,092 cage
parameters; it still stores level-2 ids, and does not change the topology or subdivision level.

* Paint uses a screen-space radius (pixels); box and freehand lasso use projected vertex centres. All three reject
  back-facing vertices and ray-test the nearest uncut shell with a 1 mm tolerance. X-ray, wireframe and far-side
  glass do not make hidden vertices selectable. This is selection of the underlying sculpt surface, including
  panel seams and glass regions, rather than picking individual meshed panels or fixtures.
* Shift adds, Ctrl/Command subtracts; an unmodified gesture replaces. Grow/Shrink traverse one four-neighbour ring
  (one cage ring in coarse mode), with periodic wrapping around the body. Invert is over the current sampling
  domain, including the hidden side. Clear deselects. These explicit topology operations and smart selections can
  intentionally select hidden regions; visible-only filtering applies to pointer selection.
* Smart selection uses `ROW` and `ST` roles for front/rear arch lip, fender top, beltline, character line, shoulder,
  sill, hood edge, roof rail, A/B/C pillar, nose/tail face, roof/hood panel, door area and bumper. Choose L, R or
  both. The B-pillar station follows `cabin.bPillar`. Open-top/pickup regions refer to the corresponding tub/bed
  topology rather than requiring an enclosed roof. Every body type uses these same roles, not world bounds.
* Soft falloff is physical distance along grid edges, using multi-source Dijkstra, not distance through the car.
  Radius is displayed in cm. Curves are smooth (smoothstep), linear, sharp (cubic) and constant. Zero radius means
  only the selected vertices. Gold selected dots feather to dim teal; overlays remain occlusion-tested in X-ray.
* Transforms are evaluated from the drag-start shape and selection centroid. Translation is in world metres;
  intrinsic XYZ rotation is in degrees; scale uses factors (1 is unchanged); normal movement is a signed distance
  along each vertex's current normal. Axis locks constrain the gizmo; numeric entries use mm, degrees or percent
  change on the chosen axis (Z by default). L/R symmetry mirrors displacements once, using the stronger seed and
  a deterministic L-side tie break, and keeps centreline X fixed. It does not erase existing asymmetry.
* A gizmo drag previews a shaded level-2 shell proxy (panel cuts and paint return on release), without changing the
  design or undo history. Release commits once; Escape/cancellation or a changed design discards the preview.
  Numeric Apply also commits once. Wheel clearance runs after every resulting shape, including slider evaluation
  and export; brushes and old cage edits continue to modify only the base sculpt above active sliders.

The two additive optional JSON fields on `CarDesign.body` are:

```ts
selections?: { id: string; name: string; topology: string; indices: number[] }[];
morphs?: { id: string; name: string; value: number; layer: SculptLayer }[];
```

Saved selections use level-2 ids plus `cw-body-1:42x26:L2`, so they follow dimensional sliders without projection
drift. A mismatched selection is listed but disabled. **Save latest transform as slider** captures `after − before`
in the unsculpted local frames, restores `before` to base sculpt and creates a slider at 1. It captures the last
committed transform, not the entire sculpt history, and is available only while that base-layer result is current.
The evaluated layer is **base sculpt + Σ(value × morph layer)**. Values range from −1 to 1; 0 disables a morph,
1 reproduces the saved change and −1 applies the opposite offsets. Slider edits, saving and deletion are undoable.
Selections/morphs survive design JSON/autosave; old files need no migration. Loading filters invalid indices,
non-finite offsets and values. Mismatched layers are ignored with a warning. Preview and export share composition;
export bilinearly upsamples the combined local-frame offsets as before.

Sculpt warnings report the number of vertices clearance-adjusted and the largest correction in mm. A conservative
surface-cell orientation-reversal check warns about severe folds/possible self-intersection; it is a warning
heuristic, **not** an exhaustive solid self-intersection validator. Reducing a transform/slider can resolve it.

`tests/body-select-morph.test.ts` covers synthetic-camera occlusion, all body types/features, falloff, transforms,
layer composition, wheelbase following, design persistence and morphed export lint/settle/drop checks.
`tests/ui-morph-editor.test.ts` drives the real three.js gizmo adapter headlessly, including preview, cancellation,
stale commits, axes and one-step history, without a browser server.

## Panels

* `defaultCuts(design)` gives closed loops in (u, v): `hood`, `trunk` (deck lid for notchback/open/long-deck
  fastback, hatch/tailgate from the roof end for hatch/kammback/wagon/box/short fastback, bed tailgate hinged at
  the bottom for pickups), `door_FL`/`door_FR` (+ `door_RL`/`door_RR` with 4 doors; none for `doors = none`),
  `bumper_F`, `bumper_R`, `fender_FL`, `fender_FR`. Door and window edges given in metres along the car are
  converted with a probe over the unsculpted surface. Segments on the domain border (u = 0/1, v = 0/1) are seams,
  not cuts, so bumpers can wrap the whole nose/tail.
* **Ids**: `PanelCut.id` = `PanelInfo.id` = `MeshData.part`. Default cuts are per side (`side: 'L' | 'R' | 'C'`).
  A user cut with `side: 'LR'` is mirrored to both sides as two panels `<id>L` and `<id>R` (so `door_F` + LR
  gives `door_FL` / `door_FR`).
* **Mesher**: every region becomes a signed distance field (metres, local surface metric) at the grid vertices;
  cells are clipped along the level sets, cut points are shared between neighbouring cells (watertight). Order:
  glass openings (removed, with a dark 22 mm seal flange), panels (inside the loop shrunk by gap/2 → panel; a band
  of width `panelGap` sunk by `flangeDepth` with a dark floor; both edges get return flanges down to the floor, so
  there is no see-through hole), recesses (grille/intakes/side intakes sunk with walls), materials (black underbody,
  wheel-well liners, optional lower trim, two-tone roof). Cells not crossed by any line take a fast path.
* Glass panes are the openings enlarged by 14 mm and inset 8 mm below the skin, so their edges hide under the seal
  flanges. Door windows belong to their door part; windscreen, rear window (unless inside the hatch/tailgate
  loop) and quarter windows are part `glass`.
* `design.body.removedPanels` converts the matching panel cut into an open aperture. The panel and its attached
  glass are omitted from meshes and `BodyResult.panels`; a named return flange and recessed inner structure keep
  hood, door and tail openings readable rather than exposing the opposite outer skin.
* `design.body.holes` accepts circle, rounded rectangle, slot and polygon outlines. Metric size and rotation are
  converted to the local `(u,v)` scale, optional mirrors are cut in the same pass, and an opening may cross panel
  seams. Each cut has a bare-metal rolled rim of `rim` depth and a recessed dark cavity backing. The cut and
  `holeOutline` both follow later body-slider changes.
* **Hinges** (`PanelInfo.hingeAxis`, points 2 cm inside the skin): doors at their front edge; `rear` at the rear
  edge (hood at the windscreen); `top` at the front edge of a lid; `bottom` along the lower edge (bed tailgate);
  `gullwing` along the roof centreline over the door; `scissor` a transverse axis at the door's front lower corner.

### Mesh names and parts

`body_shell` (paint), `body_trim` (underbody, liners, lower trim), `body_gaps` (gap floors), `body_seal`
(window seals, recess walls), `body_recess`; per panel `<part>_skin`, `<part>_trim`, `<part>_seal`,
`<part>_recess`, `<part>_paint2`; glass `glass_windscreen`, `glass_rear`, `glass_side_FL` …, `glass_quarter_L/R`.
Normals are smooth with splits where adjacent faces meet at more than 32° (crisp creases); UVs are the surface
(u, v).

## BodySurface and CarLayout

* `pointAt(u, v)`: bilinear on the final grid (position and normal). `project(p)`: closest point via a uniform
  bucket grid over the quads (built lazily). `raycast`: 3D DDA through the buckets, nearest hit, two-sided.
  `section(y, n)`: crossing of each v-line with the plane y, resampled to n points by v; null outside the length.
  All on the final (sculpted, clearance-pushed) surface before panel gaps.
* `CarLayout`: measured length/width/height; axles, tracks and tyre sizes from `tireDims`; hub heights = tyre
  radius; floorZ = ride height; engine bay ahead of the firewall (front), behind the seats (mid) or behind the rear
  axle (rear); trunk accordingly (frunk for mid/rear); cabin box and seats sized to the greenhouse at shoulder and
  head height (driver on +x for LHD, −x for RHD, x=0 for centre); driver eye under the roof, or above the tub
  for an open cockpit; steering wheel ahead of the driver.
  `firewallY` is the bay-facing firewall coordinate for every placement. Bay width is bounded by both wheel wells,
  while height is sampled from the actual hood, rear deck or engine-cover skin. Transverse and longitudinal
  engines use the same real package volume; the pipeline applies their orientation when placing the engine.
* Seats: `layout.seatRows` rows are requested; a row is kept only where a person fits, checked with rays on the
  final surface: hip point + 0.9 m head envelope under the roof (`HEAD_ENVELOPE`), body sides at torso and head
  height, floor below (open tops: cockpit length and no deck overhead). The driver slides back toward the roof's
  high point and sits lower under low roofs; rear rows move forward (pitch 0.82 → 0.70 m) and down before they
  are dropped. Result for the presets: coupe 2+2 with a low rear row, 2 rows for hatchback/sedan/wagon/SUV/pickup,
  3 for the van, 2 seats for convertible, supercar, prototype and kei. The cabin box ends behind the last row and
  inside the greenhouse.

## Performance (Node, this machine)

* `buildBody` default coupe, preview: ~36–45 ms median (cage+subdivision 3 ms, mesher ~30 ms). Export: ~160 ms.
* `applyBrush`: 0.3–2 ms per dab; `moveCagePoints`: ~1 ms.

## Checking the looks

`npx vite-node scripts/snapshot-body.ts [types…] [--bare] [--wire] [--view=q3|side|front|rear|r3|top|dx,dy,dz,y,z,zoom]`
renders `out/snapshots/<type>.png` (3/4 front, side, 3/4 rear, top) with Playwright's Chromium and three.js; by
default it adds the parts module's wheels, default fixtures and interior.

## Known limitations

* The topology is fixed: no extra rows for very complex surfacing (e.g. separate headlight pods or multiple
  character lines). Open-wheel mode reuses it with arch roles disabled; sculpt and the cage tool cover local changes.
* Cut lines follow the grid smoothly but sharp loop corners are slightly chamfered at the cell scale (~2–4 cm).
* Panel gaps use the local surface metric without shear, so gap widths vary a little on strongly sheared areas
  (where the lower and upper station plans diverge, e.g. cab-forward vans).
* The cage handle positions shown after sculpting are approximate (scaled response of the matching fine vertex).
* Sculpt is stored at level 2; detail finer than ~3 cm is not representable.
* Default fixture anchors in src/parts were tuned on the mock surface; with this body a few of them (e.g. the
  plates at u = 0/1, v = 0 on the lower lip) sit at odd spots. Placing fixtures with `surface.project`/`raycast`
  from layout points would fix that on the parts side.
* Wheel size comes from the design's wheel values; open-wheel new-car starters also initialise those values.

## Greenhouse-driving pillars

Pillar offsets are added **after the cabin solution has resolved its pins**. A base offsets `ST.cowl`, A top
`ST.header`; C base/top offset `ST.deckStart`/`ST.roofEnd`. Wagon/box tails also add D offsets to those rear
pins, so either rear-pillar control reshapes the rear greenhouse. Cabin position, roof length and glass-angle
sliders remain the underlying proportions, not values overwritten by a handle drag. The existing ordered-pin
constraints remain; reaching a cabin/deck limit emits a warning rather than folding the greenhouse.
The fixed station/row roles and sculpt topology do not change. Upper rows follow the new plan, while the
wheel-pinned lower rows stay fixed. Windscreen and rear panes read the resolved pins without applying offsets twice.

Advanced L/R A/C/D trims feather independently through the upper cage to the roof centre. Door/glass boundaries
query the respective side of the surface and include its trim. A/C/D thickness narrows the corresponding glass
opening; B thickness widens the painted strip between side panes, including two-door quarter windows. B base/top
move the door/window divider together on two- and four-door bodies. Pillarless keeps its narrow adjoining-pane seam.
`movePillar` still writes exactly the same parameters as the sliders; A/C/D handles sample their moving cage roles
rather than adding the same offset a second time. Existing saved files need no migration.

## Editable body lines

`CarDesign.body.lines?: BodyLine[]` is an optional, JSON-only layer evaluated after base sculpt and morphs, before
wheel clearance and open-wheel tub constraints. It is never baked into sculpt. Each line stores `id`, `name`,
`points: [u,v][]`, `type: ridge | groove | step | swage`, signed `depth` in metres, physical `width` in metres,
`sharpness` (0–1), `falloff` (0.2–4), `mirror` and `visible`. Old files omit the field; loading validates finite
points, clamps parameters and filters duplicate ids. Preview and export evaluate the same layer at their own grid
resolution, retaining editable UV anchors through wheelbase, cabin and sculpt changes.

Lines are polylines in the periodic surface domain. Each segment uses the local surface metric for a compact
normal-displacement profile: ridge raises, groove sinks, step has opposing shoulders, swage has a double-line
profile. Negative depth reverses the effect. Lines add independently; mirrored copies use a nearest-segment union
within one line so a centreline is not applied twice. Reflection preserves the sign of step/swage profiles.
Quick presets cover side character, hood centre, hood bulge edges, shoulder, fender and door swage lines.

The viewport caches the unlined, sculpted level-2 shape during a point drag. Only the line field and a shaded shell
proxy update once per animation frame; full panels/paint rebuild in the usual worker after one release commit.
Escape, pointer cancellation, a tool change or a stale design discards the preview. UV fields and point deletion
also provide precise editing. The overlay samples each UV segment along the surface rather than drawing a straight
world-space chord. Widths below the grid spacing (roughly 3 cm in preview) may be poorly resolved; the 20 mm input
minimum is not a guarantee of sub-grid detail. Segment metric distances are a local approximation, not a geodesic
solver on strongly sheared surfaces.

`tests/body-ux.test.ts` checks pin and outer-surface displacement, thickness, catalogue assets, body-only replacement,
line presets, mirror/sign/additivity, slider following, persistence and export lint/settle/drop.
`tests/ui-line-editor.test.ts` drives the actual three.js line adapter headlessly for surface placement, frame
throttling, one-step history, cancellation and stale-release rejection.
## Paint atlas (pipeline post-process)

The body mesher already writes interpolated surface `(u,v)` and common grid normals, with normals split
at geometric creases above 32°. `prepareBodyPaint` in `src/parts/paint-meshes.ts` turns these into **UV0
non-mirrored panel charts** after the body build, before generating flexbodies. No vertices move and no
triangles are added by painting. Smooth seam normals and intentional crease/flange hard edges survive.
Direct `buildBody` callers still receive the original surface parameter UVs; `buildCar` returns atlas UVs.
Surface projection/fixtures/sculpting continue using the original `BodySurface`, not atlas coordinates.

The atlas is an 8×8 grid. `PAINT_CHART_TARGETS` assigns permanent slots to ordinary panels, roof, pillar
zones, sills and cycle-fender names; custom panel ids occupy the remaining slots in sorted order (64 max).
Each chart normalizes the panel's surface-parameter extent, fits its aspect with the area-weighted surface
metric `|dP/du| : |dP/dv|`, and reserves 2.5% padding on each side of its tile. Border pixels are extruded
for filtering. This greatly reduces longitudinal/circumferential stretch compared with one whole-car
rectangle, while retaining a continuous surface parameterization across each panel. Doubly curved caps,
large custom panels and extreme sculpting can still distort; this is not a conformal unwrap or a UDIM system.
Artwork points are local 0…1 coordinates inside `MeshData.paintChart`, **not atlas pixels**. Existing slots
are independent of mesh resolution, removed standard panels or fixture order; a panel's local footprint
follows slider changes. Adding/removing custom panel ids may reassign custom atlas slots, but saved artwork
still resolves by target id. Export rebuilds charts from the final geometry.

Interactive geometry is L2 (L3 with active crisp lines). Standard export is L3 (L4 with crisp lines), High export is L4; both upsample the same saved
L2 sculpt/morph offsets. The fixed 42×26 cage bounds the uncut outer shell at about 140k / 550k triangles,
with clipping, flanges, interiors and installed fixtures adding to those totals. No recursive/adaptive
subdivision of arbitrary uploaded geometry is performed.

## Real-car surfacing controls and compatibility

Existing designs keep their cage and saved feature-line profiles: all new shape amplitudes default to zero,
`cabin.roofAnchor = length` and `rear.profile = legacy`. No sculpt topology or UV anchors change. The exception
is the black-mouth material bug: underfloor black now excludes nose/tail cap stations (`hoodFront…tailTop` is
its permitted longitudinal range). Lower trim, wells, recesses and panel-gap materials remain independent.

* **Independent roof end:** choose `cabin.roofAnchor = end`, then set `cabin.roofEnd` in metres behind the
  front axle. Moving the A pillar, cabin position or windscreen angle no longer translates this pin. Legacy
  roof length remains stored and resumes on switching back. Physical cabin/deck ordering can still constrain
  the pin; a warning reports it. Pillar offsets remain additive above the solved pins.
* **Tail shape solver:** select `rear.profile = shaped` (Distinct tail profiles). Hatch glass slopes all the way
  from the roof to the tail, with no horizontal deck. Kammback ends the slope 180 mm higher and cuts vertically;
  wagon retains a full-height vertical gate. Long roofs are shortened as necessary to expose the requested rear
  glass slope. An earlier roof pin can make that slope shallower; warnings explain which constraint wins.
  Wagon's vertical outer gate takes precedence over C-pillar and roof-end/length controls, explicitly warned;
  rear window angle slopes the inset glass independently inside that outline.
  `rear.deckLength` has no effect on these no-deck profiles and is reported as such. Open/bed/deck-lid tails
  retain their established solution.
* **C-pillar / hatch angle:** `rear.hatchAngle = auto` follows the solved rear glass slope, including roof-pin
  constraints (not an unattainable requested window angle). A numeric angle independently
  rakes the outer C-pillar / rail while feathering to the centre of the rear glass. Use a thicker
  `cabin.cPillarWidth` with a sloping rail for early hatchbacks. Header limits and legacy/inapplicable tail
  modes generate explicit warnings. Rear-glass and side-glass cuts query the resulting skin as before.
* **V nose:** `nose.vShape` projects the centre forward (metres), tapering linearly toward the sides and fading
  smoothly to the cowl along the hood. `nose.faceHeightCentre` optionally raises/lowers the upper central face.
  The mirrored **Hood V into centre point** line preset converges at the nose and fans toward the cowl.
* **Body bumpers:** `nose.bumperProtrusion` / `rear.bumperProtrusion` add a shell bar, independent of fixtures.
  `nose.bumperHeight` / existing `rear.bumperHeight` locate its centre above the floor; each end's
  `bumperThickness` sets its supported top/bottom edges. Protrusion zero leaves the legacy cage unchanged.
  Edges receive semi-sharp creases and the volume blends into the adjacent shell stations. Extreme slider
  combinations remain possible; this is not a separate bolt-on bumper part.

### Crisp lines and clearance diagnostics

The existing signed ±100 mm depth range already includes 60 mm creases/scallops. New lines additionally store
`profile: crisp`; at high sharpness its cusp has broader physical support and a sharper apex than the legacy
profile. The **Crisp profile (fine export)** checkbox can upgrade an existing line or return it to legacy.
Absent profile fields preserve the old mathematical profile. Active crisp lines promote Standard export to L4;
High remains L4. Active crisp lines also promote preview meshes to L3; sculpt selection and interactive drag
proxies remain L2 (unchanged vertex ids). Fine sub-grid features can still be undersampled in preview. Export uses the same stored line points, not a baked preview deformation.

New presets created by the UI use semantic cage roles: hood front/cowl, door area between cowl/deck start,
character/beltline rows and front arch stations. Thus their points follow the appropriate physical features on
all body types, including open tubs. Saved/manual UV points are never re-seeded; the two-argument
`createBodyLine` helper also retains its original fallback preset points for API compatibility.

When wheel clearance corrects a deformed surface, the aggregate warning still reports vertices and maximum mm.
Additional warnings name each contributing line, base sculpt or active morph and its extra correction in mm.
They compare the final deformation with that one feature removed, excluding baseline cage pushes and remote,
hidden or zero-value features. Contributions overlap and must not be summed. Line normal frames are held fixed
for this diagnostic comparison (it is not a full nonlinear rebuild of subsequent features).

`tests/body-shape-fixes.test.ts` covers cap materials, roof compatibility/pins, all 25 pre-change cage/crease
baselines, tail silhouettes/constraints, auto C-pillar alignment under roof-pin constraints,
C-pillar slope, V nose, bumper dimensions, 60 mm/fine-export lines, all-type semantic presets, named clearance
causes, and combined export lint/settle/drop checks. Software recreation PNGs supplement these geometric tests;
BeamNG and interactive browser rendering still require a separate visual check.

## Closed body pockets

A `BodyHole` may now include an optional `recess` object. Omitting it retains the original through-hole geometry
and saved-design format. Example (metres / degrees):

```ts
{ id: 'vent', shape: 'rect', center: { u: 0.5, v: 0.25 }, size: [0.4, 0.22],
  rotation: 0, corner: 0.2, mirror: true, rim: 0.012,
  recess: { depth: 0.06, backAngle: 8, edgeRadius: 0.008,
            edgeStyle: 'round', draft: 8, material: 'black' } }
```

Circle, rectangle, slot and surface-UV polygon outlines use the existing hole tool/overlay. **Add recess** in Panels
creates a closed pocket; switching **Closed body recess** off returns to a through hole. The shared editor provides
surface dragging, width/height, rotation, mirroring, polygon point coordinates / insert / remove, duplicate/delete,
and front/rear across-height or side vehicle-Y-height placement. `recess.faceLocal: true` measures primitive footprints across/up in the anchor frame, so a centre-nose pocket spans both sides of the cap seam; UV polygons retain their surface-parametric outline. Moving/resizing polygon holes now transforms their
points along with their centre/size rather than leaving the outline behind.

`recesses.ts` maps a clipped skin region to a tilted floor and drafted/chamfered or six-band rounded returns.
The exact same mapping creates both floor boundary and wall endpoints; the cup is joined to the trimmed body,
not an overlapping cap. Inner finish is body paint, black or chrome. Depth is bounded to 4–350 mm, draft to 0–45°,
and floor tilt to ±60°. Floors/walls have separate deterministic names and retain the owning body/panel part.
Overlapping pockets use first-operation priority, not stacked depth; crossing a panel gap retains that gap.

`parts/body-integration.ts` supplies footprints for opt-in lamp housings and cut-in grilles. These operations run
after panel ownership but before the old built-in nose/intake recesses, so old openings do not mask new ones.
Removed-panel and through-hole hosts suppress integrated fixtures; closed pockets do not suppress lamps.
BodySurface, clearance cage, panel physical bounds/mass and hinge anchors stay uncut. A baseline meshing pass
retains physical panel bounds, while preview-only bilinear resampling sharpens small contours without smoothing
or changing the physical surface. Export uses the normal L3/L4 sampling. Old inactive designs use the original path.

`tests/body-pockets.test.ts` covers closed/welded geometry, all user shapes, slider following/persistence, exact
legacy body+fixture hashes (coupe/sedan/wagon), all housing presets × optical styles, every cut-in grille shape,
flush covers, hood-line binding, exact pocket-only node/beam invariance, JBeam lint and settle/drop stability.

### Clearance attribution correction

The old aggregate **Sculpt wheel clearance** message included baseline cage corrections whenever *any* line or
sculpt was active. It now says **Body wheel clearance**, lists each causal line/morph/base sculpt by name using
feature-off extra-correction counts, and separately reports the unmodified slider/cage's count and maximum.
The warning links to Body; individual feature diagnostics link to Sculpt.

For the supplied Alfa spec, the 3,182 adjusted L4 vertices / 23.1 mm maximum are already required by the baseline
slider/cage surface against the 8 mm-margin straight/steer/bump envelope. Neither the lower scallop nor the hood
ridge adds wheel correction in the feature-off comparisons. Therefore line falloff was not changed to fix a
mislabelled baseline warning. Named intrusive arch-line, sculpt and morph tests verify positive attribution, while
a remote roof line verifies the absence of false blame. Counts depend on subdivision level, not triangle count.

## Surface quality

Export **High** uses L4; maximum cage sharpness (4) is a permanent crease at every subdivision level.
Other semi-sharp values still decay. Skin normals are taken from the shared surface, across panel/material
seams, and split only by residual directional crease flags. Return flanges retain their own hard normals.

Export → **Surface quality** adds adaptive L4 and a body triangle budget (default 240,000). The L4 surface is
sampled on L3 cells away from features; cut-out boundaries, creases/arch lips and curvature receive priority for
L4 cells. Transition centre fans retain shared edge midpoints, including the periodic seam. Glass, seals and
clipping triangles count toward the budget; installed fixtures/interior/wheels do not. If the unrefined body
already exceeds the budget, a warning reports the required minimum rather than deleting geometry.
Adaptive refinement limits output triangles, not the temporary L4 surface sampling memory.

Viewport **Zebra** reflects a world-fixed stripe environment (not a UV texture), so orbiting reveals dents and
waviness. **Curvature** is a cheap unsigned normal-change-per-metre estimate: blue flat, green intermediate,
red tight curvature. Both are transient body-material overrides; saved paint and exports stay unchanged.

Sculpt → **Fair surface** selects base sculpt or an individual morph. Strength controls a stable, twelve-pass,
crease-weighted Jacobi Laplacian on its world-space displacement field. Base shape, other morphs and authored
body-line profiles are not baked or smoothed. Crease paths, character-line support and open-end vertices are
held fixed; softer crease weights reduce movement. Each click is one undo step. New settings are ParamDef-driven
and missing saved-design values receive defaults. Tests and before/after software previews live in
`tests/surface-quality.test.ts` and `artifacts/surface-*.png`.
