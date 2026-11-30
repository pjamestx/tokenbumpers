# Token Bumper

Generates STLs for 3D-printed token bumpers: a pair of pieces that wrap the
edge of a cardboard game token, either round or rectangular. The outer and
inner bumper nest together with a press fit:

- **Outer bumper:** a bottom lip ring and an outer wall.
- **Inner bumper:** a top lip ring and a skirt wall that presses down inside the
  outer bumper's wall. The skirt bottoms out on the outer bumper's floor, so the
  inner bumper always ends up flush with the outer rim and the token is never
  crushed.

The press fit is wall against wall, so it grips over the token's full height.
Windows through both lips leave both token faces visible. Print both bumpers, drop
the token into the outer bumper, and press the inner bumper home.

> **Picking this back up?** See [`STATUS.md`](STATUS.md) for where the project
> stands, why the design looks the way it does, and the open to-do list.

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
| Generate both bumpers        | `uv run bumper.py`               |
| Generate the fit-test set    | `uv run bumper.py --fit-test`    |
| Add a library                | `uv add <package>`               |
| Remove a library             | `uv remove <package>`            |
| Activate the venv (optional) | `source .venv/bin/activate`      |
| Rebuild the venv from scratch| `rm -rf .venv && uv sync`        |

`uv run` uses the project's `.venv` automatically, so you don't need to activate it.

## Three ways to generate bumpers

| | What | Best for |
|---|---|---|
| `bumper.scad` | OpenSCAD model with customizer parameters. **The main source.** | OpenSCAD's customizer, and MakerWorld's Parametric Model Maker |
| `web/` | Static website that renders `bumper.scad` in the browser | Sharing with people who don't want to install anything |
| `bumper.py` | The original build123d version (same geometry) | Local use with the line/layer report in the terminal |

`bumper.scad` and `bumper.py` produce the same geometry, with the same layer
counts and heights. Volumes match within 0.1%, and sizes within 0.01 mm;
round tokens differ only in how finely each tool approximates the circle.
Make design changes in `bumper.scad` first, then mirror them in `bumper.py`.

### OpenSCAD (`bumper.scad`)

- Open it in OpenSCAD and use **Window → Customizer**. *Part* picks what to
  generate: both bumpers, one bumper, or the fit-test rows. Render (F6), then export
  to STL.
- It uses only core OpenSCAD (no libraries), so it should upload to
  MakerWorld's Parametric Model Maker unchanged.
- The report and any warnings print in the OpenSCAD console. Settings that
  can't work, such as a lip too wide for the token, stop the render with a
  message.

### Website (`web/`)

A single page: a form built from `bumper.scad`'s customizer annotations, a
3D preview, downloads, a fit-test mode, and printing steps filled in from
your values.

- **Basic mode (the default)** shows only the token's size, the nozzle and
  the press-fit interference. Picking a nozzle fills in Bambu Studio's stock
  line width and layer heights (`NOZZLE_PRESETS` in `web/app.js`).
- **Advanced mode** shows every parameter. If any hidden setting differs
  from what Basic would use, Basic mode says so.
- **`BASIC_FIELDS`** in `web/app.js` lists what Basic shows.

The main download is a **3MF for Bambu Studio** (`web/threemf.js`). It holds
both bumpers as one object, laid out like `bumper.scad`'s *Both bumpers*
part, so each copy you add in Bambu Studio is a pair for one token.

- **Settings come with the object.** The print settings (layer height, wall
  line widths, 99 Arachne walls printed outer/inner, concentric patterns, no
  supports) are stored per object, not as a printer profile. The file opens
  with any printer, and the settings stay when you switch printers (tested in
  Bambu Studio 2.9).
- **A full profile for 0.2 mm nozzles.** With a 0.2 mm nozzle, the file
  also carries a complete Bambu Lab P1S 0.2 nozzle profile
  (`web/bambu-p1s-0.2.json`), with the form's layer heights and line widths
  filled in. It opens as a ready-to-print project, initial layer height
  included.
