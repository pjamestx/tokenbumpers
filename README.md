# Token Bumper

Generates an STL for a 3D-printed "bumper" that wraps the edge of a cardboard
game token, either round or rectangular. The token sits inside a pocket. A lip
ring on the top and bottom holds it in, and a window through the middle leaves
both faces visible. You pause the print partway, drop the token in, and resume.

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
| Generate an STL              | `uv run bumper.py`               |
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
   | `BOTTOM_LAYERS`       | Solid layers under the token (includes the first layer) |
   | `TOP_LAYERS`          | Solid layers over the token |
   | `WALL_LOOPS`          | Lines across the side wall (wall = loops × line width) |
   | `LIP_WIDTH_MM`        | How far the lip rings overlap the token face |
   | `SNAP_TO_LINE_WIDTH`  | Nudge the lip so the top/bottom rings are a whole number of lines |
   | `CLEARANCE`           | Gap between the token edge and the wall, per side |
   | `HEIGHT_CLEARANCE`    | Extra headroom above the token before rounding up to a whole layer |

2. Run `uv run bumper.py`. The STL is written to `output/`. The script prints
   every width in lines and every height in layers, the layer to pause at, and
   any warnings:
   ```
   >> Pause BEFORE the layer at Z = 2.80 mm (layer #14).
   ```

## Why line widths and layer heights matter at this scale

The STL is plain geometry, but every part of a bumper is only a few lines wide
or a few layers tall, so how the slicer divides it up matters a lot.

- **Layer height:** the pause only works if the top of the pocket lands
  exactly where one layer ends. The script rounds the pocket up to whole layers,
  but only if `LAYER_HEIGHT` and `FIRST_LAYER_HEIGHT` match the slicer.
- **Line width:** there are two rings. The side wall runs from the outer edge
  to the pocket. The top/bottom ring runs from the outer edge to the window. If
  a ring isn't a whole number of lines wide, the slicer fills the leftover with
  gap fill or skinny lines. `SNAP_TO_LINE_WIDTH` adjusts the lip slightly so the
  top/bottom ring comes out whole. The side wall is already whole, since it's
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
   - **Support**: off. Otherwise the slicer may add supports inside the pocket
     under the top lip.
3. Click the save icon next to the process preset dropdown and save it as a
   new user preset, e.g. `Token Bumper 0.2mm`.

If you later change `LAYER_HEIGHT`, `FIRST_LAYER_HEIGHT`, or `LINE_WIDTH` in
`bumper.py`, update the preset to match (or save another one, such as
`Token Bumper 0.12mm`). Presets are tied to a printer, so make one for each
printer you use.

Don't use adaptive or variable layer height on a bumper. It moves layer
boundaries and breaks the pause height.

### Each print

1. Import the STL and select the `Token Bumper` process preset.
2. Add as many copies as you want on the plate. They're all the same height,
   so one pause covers them all.
3. Slice, then in the preview drag the vertical layer slider to the layer the
   script reported. Right-click it and choose *Add pause*. Check that the
   slider shows the same Z, since layer numbering can vary.
4. When the printer pauses, drop a token into each pocket (flush with the top
   of the print) and resume. The top layers print right over the tokens' edges.

The pocket height is always rounded up to a whole number of layers. If your
token is slightly thicker than nominal, raise `HEIGHT_CLEARANCE` so the nozzle
doesn't drag across the token.
