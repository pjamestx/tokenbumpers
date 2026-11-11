"""
Token Bumper generator: two nested cups with a press fit.

Makes STLs for a printed "bumper" that wraps around the edge of a cardboard
token. Two parts:

  * OUTER CUP: a bottom lip ring and an outer wall.
  * INNER CUP: a top lip ring and a skirt wall that presses down inside the
               outer cup's wall. The skirt bottoms out on the outer cup's floor
               (a hard stop), leaving the inner cup flush with the outer rim.

The press fit is wall against wall, so it grips over the token's full height.
Windows through both lips leave both token faces visible.

Usage:
  uv run bumper.py              # outer + inner cup for the token below
  uv run bumper.py --fit-test   # 5 outer + 5 inner cups at increasing interference

Cross-section, assembled (not to scale):

       outer inner clr     lip              window
       |<-->|<-->|<>|<--------->|
       +----+---------------------+                    <- inner cup lip (TOP_LAYERS)
       |    |    |  ........................................
       |    |    |  :              token                   :
       |    |    |  ........................................
       |    +----+                                         <- skirt stops on the floor
       +--------------------------+                    <- outer cup floor (BOTTOM_LAYERS)
            ^ press fit: inner skirt's outer face vs. outer cup's bore

Both cups print lip-down (show face on the bed), so both entry edges are at
the top of their prints, where they get a lead-in chamfer.
"""

import math
import sys
from dataclasses import dataclass
from pathlib import Path

from build123d import (
    Circle,
    Compound,
    Part,
    Pos,
    Rectangle,
    RectangleRounded,
    Sketch,
    chamfer,
    export_stl,
    extrude,
)

# ---------------------------------------------------------------------------
# Token: what you're bumpering (all dimensions in mm)
# ---------------------------------------------------------------------------
TOKEN_SHAPE = "round"  # "round" or "rect"

TOKEN_HEIGHT = 2.0  # cardboard thickness; measure several and use the thickest

# Used when TOKEN_SHAPE == "round"
TOKEN_DIAMETER = 16.0

# Used when TOKEN_SHAPE == "rect"
TOKEN_LENGTH = 30.0  # along X
TOKEN_WIDTH = 20.0  # along Y
TOKEN_CORNER_RADIUS = 2.0  # 0 = sharp corners

# ---------------------------------------------------------------------------
# Printer / slicer settings. These MUST match your slicer profile.
# ---------------------------------------------------------------------------
NOZZLE_SIZE = 0.2  # only used to sanity-check LINE_WIDTH
LINE_WIDTH = 0.22  # set every wall line width in the slicer to this value
LAYER_HEIGHT = 0.1
FIRST_LAYER_HEIGHT = 0.25

# ---------------------------------------------------------------------------
# Bumper design
# ---------------------------------------------------------------------------
BOTTOM_LAYERS = 3  # outer cup: floor layers under the token (includes the first layer)
TOP_LAYERS = 3  # inner cup: lip layers over the token (includes its first layer)
WALL_LOOPS = 2  # lines across EACH cup's wall; total side = 2 x WALL_LOOPS lines

LIP_WIDTH_MM = 1.5  # how far each lip reaches in over the token face
SNAP_TO_LINE_WIDTH = True  # nudge the lip so the lip rings are whole lines

CLEARANCE = 0.2  # gap between the token edge and the inner cup's skirt (per side)
HEIGHT_CLEARANCE = 0.0  # extra headroom above the token before rounding up

# ---------------------------------------------------------------------------
# Press fit
# ---------------------------------------------------------------------------
# Diametral interference: how much wider the inner cup's skirt is than the
# outer cup's bore (half of this per side). Pick this from the fit test.
PRESS_FIT_INTERFERENCE = 0.10
# 45 deg chamfer on both entry edges: the outer cup's rim (inside edge) and the
# inner cup's skirt (outside edge). The rim chamfer also gives the inner cup's
# first-layer flare (elephant's foot) somewhere to go when it seats.
LEAD_IN_CHAMFER = 0.15

FIT_TEST_INTERFERENCES = (0.00, 0.05, 0.10, 0.15, 0.20)
FIT_TEST_SPACING = 3.0  # gap between parts in the fit-test STLs

# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------
OUTPUT_DIR = Path(__file__).parent / "output"
STL_TOLERANCE = 0.01  # mm, max deviation of mesh from true curve
STL_ANGULAR_TOLERANCE = 0.1  # radians


