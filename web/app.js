// Token Bumper web UI.
//
// bumper.scad is the only source of truth. This page:
//   1. fetches it and builds the form from its customizer annotations,
//   2. renders the outer and inner bumpers with OpenSCAD (WebAssembly, in worker.js),
//   3. previews them with three.js and offers a Bambu Studio 3MF (with the
//      print settings attached) and the STLs for download,
//   4. shows Bambu Studio settings filled in from the form values.

import * as THREE from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { bambu3mf } from "./threemf.js";

const SCAD_URL = new URL("../bumper.scad", import.meta.url);
const STORAGE_KEY = "token-bumper:v1";
const AUTO_RENDER_DELAY_MS = 500;

// PART is chosen by the mode toggle, not shown as a field.
const SITE_CONTROLLED = new Set(["PART"]);

// Fields that only matter in some situations.
const SHOW_WHEN = {
  TOKEN_DIAMETER: (v) => v.TOKEN_SHAPE === "round",
  TOKEN_LENGTH: (v) => v.TOKEN_SHAPE === "rect",
  TOKEN_WIDTH: (v) => v.TOKEN_SHAPE === "rect",
  TOKEN_CORNER_RADIUS: (v) => v.TOKEN_SHAPE === "rect",
  PRESS_FIT_INTERFERENCE: (v, mode) => mode === "bumper",
  FIT_TEST_INTERFERENCES: (v, mode) => mode === "fit_test",
};

const MODE_HELP = {
  bumper:
    "Generates an outer bumper and an inner bumper. Print both, drop the token into the outer bumper, then press the inner bumper in until it's flush.",
  fit_test:
    "Generates 5 outer bumpers and 5 inner bumpers at increasing interference (left to right). Print them to find the tightest fit that works on your printer.",
};

// ---------------------------------------------------------------------------
// Parse the OpenSCAD customizer annotations
// ---------------------------------------------------------------------------

function parseParams(source) {
  const sections = [];
  let section = null;
  let help = [];
  for (const raw of source.split("\n")) {
    const line = raw.trim();
    const sec = line.match(/^\/\*\s*\[(.+?)\]\s*\*\/$/);
    if (sec) {
      if (sec[1] === "Hidden") break;
      section = { title: sec[1], params: [] };
      sections.push(section);
      help = [];
      continue;
    }
    if (!section) continue;
    if (line.startsWith("//")) {
      help.push(line.replace(/^\/\/\s?/, ""));
      continue;
    }
    const m = line.match(/^([A-Za-z_]\w*)\s*=\s*(.+?);\s*(?:\/\/\s*(.*))?$/);
    if (m) section.params.push(makeParam(m[1], m[2].trim(), m[3]?.trim(), help.join(" ")));
    help = [];
  }
  return sections;
}

