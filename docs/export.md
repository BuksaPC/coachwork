# Export module (src/export)

Turns a `BuiltCar` into a BeamNG.drive mod: `.dae`, `main.materials.json`, preview PNGs, zip / unpacked folder, plus an OBJ export for Blender.

## API
`writeCollada(meshes, {materialPrefix, paint?})`, `writeMaterials(built)`, `modFiles(built)`, `packageMod(built)`, `writeModToDirectory(dir, built)`, `writeObj(meshes, paint?)` -> `{obj, mtl}`, `renderPreview(built, w=400, h=192, view?: [x,y,z])` -> PNG bytes, `setDeflate(fn)` (plug node:zlib / CompressionStream-based compressor; default is stored blocks), `exportMeshes`, `validateFlexbodies`, `usedMaterials`.
`writeCollada(meshes, {materialPrefix, paint?})`, `writeMaterials(built)`, `modFiles(built)`, `packageMod(built)`, `writeModToDirectory(dir, built)`, `writeObj(meshes, paint?)` -> `{obj, mtl}`, `renderPreview(built, w=500, h=281)` -> PNG bytes, `setDeflate(fn)` (plug node:zlib / CompressionStream-based compressor; default is stored blocks), `exportMeshes`, `validateFlexbodies`, `usedMaterials`.

## Mod layout
Files are keyed `vehicles/<vehicleId>/...`: `<id>.dae` (all meshes incl. inactive engine variants), `main.materials.json`, `default.png`, `<config>.png` for each `<config>.pc`, plus all `built.vehicle.files` (jbeam, .pc, info*.json). Unpacked mods: the user picks `<BeamNG user folder>/mods/unpacked/<modname>`; we write `vehicles/<id>/...` inside it (same tree as the zip).

## Research (sources)
- Modeling guidelines, https://documentation.beamng.com/modding/vehicle/vehicle_modeling/ : "BeamNG uses the collada, or .dae, filetype"; .dae goes in the vehicle folder next to the jbeam; "Multiple .dae files are allowed ... as long as they are located inside the vehicle's folder, or the common folder"; flexbody "position of the part's origin must be at 0,0,0"; "Every component needs a material assigned"; prefix part and material names with the mod name; detachable parts and lights/windows with deform groups need their own mesh and one material each.
- Flexbodies, https://documentation.beamng.com/modding/vehicle/sections/flexbodies/ : `["mesh", ["group"]]`; "The mesh name in JBeam must match the mesh's name in Blender" (so node/geometry names equal mesh names). `deformMaterialBase` / `deformMaterialDamaged` / `materialOverride` swap materials (used for light on/off).
- Material files, https://documentation.beamng.com/modding/file_formats/materials/ : vehicle materials live in `vehicles/<name>/main.materials.json`; keys are material names; `class: "Material"`, `mapTo` must match the DAE material name; `translucent`, `alphaRef`, `emissiveIntensityNits`; v1.5 uses a `Stages` array (`[{...},{},{},{}]`) and `"version": 1.5`.
- Skin tutorial, https://documentation.beamng.com/modding/materials/vehicle/skinsystem/skintutorial : real excerpt keys: `"instanceDiffuse": true`, `"colorPaletteMap"`, `"clearCoatFactor": 1`, `"clearCoatRoughnessFactor": 1`, `"metallicFactor"`, `"useAnisotropic": true`, `"persistentId": "c149d182-..."`, `"version": 1.5`.
- Paint materials, https://documentation.beamng.com/modding/vehicle/vehicle_paints/paint_materials_intro/ : "`instanceDiffuse` decides whether the material is colorable"; a colorPaletteMap picks the palette channel; `paletteBaseColor` etc.
- Typical materials, https://documentation.beamng.com/modding/materials/vehicle/typicalmaterials/ : glass uses `"translucentBlendOp": "PreMulAlpha"`, `"castShadows": false`; lights-on use `"emissiveFactor": [1,1,1]`, `"emissiveIntensityNits": 15000`.
- Material editor docs, https://documentation.beamng.com/modding/materials/materials_1.5/ : Double Sided, Instance BaseColor ("multiplies the base color by the object's instance color"), Clear Coat.
- Vehicle creation guide (search result): preview images 400x192 saved next to default.png; since 0.24 no spaces/parentheses in .pc / image / info file names; `info_<config>.json`.
- Not found / unverified: exact Collada requirements. The game converts .dae to .cdae itself on load (cached; no action needed). Z_UP / meter is what Blender's Collada exporter produces for BeamNG; we write `<up_axis>Z_UP</up_axis>`, `<unit meter="1">`.

