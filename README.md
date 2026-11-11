# Token Bumper

Generates STLs for a two-piece, 3D-printed "bumper" that wraps the edge of a
cardboard game token, either round or rectangular:

- **Cup:** a bottom lip ring, a side wall, and a bore the token drops into.
- **Ring:** a flat top ring that presses into the cup's bore above the token,
  flush with the rim. Its outer edge is the press fit.

Windows through the cup's bottom and the ring leave both token faces visible.
No mid-print pause is needed: print both parts, drop the token in, and press
the ring home.

## Setup (uv + virtual environment)

This project uses [uv](https://docs.astral.sh/uv/) to manage Python and the
virtual environment.

1. Install uv (if you don't have it):
   ```sh
   brew install uv
   # or: curl -LsSf https://astral.sh/uv/install.sh | sh
   ```
2. From this folder, create the virtual environment and install dependencies:
   ```sh
   uv sync
   ```
   This reads `pyproject.toml`, downloads Python 3.12 if needed (pinned in
   `.python-version`), creates `.venv/`, and installs
   [build123d](https://build123d.readthedocs.io/) at the versions locked in `uv.lock`.

Python is pinned to 3.12 because build123d depends on OpenCascade (`ocp`)
wheels, which usually lag behind the newest Python release.

### Day-to-day

| Task                         | Command                          |
|------------------------------|----------------------------------|
| Generate cup + ring          | `uv run bumper.py`               |
| Generate the fit-test set    | `uv run bumper.py --fit-test`    |
| Add a library                | `uv add <package>`               |
| Remove a library             | `uv remove <package>`            |
| Activate the venv (optional) | `source .venv/bin/activate`      |
| Rebuild the venv from scratch| `rm -rf .venv && uv sync`        |

`uv run` uses the project's `.venv` automatically, so you don't need to activate it.

## Usage

1. Open `bumper.py` and edit the consts at the top:

   | Const                 | Meaning |
   |-----------------------|---------|
   | `TOKEN_SHAPE`         | `"round"` or `"rect"` |
   | `TOKEN_HEIGHT`        | Token thickness (mm) |
   | `TOKEN_DIAMETER`      | Round tokens only |
   | `TOKEN_LENGTH` / `TOKEN_WIDTH` | Rect tokens only |
   | `TOKEN_CORNER_RADIUS` | Rect tokens only; `0` = sharp corners |
   | `NOZZLE_SIZE`         | Nozzle diameter. Only used to sanity-check `LINE_WIDTH`. |
   | `LINE_WIDTH`          | Wall line width. Set every wall line width in the slicer to this value. |
   | `LAYER_HEIGHT` / `FIRST_LAYER_HEIGHT` | Must match your slicer profile exactly |
   | `BOTTOM_LAYERS`       | Cup: solid layers under the token (includes the first layer) |
   | `TOP_LAYERS`          | Ring thickness in layers. This is also the press fit's grip height. |
   | `WALL_LOOPS`          | Cup: lines across the side wall (wall = loops × line width) |
   | `LIP_WIDTH_MM`        | How far the cup's bottom lip and the ring overlap the token face |
   | `SNAP_TO_LINE_WIDTH`  | Nudge the lip so the cup's bottom ring is a whole number of lines |
   | `CLEARANCE`           | Gap between the token edge and the cup's bore, per side |
   | `HEIGHT_CLEARANCE`    | Extra headroom above the token before rounding up to a whole layer |
   | `PRESS_FIT_INTERFERENCE` | How much wider the ring is than the bore, in total (half per side). Pick it from the fit test. |
   | `LEAD_IN_CHAMFER`     | 45° chamfer on the ring's entry edge |
   | `FIT_TEST_INTERFERENCES` | Interference values the fit test generates |

2. Run `uv run bumper.py`. Two STLs are written to `output/`: `…_cup.stl` and
   `…_ring_i<interference>.stl`. The script prints every width in lines and
   every height in layers, plus any warnings.

The ring is exported upside down, with its show face on the bed. That puts its
entry edge at the top of the print, away from the first layer's slight outward
flare (elephant's foot), where it can carry a clean lead-in chamfer.

## Fit test: choosing the press-fit interference

There's no reliable published number for PLA press fits. Guides range from
0 to 0.4 mm of interference, and printed holes usually come out a little
undersized. So test on your own printer.

1. Run `uv run bumper.py --fit-test`. This writes `…_fittest_cups.stl` (5
   identical cups) and `…_fittest_rings.stl` (5 rings at 0.00, 0.05, 0.10,
   0.15 and 0.20 mm interference, **left to right**).
2. Print both with your normal bumper preset. Each file imports as one object,
   so Bambu Studio keeps the rings in order. Mark them with a pen before you
   take them off the plate.
3. Press each ring into a cup with your thumb, with a token in the cup. Pick
   the tightest ring that goes in fully, sits flush, and doesn't crack or bulge
   the cup's wall.
4. Set `PRESS_FIT_INTERFERENCE` to that value. If even 0.00 is too tight, or
   0.20 too loose, edit `FIT_TEST_INTERFERENCES` and run the test again.

Re-run the fit test whenever you change nozzle, filament, line width, or
`WALL_LOOPS`, since all of them change how the fit behaves. A drop of CA glue
is a fine backup if a fit ever loosens.

## Why line widths and layer heights matter at this scale

The STL is plain geometry, but every part of a bumper is only a few lines wide
or a few layers tall, so how the slicer divides it up matters a lot.

- **Layer height:** the ring is sized in real print layers (its first layer is
  `FIRST_LAYER_HEIGHT`, because it prints upside down), and the pocket is
  rounded to whole layers so the ring sits flush with the cup's rim. This only
  works if `LAYER_HEIGHT` and `FIRST_LAYER_HEIGHT` match the slicer.
- **Line width:** the cup's side wall runs from its outer edge to the bore.
  Its bottom ring runs from its outer edge to the window. If
  a ring isn't a whole number of lines wide, the slicer fills the leftover with
  gap fill or skinny lines. `SNAP_TO_LINE_WIDTH` adjusts the lip slightly so the
  bottom ring comes out whole. The top ring is that width plus half the
  interference, so it's a fraction of a line over. Arachne absorbs that. The side wall is already whole, since it's
  `WALL_LOOPS × LINE_WIDTH`.
- **Line counts:** slicers build walls inward from *every* edge, holes
  included. Each ring fills from its outer edge and its inner edge, and the two
  sides meet in the middle. Odd or even counts both work: with the settings
  below, an odd count just ends with one concentric loop down the center.

## Printing (Bambu Studio)

### One-time setup: create a "Token Bumper" process preset

1. Select your printer and filament, and start from your usual 0.20mm process
   preset.
2. Change these process settings to match `bumper.py`:
   - **Quality → Layer height / Initial layer height**: equal to
     `LAYER_HEIGHT` / `FIRST_LAYER_HEIGHT`.
   - **Quality → Line width**: set *Outer wall* and *Inner wall* to
     `LINE_WIDTH`. Bambu's defaults differ: 0.42 for outer and 0.45 for inner
     with a 0.4 nozzle. *Initial layer* line width only affects layer 1.
   - **Quality → Wall generator**: Arachne recommended. It adjusts line widths
     slightly to fill narrow rings exactly.
   - **Quality → Wall ordering**: outer/inner.
   - **Strength → Wall loops**: `99`, so every ring is made entirely of walls.
   - **Strength → Top surface / Bottom surface / Internal solid infill
     pattern**: concentric. With 99 walls there's very little left for these
     to fill, but whatever remains follows the token's shape.
   - **Support**: off. Neither part has overhangs.
3. Click the save icon next to the process preset dropdown and save it as a
   new user preset, e.g. `Token Bumper 0.2mm`.

If you later change `LAYER_HEIGHT`, `FIRST_LAYER_HEIGHT`, or `LINE_WIDTH` in
`bumper.py`, update the preset to match (or save another one, such as
`Token Bumper 0.12mm`). Presets are tied to a printer, so make one for each
printer you use.

Don't use adaptive or variable layer height on a bumper. It changes the
heights the ring and rim depend on.

### Each print

1. Import the cup STL and the ring STL, and select the `Token Bumper` process
   preset.
2. Add as many copies of each as you need. The ring is already upside down
   (show face down), so don't flip it.
3. Slice and print.
4. Drop a token into each cup, set a ring on top with its chamfered edge
   down, and press it in until it's flush with the rim.

If your tokens are slightly thicker than nominal, raise `HEIGHT_CLEARANCE` so
the ring can still go in flush.
