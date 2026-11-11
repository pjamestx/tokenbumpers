"""
Token Bumper generator.

Makes an STL for a printed "bumper" that wraps around the edge of a cardboard
token. The token sits in an internal pocket. A lip ring on the top and on the
bottom overlaps the edge of the token, and a window through the middle leaves
both faces visible.

Workflow:
  1. Edit the consts below and run:  uv run bumper.py
  2. Slice the STL and add a pause at the layer this script prints.
  3. When the printer pauses, drop the token into the pocket and resume.

Cross-section (not to scale):

        |<------- ring ------->|        window        |<------- ring ------->|
        |<-wall->|<-clr->|<lip>|                      |
   +-------------------------------+              +-------------------------------+  <- top layers
   |        |    ..........................................................       |
   |  wall  |    :                     token pocket                       :       |
   |        |    ..........................................................       |
   +-------------------------------+              +-------------------------------+  <- bottom layers

The slicer fills each ring with lines working in from BOTH of its edges
(outer edge and window/pocket edge). Rings that are a whole number of
line widths wide slice cleanly, with no gap fill.
"""

import math
from dataclasses import dataclass
from pathlib import Path

from build123d import (
    Circle,
    Part,
    Pos,
    Rectangle,
    RectangleRounded,
    Sketch,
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
NOZZLE_SIZE = 0.4  # only used to sanity-check LINE_WIDTH
LINE_WIDTH = 0.42  # set every wall line width in the slicer to this value
LAYER_HEIGHT = 0.2
FIRST_LAYER_HEIGHT = 0.2

# ---------------------------------------------------------------------------
# Bumper design
# ---------------------------------------------------------------------------
BOTTOM_LAYERS = 3  # solid layers under the token (includes the first layer)
TOP_LAYERS = 3  # solid layers over the token
WALL_LOOPS = 3  # lines across the side wall (wall = WALL_LOOPS x LINE_WIDTH)

LIP_WIDTH_MM = 1.5  # how far the top/bottom rings reach in over the token face
SNAP_TO_LINE_WIDTH = True  # nudge the lip so the top/bottom rings are whole lines

CLEARANCE = 0.2  # gap between the token edge and the inner wall (per side)
HEIGHT_CLEARANCE = 0.0  # extra headroom above the token before rounding up

# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------
OUTPUT_DIR = Path(__file__).parent / "output"
STL_TOLERANCE = 0.01  # mm, max deviation of mesh from true curve
STL_ANGULAR_TOLERANCE = 0.1  # radians


@dataclass
class Design:
    """All derived dimensions, computed once from the consts."""

    wall: float  # side wall thickness (pocket edge -> outer edge)
    lip: float  # overlap onto the token face (after snapping)
    ring: float  # top/bottom ring width (window edge -> outer edge)
    bottom: float
    pocket_layers: int
    pocket: float
    top: float
    total: float
    pause_layer_number: int
    pause_layer_z: float
    pocket_top_z: float

    @property
    def ring_lines(self) -> float:
        return self.ring / LINE_WIDTH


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
    if CLEARANCE < 0 or HEIGHT_CLEARANCE < 0:
        raise ValueError("CLEARANCE and HEIGHT_CLEARANCE can't be negative")
    if TOKEN_SHAPE == "rect" and TOKEN_CORNER_RADIUS * 2 >= token_short_side():
        raise ValueError("TOKEN_CORNER_RADIUS must be less than half the token's short side")


def snap_lip(wall: float) -> float:
    """Pick the lip width that makes (lip + clearance + wall) a whole number of lines."""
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
    # Round the pocket up to a whole number of layers so its top lands exactly
    # on a layer boundary. That's where the print has to pause.
    pocket_layers = math.ceil(round((TOKEN_HEIGHT + HEIGHT_CLEARANCE) / LAYER_HEIGHT, 6))
    pocket = pocket_layers * LAYER_HEIGHT
    top = TOP_LAYERS * LAYER_HEIGHT

    return Design(
        wall=wall,
        lip=lip,
        ring=lip + CLEARANCE + wall,
        bottom=bottom,
        pocket_layers=pocket_layers,
        pocket=pocket,
        top=top,
        total=bottom + pocket + top,
        pause_layer_number=BOTTOM_LAYERS + pocket_layers + 1,
        pause_layer_z=bottom + pocket + LAYER_HEIGHT,
        pocket_top_z=bottom + pocket,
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

    if not is_whole(d.ring_lines):
        warnings.append(
            f"Top/bottom ring is {d.ring_lines:.2f} lines wide, so the slicer will add "
            "gap fill or thin lines. Set SNAP_TO_LINE_WIDTH = True or adjust LIP_WIDTH_MM."
        )

    if WALL_LOOPS < 2:
        warnings.append("Side wall is only 1 line thick, so it will be fragile.")
    if BOTTOM_LAYERS < 2:
        warnings.append("Only 1 bottom layer, so the bottom ring will be fragile.")
    if TOP_LAYERS < 2:
        warnings.append("Only 1 top layer, so the top ring will be weak over the token.")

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
            "layers), so the token may rattle vertically. A layer height that divides "
            "TOKEN_HEIGHT evenly gives a snugger fit."
        )

    return warnings


def build(d: Design) -> Part:
    outer = extrude(footprint(CLEARANCE + d.wall), amount=d.total)
    cavity = Pos(0, 0, d.bottom) * extrude(footprint(CLEARANCE), amount=d.pocket)
    window = extrude(footprint(-d.lip), amount=d.total)
    return outer - cavity - window


def output_name() -> str:
    if TOKEN_SHAPE == "round":
        size = f"d{TOKEN_DIAMETER:g}"
    else:
        size = f"{TOKEN_LENGTH:g}x{TOKEN_WIDTH:g}"
        if TOKEN_CORNER_RADIUS > 0:
            size += f"r{TOKEN_CORNER_RADIUS:g}"
    return f"bumper_{TOKEN_SHAPE}_{size}_h{TOKEN_HEIGHT:g}.stl"


def report(d: Design, path: Path, warnings: list[str]) -> None:
    lip_note = ""
    if SNAP_TO_LINE_WIDTH and abs(d.lip - LIP_WIDTH_MM) > 1e-6:
        lip_note = f"  (snapped from {LIP_WIDTH_MM} mm)"

    print(f"Wrote {path}")
    print()
    print("  Widths (lines at %.2f mm)" % LINE_WIDTH)
    print(f"    side wall        : {d.wall:.2f} mm = {WALL_LOOPS} lines")
    print(f"    top/bottom ring  : {d.ring:.2f} mm = {d.ring_lines:.2f} lines")
    print(f"    lip over token   : {d.lip:.2f} mm{lip_note}")
    print(f"    clearance        : {CLEARANCE:.2f} mm per side")
    print()
    print("  Heights")
    print(f"    bottom           : {d.bottom:.2f} mm = {BOTTOM_LAYERS} layers")
    print(f"    pocket           : {d.pocket:.2f} mm = {d.pocket_layers} layers "
          f"(token {TOKEN_HEIGHT} mm, +{d.pocket - TOKEN_HEIGHT:.2f} headroom)")
    print(f"    top              : {d.top:.2f} mm = {TOP_LAYERS} layers")
    print(f"    total            : {d.total:.2f} mm")
    print()
    print(">> Pause BEFORE the layer at "
          f"Z = {d.pause_layer_z:.2f} mm (layer #{d.pause_layer_number}).")
    print(f"   The pocket is open up to Z = {d.pocket_top_z:.2f} mm at that point.")

    if warnings:
        print()
        for w in warnings:
            print(f"  ! {w}")


def main() -> None:
    d = compute_design()
    warnings = check(d)
    part = build(d)

    OUTPUT_DIR.mkdir(exist_ok=True)
    path = OUTPUT_DIR / output_name()
    export_stl(part, str(path), tolerance=STL_TOLERANCE, angular_tolerance=STL_ANGULAR_TOLERANCE)

    report(d, path, warnings)


if __name__ == "__main__":
    main()