@dataclass
class Design:
    """All derived dimensions, computed once from the consts."""

    wall: float  # each cup's wall thickness
    lip: float  # overlap onto the token face (after snapping)
    bottom: float  # outer cup floor thickness
    pocket: float  # space for the token (= skirt height = press-fit grip height)
    pocket_layers: int
    top: float  # inner cup lip thickness
    outer_total: float  # outer cup height
    inner_total: float  # inner cup height

    @property
    def floor_ring_width(self) -> float:
        """Outer cup floor: window edge -> outer edge."""
        return self.lip + CLEARANCE + 2 * self.wall

    def top_ring_width(self, interference: float) -> float:
        """Inner cup lip: window edge -> its outer (press-fit) edge."""
        return self.lip + CLEARANCE + self.wall + interference / 2

    def skirt_width(self, interference: float) -> float:
        return self.wall + interference / 2


def footprint(offset: float) -> Sketch:
    """The token's 2D outline, grown by `offset` mm (negative shrinks it)."""
    if TOKEN_SHAPE == "round":
        return Circle(TOKEN_DIAMETER / 2 + offset)

    length = TOKEN_LENGTH + 2 * offset
    width = TOKEN_WIDTH + 2 * offset
    if TOKEN_CORNER_RADIUS <= 0:
        return Rectangle(length, width)

    # Offsetting a rounded rectangle changes the corner radius by the same amount.
    # If shrinking takes the radius to zero or below, the corner is just sharp.
    radius = TOKEN_CORNER_RADIUS + offset
    if radius <= 0:
        return Rectangle(length, width)
    return RectangleRounded(length, width, radius)


def token_short_side() -> float:
    return TOKEN_DIAMETER if TOKEN_SHAPE == "round" else min(TOKEN_LENGTH, TOKEN_WIDTH)


def validate() -> None:
    """Hard errors: settings that can't produce a usable model."""
    if TOKEN_SHAPE not in ("round", "rect"):
        raise ValueError(f'TOKEN_SHAPE must be "round" or "rect", got {TOKEN_SHAPE!r}')
    for name in ("BOTTOM_LAYERS", "TOP_LAYERS", "WALL_LOOPS"):
        if globals()[name] < 1:
            raise ValueError(f"{name} must be at least 1")
    for name in ("LINE_WIDTH", "LAYER_HEIGHT", "FIRST_LAYER_HEIGHT", "TOKEN_HEIGHT", "LIP_WIDTH_MM"):
        if globals()[name] <= 0:
            raise ValueError(f"{name} must be greater than 0")
    if CLEARANCE < 0 or HEIGHT_CLEARANCE < 0 or LEAD_IN_CHAMFER < 0:
        raise ValueError("CLEARANCE, HEIGHT_CLEARANCE and LEAD_IN_CHAMFER can't be negative")
    if TOKEN_SHAPE == "rect" and TOKEN_CORNER_RADIUS * 2 >= token_short_side():
        raise ValueError("TOKEN_CORNER_RADIUS must be less than half the token's short side")
    if LEAD_IN_CHAMFER >= WALL_LOOPS * LINE_WIDTH:
        raise ValueError("LEAD_IN_CHAMFER must be less than the wall thickness")


def snap_lip() -> float:
    """Pick the lip width that makes (lip + clearance) a whole number of lines.

    The walls are already whole lines, so this makes the outer cup's floor ring
    whole too. The inner cup's lip ring is that plus half the interference.
    """
    if not SNAP_TO_LINE_WIDTH:
        return LIP_WIDTH_MM
    lines = round((LIP_WIDTH_MM + CLEARANCE) / LINE_WIDTH)
    # The lip has to overlap the token by something, so add lines until it does.
    while lines * LINE_WIDTH - CLEARANCE <= 1e-6:
        lines += 1
    return round(lines * LINE_WIDTH - CLEARANCE, 6)


