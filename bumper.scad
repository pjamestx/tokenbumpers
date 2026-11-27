// Token Bumper: two nested press-fit bumpers that wrap the edge of a
// cardboard game token, round or rectangular.
//
//   OUTER BUMPER: a bottom lip ring and an outer wall.
//   INNER BUMPER: a top lip ring and a skirt wall that presses down inside the
//              outer bumper's wall. The skirt bottoms out on the outer bumper's
//              floor (a hard stop), leaving the inner bumper flush with the rim.
//
// Windows through both lips leave both faces of the token visible. Both bumpers
// are generated lip-down (show face on the bed), so both entry edges are at
// the top of their prints and get a 45 deg lead-in chamfer.
//
// Assembly: drop the token into the outer bumper, turn the inner bumper over
// (chamfered skirt down), and press it in until it's flush.
//
// Slicer settings must match the Printer section: wall line width =
// LINE_WIDTH, layer heights = LAYER_HEIGHT / FIRST_LAYER_HEIGHT, no
// adaptive layer height. Recommended: wall loops 99, Arachne, concentric
// top/bottom pattern, supports off.
//
// Uses only core OpenSCAD (no libraries), so it runs on MakerWorld's
// Parametric Model Maker and in the browser (openscad-wasm) unchanged.

/* [What to make] */
// Which parts to generate. Fit test makes 5 outer + 5 inner bumpers at the FIT_TEST_INTERFERENCES values (inner bumpers left to right).
PART = "both"; // [both:Both bumpers (outer + inner), outer:Outer bumper only, inner:Inner bumper only, fit_test:Fit test (outer + inner rows), fit_test_outer:Fit test - outer bumpers only, fit_test_inner:Fit test - inner bumpers only]

/* [Token] */
// Round or rectangular token
TOKEN_SHAPE = "round"; // [round:Round, rect:Rectangle]
// Cardboard thickness (mm). Measure several and use the thickest.
TOKEN_HEIGHT = 2.0; // [0.5:0.05:10]
// Round tokens only (mm)
TOKEN_DIAMETER = 16.0; // [5:0.1:150]
// Rectangular tokens only: length along X (mm)
TOKEN_LENGTH = 30.0; // [5:0.1:150]
// Rectangular tokens only: width along Y (mm)
TOKEN_WIDTH = 20.0; // [5:0.1:150]
// Rectangular tokens only: corner radius (mm), 0 = sharp
TOKEN_CORNER_RADIUS = 2.0; // [0:0.1:20]

/* [Printer - must match your slicer] */
// Nozzle diameter (mm). Used to check the layer heights and line width. The slicer uses the line width below.
NOZZLE_SIZE = 0.2; // [0.2, 0.4, 0.6, 0.8]
// Wall line width (mm). Set the slicer's outer AND inner wall line widths to this value.
LINE_WIDTH = 0.22; // [0.1:0.01:1.2]
// Layer height (mm)
LAYER_HEIGHT = 0.1; // [0.04:0.01:0.4]
// First layer height (mm)
FIRST_LAYER_HEIGHT = 0.1; // [0.04:0.01:0.4]

/* [Bumper design] */
// Thickness of each lip ring, the outer bumper's floor and the inner bumper's top (mm). Rounded to whole print layers.
LIP_THICKNESS = 0.5; // [0.1:0.05:3]
// Lines across EACH bumper's wall. Assembled, the side is twice this.
WALL_LOOPS = 2; // [1:1:6]
// How far each lip reaches in over the token face (mm)
LIP_WIDTH_MM = 1.5; // [0.3:0.01:10]
// Nudge the lip so the lip rings are a whole number of lines
SNAP_TO_LINE_WIDTH = true;
// Gap between the token edge and the inner bumper's skirt, per side (mm)
CLEARANCE = 0.2; // [0:0.01:1]
// Extra headroom above the token before rounding up to whole layers (mm)
HEIGHT_CLEARANCE = 0.0; // [0:0.01:1]

/* [Press fit] */
// How much wider the inner bumper's skirt is than the outer bumper's bore, in total (half per side). 0.10 tested well with a 0.2 mm nozzle.
PRESS_FIT_INTERFERENCE = 0.10; // [-0.2:0.01:0.6]
// 45 deg chamfer on both entry edges: outer rim (inside) and skirt (outside)
LEAD_IN_CHAMFER = 0.15; // [0:0.01:0.5]
// Interference values for the fit test (mm)
FIT_TEST_INTERFERENCES = [0.00, 0.05, 0.10, 0.15, 0.20];
// Gap between parts when several are generated (mm)
SPACING = 3.0; // [1:0.5:20]

/* [Hidden] */
$fa = 1;
$fs = 0.05;
EPS = 0.01;

// ---------------------------------------------------------------------------
// Derived dimensions
// ---------------------------------------------------------------------------
is_round = TOKEN_SHAPE == "round";
wall = WALL_LOOPS * LINE_WIDTH;

