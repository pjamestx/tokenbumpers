// Token Bumper web UI.
//
// bumper.scad is the only source of truth. This page:
//   1. fetches it and builds the form from its customizer annotations,
//   2. renders the outer and inner bumpers with OpenSCAD (WebAssembly, in worker.js),
//   3. previews them with three.js and offers the STLs for download,
//   4. shows Bambu Studio settings filled in from the form values.

import * as THREE from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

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
        { key: "outer", part: "fit_test_outer", label: "outer bumpers (fit test)", file: `${base}_fittest_outer.stl` },
        { key: "inner", part: "fit_test_inner", label: "inner bumpers (fit test)", file: `${base}_fittest_inner.stl` },
      ]
    : [
        { key: "outer", part: "outer", label: "outer bumper", file: `${base}_outer.stl` },
        { key: "inner", part: "inner", label: "inner bumper", file: `${base}_inner_i${v.PRESS_FIT_INTERFERENCE}.stl` },
      ];
}

function combinedFor(mode, v) {
  const base = baseName(v);
  return mode === "fit_test"
    ? { label: "full fit test", file: `${base}_fittest.stl` }
    : { label: "both bumpers", file: `${base}_both_i${v.PRESS_FIT_INTERFERENCE}.stl` };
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
    showModels(results, offset);
    showDownloads(combined, results);
    setStatus("");
  } catch (e) {
    if (gen === state.generation) setStatus(e.message, true);
  } finally {
    if (gen === state.generation) generateBtn.disabled = false;
  }
}

// The combined file comes first and is the only filled button: it's what
// most people want. The separate files follow as secondary buttons.
function showDownloads(combined, separate) {
  for (const url of state.downloads) URL.revokeObjectURL(url);
  state.downloads = [];
  const box = document.getElementById("downloads");
  box.replaceChildren();
  for (const r of [combined, ...separate]) {
    const url = URL.createObjectURL(new Blob([r.stl], { type: "model/stl" }));
    state.downloads.push(url);
    const a = document.createElement("a");
    a.href = url;
    a.download = r.file;
    a.textContent = `Download ${r.label}`;
    a.title = r.file;
    if (r !== combined) a.className = "secondary";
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

  document.getElementById("guide").innerHTML = `
    <p>These settings must match what you entered, or the slicer won't print the walls and lips the
    way the model expects. Save them once as a process preset (e.g. <code>Token Bumper</code>).</p>
    <h3>Process settings</h3>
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
            <li>Import the fit-test STL. It imports as one object, so the bumpers stay in order. The front row
              is the inner bumpers: <code>${interferences}</code> mm interference, left to right.</li>
            <li>Everything is already lip-down. Don't flip anything.</li>
            <li>Mark the inner bumpers with a pen before taking them off the plate.</li>
            <li>Put a token in an outer bumper, turn an inner bumper over, and press it in with your thumb.</li>
            <li>Pick the tightest one that goes in flush, holds the token when you push on it through the window,
              and doesn't crack or bulge the outer wall. Use that value as <b>Press fit interference</b>.</li>
          </ol>`
        : `<ol>
            <li>Import the "both bumpers" STL. It imports as one object holding one outer and one inner bumper, so
              each copy you add is a pair for one token. Both are already lip-down. Don't flip them.</li>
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