## Decisions
- One .dae, node id = node name = geometry name = mesh name; geometry id is `<name>-mesh`. Triangles (not polylist), one shared index per vertex for POSITION/NORMAL/TEXCOORD(set 0). Missing UVs are written as zeros.
- Material name = `<vehicleId>_<MaterialId>`, used for the Collada symbol, `mapTo` and the JSON key.
- Paint: base colour white + `instanceDiffuse: true` so the config's paint colour is what shows (no palette texture). Other materials from `materialLook`.
- Glass (opacity < 1): `translucent`, `PreMulAlpha`, `doubleSided`, alpha in `baseColorFactor[3]`.
- Lights: `<name>` (off), `<name>_on` (dim, 2500 nits), and `<name>_on_intense` (15000 nits), switched by JBeam glowMaps. Placed head/tail/indicator materials have `_L` / `_R` twins; lenses spanning X=0 are clipped there before export, so material assignments never cross sides. Fog and third-brake lenses use dedicated materials.
- Licence plates: placeholder fixture plates and fixed characters are preview-only. JBeam references BeamNG common meshes/material/UVs for player text; these external meshes are intentionally not registered in `vehicle.flexbodies` (the map of meshes our DAE must contain). Never override the common `licenseplate` material.

## Verify in game
1. The mod appears in the vehicle selector with the preview image (default.png; also per-config PNGs).
2. Unpacked folder (mods/unpacked/<name>/vehicles/<id>/) loads, as does the zip.
3. No "mesh not found" errors in the log: flexbody names match the .dae node names.
4. Mesh orientation and scale: car faces forward, upright, 1 unit = 1 m, not mirrored left/right.
5. Paint: the colour chosen in the paint menu / config paints applies to `paint` meshes (instanceDiffuse without a palette map).
6. Glass is see-through from both sides; no black or white shading artefacts (normals).
7. Light materials: dim `_on` and bright `_on_intense` variants switch correctly; L/R indicators flash independently or together under hazards. Common licence plates show player text without duplicate placeholder meshes.
8. Materials not rendered as "unmapped / checker" textures (mapTo matches).
9. `.dae` loads at ~20 MB for 300k triangles; check load time.

## Limitations
No textures (colours/factors only), UV set 1 not written, no .cdae pre-conversion, previews are a basic rasteriser, PNG is uncompressed unless `setDeflate` is used, BeamNG not available here so nothing is verified in game.
UV set 1 not written, no LODs, no .cdae pre-conversion, previews are a basic rasteriser (AO/glass/grime but no PBR reflections), PNG is uncompressed unless `setDeflate` is used, BeamNG not available here so nothing is verified in game.

## Body-gallery thumbnails

`npm run thumbnails:body` uses `scripts/generate-body-thumbnails.ts` and the existing `renderPreview` software
rasteriser with a fixed front-left view. It renders all new-car presets to committed `public/body-types/*.png`
assets at 320×180 and plugs in Node zlib compression to keep every image under 30 KB. The Node resolver in
`scripts/body-node.mjs` loads extensionless TypeScript and stubs the browser-only AudioWorklet URL; no browser,
listening Vite server, screenshot service or scratch bundle is involved. This does not alter mod preview defaults.
UV set 1 is not written (paint explicitly uses UV0), no .cdae pre-conversion. Previews are still a software rasteriser rather than the game renderer. PNG uses stored blocks unless `setDeflate` is installed; ZIP DEFLATE compresses the packaged textures. BeamNG is not installed here, so runtime appearance is unverified.


## Paint and export quality

`CarDesign.exportQuality` defaults to Standard (L3 body, 2048 atlas); High selects L4 and 4096.
The viewport remains L2/1024. Both exported geometries use the mesher's crease-aware normals, not a
post-export blanket recomputation that would destroy hard edges or introduce panel seam shading seams.
Per-part PBR variants have deterministic `paintpart_<target>` material ids (secondary paint has a distinct
prefix), matching Collada symbols, `mapTo`, JSON keys and stable persistent UUIDs. Glass and switchable
lamp materials retain the pre-existing translucency/emissive conventions and are not overridden by fixture
paint. Satin adds clearcoat roughness; chrome/rubber/carbon use the same resolver as the editor.