// Snap (lip + clearance) to whole lines. The walls are already whole lines,
// so this makes the outer bumper's floor ring whole too. The lip must overlap
// the token, so never use fewer lines than it takes to clear CLEARANCE.
min_lip_lines = floor((CLEARANCE + 1e-6) / LINE_WIDTH) + 1;
lip = SNAP_TO_LINE_WIDTH
    ? max(round((LIP_WIDTH_MM + CLEARANCE) / LINE_WIDTH), min_lip_lines) * LINE_WIDTH - CLEARANCE
    : LIP_WIDTH_MM;

// Both bumpers print lip-down, so each lip is one FIRST_LAYER_HEIGHT layer
// plus whole LAYER_HEIGHT layers. Use the layer count closest to
// LIP_THICKNESS, and at least one layer.
lip_layers = max(1, 1 + round(round((LIP_THICKNESS - FIRST_LAYER_HEIGHT) / LAYER_HEIGHT * 1e6) / 1e6));
lip_thickness = FIRST_LAYER_HEIGHT + (lip_layers - 1) * LAYER_HEIGHT;
bottom = lip_thickness;
top = lip_thickness;
pocket_layers = ceil(round((TOKEN_HEIGHT + HEIGHT_CLEARANCE) / LAYER_HEIGHT * 1e6) / 1e6);
pocket = pocket_layers * LAYER_HEIGHT;  // also the press-fit grip height
outer_total = bottom + pocket + top;
inner_total = top + pocket;

short_side = is_round ? TOKEN_DIAMETER : min(TOKEN_LENGTH, TOKEN_WIDTH);
outer_x = (is_round ? TOKEN_DIAMETER : TOKEN_LENGTH) + 2 * (CLEARANCE + 2 * wall);
outer_y = (is_round ? TOKEN_DIAMETER : TOKEN_WIDTH) + 2 * (CLEARANCE + 2 * wall);

// ---------------------------------------------------------------------------
// Hard errors
// ---------------------------------------------------------------------------
assert(TOKEN_SHAPE == "round" || TOKEN_SHAPE == "rect", "TOKEN_SHAPE must be \"round\" or \"rect\"");
assert(WALL_LOOPS >= 1, "WALL_LOOPS must be at least 1");
assert(LINE_WIDTH > 0 && LAYER_HEIGHT > 0 && FIRST_LAYER_HEIGHT > 0 && TOKEN_HEIGHT > 0 && LIP_WIDTH_MM > 0 && LIP_THICKNESS > 0, "Sizes must be greater than 0");
assert(LAYER_HEIGHT <= NOZZLE_SIZE + 1e-9, str("Layer height (", LAYER_HEIGHT, " mm) can't be larger than the nozzle (", NOZZLE_SIZE, " mm)"));
assert(FIRST_LAYER_HEIGHT <= NOZZLE_SIZE + 1e-9, str("First layer height (", FIRST_LAYER_HEIGHT, " mm) can't be larger than the nozzle (", NOZZLE_SIZE, " mm)"));
assert(CLEARANCE >= 0 && HEIGHT_CLEARANCE >= 0 && LEAD_IN_CHAMFER >= 0, "CLEARANCE, HEIGHT_CLEARANCE and LEAD_IN_CHAMFER can't be negative");
assert(is_round || TOKEN_CORNER_RADIUS * 2 < short_side, "TOKEN_CORNER_RADIUS must be less than half the token's short side");
assert(short_side - 2 * lip > 0, str("Lip (", lip, " mm) is too wide: the window would close up on a ", short_side, " mm token"));
assert(LEAD_IN_CHAMFER < wall, "LEAD_IN_CHAMFER must be less than the wall thickness");
assert(LEAD_IN_CHAMFER < pocket, "LEAD_IN_CHAMFER must be less than the pocket height");

// ---------------------------------------------------------------------------
// Report and soft warnings (OpenSCAD console)
// ---------------------------------------------------------------------------
echo(str("Each bumper wall: ", wall, " mm = ", WALL_LOOPS, " lines"));
echo(str("Lip over token: ", lip, " mm", SNAP_TO_LINE_WIDTH && abs(lip - LIP_WIDTH_MM) > 1e-6 ? str(" (snapped from ", LIP_WIDTH_MM, ")") : ""));
echo(str("Assembled side beyond token edge: ", CLEARANCE + 2 * wall, " mm per side"));
echo(str("Each lip: ", lip_thickness, " mm = ", lip_layers, lip_layers == 1 ? " layer" : " layers",
    abs(lip_thickness - LIP_THICKNESS) > 1e-6 ? str(" (rounded from ", LIP_THICKNESS, ")") : ""));
echo(str("Outer floor ", bottom, " mm, pocket/grip ", pocket, " mm, inner lip ", top, " mm"));
echo(str("Outer bumper ", outer_total, " mm tall, inner bumper ", inner_total, " mm tall"));