function makeParam(name, rawDefault, rawOptions, help) {
  const p = { name, help };
  if (/^".*"$/.test(rawDefault)) {
    p.type = "string";
    p.default = rawDefault.slice(1, -1);
  } else if (rawDefault === "true" || rawDefault === "false") {
    p.type = "bool";
    p.default = rawDefault === "true";
  } else if (rawDefault.startsWith("[")) {
    p.type = "vector";
    p.default = JSON.parse(rawDefault);
  } else {
    p.type = "number";
    p.default = Number(rawDefault);
  }

  const opts = rawOptions?.match(/^\[(.*)\]$/)?.[1];
  if (opts !== undefined) {
    const items = opts.split(",").map((s) => s.trim());
    if (items.length === 1 && /^-?[\d.]+(:-?[\d.]+){1,2}$/.test(items[0])) {
      const n = items[0].split(":").map(Number);
      p.range = n.length === 3 ? { min: n[0], step: n[1], max: n[2] } : { min: n[0], max: n[1] };
    } else {
      p.choices = items.map((item) => {
        const [value, ...label] = item.split(":");
        return { value: p.type === "number" ? Number(value) : value, label: label.length ? label.join(":") : value };
      });
    }
  }
  return p;
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const state = {
  source: "",
  sections: [],
  params: new Map(), // name -> param
  values: {},
  mode: "bumper",
  generation: 0,
  downloads: [],
};

function defaults() {
  const v = {};
  for (const p of state.params.values()) v[p.name] = structuredClone(p.default);
  return v;
}

function loadSaved() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!saved) return;
    if (saved.mode === "bumper" || saved.mode === "fit_test") state.mode = saved.mode;
    for (const [name, value] of Object.entries(saved.values ?? {})) {
      const p = state.params.get(name);
      if (!p) continue;
      const ok =
        (p.type === "number" && typeof value === "number") ||
        (p.type === "bool" && typeof value === "boolean") ||
        (p.type === "string" && typeof value === "string" && (!p.choices || p.choices.some((c) => c.value === value))) ||
        (p.type === "vector" && Array.isArray(value) && value.every((x) => typeof x === "number"));
      if (ok) state.values[name] = value;
    }
  } catch {
    // Storage unavailable or corrupt: just use defaults.
  }
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ mode: state.mode, values: state.values }));
  } catch {
    // Ignore: saving is a convenience only.
  }
}

// ---------------------------------------------------------------------------
// Form
// ---------------------------------------------------------------------------

const form = document.getElementById("params");

function buildForm() {
  form.replaceChildren();
  for (const section of state.sections) {
    const params = section.params.filter((p) => !SITE_CONTROLLED.has(p.name));
    if (!params.length) continue;
    const fs = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = section.title;
    fs.append(legend);
    for (const p of params) fs.append(buildField(p));
    form.append(fs);
  }
  updateVisibility();
}

function prettyName(name) {
  const s = name.toLowerCase().replace(/_mm$/, "").replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function buildField(p) {
  const wrap = document.createElement("div");
  wrap.className = "field" + (p.type === "bool" ? " checkbox" : "");
  wrap.dataset.name = p.name;
  const id = `f-${p.name}`;
  const label = document.createElement("label");
  label.htmlFor = id;

  let input;
  if (p.choices) {
    input = document.createElement("select");
    for (const c of p.choices) {
      const o = document.createElement("option");
      o.value = String(c.value);
      o.textContent = c.label;
      input.append(o);
    }
    input.value = String(state.values[p.name]);
  } else if (p.type === "bool") {
    input = document.createElement("input");
    input.type = "checkbox";
    input.checked = state.values[p.name];
  } else if (p.type === "vector") {
    input = document.createElement("input");
    input.type = "text";
    input.inputMode = "decimal";
    input.value = state.values[p.name].join(", ");
  } else if (p.type === "number") {
    input = document.createElement("input");
    input.type = "number";
    input.inputMode = "decimal";
    if (p.range) {
      input.min = p.range.min;
      input.max = p.range.max;
      input.step = p.range.step ?? "any";
    } else {
      input.step = "any";
    }
    input.value = state.values[p.name];
  } else {
    input = document.createElement("input");
    input.type = "text";
    input.value = state.values[p.name];
  }
  input.id = id;
  input.name = p.name;
  let help = null;
  if (p.help) {
    const helpId = `${id}-help`;
    input.setAttribute("aria-describedby", helpId);
    help = document.createElement("span");
    help.className = "help";
    help.id = helpId;
    help.textContent = p.help;
  }

  if (p.type === "bool") {
    label.append(input, document.createTextNode(prettyName(p.name)));
    wrap.append(label);
  } else {
    label.textContent = prettyName(p.name);
    wrap.append(label, input);
  }
  if (help) wrap.append(help);

  input.addEventListener(p.type === "bool" || p.choices ? "change" : "input", () => onFieldChange(p, input));
  return wrap;
}

function onFieldChange(p, input) {
  if (p.type === "bool") state.values[p.name] = input.checked;
  else if (p.type === "number") state.values[p.name] = input.value === "" ? NaN : Number(input.value);
  else if (p.type === "vector")
    state.values[p.name] = input.value.split(",").map((s) => s.trim()).filter(Boolean).map(Number);
  else state.values[p.name] = input.value;
  updateVisibility();
  scheduleRender();
}

function updateVisibility() {
  for (const el of form.querySelectorAll(".field")) {
    const rule = SHOW_WHEN[el.dataset.name];
    el.classList.toggle("hidden", rule ? !rule(state.values, state.mode) : false);
  }
  document.getElementById("mode-help").textContent = MODE_HELP[state.mode];
}

// ---------------------------------------------------------------------------
// OpenSCAD worker
// ---------------------------------------------------------------------------

const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
const pending = new Map();
let nextId = 1;
const workerReady = new Promise((resolve, reject) => {
  worker.addEventListener("message", function onReady(e) {
    if (e.data.type === "ready") {
      worker.removeEventListener("message", onReady);
      resolve();
    }
  });
  worker.addEventListener("error", (e) => reject(new Error(e.message || "Couldn't load OpenSCAD")));
});
worker.addEventListener("message", ({ data }) => {
  if (data.type !== "result") return;
  const p = pending.get(data.id);
  if (!p) return;
  pending.delete(data.id);
  data.ok ? p.resolve(data.stl) : p.reject(new Error(data.error));
});

function renderPart(defines) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, source: state.source, defines });
  });
}

