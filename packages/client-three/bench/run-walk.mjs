// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Serve a self-contained worker and the installed manifest clip on loopback.
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { SkinClip } from "@osage/sdk";
import { intervals, smallestUniform, tolerance, walk } from "./walk.mjs";
import { launch } from "../../sdk-ts/test/browser/run.mjs";

const source = new URL("../../../assets/quaternius/moves/UAL1_Standard.glb", import.meta.url);
const animation = await readFile(source);
const inspection = new Map([
  ["--inspect-light", "inspect-light.mjs"],
  ["--inspect-trim", "inspect-trim.mjs"],
  ["--inspect-scale", "inspect-scale.mjs"],
  ["--inspect-street", "inspect-street.mjs"],
  ["--inspect-ready", "inspect-ready.mjs"],
  ["--inspect-static", "inspect-static.mjs"],
  ["--inspect-daylight", "inspect-daylight.mjs"],
  ["--inspect-moving", "inspect-moving.mjs"],
]).get(process.argv[2]);
const moving = !!inspection;
const inspect = moving || process.argv[2] === "--inspect";
const [mode, tier] = inspect ? ["batch", process.argv[4] ?? (moving ? "T1" : "T4")] : process.argv.slice(3);
const webgl = mode === "individual" || mode === "batch" || mode === "impostor";
const path = process.env.OSAGE_MOVING_CROWD ?? "";
const scenery = process.env.OSAGE_WALK_STATIC ?? "ranges";
if (!["full", "ranges"].includes(scenery)) throw new Error("unknown static geometry path");
const setup = process.env.OSAGE_WALK_SETUP ?? "empty";
if (!["cold", "compile", "upload", "empty"].includes(setup)) throw new Error("unknown walking setup");
const urban = ["street", "frustum", "walls", "lambert", "vertex", "economy", "regional"];
const paths = ["reference", "reduced", "plane", "surface", "adaptive", "minimum", "frozen", "relit",
  "trim", "scale", "small", ...urban];
if (path && (mode !== "impostor" || !paths.includes(path))) {
  throw new Error("moving path requires the distant actor session and a known representation");
}
const entry = inspection ?? (inspect ? "inspect-bodies.mjs" : webgl ? "body-worker.mjs" : "walk-worker.mjs");
let cache = new Uint8Array();
if (mode !== "joints" && (webgl || process.env.OSAGE_SKIN_AT_START !== "1")) {
  const rig = await walk(Uint8Array.from(animation).buffer);
  const frames = rig.grid(intervals);
  const clip = mode === "uniform" ? smallestUniform(rig, frames, tolerance[tier])
    : SkinClip.bake(frames, rig.bounds, tolerance[tier]);
  cache = clip.encode();
}
const output = await build({
  configFile: false, publicDir: false, logLevel: "error",
  define: { __OSAGE_CAMERA__: JSON.stringify(path), __OSAGE_TIER__: JSON.stringify(tier),
    __OSAGE_SETUP__: JSON.stringify(setup), __OSAGE_STATIC__: JSON.stringify(scenery) },
  build: {
    write: false, minify: false,
    lib: { entry: fileURLToPath(new URL(entry, import.meta.url)), formats: ["es"] },
  },
});
const files = (Array.isArray(output) ? output : [output]).flatMap((b) => b.output);
if (files.length !== 1 || files[0].type !== "chunk") throw new Error("expected a single worker module");
const modulePath = inspect ? "/client.mjs" : "/walk-worker.mjs";
const resources = new Map([
  [modulePath, { type: "text/javascript", body: files[0].code }],
  ["/walk.glb", { type: "model/gltf-binary", body: animation }],
  ["/walk.clip", { type: "application/octet-stream", body: cache }],
]);
if (["inspect-street.mjs", "inspect-daylight.mjs", "inspect-ready.mjs", "inspect-static.mjs"].includes(inspection) || urban.includes(path)) {
  const script = fileURLToPath(new URL("street-fixture.py", import.meta.url));
  const body = execFileSync("python3", ["-B", script], { maxBuffer: 4 * 1024 * 1024 });
  resources.set("/street.glb", { type: "model/gltf-binary", body });
}
const result = await launch(modulePath, resources, { webgl, inspect });
if (inspect) {
  const { png, ...evidence } = result;
  console.log(JSON.stringify(evidence));
  if (process.argv[3]) await writeFile(process.argv[3], Buffer.from(png.split(",")[1], "base64"), { flag: "wx" });
}