def compute_design() -> Design:
    validate()

    wall = WALL_LOOPS * LINE_WIDTH
    lip = snap_lip()
    if token_short_side() - 2 * lip <= 0:
        raise ValueError(
            f"Lip ({lip:.2f} mm) is too wide: the window would close up "
            f"on a {token_short_side()} mm token"
        )

    # Both cups print lip-down, so each lip's first layer is FIRST_LAYER_HEIGHT.
    bottom = FIRST_LAYER_HEIGHT + (BOTTOM_LAYERS - 1) * LAYER_HEIGHT
    top = FIRST_LAYER_HEIGHT + (TOP_LAYERS - 1) * LAYER_HEIGHT
    pocket_layers = math.ceil(round((TOKEN_HEIGHT + HEIGHT_CLEARANCE) / LAYER_HEIGHT, 6))
    pocket = pocket_layers * LAYER_HEIGHT

    if LEAD_IN_CHAMFER >= pocket:
        raise ValueError("LEAD_IN_CHAMFER must be less than the pocket height")

    return Design(
        wall=wall,
        lip=lip,
        bottom=bottom,
        pocket=pocket,
        pocket_layers=pocket_layers,
        top=top,
        outer_total=bottom + pocket + top,
        inner_total=top + pocket,
    )


def is_whole(x: float, tol: float = 0.01) -> bool:
    return abs(x - round(x)) < tol


def check(d: Design) -> list[str]:
    """Soft warnings: the model will generate, but the print may be poor."""
    warnings = []

    if not (0.9 * NOZZLE_SIZE <= LINE_WIDTH <= 1.5 * NOZZLE_SIZE):
        warnings.append(
            f"LINE_WIDTH {LINE_WIDTH} mm is unusual for a {NOZZLE_SIZE} mm nozzle "
            f"(typical: {NOZZLE_SIZE:g}-{1.25 * NOZZLE_SIZE:g} mm)."
        )
    if FIRST_LAYER_HEIGHT > 0.8 * NOZZLE_SIZE:
        warnings.append(
            f"FIRST_LAYER_HEIGHT {FIRST_LAYER_HEIGHT} mm is more than 80% of the "
            f"{NOZZLE_SIZE} mm nozzle; first-layer squish and adhesion will suffer."
        )

    if not is_whole(d.floor_ring_width / LINE_WIDTH):
        warnings.append(
            f"Outer cup floor ring is {d.floor_ring_width / LINE_WIDTH:.2f} lines wide, so "
            "the slicer will add gap fill or thin lines. Set SNAP_TO_LINE_WIDTH = True or "
            "adjust LIP_WIDTH_MM."
        )

    if WALL_LOOPS < 2:
        warnings.append("Each cup wall is only 1 line thick, so it will be fragile.")
    if BOTTOM_LAYERS < 2 or TOP_LAYERS < 2:
        warnings.append("A lip with only 1 layer will be fragile.")

    if d.lip < 2 * LINE_WIDTH:
        warnings.append(
            f"Lip only overlaps the token by {d.lip:.2f} mm (< 2 lines). "
            "The token may push out of the window."
        )

    if CLEARANCE < 0.1:
        warnings.append(f"CLEARANCE {CLEARANCE} mm is very tight. Cardboard edges vary.")
    elif CLEARANCE > 0.5:
        warnings.append(f"CLEARANCE {CLEARANCE} mm is loose. The token may rattle.")

    headroom = d.pocket - TOKEN_HEIGHT
    if headroom > LAYER_HEIGHT / 2:
        warnings.append(
            f"Pocket is {headroom:.2f} mm taller than the token (rounded up to whole "
            "layers), so the token may rattle between the lips."
        )

    return warnings


def build_outer(d: Design) -> Part:
    """Outer cup, floor on the bed."""
    outer = extrude(footprint(CLEARANCE + 2 * d.wall), amount=d.outer_total)
    # The bore runs from the top of the floor out through the rim.
    bore = Pos(0, 0, d.bottom) * extrude(footprint(CLEARANCE + d.wall), amount=d.pocket + d.top)
    window = extrude(footprint(-d.lip), amount=d.outer_total)
    cup = outer - bore - window
    if LEAD_IN_CHAMFER > 0:
        # Rim's inside edge: the top face's inner wire (the bore opening).
        rim = cup.faces().sort_by()[-1]
        cup = chamfer(rim.inner_wires()[0].edges(), LEAD_IN_CHAMFER)
    return cup


def build_inner(d: Design, interference: float) -> Part:
    """Inner cup, upside down: lip (show face) on the bed, skirt pointing up."""
    outer = extrude(footprint(CLEARANCE + d.wall + interference / 2), amount=d.inner_total)
    bore = Pos(0, 0, d.top) * extrude(footprint(CLEARANCE), amount=d.pocket)
    window = extrude(footprint(-d.lip), amount=d.inner_total)
    cup = outer - bore - window
    if LEAD_IN_CHAMFER > 0:
        # Skirt's outside edge at the top of the print.
        skirt_end = cup.faces().sort_by()[-1]
        cup = chamfer(skirt_end.outer_wire().edges(), LEAD_IN_CHAMFER)
    return cup