Artwork adds `paint.color.png` and RGBA `paint_palette.color.png` to the vehicle folder/ZIP. The former is
an sRGB base-colour atlas; the latter marks inherited primary/secondary paint with red/green and protects
fixed-colour artwork/overrides with transparent pixels. `instanceDiffuse`, `colorPaletteMapUseUV: 0`,
base colour, metallic/roughness and clearcoat factors follow the official
[paint material documentation](https://documentation.beamng.com/modding/vehicle/vehicle_paints/paint_materials_intro/)
and the vanilla Vivace material example in the
[skin tutorial](https://documentation.beamng.com/modding/materials/vehicle/skinsystem/skintutorial/).
Texture buffers use bottom-up UV rows internally (DataTexture `flipY=false`); PNG colour/palette exports
flip the rows into conventional top-down image order, including the OBJ texture. No installed vanilla vehicle archives were available for a direct runtime comparison. Palette alpha fades
with brush opacity; check partially transparent ink blending in game, especially dark colours and metallic
paint. Explicit per-part colours are fixed, while inherited skin remains colourable. `paletteMetallic`,
`paletteRoughness`, `paletteClearCoat` and `paletteClearCoatRoughness` are false: finishes are authored
in Coachwork rather than multiplied by the preset twice or changed by in-game PBR sliders. The in-game
picker changes the base-colour slots. Config `.pc` files now initialize all three `paints` entries (previously
only `info.json` listed paint presets). Undecorated secondary paint uses a one-pixel green palette PNG. The no-artwork main
paint path still uses its original white base factor / `instanceDiffuse` convention.

The viewport and PNG preview use the same rasterizer and include strokes, text and decoded image decals.
The 500×281 default/per-config thumbnail is rendered at 2× then downsampled, with perspective-correct
texture interpolation and sRGB→linear paint shading. OBJ's MTL includes per-part colour/PBR approximation
and references a separately downloaded baked `paint.color.png` when artwork exists. BeamNG rendering uses
`main.materials.json`; the Collada embedded Phong preview is only a material-colour fallback, not a PBR renderer.

Offline regression tests check UV ranges/non-overlap, L3/L4 triangle budgets, JSON/persistence/finish
bounds, PNG alpha decoding, palette values, mirrored/erased artwork, matching Collada material names,
texture presence in the ZIP and unchanged lint-clean flexbody groups. Browser image upload/WebGL and
actual game texture cooking/rendering are not exercised by these Node tests.

Active nonzero **crisp-profile body lines** promote Standard body export to L4 (High is already L4), to resolve
sharp creases/scallops without changing saved sculpt topology. Designs containing only legacy/hidden/empty/zero
lines retain their previous export resolution. Active crisp lines use L3 preview meshes; sculpt selection remains L2. See [body.md](body.md#crisp-lines-and-clearance-diagnostics).

### Cosmetic pockets and clear fixture covers

Pocket floors and return walls export with the body/panel mesh in both OBJ and Collada, using existing
paint/black/chrome materials. They do not modify the body collision surface or panel physics bounds. Integrated
lamp covers use `glass_clear`, a dedicated low-opacity clear material independent of cabin glass tint; BeamNG
uses the existing glass deform-material convention. Housing optical materials still get normal glowMaps and L/R
splits. Cut-in grille infill retains its fixture-category slot; the recessed skin remains body geometry.


## Underbody detail and decimated mesh assets

The visible suspension uses `buildAxle` hardpoints on enclosed and open-wheel bodies: individual links,
coil springs (leaf packs on leaf axles), dampers, uprights and driven halfshafts. The ICE accessory meshes
are separate from engine-placement bounds. Tank visuals follow the fuel cage; longitudinal shafts follow
the gearbox/differential hardpoints. Exhaust branches end at each installed tip's transformed inlet ring,
including mirrored/quad tips; cars without tips receive an underfloor outlet. ICE accessories follow their
ICE-only slots, so selecting an EV hides them while inactive ICE configs still have exportable meshes.
Engine core plugs and head fasteners use the existing bore, cylinder count and bank geometry.

Crash resolution adds bounded ring stations around pillars/sills and front/rear crumple regions. Shells
remain triangulated, maintain at least 110 mm station separation and use at most 29 rings (232 nodes,
plus optional ladder rails). Existing part-local panel, engine and suspension groups are preserved;
shafts/exhaust get component-local support groups. Existing mass budgeting applies. The 2000 Hz stability allowance is 0.26 stiffness + 0.28 damping
(well below the divergence index of 1); tuning-driven spring/damper beams remain protected. Ride-height
trim uses up to three bounded corrections for lightweight/high-travel layouts.

`<vehicleId>_lods.dae` contains independent static-shape LOD families for large meshes. Each family uses
`<mesh>_lod_L300`, `_L100`, `_L25` with Torque's `base00/start01` hierarchy. Vertex-cluster decimation
preserves materials, pins open borders and UV/hard-normal seams to prevent panel cracks, interpolates UVs, removes collapsed/duplicate
triangles, and compacts vertex buffers. Each exported level has strictly fewer triangles than its parent.
No small/animated meshes or source buffers are changed.

**Runtime limitation:** these are spare static/parked-shape assets, not automatic vehicle flexbody LODs.
BeamNG's [DAE LOD convention](https://docs.beamng.com/modding/levels/export_dae/) describes static shapes;
the [BeamNG team explicitly distinguishes unsupported vehicle LODs](https://www.beamng.com/threads/lod-for-a-car-model.69217/).
The documented [flexbody API](https://documentation.beamng.com/modding/vehicle/sections/flexbodies/)
provides no distance-switch interface. The live vehicle DAE keeps its exact flexbody names and does not
register LODs as extra simultaneous flexbodies (which would draw all levels on top of one another).
Automatic distance switching/performance gains for drivable cars remain unimplemented pending a supported
vehicle API. BeamNG is not installed here; in-game appearance and static LOD switching need runtime QA.
## Baked material maps

Exports now include deterministic PNG material maps alongside the DAE. `paint.aoQuality` is a
ParamDef-driven control (Off/Standard/High); missing saved values resolve to Standard. Standard uses an
existing body UV0 atlas at 1024² with eight cosine-weighted hemisphere rays per surface vertex; High uses
2048²/24 rays (also selected by High export). A CPU BVH accelerates ray queries over the active car's
opaque geometry. Glass, light lenses, preview-only plates and inactive engine variants do not occlude the
bake. AO uses a 22 cm radius, distance falloff, sub-millimetre self-hit bias, normal-aware sample reuse and
four-texel chart dilation. Vertex AO is interpolated into UV triangles: this is a fast local approximation,
not a path-traced texel bake. Existing body UVs, crease normals, indices and positions are retained.
Atlas-bearing black trim and non-atlas painted fixtures get separate inherited material slots, so body
AO/dirt do not accidentally tile across seals or fixture surfaces.

Small shared OpenGL tangent-space `.normal.png` tiles add metallic/pearl flake, carbon weave,
grille wires, lamp reflector facets, upholstery stitches and plastic grain. Tyres have a separate
`rubber_tire` slot, with toroidal UVs and a split wrap seam **only in the exported DAE**. Its normal map
has fine tread sipes, moulding rings and generic lettering-like bands; slick tyres omit tread relief.
Seals retain rubber grain, not tyre tread. These maps supplement existing geometry, not replace it.
The existing finish choice now also accepts `solid` (`gloss` remains valid in older saves); solid,
metallic and pearl have explicit clearcoat roughness, while matte has no coat. Per-part finishes select
their own detail map. Chrome, black plastic, grille and rubber have separately tuned PBR factors.

Cabin glass RGBA maps contain the selected tint, darker edges and an opaque black ceramic frit with a
dotted fade. Borders follow the rasterised UV pane silhouette rather than the outer atlas rectangle;
`glass_clear` lamp covers remain clear and have no cabin frit. Legacy fixture lenses and instrument
covers use `glass_optical`/`glass_tinted_optical` slots with their original factors, also without cabin frit. Lamps' existing `_on`/`_on_intense`
glowMap states now sample a reflector-cell emissive map, while off states remain non-emissive.

`paint.grime` (default zero) adds a **static**, opacity-masked road-dust PBR layer strongest on the lower
body. Panel deform groups switch atlas materials to `_damaged` variants with an exposed-metal scratch
layer. This uses native JBeam `deformMaterialBase`/`deformMaterialDamaged`, not an invented automatic dirt
accumulation API; glass retains its existing break-to-invisible behavior. Fixed shell damage and dynamic
accumulating dirt are not implemented. Paint/palette/artwork remain the base layer, including editable
in-game colour slots; grime and scratches are not palette-coloured.

References: [PBR map types](https://documentation.beamng.com/modding/materials/materials_1.5/),
[detail-map fields](https://documentation.beamng.com/modding/materials/vehicle/common-detail/),
[layering examples](https://documentation.beamng.com/modding/materials/vehicle/typicalmaterials/),
[deformation material switching](https://documentation.beamng.com/modding/vehicle/sections/flexbodies/).
All map references point to generated files within the mod. The PNG encoder writes UV-bottom-up rasters
with its existing Y-flip support; `.color.png`, `.normal.png` and `.data.png` suffixes identify cooker usage.
The default/per-config software preview samples AO, glass and optional grime from the same bake; callers
may pass the raw rasters as `renderPreview`'s optional fifth argument. It does not simulate PBR normal
mapping, clearcoat reflections or bloom. Before/after previews and inspected texture PNGs are in
`artifacts/`; actual BeamNG cooking, lighting and crash appearance still require in-game verification.