if (LINE_WIDTH < 0.9 * NOZZLE_SIZE || LINE_WIDTH > 1.5 * NOZZLE_SIZE)
    echo(str("WARNING: LINE_WIDTH ", LINE_WIDTH, " mm is unusual for a ", NOZZLE_SIZE, " mm nozzle"));
if (LAYER_HEIGHT > 0.8 * NOZZLE_SIZE)
    echo(str("WARNING: LAYER_HEIGHT ", LAYER_HEIGHT, " mm is more than 80% of the nozzle; layers may not bond well"));
if (FIRST_LAYER_HEIGHT > 0.8 * NOZZLE_SIZE)
    echo(str("WARNING: FIRST_LAYER_HEIGHT ", FIRST_LAYER_HEIGHT, " mm is more than 80% of the nozzle; first-layer adhesion will suffer"));
if (WALL_LOOPS < 2)
    echo("WARNING: each bumper wall is only 1 line thick, so it will be fragile");
if (lip_layers < 2)
    echo("WARNING: a lip with only 1 layer will be fragile");
if (lip < 2 * LINE_WIDTH)
    echo(str("WARNING: lip only overlaps the token by ", lip, " mm; the token may push out"));
if (CLEARANCE < 0.1)
    echo(str("WARNING: CLEARANCE ", CLEARANCE, " mm is very tight"));
if (CLEARANCE > 0.5)
    echo(str("WARNING: CLEARANCE ", CLEARANCE, " mm is loose; the token may rattle"));
if (pocket - TOKEN_HEIGHT > LAYER_HEIGHT / 2)
    echo(str("WARNING: pocket is ", pocket - TOKEN_HEIGHT, " mm taller than the token; it may rattle"));

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

// The token's 2D outline, grown by `o` mm (negative shrinks it).
module footprint(o) {
    if (is_round) {
        circle(d = TOKEN_DIAMETER + 2 * o);
    } else {
        L = TOKEN_LENGTH + 2 * o;
        W = TOKEN_WIDTH + 2 * o;
        // Offsetting a rounded rectangle changes its corner radius by the
        // same amount. Once that reaches zero, the corner is just sharp.
        r = TOKEN_CORNER_RADIUS + o;
        if (TOKEN_CORNER_RADIUS <= 0 || r <= 0)
            square([L, W], center = true);
        else
            offset(r = r) square([L - 2 * r, W - 2 * r], center = true);
    }
}

// footprint(o) extruded from z0 to z1.
module prism(o, z0, z1) {
    translate([0, 0, z0]) linear_extrude(z1 - z0) footprint(o);
}

// A thin slice of footprint(o) at height z. Token outlines are convex, so
// hull() of two slices at different offsets is an exact 45 deg chamfer.
module slab(o, z) {
    translate([0, 0, z]) linear_extrude(EPS) footprint(o);
}

// Outer bumper, floor on the bed.
module outer_bumper() {
    bore = CLEARANCE + wall;
    difference() {
        prism(CLEARANCE + 2 * wall, 0, outer_total);
        prism(bore, bottom, outer_total + EPS);      // bore, out through the rim
        prism(-lip, -EPS, outer_total + EPS);        // window
        if (LEAD_IN_CHAMFER > 0)                     // rim's inside edge
            hull() {
                slab(bore, outer_total - LEAD_IN_CHAMFER);
                slab(bore + LEAD_IN_CHAMFER + EPS, outer_total);
            }
    }
}

// Inner bumper, upside down: lip (show face) on the bed, skirt pointing up.
module inner_bumper(interference) {
    o = CLEARANCE + wall + interference / 2;
    c = LEAD_IN_CHAMFER;
    difference() {
        union() {
            prism(o, 0, inner_total - c);
            if (c > 0)                               // skirt's outside edge
                hull() {
                    slab(o, inner_total - c);
                    slab(o - c, inner_total - EPS);
                }
        }
        prism(CLEARANCE, top, inner_total + EPS);    // token bore
        prism(-lip, -EPS, inner_total + EPS);        // window
    }
}

pitch_x = outer_x + SPACING;
pitch_y = outer_y + SPACING;

if (PART == "both") {
    outer_bumper();
    translate([pitch_x, 0, 0]) inner_bumper(PRESS_FIT_INTERFERENCE);
} else if (PART == "outer") {
    outer_bumper();
} else if (PART == "inner") {
    inner_bumper(PRESS_FIT_INTERFERENCE);
} else if (PART == "fit_test" || PART == "fit_test_outer" || PART == "fit_test_inner") {
    if (PART != "fit_test_inner")
        for (k = [0 : len(FIT_TEST_INTERFERENCES) - 1])
            translate([k * pitch_x, 0, 0]) outer_bumper();
    if (PART != "fit_test_outer")
        for (k = [0 : len(FIT_TEST_INTERFERENCES) - 1])
            translate([k * pitch_x, PART == "fit_test" ? -pitch_y : 0, 0])
                inner_bumper(FIT_TEST_INTERFERENCES[k]);
} else {
    assert(false, str("Unknown PART \"", PART, "\""));
}