def base_name() -> str:
    if TOKEN_SHAPE == "round":
        size = f"d{TOKEN_DIAMETER:g}"
    else:
        size = f"{TOKEN_LENGTH:g}x{TOKEN_WIDTH:g}"
        if TOKEN_CORNER_RADIUS > 0:
            size += f"r{TOKEN_CORNER_RADIUS:g}"
    return f"bumper_{TOKEN_SHAPE}_{size}_h{TOKEN_HEIGHT:g}"


def row(parts: list[Part]) -> Compound:
    """Lay parts out left to right along X."""
    pitch = (TOKEN_DIAMETER if TOKEN_SHAPE == "round" else TOKEN_LENGTH) + 2 * (
        CLEARANCE + 2 * WALL_LOOPS * LINE_WIDTH
    ) + FIT_TEST_SPACING
    return Compound([Pos(i * pitch, 0, 0) * p for i, p in enumerate(parts)])


def export(shape, name: str) -> Path:
    OUTPUT_DIR.mkdir(exist_ok=True)
    path = OUTPUT_DIR / name
    export_stl(shape, str(path), tolerance=STL_TOLERANCE, angular_tolerance=STL_ANGULAR_TOLERANCE)
    return path


def report(d: Design, paths: list[Path], interferences: tuple[float, ...], warnings: list[str]) -> None:
    lw = LINE_WIDTH
    lip_note = ""
    if SNAP_TO_LINE_WIDTH and abs(d.lip - LIP_WIDTH_MM) > 1e-6:
        lip_note = f"  (snapped from {LIP_WIDTH_MM} mm)"

    for p in paths:
        print(f"Wrote {p}")
    print()
    print(f"  Widths (lines at {lw:.2f} mm)")
    print(f"    each cup wall      : {d.wall:.2f} mm = {WALL_LOOPS} lines")
    print(f"    outer floor ring   : {d.floor_ring_width:.2f} mm = {d.floor_ring_width / lw:.2f} lines")
    for i in interferences:
        print(f"    inner @ {i:.2f}       : skirt {d.skirt_width(i):.2f} mm = "
              f"{d.skirt_width(i) / lw:.2f} lines, lip ring {d.top_ring_width(i):.2f} mm = "
              f"{d.top_ring_width(i) / lw:.2f} lines")
    print(f"    lip over token     : {d.lip:.2f} mm{lip_note}")
    print(f"    clearance          : {CLEARANCE:.2f} mm per side")
    print(f"    bumper beyond token: {CLEARANCE + 2 * d.wall:.2f} mm per side")
    print()
    print("  Heights")
    print(f"    outer floor        : {d.bottom:.2f} mm = {BOTTOM_LAYERS} layers")
    print(f"    pocket / grip      : {d.pocket:.2f} mm = {d.pocket_layers} layers "
          f"(token {TOKEN_HEIGHT} mm, +{d.pocket - TOKEN_HEIGHT:.2f} headroom)")
    print(f"    inner lip          : {d.top:.2f} mm = {TOP_LAYERS} layers")
    print(f"    outer cup total    : {d.outer_total:.2f} mm")
    print(f"    inner cup total    : {d.inner_total:.2f} mm")
    print(f"    lead-in chamfers   : {LEAD_IN_CHAMFER:.2f} mm")

    if warnings:
        print()
        for w in warnings:
            print(f"  ! {w}")


def main() -> None:
    fit_test = "--fit-test" in sys.argv[1:]

    d = compute_design()
    warnings = check(d)
    name = base_name()

    if fit_test:
        interferences = FIT_TEST_INTERFERENCES
        paths = [
            export(row([build_outer(d) for _ in interferences]), f"{name}_fittest_outer.stl"),
            export(row([build_inner(d, i) for i in interferences]), f"{name}_fittest_inner.stl"),
        ]
    else:
        interferences = (PRESS_FIT_INTERFERENCE,)
        paths = [
            export(build_outer(d), f"{name}_outer.stl"),
            export(build_inner(d, PRESS_FIT_INTERFERENCE), f"{name}_inner_i{PRESS_FIT_INTERFERENCE:g}.stl"),
        ]

    report(d, paths, interferences, warnings)
    if fit_test:
        print()
        print("  Fit test: inner cups left to right are interference "
              + ", ".join(f"{i:.2f}" for i in interferences) + " mm.")


if __name__ == "__main__":
    main()
