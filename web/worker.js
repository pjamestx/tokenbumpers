// Renders bumper.scad to STL with OpenSCAD compiled to WebAssembly.
// Runs in a worker so the page stays responsive while the 14 MB module loads
// and while OpenSCAD renders.
//
// openscad-wasm can only run main() once per instance, so every render
// creates a fresh instance. That costs ~0.1-0.3 s, which is fine here.

import { createOpenSCAD } from "https://cdn.jsdelivr.net/npm/openscad-wasm@0.0.4/openscad.js";

self.postMessage({ type: "ready" });

self.onmessage = async ({ data }) => {
  const { id, source, defines } = data;
  const log = [];
  try {
    const scad = await createOpenSCAD({
      print: (t) => log.push(t),
      printErr: (t) => log.push(t),
    });
    const inst = scad.getInstance();
    inst.FS.writeFile("/bumper.scad", source);

    const args = ["/bumper.scad", "-o", "/out.stl", "--backend=Manifold", "--export-format=binstl"];
    for (const [name, value] of Object.entries(defines)) args.push("-D", `${name}=${value}`);

    let rc;
    try {
      rc = inst.callMain(args);
    } catch (e) {
      rc = -1;
      log.push(String(e?.message ?? e));
    }
    if (rc !== 0) throw new Error(errorFrom(log) ?? `OpenSCAD failed (exit code ${rc})`);

    const stl = inst.FS.readFile("/out.stl", { encoding: "binary" }).slice();
    self.postMessage({ type: "result", id, ok: true, stl, log }, [stl.buffer]);
  } catch (e) {
    self.postMessage({ type: "result", id, ok: false, error: e.message ?? String(e), log });
  }
};

// Pull a readable message out of OpenSCAD's log, preferring assert() text.
function errorFrom(log) {
  for (const line of log) {
    const m = line.match(/Assertion .* failed: "(.*)"/);
    if (m) return m[1].replace(/\\"/g, '"');
  }
  return log.find((l) => /^ERROR:/.test(l))?.replace(/^ERROR:\s*/, "");
}
