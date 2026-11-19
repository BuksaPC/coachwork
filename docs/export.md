# Export module (src/export)

Turns a `BuiltCar` into a BeamNG.drive mod: `.dae`, `main.materials.json`, preview PNGs, zip / unpacked folder, plus an OBJ export for Blender.

## API
`writeCollada(meshes, {materialPrefix, paint?})`, `writeMaterials(built)`, `modFiles(built)`, `packageMod(built)`, `writeModToDirectory(dir, built)`, `writeObj(meshes, paint?)` -> `{obj, mtl}`, `renderPreview(built, w=400, h=192)` -> PNG bytes, `setDeflate(fn)` (plug node:zlib / CompressionStream-based compressor; default is stored blocks), `exportMeshes`, `validateFlexbodies`, `usedMaterials`.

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
- Lights: `<name>` (off) and `<name>_on` (emissive, 15000 nits); the meshes use the off material. The beamng module should swap with `deformMaterialBase`/`materialOverride` or the light's material switch.

## Verify in game
1. The mod appears in the vehicle selector with the preview image (default.png; also per-config PNGs).
2. Unpacked folder (mods/unpacked/<name>/vehicles/<id>/) loads, as does the zip.
3. No "mesh not found" errors in the log: flexbody names match the .dae node names.
4. Mesh orientation and scale: car faces forward, upright, 1 unit = 1 m, not mirrored left/right.
5. Paint: the colour chosen in the paint menu / config paints applies to `paint` meshes (instanceDiffuse without a palette map).
6. Glass is see-through from both sides; no black or white shading artefacts (normals).
7. Light materials: the `_on` variants glow when lights are switched on.
8. Materials not rendered as "unmapped / checker" textures (mapTo matches).
9. `.dae` loads at ~20 MB for 300k triangles; check load time.

## Limitations
No textures (colours/factors only), UV set 1 not written, no LODs, no .cdae pre-conversion, previews are a basic rasteriser, PNG is uncompressed unless `setDeflate` is used, BeamNG not available here so nothing is verified in game.