function toScad(p, value) {
  switch (p.type) {
    case "string":
      return JSON.stringify(value);
    case "bool":
      return value ? "true" : "false";
    case "vector":
      return `[${value.join(",")}]`;
    default:
      return String(value);
  }
}

function invalidFields() {
  const bad = [];
  for (const p of state.params.values()) {
    const v = state.values[p.name];
    if (p.type === "number" && !Number.isFinite(v)) bad.push(prettyName(p.name));
    if (p.type === "vector" && (!v.length || !v.every(Number.isFinite))) bad.push(prettyName(p.name));
  }
  return bad;
}

// ---------------------------------------------------------------------------
// Generate
// ---------------------------------------------------------------------------

const statusEl = document.getElementById("status");
const generateBtn = document.getElementById("generate");
let renderTimer = null;

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", isError);
}

function scheduleRender() {
  save();
  renderGuide();
  clearTimeout(renderTimer);
  renderTimer = setTimeout(generate, AUTO_RENDER_DELAY_MS);
}

function baseName(v) {
  let size;
  if (v.TOKEN_SHAPE === "round") size = `d${v.TOKEN_DIAMETER}`;
  else {
    size = `${v.TOKEN_LENGTH}x${v.TOKEN_WIDTH}`;
    if (v.TOKEN_CORNER_RADIUS > 0) size += `r${v.TOKEN_CORNER_RADIUS}`;
  }
  return `bumper_${v.TOKEN_SHAPE}_${size}_h${v.TOKEN_HEIGHT}`;
}

function partsFor(mode, v) {
  const base = baseName(v);
  return mode === "fit_test"
    ? [
        { key: "outer", part: "fit_test_outer", label: "outer bumpers", file: `${base}_fittest_outer.stl` },
        { key: "inner", part: "fit_test_inner", label: "inner bumpers", file: `${base}_fittest_inner.stl` },
      ]
    : [
        { key: "outer", part: "outer", label: "outer bumper", file: `${base}_outer.stl` },
        { key: "inner", part: "inner", label: "inner bumper", file: `${base}_inner_i${v.PRESS_FIT_INTERFERENCE}.stl` },
      ];
}

function combinedFor(mode, v) {
  const base = baseName(v);
  const name = mode === "fit_test" ? `${base}_fittest` : `${base}_both_i${v.PRESS_FIT_INTERFERENCE}`;
  return { label: mode === "fit_test" ? "full fit test" : "both bumpers", name, file: `${name}.stl` };
}

