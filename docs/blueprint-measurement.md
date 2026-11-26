# Blueprint measurement and calibration

Editor diagnostics, **not solver inputs**: these never change a fitted body,
vehicle meshes or export data. References remain editor-only. Saves without
references/blueprints retain their existing build path.

## Calibrate the evidence

In **Reference images → Calibrate…**, choose a printed dimension, click its two
endpoints and enter its value in **mm**. Wheelbase and length run front to rear;
height runs ground to roof; width/track run screen-left to right.
Side supports wheelbase/length/height; front/rear support track/width/height;
top supports wheelbase/length/width/track.

Only the relevant axis scale and offset change; the other axis stays fixed.
The editor's wheelbase shortcut also changes only one axis. Independent image
width/height (metres), flips and offsets remain editable. Length/width centre
the span, height anchors ground at zero, and wheelbase centres the axles.
Asymmetric overhangs need an offset adjustment after overall-length calibration.

Optional **scaleX/scaleY** are metres per pixel; each missing axis falls back
to legacy **scale**. Old saves need no migration. Printed observations retain
original pixel endpoints, kind, axis and printed metres.

**Record check only** saves landmarks without rescaling. Cross-view checks
recompute spans from current scales, not entered values. Differences over 2%
warn, e.g. “front view 3.0% wider than top view (width)”. Record matching
ground/roof, width, length and wheel-centre pairs in both views. Missing pairs
are **unchecked**, not agreement. Roof/wheel landmarks are not auto-recognised.

## Image evidence beside curve fidelity

Per reference/view and built silhouette, glass, panel seam, arch lip and wheel:
- built→image and image→built RMS;
- symmetric RMS, chamfer (equal-weight directional mean) and max, all in mm;
- sample counts/status in the machine-readable CLI report.

This takes **no traced curve as its target**. It compares hidden-line-removed
orthographic built geometry against luminance-dark reference pixels. Solid black
trim/tyres contribute boundaries, not filled interiors. Components under 12
pixels are removed. An exact Euclidean distance transform uses both physical
pixel scales and respects flips.

**Inspect retained reference pixels** shows black retained ink, white included
background and grey exclusions. In Reference images, edit the inclusion crop
and exclusion rectangles as natural-pixel **x,y,width,height**; separate
exclusions with semicolons. Exclude arrows, text, watermarks and irrelevant
fixture details. Empty crop uses the built envelope plus 250 mm, not a narrow
search band around traces.

Limits: this is line-art geometry, not semantic recognition. Reverse ink is
assigned to its nearest built feature: wipers, mirrors, lamps and annotations
inflate scores unless excluded. Coincident projected features can lack
independent reverse samples. Empty/missing/unattributed evidence and out-of-image
geometry are unavailable/poor, **never green zeroes**. Auto-cropping can omit
remote ink; use an explicit crop to test it. Resize references above 4 megapixels.
Browser decoding supports PNG/JPEG; CLI supports non-interlaced 8-bit PNG.

## Surface fairness

The Blueprint tab and Summary show a heuristic badge. The built overlay shows
red markers projected into each editor view. Expanded reports name areas, XYZ
in mm, affected-cell counts and peak magnitudes.

Checks: multiscale chord sag/normal variation relative to the slider surface,
reversed cells, non-coplanar triangle crossings and separated end-cap
centre-line pairs. Drawn-feature proximity exempts local dent/crease warnings,
never folds/intersections/slits. Nearby same-kind findings cluster into one
marker. Slits/intersections cost 20 points; other suspect areas cost 10.

This is **not a solid/manufacturing certificate**. Glass/custom openings, removed
panels, underfloor, arch liners and singular cap cells are excluded; cap slits
are checked separately. Checked/excluded vertex counts are exposed.
Crossings use bounded decimation (two L2 grid steps); coplanar overlaps,
sub-grid defects and cosmetic fixture/flange meshes are not certified.
Existing template contacts are not newly introduced intersections.
Deliberately designed creases may still require human review.

## Reproduction and visual checks

~~~sh
PREVIEW=1 node --experimental-transform-types --import ./scripts/body-node.mjs \
  scripts/blueprint-overlay.ts artifacts/golf1-blueprint.coachwork.json artifacts/measurement/golf
PREVIEW=1 node --experimental-transform-types --import ./scripts/body-node.mjs \
  scripts/blueprint-overlay.ts artifacts/alfa159-blueprint.coachwork.json artifacts/measurement/alfa

BLUEPRINT_REGRESSION=cap node --experimental-transform-types \
  --import ./scripts/body-node.mjs --import ./scripts/blueprint-regression-loader.mjs \
  scripts/blueprint-defect-check.ts artifacts/golf1-blueprint.coachwork.json
~~~

Outputs: per-view overlay PNGs, inspectable masks, measurement JSON and,
with PREVIEW=1, front/rear three-quarter images via renderPreview.
Unavailable JSON distances are null, with an explicit status.

The a936f3c cap fix is disabled **in memory only** by the loader. The Golf tail
slit measures 79.9 mm; the present build has no such slit. The automated test
also replays exactly those formerly accepted offsets, without child processes.
A plan loader mode disables 347f97f whole-flank propagation for exploration.

**The supplied fitted saves are not certified good.** Front/rear previews and
overlays were inspected for both cars. They retain visible panel irregularities
and located warnings, including Golf rear-quarter folds and Alfa rear-quarter
concavity/creases. The checker does not force these saves to pass.
A clean current fitted sedan blueprint round trip, synthetic surfaces and the
same current slider bodies with legacy
blueprint offsets switched off pass. Isolating every historical Alfa fold from
a uniquely clean blueprint fixture remains a limitation. No solver fixes or
reference assets are changed here.

With default masks, aggregate image chamfer (side/front/rear/top) measured
39.6/33.9/30.3/36.6 mm for Golf and 34.4/29.8/34.0/24.9 mm for Alfa.
These are diagnostic baselines, not semantic-feature accuracy claims.
