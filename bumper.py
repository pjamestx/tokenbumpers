"""
Token Bumper generator: two-piece press fit.

Makes STLs for a printed "bumper" that wraps around the edge of a cardboard
token. Two parts:

  * CUP: a bottom lip ring, a side wall, and a bore the token drops into.
  * RING: a flat top ring that presses into the cup's bore above the token,
          sitting flush with the cup's rim. Its outer edge is the press fit.

Windows in the cup's bottom and through the ring leave both token faces visible.

Usage:
  uv run bumper.py              # cup + ring for the token below
  uv run bumper.py --fit-test   # 5 cups + 5 rings at increasing interference

Cross-section, assembled (not to scale):

         wall  clr    lip                window
        |<-->|<>|<------->|
        +----+  +---------+                          <- RING (TOP_LAYERS thick)
        |    |==|=========|  <- press fit on the ring's outer edge
        |    |  .......................................
        |    |  :              token                  :
        |    |  .......................................
        +----+------------+                          <- cup bottom (BOTTOM_LAYERS)

The ring is exported upside down (show face on the bed) so its entry edge is at
the top of the print: no elephant's foot there, and it gets a lead-in chamfer.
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
TOKEN_DIAMETER = 25.0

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
BOTTOM_LAYERS = 3  # cup: solid layers under the token (includes the first layer)
TOP_LAYERS = 3  # ring thickness in layers; this is also the press-fit grip height
WALL_LOOPS = 3  # cup: lines across the side wall (wall = WALL_LOOPS x LINE_WIDTH)

LIP_WIDTH_MM = 1.5  # how far the cup's bottom lip and the ring reach over the token face
SNAP_TO_LINE_WIDTH = True  # nudge the lip so the lip rings are whole lines

CLEARANCE = 0.2  # gap between the token edge and the cup's bore (per side)
HEIGHT_CLEARANCE = 0.0  # extra headroom above the token before rounding up

# ---------------------------------------------------------------------------
# Press fit
# ---------------------------------------------------------------------------
# Diametral interference: how much wider the ring is than the cup's bore
# (half of this per side). Pick this from the fit test.
PRESS_FIT_INTERFERENCE = 0.10
LEAD_IN_CHAMFER = 0.1  # 45 deg chamfer on the ring's entry edge (mm)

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

    wall: float  # cup side wall thickness
    lip: float  # overlap onto the token face (after snapping)
    bottom: float  # cup floor thickness
    pocket: float  # space for the token
    pocket_layers: int
    ring: float  # ring thickness (= press-fit grip height)
    total: float  # cup height

    @property
    def lip_ring_width(self) -> float:
        """Cup bottom ring: window edge -> outer edge."""
        return self.lip + CLEARANCE + self.wall

    def ring_width(self, interference: float) -> float:
        """Top ring: window edge -> its outer (press-fit) edge."""
        return self.lip + CLEARANCE + interference / 2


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
    if LEAD_IN_CHAMFER >= FIRST_LAYER_HEIGHT + (TOP_LAYERS - 1) * LAYER_HEIGHT:
        raise ValueError("LEAD_IN_CHAMFER must be less than the ring thickness")


def snap_lip(wall: float) -> float:
    """Pick the lip width that makes the cup's bottom ring a whole number of lines."""
    if not SNAP_TO_LINE_WIDTH:
        return LIP_WIDTH_MM
    lines = round((LIP_WIDTH_MM + CLEARANCE + wall) / LINE_WIDTH)
    # The lip has to overlap the token by something, so add lines until it does.
    while lines * LINE_WIDTH - CLEARANCE - wall <= 1e-6:
        lines += 1
    return round(lines * LINE_WIDTH - CLEARANCE - wall, 6)


def compute_design() -> Design:
    validate()

    wall = WALL_LOOPS * LINE_WIDTH
    lip = snap_lip(wall)
    if token_short_side() - 2 * lip <= 0:
        raise ValueError(
            f"Lip ({lip:.2f} mm) is too wide: the window would close up "
            f"on a {token_short_side()} mm token"
        )

    bottom = FIRST_LAYER_HEIGHT + (BOTTOM_LAYERS - 1) * LAYER_HEIGHT
    # Whole layers keep the cup's rim at a predictable height so the ring sits flush.
    pocket_layers = math.ceil(round((TOKEN_HEIGHT + HEIGHT_CLEARANCE) / LAYER_HEIGHT, 6))
    pocket = pocket_layers * LAYER_HEIGHT
    # The ring prints upside down, so its first layer is FIRST_LAYER_HEIGHT.
    # Sizing it in real print layers keeps the slicer from rounding it (and
    # its chamfer) away. If FIRST_LAYER_HEIGHT differs from LAYER_HEIGHT, the
    # cup's rim can land up to half a layer off, which is acceptable.
    ring = FIRST_LAYER_HEIGHT + (TOP_LAYERS - 1) * LAYER_HEIGHT

    return Design(
        wall=wall,
        lip=lip,
        bottom=bottom,
        pocket=pocket,
        pocket_layers=pocket_layers,
        ring=ring,
        total=bottom + pocket + ring,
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

    if not is_whole(d.lip_ring_width / LINE_WIDTH):
        warnings.append(
            f"Cup bottom ring is {d.lip_ring_width / LINE_WIDTH:.2f} lines wide, so the "
            "slicer will add gap fill or thin lines. Set SNAP_TO_LINE_WIDTH = True or "
            "adjust LIP_WIDTH_MM."
        )

    if WALL_LOOPS < 2:
        warnings.append("Cup side wall is only 1 line thick, so it will be fragile.")
    if BOTTOM_LAYERS < 2:
        warnings.append("Only 1 bottom layer, so the cup's bottom ring will be fragile.")
    if d.ring < 0.5:
        warnings.append(
            f"Ring is {d.ring:.2f} mm thick, and that's all the press fit has to grip on. "
            "If the fit test feels weak, add TOP_LAYERS."
        )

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
            "layers), so the token may rattle under the ring."
        )

    return warnings