// Attribution written into every 3MF. The user ID is the MakerWorld/Bambu
// account MirageTX, which is already public on that MakerWorld profile.
const SITE_URL = "https://pjamestx.github.io/tokenbumpers/";
const DESIGNER = { name: "MirageTX", userId: "1727826800" };

// Full Bambu Studio profiles (project_settings.config) the 3MF can carry, by
// nozzle size. Each was saved from Bambu Studio with stock presets. With no
// profile for the nozzle, the 3MF carries only the per-object settings.
const PROFILES = {
  0.2: { url: new URL("./bambu-p1s-0.2.json", import.meta.url), printer: "Bambu Lab P1S with a 0.2 mm nozzle" },
};
const profileCache = new Map();

async function loadProfile(nozzle) {
  const entry = PROFILES[nozzle];
  if (!entry) return null;
  if (!profileCache.has(nozzle)) {
    profileCache.set(
      nozzle,
      fetch(entry.url)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    );
  }
  return profileCache.get(nozzle);
}

// Fills the form's layer heights and line widths into a profile, and lists
// the keys that now differ from the stock preset, as Bambu Studio does.
function profileFor(template, v) {
  const p = structuredClone(template);
  const changed = [];
  const set = {
    layer_height: v.LAYER_HEIGHT,
    initial_layer_print_height: v.FIRST_LAYER_HEIGHT,
    outer_wall_line_width: v.LINE_WIDTH,
    inner_wall_line_width: v.LINE_WIDTH,
  };
  for (const [key, value] of Object.entries(set)) {
    if (p[key] !== String(value)) changed.push(key);
    p[key] = String(value);
  }
  p.different_settings_to_system = [changed.join(";"), "", ""];
  return p;
}

// Print settings stored on the object in the 3MF (Bambu Studio keys). These
// are the settings from the guide. They stay on the object if the user
// switches printers.
function objectSettings(v) {
  return {
    layer_height: String(v.LAYER_HEIGHT),
    outer_wall_line_width: String(v.LINE_WIDTH),
    inner_wall_line_width: String(v.LINE_WIDTH),
    wall_loops: "99",
    wall_generator: "arachne",
    wall_sequence: "outer wall/inner wall",
    top_surface_pattern: "concentric",
    bottom_surface_pattern: "concentric",
    internal_solid_infill_pattern: "concentric",
    enable_support: "0",
  };
}

// Binary STL: 80-byte header, uint32 triangle count, then 50 bytes per
// triangle (normal + 3 vertices as float32 xyz, then a uint16).
function stlTriangles(stl) {
  return new DataView(stl.buffer, stl.byteOffset, stl.byteLength).getUint32(80, true);
}

function stlBounds(stl) {
  const dv = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
  const min = { x: Infinity, y: Infinity }, max = { x: -Infinity, y: -Infinity };
  const n = stlTriangles(stl);
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 3; k++) {
      const o = 84 + t * 50 + 12 + k * 12;
      const x = dv.getFloat32(o, true), y = dv.getFloat32(o + 4, true);
      if (x < min.x) min.x = x;
      if (x > max.x) max.x = x;
      if (y < min.y) min.y = y;
      if (y > max.y) max.y = y;
    }
  }
  return { min, max };
}

// Where the inner part goes relative to the outer one. This copies the
// layout bumper.scad uses for PART = "both" / "fit_test": one pitch to the
// right in bumper mode, one pitch toward the front for the fit-test rows.
// The pitch is one outer bumper's width plus SPACING.
function innerOffset(mode, outerStl, spacing) {
  const b = stlBounds(outerStl);
  return mode === "fit_test"
    ? [0, -(b.max.y - b.min.y + spacing)]
    : [b.max.x - b.min.x + spacing, 0];
}