- **Other nozzle sizes get no profile.** The initial layer height can't be
  stored per object, so the guide asks the user to check it. Bambu Studio
  also shows its "old Bambu Studio, geometry only" message, which the guide
  explains. Add a profile for another nozzle by saving a project from Bambu
  Studio and adding its `project_settings.config` to `PROFILES` in
  `web/app.js`.
- **STLs are offered too:** both bumpers in one file, or each separately.

OpenSCAD runs in the browser ([openscad-wasm](https://www.npmjs.com/package/openscad-wasm),
about 14 MB, cached after the first visit), so there's no server. Settings
are remembered in the browser.

Run it locally by serving the **repo root**, because the page loads
`../bumper.scad`:

```sh
python3 -m http.server 8000
# then open http://localhost:8000/web/
```

It's hosted on GitHub Pages by `.github/workflows/pages.yml`, which runs on
every push to `main`. The workflow publishes `web/` and `bumper.scad`
together at the site root. It also rewrites `../bumper.scad` to
`bumper.scad`, because in the published site the model sits next to the page.
The site therefore lives at `https://<user>.github.io/<repo>/`, not under
`/web/`. In the repo's settings, Pages must use **GitHub Actions** as its
source.

`openscad-wasm` can only render once per instance, so `web/worker.js` creates
a fresh one for each render. That costs about 0.1–0.3 s.

## Usage (Python)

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
   | `LIP_THICKNESS`       | Thickness of each lip ring (outer bumper's floor, inner bumper's top) in mm, rounded to whole print layers |
   | `WALL_LOOPS`          | Lines across *each* bumper's wall. Assembled, the side is twice this. |
   | `LIP_WIDTH_MM`        | How far each lip overlaps the token face |
   | `SNAP_TO_LINE_WIDTH`  | Nudge the lip so the lip rings are a whole number of lines |
   | `CLEARANCE`           | Gap between the token edge and the inner bumper's skirt, per side |
   | `HEIGHT_CLEARANCE`    | Extra headroom above the token before rounding up to a whole layer |
   | `PRESS_FIT_INTERFERENCE` | How much wider the inner bumper's skirt is than the outer bumper's bore, in total (half per side). Pick it from the fit test. |
   | `LEAD_IN_CHAMFER`     | 45° chamfer on both entry edges: the outer rim's inside edge and the skirt's outside edge |
   | `FIT_TEST_INTERFERENCES` | Interference values the fit test generates |

2. Run `uv run bumper.py`. Two STLs are written to `output/`: `…_outer.stl` and
   `…_inner_i<interference>.stl`. The script prints every width in lines and
   every height in layers, plus any warnings.

Both bumpers are exported lip-down, with the show face on the bed:

- **Smooth faces:** both faces of the assembled bumpers are the bed-side finish.
- **Clean chamfers:** both entry edges are at the top of their prints, so they
  get clean lead-in chamfers.
- **Room for the flare:** the outer rim's chamfer leaves space for the inner
  bumper's first-layer flare (elephant's foot) when it seats at the rim.

## Fit test: choosing the press-fit interference

There's no reliable published number for PLA press fits. Guides range from
0 to 0.4 mm of interference, and printed holes usually come out a little
undersized. So test on your own printer.

1. Set the token consts to the token you're testing with, then run
   `uv run bumper.py --fit-test`. This writes `…_fittest_outer.stl` (5
   identical outer bumpers) and `…_fittest_inner.stl` (5 inner bumpers at 0.00,
   0.05, 0.10, 0.15 and 0.20 mm interference, **left to right**).
2. Print both with your normal bumper preset. Each file imports as one object,
   so Bambu Studio keeps the inner bumpers in order. Mark them with a pen before
   you take them off the plate.
3. Put a token in an outer bumper and press an inner bumper in with your thumb.
4. Pick the tightest one that:
   - goes in fully, until the skirt bottoms out and the top is flush
   - holds when you try to push the token out through the window
   - doesn't crack or bulge the outer wall
