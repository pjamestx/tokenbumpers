# Project status: picking this back up

Paused on **2026-11-18**. This file records where things stand, why the design
looks the way it does, and what's left. `README.md` covers how to use
everything.

## Where it stands

| Piece | State |
|---|---|
| Design | Two nested press-fit bumpers. Printed and tested; works. |
| `bumper.scad` | **Main source.** Core OpenSCAD only. Matches `bumper.py` geometry (volumes within 0.04%, identical bounding boxes). |
| `web/` | Working static site: form built from the `.scad` customizer comments, 3D preview, STL downloads, fit-test mode, Bambu settings guide. Hosted on GitHub Pages at https://pjamestx.github.io/tokenbumpers/ (deployed by `.github/workflows/pages.yml` on every push to `main`). |
| `bumper.py` | Original build123d version. Kept as-is; decision pending (see below). |
| Git | Public repo `pjamestx/tokenbumpers` (a personal account, not the work one). Commits use the account's GitHub noreply email, set in this repo's local git config. `gh` has both accounts: run `gh auth switch` to make `pjamestx` active before pushing. |

Current settings (the same in `bumper.scad` and `bumper.py`), tuned for the
user's **0.2 mm nozzle**:

- Token: round, 16 mm diameter × 2 mm (the test token)
- `LINE_WIDTH` 0.22, `LAYER_HEIGHT` 0.1, `FIRST_LAYER_HEIGHT` 0.25
- `BOTTOM_LAYERS` / `TOP_LAYERS` 3, `WALL_LOOPS` 2, `LIP_WIDTH_MM` 1.5
- `CLEARANCE` 0.2, `HEIGHT_CLEARANCE` 0, `LEAD_IN_CHAMFER` 0.15
- `PRESS_FIT_INTERFERENCE` **0.10**

## Fit test result

Printed on the 0.2 mm nozzle: all five inner bumpers (0, 0.05, 0.10, 0.15,
0.20 mm interference) fit well, with no difference that could be felt.
Interference 0.10 was kept as a middle value.

The thin walls flex, so the fit is very forgiving. The real limits were never
found. A wider test (about −0.2 to +0.4 mm) would show where it gets too loose
or too tight. Worth doing before publishing defaults that other people's
printers will use.

## How the design got here (and what was ruled out)

1. **Print, pause, insert the token, resume.** Abandoned. When the slicer
   prints the first layer over the token, it starts a closed perimeter loop
   around the window edge. That loop lands on bare cardboard and won't stick.
   No Bambu Studio setting avoids this: perimeters start at every edge,
   including holes. Also ruled out:
   - **beveled lip:** too much material around the token
   - **pressing the first layer into the cardboard:** won't work
   - **G-code post-processing:** too difficult
2. **One bumper plus a flush top ring (press fit).** Replaced by the next
   design.
3. **Two nested bumpers (current).** The inner bumper's skirt presses down inside
   the outer bumper's wall and bottoms out on the outer bumper's floor. That makes
   it a hard stop: the top is always flush, and the token is never crushed.
   The press fit runs the full wall height.

Don't revisit pause-based designs without new information.

## Open items / possible next steps

Nothing here is started.

- [ ] **Decide what happens to `bumper.py`:** retire it, or keep it in sync
      with `bumper.scad`. Right now the geometry matches. Any geometry change
      should go into `bumper.scad` first. Wording: the two pieces are called
      the **outer bumper** and **inner bumper** everywhere except
      `bumper.py`, which still says "cup".
- [ ] **MakerWorld Parametric Model Maker:** upload `bumper.scad` as a test.
      Unknowns:
      - which OpenSCAD version MakerWorld runs
      - how it shows the `PART` dropdown and the vector `FIT_TEST_INTERFERENCES`
- [ ] **Wider fit test:** see above.
- [ ] **Rectangular token:** check one in a real print. The geometry is
      verified; a rectangle has never been printed.
- [x] **Hosting the site:** done 2026-11-27. A GitHub Actions workflow
      publishes `web/` and `bumper.scad` at the site root. Pages' source is set
      to "GitHub Actions".
- [ ] **Custom domain:**
  - **tokenbumpers.com** was **unregistered** as of 2026-11-16 (checked
    through the `.com` registry's RDAP; `whois` was blocked on this network).
  - It isn't bought. Confirm availability and price at a registrar.
  - For GitHub Pages:
    - apex domain: `A` records `185.199.108.153`, `.109.153`, `.110.153`,
      `.111.153`
    - `www`: a `CNAME` to `<user>.github.io`
    - then verify the domain in GitHub and turn on *Enforce HTTPS*
- [ ] **Donation link:** GitHub Pages explicitly allows donation buttons. A
      referral link would probably be fine with a disclosure, but donation was
      preferred. Needs the actual URL.
- [ ] **Not chosen for the site's first version:** showing the line/layer
      report and the warnings on the site (the `.scad` already `echo`es them).

## Resuming

```sh
uv sync                            # Python env (only needed for bumper.py)
uv run bumper.py --fit-test        # sanity-check the Python version still runs
python3 -m http.server 8000        # from the repo root, then open
                                   # http://localhost:8000/web/
```

Open `bumper.scad` in OpenSCAD (Window → Customizer) to edit the model
directly.

## Technical notes worth remembering

- **openscad-wasm:**
  - The site pins `openscad-wasm@0.0.4` (OpenSCAD 2025.07.18, Manifold
    backend).
  - An instance can only run `callMain` **once**, so `web/worker.js` creates a
    fresh instance for every render.
  - The wasm bundle is about 14 MB, cached after the first visit.
- **three.js:** pinned to `three@0.160.0` through the import map in
  `web/index.html`.
- **The site builds its form from the `.scad` file:**
  - `web/app.js` parses the customizer comments in `bumper.scad`, up to
    `/* [Hidden] */`.
  - New parameters appear on the site automatically.
  - Conditional visibility (round vs rect fields, bumper vs fit-test fields)
    lives in `SHOW_WHEN` in `app.js`.
- **Errors:** hard errors in `bumper.scad` are `assert()`s, and the site shows
  their message.
- **Python** is pinned to 3.12 because build123d's OpenCascade (`ocp`) wheels
  lag behind new Python releases.
- **Slicer settings:**
  - `LAYER_HEIGHT`, `FIRST_LAYER_HEIGHT` and `LINE_WIDTH` must match the
    Bambu Studio preset exactly.
  - Both lips and the pocket are sized in whole layers and lines.
  - No adaptive layer height.