// Joins two binary STLs into one, moving the second by [dx, dy].
function mergeStl(a, b, [dx, dy]) {
  const na = stlTriangles(a), nb = stlTriangles(b);
  const out = new Uint8Array(84 + 50 * (na + nb));
  // The header must not start with "solid", or some readers take it for ASCII.
  out.set(new TextEncoder().encode("Token Bumper (outer + inner)"));
  const dv = new DataView(out.buffer);
  dv.setUint32(80, na + nb, true);
  out.set(a.subarray(84, 84 + 50 * na), 84);
  out.set(b.subarray(84, 84 + 50 * nb), 84 + 50 * na);
  for (let t = na; t < na + nb; t++) {
    for (let k = 0; k < 3; k++) {
      const o = 84 + t * 50 + 12 + k * 12;
      dv.setFloat32(o, dv.getFloat32(o, true) + dx, true);
      dv.setFloat32(o + 4, dv.getFloat32(o + 4, true) + dy, true);
    }
  }
  return out;
}

async function generate() {
  clearTimeout(renderTimer);
  const gen = ++state.generation;
  const bad = invalidFields();
  if (bad.length) {
    setStatus(`Fix these fields: ${bad.join(", ")}`, true);
    return;
  }

  const mode = state.mode;
  const values = structuredClone(state.values);
  const defines = {};
  for (const p of state.params.values()) {
    if (!SITE_CONTROLLED.has(p.name)) defines[p.name] = toScad(p, values[p.name]);
  }

  generateBtn.disabled = true;
  try {
    setStatus("Loading OpenSCAD (about 14 MB, cached after the first visit)…");
    await workerReady;
    setStatus("Rendering…");
    const parts = partsFor(mode, values);
    const results = [];
    for (const part of parts) {
      const stl = await renderPart({ ...defines, PART: JSON.stringify(part.part) });
      if (gen !== state.generation) return; // a newer render started
      results.push({ ...part, stl });
    }
    const [outer, inner] = results;
    const offset = innerOffset(mode, outer.stl, values.SPACING);
    const combined = { ...combinedFor(mode, values), stl: mergeStl(outer.stl, inner.stl, offset) };
    const template = await loadProfile(values.NOZZLE_SIZE);
    if (gen !== state.generation) return;
    const threemf = bambu3mf(combined.stl, {
      name: combined.name,
      settings: objectSettings(values),
      profile: template ? profileFor(template, values) : undefined,
      designer: DESIGNER,
      description: `Made with Token Bumpers: ${SITE_URL}`,
    });
    showModels(results, offset);
    showDownloads([
      { label: "3MF for Bambu Studio", file: `${combined.name}.3mf`, data: threemf, type: "model/3mf", primary: true },
      ...[combined, ...results].map((r) => ({ label: `${r.label} (STL)`, file: r.file, data: r.stl, type: "model/stl" })),
    ]);
    setStatus("");
  } catch (e) {
    if (gen === state.generation) setStatus(e.message, true);
  } finally {
    if (gen === state.generation) generateBtn.disabled = false;
  }
}

// The 3MF comes first and is the only filled button: it's ready to print, so
// it's what most people want. The STLs follow as secondary buttons.
function showDownloads(files) {
  for (const url of state.downloads) URL.revokeObjectURL(url);
  state.downloads = [];
  const box = document.getElementById("downloads");
  box.replaceChildren();
  for (const f of files) {
    const url = URL.createObjectURL(new Blob([f.data], { type: f.type }));
    state.downloads.push(url);
    const a = document.createElement("a");
    a.href = url;
    a.download = f.file;
    a.textContent = `Download ${f.label}`;
    a.title = f.file;
    if (!f.primary) a.className = "secondary";
    box.append(a);
  }
}

// ---------------------------------------------------------------------------
// 3D preview
// ---------------------------------------------------------------------------

const viewerEl = document.getElementById("viewer");
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
viewerEl.append(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 4 / 3, 0.1, 5000);
camera.up.set(0, 0, 1);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(1, -2, 3);
scene.add(sun);