5. Set `PRESS_FIT_INTERFERENCE` to that value. If even 0.00 is too tight, or
   0.20 too loose, edit `FIT_TEST_INTERFERENCES` and run the test again.

The grip runs the full height of the pocket, so expect a lower value to work
than you'd need for a short ring.

Re-run the fit test whenever you change nozzle, filament, line width,
`WALL_LOOPS`, or token height, since all of them change how the fit behaves. A
drop of CA glue is a fine backup if a fit ever loosens.

## Why line widths and layer heights matter at this scale

The STL is plain geometry, but every part of a bumper is only a few lines wide
or a few layers tall, so how the slicer divides it up matters a lot.

- **Layer height:** both lips are sized in real print layers: one
  `FIRST_LAYER_HEIGHT` layer plus whole `LAYER_HEIGHT` layers. You give
  `LIP_THICKNESS` in mm, and it's rounded to the closest whole number of
  layers, so the same setting works across nozzle profiles. The pocket is
  rounded to whole layers too.
  This only works if `LAYER_HEIGHT` and `FIRST_LAYER_HEIGHT` match the slicer.
- **Line width:** each bumper's wall is `WALL_LOOPS × LINE_WIDTH`, which is
  already whole lines. `SNAP_TO_LINE_WIDTH` nudges the lip so the outer bumper's
  floor ring is whole too. The inner bumper's skirt and lip are a fraction of a
  line wider than that, by half the interference. Arachne absorbs the extra.
- **Line counts:** slicers build walls inward from *every* edge, holes
  included. Each ring fills from its outer edge and its inner edge, and the two
  sides meet in the middle. Odd or even counts both work: with the settings
  below, an odd count just ends with one concentric loop down the center.

## Printing (Bambu Studio)

### One-time setup: create a "Token Bumper" process preset

1. Select your printer and filament, and start from your usual process preset
   for the nozzle.
2. Change these process settings to match `bumper.py`:
   - **Quality → Layer height / Initial layer height**: equal to
     `LAYER_HEIGHT` / `FIRST_LAYER_HEIGHT`.
   - **Quality → Line width**: set *Outer wall* and *Inner wall* to
     `LINE_WIDTH`. Bambu's defaults differ, for example 0.42 for outer and
     0.45 for inner with a 0.4 nozzle. *Initial layer* line width only affects
     layer 1.
   - **Quality → Wall generator**: Arachne recommended. It adjusts line widths
     slightly to fill narrow rings exactly.
   - **Quality → Wall ordering**: outer/inner.
   - **Quality → Elephant foot compensation**: leave it on. The rim chamfer
     covers what's left of the flare.
   - **Strength → Wall loops**: `99`, so every ring is made entirely of walls.
   - **Strength → Top surface / Bottom surface / Internal solid infill
     pattern**: concentric. With 99 walls there's very little left for these
     to fill, but whatever remains follows the token's shape.
   - **Support**: off. Neither part has overhangs.
3. Click the save icon next to the process preset dropdown and save it as a
   new user preset, e.g. `Token Bumper 0.2 nozzle`.

If you later change `LAYER_HEIGHT`, `FIRST_LAYER_HEIGHT`, or `LINE_WIDTH` in
`bumper.py`, update the preset to match (or save another one). Presets are tied
to a printer, so make one for each printer you use.

Don't use adaptive or variable layer height on a bumper. It changes the
heights the lips and pocket depend on.

### Each print

1. Import the outer and inner STLs, and select the `Token Bumper` process
   preset.
2. Add as many copies of each as you need. Both are already lip-down, so
   don't flip them.
3. Slice and print.
4. Drop a token into each outer bumper. Turn an inner bumper over, so its lip is on
   top and its chamfered skirt points down, and press it in until it's flush
   with the rim.

If your tokens are slightly thicker than nominal, raise `HEIGHT_CLEARANCE` so
the inner bumper can still bottom out without crushing the token.
