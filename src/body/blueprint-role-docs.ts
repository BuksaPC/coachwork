/**
 * Plain-language description of every Blueprint line role (the registry's one text source): summary (one line),
 * what the line is on a real car, where / how to trace it on the drawing, what it controls in the build and tips.
 * Written from how the build uses each role: cage curves (blueprint.ts curveTargets), feature curves
 * (blueprint-features.ts), panel lines (panel-lines.ts) and the fidelity check (blueprint-fidelity.ts).
 */
export interface RoleDoc {
  /** One line (under 120 characters) for menus and checklists. */
  summary: string;
  what: string;
  where: string;
  controls: string;
  tips: string[];
}

const HALF = 'It is a half curve: draw one side only from the centre line outwards and the editor mirrors it.';
const OUTLINE = 'It is a single open curve that runs the whole length of the car (one point per feature, nose to tail, no loops or back-tracking).';

export const ROLE_DOCS: Record<string, RoleDoc> = {
  top: {
    summary: 'Centre-line silhouette from nose over bonnet, roof and boot to the tail.',
    what: 'Profile top: the highest outline of the car seen from the side, along the middle of the car: nose, bonnet, windscreen, roof, rear window, boot lid, tail.',
    where: `In the side view, follow the top edge of the car silhouette from the nose to the tail, passing over the bonnet, up the windscreen, along the roof and down the rear window to the boot. ${OUTLINE} Use at least 6 points: nose, windscreen base, roof front, roof rear, boot start, tail. Closed shape: no.`,
    controls: 'Sets the height of the centre line (the roof row of the body cage) at every point along the car, so it shapes the bonnet, roof and boot. The packaging floors (engine, cabin) hold the bonnet and roof up: if the line dips below them the build lifts it and says so. The windscreen and rear-window side lines move the cabin pins separately.',
    tips: ['Trace the body, not the mirrors, antenna or roof box.', 'Put points where the slope changes (windscreen base, roof ends), not along straight runs.', 'If the line is lower than the engine or cabin allows, check the Fidelity list: the packaging floor wins.']
  },
  shoulder: {
    summary: 'Crease along the upper flank, below the beltline, nose to tail.',
    what: 'Shoulder line: the crease or highest swell of the flank between the wheel arches and the window line, where the side surface turns toward the roof.',
    where: `In the side view, follow the visible crease or highlight along the flank just below the windows, from the front fender to the rear fender. ${OUTLINE} If the car has no crease, follow the top of the door panel. Use at least 4 points. Closed shape: no.`,
    controls: 'Sets the height of the shoulder row of the body cage along the car, so it moves the whole upper flank up or down and changes how much the body tucks in toward the glass.',
    tips: ['Do not confuse it with the beltline: the shoulder is on the painted panel, the beltline is where the glass starts.', 'On slab-sided cars with no crease, trace the door top edge rather than guessing.']
  },
  belt: {
    summary: 'Beltline: where the side windows meet the painted body, along the top of the doors.',
    what: 'Beltline: the line where the side windows meet the painted body, running along the top of the doors from the windscreen pillar to the rear pillar.',
    where: `In the side view, start at the base of the windscreen, follow the lower edge of the side windows to the C-pillar; on many cars it continues forward to the headlamp and back to the tail lamp. ${OUTLINE} Use at least 4 points. Closed shape: no.`,
    controls: 'Sets the height of the beltline row of the body cage, which is the lower edge of the glass: it fixes where the side window openings start and how tall the cabin looks. It also anchors the bonnet and boot decks, which sit near this row. It works with the side window outlines (front, rear, quarter), which should sit just above it.',
    tips: ['Do not trace the door handle, mirror or a chrome strip below the glass.', 'The side and front views often disagree by 1-2 cm; the glass follows the front and rear view, so trust those for the window shape and this line for the height.', 'Draw it before the window outlines so they can sit on it.']
  },
  rocker: {
    summary: 'Rocker panel: the body side just above the sill, between the wheel arches.',
    what: 'Rocker line: the lower edge of the painted body side where the door bottom meets the rocker panel (the strip under the doors), running between the wheels.',
    where: `In the side view, follow the bottom edge of the doors from the front wheel arch to the rear wheel arch and carry on to the nose and tail. ${OUTLINE} Use at least 4 points. Closed shape: no. Inside the wheel arches the line is ignored there (the arch lip shapes that span).`,
    controls: 'Sets the height of the rocker row of the body cage along the car. It sets how low the doors reach and how deep the body side looks. It sits above the Sill bottom line, which sets the underside, and the arch lips are drawn separately.',
    tips: ['Trace the paint edge, not the shadow under the car.', 'Leave the spans over the wheel arches alone: they are not fitted from this line, and the Fidelity list skips them.']
  },
  rail: {
    summary: 'Roof rail: the upper edge of the side glass where it meets the roof, with the pillars.',
    what: 'Roof rail: the line where the roof panel meets the side glass and pillars, along the top of the side windows from the A-pillar to the C-pillar.',
    where: `In the side view, follow the top edge of the side windows from the windscreen header to the rear window, following the A-pillar, the roof rail and the C-pillar. ${OUTLINE} Use at least 4 points. Closed shape: no.`,
    controls: 'Sets the height of the roof-rail row of the body cage (the upper edge of the greenhouse), so it controls how tall the side glass is and how rounded the roof corner is. It works with the Roof plan line, which sets the width at the same row, and with the side window outlines, which should sit just below it.',
    tips: ['Trace the top of the glass, not the roof panel crown.', 'On a convertible or open car there is no roof rail: skip it.']
  },
  sill: {
    summary: 'Sill bottom: the underside of the body between and beyond the wheels.',
    what: 'Sill bottom: the lowest edge of the body side, the underside of the rocker/sill panel and the nose and tail valance, seen from the side.',
    where: `In the side view, follow the lowest edge of the body from the front lip, under the doors, to the rear diffuser or tail. ${OUTLINE} Use at least 4 points. Closed shape: no.`,
    controls: 'Sets the height of the sill-bottom row, and carries the arch-lip row above it by the same amount, so the body side bottom rises or drops with the line. Between the wheels the floor keeps its slider height (seats, pedals and tunnel sit on it), so there the line only matters above the floor; ahead of the front wheels and behind the rear wheels the whole underside rises with it, never lower.',
    tips: ['Trace the body edge, not the road shadow or the wheels.', 'You cannot lower the floor between the wheels with this line; use the ride-height sliders.']
  },
  plan: {
    summary: 'Plan outline: half the car width seen from above, nose to tail.',
    what: 'Plan outline: the width of the car as seen from straight above, the outer edge of the body from the nose to the tail (the widest line, around the wheel arches and doors).',
    where: `In the top view, draw one side only: start on the centre line at the nose, follow the outer edge of the body past the front wheel, door and rear wheel to the centre line at the tail. ${HALF} Use at least 6 points. Closed shape: no.`,
    controls: 'Sets the half width of the body at every point along the car. The side rows from the sill up to the beltline are scaled with it, so a taper narrows the whole flank instead of cutting a groove. A front or rear section drawn at that spot takes over there. The nose and tail ends are skipped.',
    tips: ['Trace the body width, not the mirrors or the wheels sticking out.', 'Keep it smooth at the ends: very steep nose and tail curves are not fitted, so end close to the centre line.']
  },
  roofPlan: {
    summary: 'Roof plan: half the width of the roof and glass area seen from above.',
    what: 'Roof / greenhouse plan: the outline of the cabin (roof and glass) seen from above, narrower than the body because the sides tuck in toward the roof.',
    where: `In the top view, draw one side only: from the centre line at the windscreen base, follow the outer edge of the roof (the roof rail) to the rear window base and back to the centre line. ${HALF} Use at least 4 points. Closed shape: no.`,
    controls: 'Sets the half width of the roof-side row of the body cage along the car, so it controls how much the cabin tumbles in (tumblehome) and how wide the roof is. It works with the Roof rail line, which sets the height of the same row.',
    tips: ['Trace the roof edge, not the mirrors or roof rails sticking out.', 'Keep it inside the Plan outline: the cabin is never wider than the body.']
  },
  secF: {
    summary: 'Front section: half cross-section of the car at the front, seen head-on.',
    what: 'Front section: the shape of the body cut across the car near the front end (just behind the nose tip), the half outline from the underside up to the middle of the bonnet.',
    where: `In the front view, draw one side only: start at the centre line on the underside, go out along the floor, up the body side and over the bonnet shoulder, ending on the centre line at the top. ${HALF} Use at least 5 points. Closed shape: no. It describes one fixed slice of the car near the front end, just behind the nose tip.`,
    controls: 'Sets width and height of every row of the cage at that one station, so it shapes the cross-section (fender crown, bonnet camber, sides) there. Where a side or plan outline crosses it, that outline wins; the section only fills in the rest.',
    tips: ['Draw the slice just behind the nose tip, not the tip itself.', 'Do not draw mirrors, wipers or lights on the outline.', 'If it conflicts with the Plan outline the plan wins; check the Fidelity list.']
  },
  secM: {
    summary: 'Cabin section: half cross-section through the doors, seen head-on.',
    what: 'Cabin section: the shape of the body cut across the car through the doors, half outline from the floor up the door side, tumblehome and roof to the centre line.',
    where: `In the front view, draw one side only: start at the centre line on the floor, follow the sill, the door side, the glass tumblehome and the roof to the centre line at the roof top. ${HALF} Use at least 6 points. Closed shape: no.`,
    controls: 'Sets width and height of every row at the cabin station: how wide the doors are, how much the glass leans in and how high and round the roof is. It works with the cabin sliders and the Roof plan line (outlines win where they cross).',
    tips: ['Trace the section at the doors (the widest part of the cabin), not the windscreen frame.', 'If the roof is wider than in the top view, trust the front view for the height and the top view for the width.']
  },
  secR: {
    summary: 'Rear section: half cross-section of the tail, seen from behind.',
    what: 'Rear section: the shape of the body cut across the car near the tail (just ahead of the tail tip), half outline from the underside up to the middle of the boot lid.',
    where: `In the rear view, draw one side only: start at the centre line on the underside, go out along the floor, up the body side and over the rear shoulder, ending on the centre line at the top of the boot. ${HALF} Use at least 5 points. Closed shape: no.`,
    controls: 'Sets width and height of every row at the rear station: the tail width, boot lid camber and tail shape there. Outlines (side and plan) win where they cross it.',
    tips: ['Draw the slice just ahead of the tail tip, not the tail lights or bumper tip.', 'Ignore exhaust tips and the spoiler on the outline.']
  },
  dloF: {
    summary: 'Front side window: the closed glass outline in the front door, side view.',
    what: 'Front side window (DLO, daylight opening): the visible glass area of the front door, closed outline bounded by the beltline, A-pillar, roof rail and B-pillar.',
    where: `In the side view, trace the visible edge of the glass of the front door as a closed loop: start at the lower front corner, follow the belt up the A-pillar and along the roof rail, then down the B-pillar and back along the beltline. It is a closed shape (finish with a double-click or Enter; the outline closes itself back to the first point). Use at least 4 points (6 for a rounded shape).`,
    controls: 'Replaces the slider glass opening in the side glass cut of the left side and mirrors it to the right. The window cut and its door glass use this outline. If a front door cut is drawn, the glass is attached to it.',
    tips: ['Trace the glass edge, not the black frame or the door shape.', 'Draw the Beltline first so the glass starts on it.', 'Draw only one side: it is mirrored.']
  },
  dloR: {
    summary: 'Rear side window: the closed glass outline in the rear door, side view.',
    what: 'Rear side window (DLO): the visible glass area of the rear door, closed outline from the B-pillar to the C-pillar.',
    where: `In the side view, trace the visible edge of the glass of the rear door as a closed loop, starting at the lower front corner at the B-pillar, up the pillar, along the roof rail to the C-pillar and back along the beltline. It is a closed shape (finish with a double-click or Enter; the outline closes itself back to the first point). Use at least 4 points. Two-door cars do not need it.`,
    controls: 'Replaces the rear side glass opening of the left side and mirrors it to the right; attached to the rear door cut if one is drawn.',
    tips: ['Do not include the small quarter window behind it: draw that as its own line.', 'Skip it on two-door cars or coupes.']
  },
  dloQ: {
    summary: 'Quarter window: the small closed glass behind the rear door, side view.',
    what: 'Quarter window (DLO): a small fixed glass behind the last door, in the C-pillar area, closed outline.',
    where: `In the side view, trace the small glass area behind the rear side window as a closed loop. It is a closed shape (finish with a double-click or Enter; the outline closes itself back to the first point). Use at least 3 points. Skip it if the car has no quarter window.`,
    controls: 'Adds an extra glass opening on the left side (mirrored to the right). It does not move any body surface.',
    tips: ['On coupes with a single long window, draw the window as the Front side window instead.']
  },
  wsSide: {
    summary: 'Windscreen edge in side view: base to header, sets cowl and header position.',
    what: 'Windscreen edge (side): the slanted line of the windscreen seen from the side, from the base at the bonnet (cowl) up to the header at the roof.',
    where: `In the side view, start at the base of the windscreen where it meets the bonnet and follow the glass edge up to the header at the roof front. It is an open line (not closed); two points are enough for a straight windscreen, use 3 or 4 for a curved one.`,
    controls: 'Moves the cabin pins: its end nearest the nose sets the windscreen base (cowl) position and its end nearest the tail sets the header position, by changing the cabin sliders. It is not drawn as glass itself; the glass outline comes from the Windscreen (front) outline. Press Fit after changing it.',
    tips: ['Only the two ends matter; the line is read as a slope.', 'The glass shape follows the front view; this line only positions the pins.']
  },
  rwSide: {
    summary: 'Rear window edge in side view: top to bottom, sets roof end and deck start.',
    what: 'Rear window edge (side): the slanted line of the rear window from the roof end down to the boot deck, seen from the side.',
    where: `In the side view, start at the top of the rear window where it meets the roof and follow the glass edge down to the boot lid or tail. It is an open line (not closed); two points suit a straight window, use 3 or 4 when curved.`,
    controls: 'Moves the cabin pins: the roof end and the deck start follow the two ends of the line (nose-side end and tail-side end), by changing the cabin sliders. The rear window glass shape comes from the Rear window (rear) outline. Press Fit after changing it.',
    tips: ['Hatchbacks and fastbacks: follow the glass, not the whole slope of the tail.', 'Only the two ends matter; do not add detail.']
  },
  wsFront: {
    summary: 'Windscreen outline seen head-on: the closed glass shape.',
    what: 'Windscreen outline (front): the shape of the windscreen glass seen from the front, a closed outline bounded by the cowl, A-pillars and header.',
    where: `In the front view, trace the whole visible edge of the windscreen as a closed loop: along the base at the bonnet, up the left A-pillar, across the header, down the right A-pillar and back (the whole width, not a half). It is a closed shape (finish with a double-click or Enter; the outline closes itself back to the first point). Use at least 4 points.`,
    controls: 'Replaces the windscreen glass opening with this outline, projected onto the body. The loop starts at the windscreen base station, so a base drawn low does not land on the bonnet. The side line Windscreen (side) places the pins.',
    tips: ['Trace the glass, not the black frit or the rubber seal.', 'The side and front views often disagree by 1-2 cm; the glass follows the front view.']
  },
  rwRear: {
    summary: 'Rear window outline seen from behind: the closed glass shape.',
    what: 'Rear window outline (rear): the shape of the rear window glass seen from behind, a closed outline bounded by the roof, C-pillars and boot or tailgate.',
    where: `In the rear view, trace the whole visible edge of the rear window as a closed loop (the whole width, not a half). It is a closed shape (finish with a double-click or Enter; the outline closes itself back to the first point). Use at least 4 points.`,
    controls: 'Replaces the rear window glass opening with this outline, projected onto the body. The side line Rear window (side) places the roof end and deck start.',
    tips: ['The side and rear views often disagree by 1-2 cm; the glass follows the rear view.', 'Do not trace the rear wiper or the spoiler.']
  },
  archF: {
    summary: 'Front wheel-arch lip: the arch opening edge over the front wheel.',
    what: 'Front wheel-arch lip: the edge of the front wheel opening in the fender, the arc over the front wheel.',
    where: `In the side view, trace the edge of the front wheel opening from the bottom front of the arch, over the top of the wheel, to the bottom rear. It is an open line (not closed); use at least 5 points so the arc is round.`,
    controls: 'Moves the body so the arch lip row lands on the line, cutting the wheel opening around the wheel (arch height and radius). Not used on open-wheel cars. It works with the Rocker line, which is held below it.',
    tips: ['Trace the paint edge of the arch, not the tyre.', 'Leave a little gap above the tyre.']
  },
  archR: {
    summary: 'Rear wheel-arch lip: the arch opening edge over the rear wheel.',
    what: 'Rear wheel-arch lip: the edge of the rear wheel opening in the rear fender, the arc over the rear wheel.',
    where: `In the side view, trace the edge of the rear wheel opening from the bottom front of the arch, over the top of the wheel, to the bottom rear. It is an open line (not closed); use at least 5 points so the arc is round.`,
    controls: 'Moves the body so the arch lip row lands on the line, cutting the rear wheel opening (arch height and radius). Not used on open-wheel cars.',
    tips: ['Trace the paint edge of the arch, not the tyre.', 'Rear arches are often wider than the front: check the top view as well.']
  },
  doorF: {
    summary: 'Front door cut: the closed shut line around the front door, side view.',
    what: 'Front door cut: the shut line (the panel gap) around the front door, a closed outline.',
    where: `In the side view, trace the panel gap around the front door as a closed loop: start at the front top corner by the A-pillar, follow the door top, rear edge, bottom edge and front edge back to the start. It is a closed shape (finish with a double-click or Enter; the outline closes itself back to the first point). Use at least 4 points (6 for rounded corners). Do not include the handle or mirror.`,
    controls: 'Cuts the front door panel on the left side (mirrored to the right). The front fender follows the door front edge, so the panels keep meeting, and the front side window is attached to this door. It is the single door mechanism (there is no separate door seam line).',
    tips: ['Do not trace the door handle or mirror.', 'Draw the door front edge straight: the fender rear edge follows it.', 'Draw one side only: it is mirrored.']
  },
  doorR: {
    summary: 'Rear door cut: the closed shut line around the rear door, side view.',
    what: 'Rear door cut: the shut line (the panel gap) around the rear door, a closed outline.',
    where: `In the side view, trace the panel gap around the rear door as a closed loop, starting at the front top corner by the B-pillar. It is a closed shape (finish with a double-click or Enter; the outline closes itself back to the first point). Use at least 4 points. Two-door cars do not need it.`,
    controls: 'Cuts the rear door panel on the left side (mirrored to the right) and attaches the rear side window to it.',
    tips: ['Skip it on coupes and two-door cars.', 'Do not trace the door handle or the fuel flap.']
  },
  'pl.bumpFSide': {
    summary: 'Front bumper split, side view: the seam between bumper and fender.',
    what: 'Front bumper split: the seam where the front bumper meets the front fender, seen from the side.',
    where: `In the side view, trace the seam from the underside at the nose, up and back along the bumper edge to the wheel arch or the fender. It is an open line (not closed) with at least 3 points. The rest of the seam across the nose is drawn in the front view (Front bumper edge).`,
    controls: 'Used when you apply panel lines: sets the bumper panel cut on the surface (mirrored to the right) and the front fender follows it. It chains with the front bumper edge line.',
    tips: ['Trace the panel gap, not the grille or the fog light.', 'Draw the front view part too, or the cut stops at the side.']
  },
  'pl.bumpRSide': {
    summary: 'Rear bumper split, side view: the seam between bumper and rear fender.',
    what: 'Rear bumper split: the seam where the rear bumper meets the rear fender, seen from the side.',
    where: `In the side view, trace the seam from the underside at the tail, up and forward along the bumper edge to the wheel arch. It is an open line (not closed) with at least 3 points. The rest across the tail is drawn in the rear view (Rear bumper split (rear)).`,
    controls: 'Used when you apply panel lines: sets the rear bumper panel cut on the surface (mirrored to the right). It chains with the rear view bumper line.',
    tips: ['Trace the panel gap, not the exhaust or the lights.', 'Draw the rear view part too, or the cut stops at the side.']
  },
  'pl.hood': {
    summary: 'Bonnet outline seen from above: half of the shut line around the bonnet.',
    what: 'Bonnet (hood) outline: the shut line around the bonnet, where it meets the fenders, the windscreen cowl and the front bumper.',
    where: `In the top view, draw one side only: start on the centre line at the front edge of the bonnet, follow the seam along the fender to the cowl and finish on the centre line at the windscreen base. ${HALF} Use at least 4 points. Closed shape: no (the open half is closed and mirrored by the build).`,
    controls: 'Used when you apply panel lines: sets the bonnet panel cut on the body surface, with the fenders following it. The Profile top line and the packaging floors hold the bonnet above the engine.',
    tips: ['Trace the panel gap, not the bonnet bulge or the wipers.', 'The line is projected down onto the top of the body, so a seam on a very steep nose will not read in this view.']
  },
  'pl.trunkTop': {
    summary: 'Boot lid outline seen from above: half of the shut line on the top of the boot.',
    what: 'Boot lid (trunk) outline: the shut line around the boot lid on its top surface, where it meets the rear fenders and the rear window.',
    where: `In the top view, draw one side only: start on the centre line at the rear window base, follow the seam along the fender to the rear edge of the lid. ${HALF} Use at least 4 points. Closed shape: no. The rear edge is continued in the rear view (Boot lid (rear)).`,
    controls: 'Used when you apply panel lines: sets the top of the boot panel cut on the body (mirrored to the right). It chains with the rear view boot line. Not needed on pickups and vans.',
    tips: ['Trace the panel gap, not the spoiler.', 'Draw the rear view part as well or the lid is cut only on its top.']
  },
  'pl.bumpFFront': {
    summary: 'Front bumper edge seen head-on: half of the seam across the nose.',
    what: 'Front bumper edge: the seam across the nose where the bumper meets the bonnet, seen from the front.',
    where: `In the front view, draw one side only: start at the centre line and follow the seam out to the corner of the bumper, where it joins the side-view bumper split. ${HALF} Use at least 3 points. Closed shape: no.`,
    controls: 'Used when you apply panel lines: completes the front bumper panel cut across the nose, with the side bumper split. It chains after that line.',
    tips: ['The ends must meet the side-view line: draw the side split first.', 'Trace the panel gap, not the grille or number plate recess.']
  },
  'pl.trunkRear': {
    summary: 'Boot lid rear outline seen from behind: half of the shut line on the tail.',
    what: 'Boot lid rear outline: the shut line of the boot lid on the back of the car, between the lid and the rear bumper or tail panel.',
    where: `In the rear view, draw one side only: start at the corner where the top-view lid outline ends and follow the seam to the centre line. ${HALF} Use at least 3 points. Closed shape: no.`,
    controls: 'Used when you apply panel lines: completes the boot lid cut down the tail. It chains after the top-view boot line.',
    tips: ['The ends must meet the top-view line.', 'Trace the panel gap, not the tail lights.']
  },
  'pl.bumpRRear': {
    summary: 'Rear bumper split seen from behind: half of the seam across the tail.',
    what: 'Rear bumper split (rear): the seam across the tail where the rear bumper meets the boot lid or tail panel, seen from behind.',
    where: `In the rear view, draw one side only: start at the centre line and follow the seam out to the corner of the bumper, where it joins the side-view bumper split. ${HALF} Use at least 3 points. Closed shape: no.`,
    controls: 'Used when you apply panel lines: completes the rear bumper panel cut across the tail, with the side bumper split. It chains after that line.',
    tips: ['The ends must meet the side-view line: draw the side split first.', 'Trace the panel gap, not the exhaust or the diffuser.']
  }
};