const controls = new OrbitControls(camera, renderer.domElement);
controls.addEventListener("change", draw);

const loader = new STLLoader();
const modelGroup = new THREE.Group();
scene.add(modelGroup);

function draw() {
  renderer.render(scene, camera);
}

function cssColor(name) {
  return new THREE.Color(getComputedStyle(document.documentElement).getPropertyValue(name).trim());
}

function showModels(results, [dx, dy]) {
  for (const child of [...modelGroup.children]) {
    child.geometry.dispose();
    child.material.dispose();
    modelGroup.remove(child);
  }

  const meshes = {};
  for (const r of results) {
    const geometry = loader.parse(r.stl.buffer);
    geometry.computeBoundingBox();
    const material = new THREE.MeshStandardMaterial({
      color: cssColor(r.key === "outer" ? "--outer" : "--inner"),
      roughness: 0.6,
      metalness: 0.0,
    });
    meshes[r.key] = new THREE.Mesh(geometry, material);
    modelGroup.add(meshes[r.key]);
  }

  // Same layout as the combined download, so the preview shows that file.
  meshes.inner.position.set(dx, dy, 0);

  // Frame the whole group.
  const box = new THREE.Box3().setFromObject(modelGroup);
  const center = box.getCenter(new THREE.Vector3());
  const radius = box.getBoundingSphere(new THREE.Sphere()).radius;
  const dist = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2));
  camera.position.set(center.x, center.y - dist * 0.75, center.z + dist * 0.65);
  camera.near = dist / 100;
  camera.far = dist * 10;
  camera.updateProjectionMatrix();
  controls.target.copy(center);
  controls.update();
  draw();
}

new ResizeObserver(() => {
  const { clientWidth: w, clientHeight: h } = viewerEl;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  draw();
}).observe(viewerEl);

// ---------------------------------------------------------------------------
// Slicer settings guide
// ---------------------------------------------------------------------------