def build_cup(d: Design) -> Part:
    outer = extrude(footprint(CLEARANCE + d.wall), amount=d.total)
    # The bore runs from the top of the floor all the way out through the rim.
    bore = Pos(0, 0, d.bottom) * extrude(footprint(CLEARANCE), amount=d.pocket + d.ring)
    window = extrude(footprint(-d.lip), amount=d.total)
    return outer - bore - window


def build_ring(d: Design, interference: float) -> Part:
    """The top ring, upside down: show face at Z=0, entry edge (chamfered) on top."""
    outer = extrude(footprint(CLEARANCE + interference / 2), amount=d.ring)
    window = extrude(footprint(-d.lip), amount=d.ring)
    ring = outer - window
    if LEAD_IN_CHAMFER > 0:
        top_outer_edges = ring.faces().sort_by()[-1].outer_wire().edges()
        ring = chamfer(top_outer_edges, LEAD_IN_CHAMFER)
    return ring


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
        CLEARANCE + WALL_LOOPS * LINE_WIDTH
    ) + FIT_TEST_SPACING
    return Compound([Pos(i * pitch, 0, 0) * p for i, p in enumerate(parts)])


def export(shape, name: str) -> Path:
    OUTPUT_DIR.mkdir(exist_ok=True)
    path = OUTPUT_DIR / name
    export_stl(shape, str(path), tolerance=STL_TOLERANCE, angular_tolerance=STL_ANGULAR_TOLERANCE)
    return path


def report(d: Design, paths: list[Path], interferences: tuple[float, ...], warnings: list[str]) -> None:
    lip_note = ""
    if SNAP_TO_LINE_WIDTH and abs(d.lip - LIP_WIDTH_MM) > 1e-6:
        lip_note = f"  (snapped from {LIP_WIDTH_MM} mm)"

    for p in paths:
        print(f"Wrote {p}")
    print()
    print("  Widths (lines at %.2f mm)" % LINE_WIDTH)
    print(f"    cup side wall    : {d.wall:.2f} mm = {WALL_LOOPS} lines")
    print(f"    cup bottom ring  : {d.lip_ring_width:.2f} mm = "
          f"{d.lip_ring_width / LINE_WIDTH:.2f} lines")
    for i in interferences:
        w = d.ring_width(i)
        print(f"    top ring @ {i:.2f}  : {w:.2f} mm = {w / LINE_WIDTH:.2f} lines")
    print(f"    lip over token   : {d.lip:.2f} mm{lip_note}")
    print(f"    clearance        : {CLEARANCE:.2f} mm per side")
    print()
    print("  Heights")
    print(f"    cup bottom       : {d.bottom:.2f} mm = {BOTTOM_LAYERS} layers")
    print(f"    pocket           : {d.pocket:.2f} mm = {d.pocket_layers} layers "
          f"(token {TOKEN_HEIGHT} mm, +{d.pocket - TOKEN_HEIGHT:.2f} headroom)")
    print(f"    ring / grip      : {d.ring:.2f} mm = {TOP_LAYERS} layers "
          f"(+{LEAD_IN_CHAMFER:.2f} mm lead-in chamfer)")
    print(f"    cup total        : {d.total:.2f} mm")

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
        cups = row([build_cup(d) for _ in interferences])
        rings = row([build_ring(d, i) for i in interferences])
        paths = [
            export(cups, f"{name}_fittest_cups.stl"),
            export(rings, f"{name}_fittest_rings.stl"),
        ]
    else:
        interferences = (PRESS_FIT_INTERFERENCE,)
        paths = [
            export(build_cup(d), f"{name}_cup.stl"),
            export(build_ring(d, PRESS_FIT_INTERFERENCE), f"{name}_ring_i{PRESS_FIT_INTERFERENCE:g}.stl"),
        ]

    report(d, paths, interferences, warnings)
    if fit_test:
        print()
        print("  Fit test: rings left to right are interference "
              + ", ".join(f"{i:.2f}" for i in interferences) + " mm.")


if __name__ == "__main__":
    main()