function renderGuide() {
  const v = state.values;
  const fmt = (x) => (Number.isFinite(x) ? `${x} mm` : "?");
  const fit = state.mode === "fit_test";
  const interferences = Array.isArray(v.FIT_TEST_INTERFERENCES) ? v.FIT_TEST_INTERFERENCES.join(", ") : "";
  const profile = PROFILES[v.NOZZLE_SIZE];

  document.getElementById("guide").innerHTML = `
    <h3>With the 3MF (recommended)</h3>
    <p>The bumper's print settings are attached to the object (the settings icon in Bambu Studio's object
    list): layer height <code>${fmt(v.LAYER_HEIGHT)}</code>, wall line width <code>${fmt(v.LINE_WIDTH)}</code>,
    99 Arachne walls printed outer/inner, concentric patterns, no supports. They stay if you switch printers.
    Only the <b>initial layer height</b> can't be attached to an object.</p>
    ${
      profile
        ? `<ol>
            <li>Open it in Bambu Studio (<b>File → Open Project</b>, or drag it in). It opens as a complete
              project for a ${profile.printer}, initial layer height <code>${fmt(v.FIRST_LAYER_HEIGHT)}</code>
              included. If that's your printer, slice and print.</li>
            <li>Different printer? Switch to it after opening. The bumper settings stay. Then check
              <b>Quality → Initial layer height</b> is <code>${fmt(v.FIRST_LAYER_HEIGHT)}</code>.</li>
          </ol>`
        : `<ol>
            <li>Open it in Bambu Studio (<b>File → Open Project</b>, or drag it in), with your own printer
              selected. There's no printer profile for a ${fmt(v.NOZZLE_SIZE)} nozzle in the file, so Bambu
              Studio says it was <i>generated by old Bambu Studio</i> and is <i>loading geometry data only</i>.
              That's expected: it keeps your printer profile, and the bumper settings still load.</li>
            <li>Check <b>Quality → Initial layer height</b> is <code>${fmt(v.FIRST_LAYER_HEIGHT)}</code>.
              Bambu's stock profiles use 0.1 mm for a 0.2 mm nozzle and 0.2 mm for a 0.4 mm nozzle. If yours
              differs, change it, or change <b>First layer height</b> above to match.</li>
          </ol>`
    }
    <h3>With the STLs</h3>
    <p>Set these yourself. They must match what you entered, or the slicer won't print the walls and lips
    the way the model expects. Save them once as a process preset (e.g. <code>Token Bumper</code>).</p>
    <ul>
      <li><b>Quality → Layer height:</b> <code>${fmt(v.LAYER_HEIGHT)}</code></li>
      <li><b>Quality → Initial layer height:</b> <code>${fmt(v.FIRST_LAYER_HEIGHT)}</code></li>
      <li><b>Quality → Line width → Outer wall and Inner wall:</b> <code>${fmt(v.LINE_WIDTH)}</code>
        (Bambu's defaults differ between the two, so set both)</li>
      <li><b>Quality → Wall generator:</b> Arachne</li>
      <li><b>Quality → Elephant foot compensation:</b> leave on</li>
      <li><b>Strength → Wall loops:</b> <code>99</code>, so every ring is made entirely of walls</li>
      <li><b>Strength → Top surface / Bottom surface / Internal solid infill pattern:</b> Concentric</li>
      <li><b>Support:</b> off (neither part has overhangs)</li>
      <li>Don't use adaptive or variable layer height.</li>
    </ul>
    <h3>${fit ? "Running the fit test" : "Printing and assembly"}</h3>
    ${
      fit
        ? `<ol>
            <li>Open the 3MF (or import the full fit-test STL). It's one object, so the bumpers stay in order.
              The front row is the inner bumpers: <code>${interferences}</code> mm interference, left to right.</li>
            <li>Everything is already lip-down. Don't flip anything.</li>
            <li>Mark the inner bumpers with a pen before taking them off the plate.</li>
            <li>Put a token in an outer bumper, turn an inner bumper over, and press it in with your thumb.</li>
            <li>Pick the tightest one that goes in flush, holds the token when you push on it through the window,
              and doesn't crack or bulge the outer wall. Use that value as <b>Press fit interference</b>.</li>
          </ol>`
        : `<ol>
            <li>Open the 3MF (or import the "both bumpers" STL). It's one object holding one outer and one inner
              bumper, so each copy you add is a pair for one token. Both are already lip-down. Don't flip them.</li>
            <li>Slice and print.</li>
            <li>Drop a token into each outer bumper. Turn an inner bumper over (chamfered skirt down) and press it in
              until it's flush with the rim.</li>
          </ol>
          <p>If the fit is too loose or too tight on your printer, run the <b>Fit test</b> first.</p>`
    }`;
}

// ---------------------------------------------------------------------------
// Start up
// ---------------------------------------------------------------------------

for (const radio of document.querySelectorAll('input[name="mode"]')) {
  radio.addEventListener("change", () => {
    state.mode = radio.value;
    updateVisibility();
    scheduleRender();
  });
}
generateBtn.addEventListener("click", generate);
document.getElementById("reset").addEventListener("click", () => {
  state.values = defaults();
  buildForm();
  scheduleRender();
});

async function start() {
  try {
    const res = await fetch(SCAD_URL);
    if (!res.ok) throw new Error(`Couldn't load bumper.scad (${res.status})`);
    state.source = await res.text();
  } catch (e) {
    setStatus(e.message, true);
    generateBtn.disabled = true;
    return;
  }
  state.sections = parseParams(state.source);
  for (const s of state.sections) for (const p of s.params) state.params.set(p.name, p);
  state.values = defaults();
  loadSaved();
  document.querySelector(`input[name="mode"][value="${state.mode}"]`).checked = true;
  buildForm();
  renderGuide();
  generate();
}

start();
