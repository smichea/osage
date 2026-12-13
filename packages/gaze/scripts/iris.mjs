// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Fits the irises again in the pictures of the eyes a session kept, in
// several ways, and measures each as the bench would: what a change to the
// fit is worth, without the person sitting again.
//
//   node scripts/iris.mjs gaze-session-….json
//
// The session must have been made with "Keep small pictures of my eyes" on.

import { readFileSync } from "node:fs";
import { AT, landmark } from "../src/frame.ts";
import { refineIris } from "../src/iris.ts";
import { analyse } from "../src/session.ts";

const path = process.argv[2];
if (!path) {
  console.error("usage: node scripts/iris.mjs <gaze-session.json>");
  process.exit(2);
}
const log = JSON.parse(readFileSync(path, "utf8"));
const withEyes = log.frames.filter((frame) => frame.eyes?.length === 2).length;
if (!withEyes) {
  console.error("This session kept no pictures of the eyes.");
  process.exit(1);
}
const { width, height } = log.camera;
console.log(`${withEyes} of ${log.frames.length} frames kept their eyes; picture ${width}×${height}`);

const channels = {
  red: (b, i) => b[3 * i],
  green: (b, i) => b[3 * i + 1],
  blue: (b, i) => b[3 * i + 2],
  grey: (b, i) => 0.299 * b[3 * i] + 0.587 * b[3 * i + 1] + 0.114 * b[3 * i + 2],
};
const decoded = new Map();
const bytesOf = (crop) => {
  if (!decoded.has(crop)) decoded.set(crop, Uint8Array.from(atob(crop.rgb), (c) => c.charCodeAt(0)));
  return decoded.get(crop);
};

/** The landmark model's own circle for an eye, in pixels of the picture. */
function guessOf(frame, centre, ring) {
  const c = landmark(frame, centre);
  let r = 0;
  for (let k = 0; k < 4; k++) {
    const p = landmark(frame, ring + k);
    r += Math.hypot((p.x - c.x) * width, (p.y - c.y) * height) / 4;
  }
  return { x: c.x * width, y: c.y * height, r };
}

const EYES = [
  [AT.rightIris, AT.rightRing, AT.rightOuter, AT.rightInner],
  [AT.leftIris, AT.leftRing, AT.leftOuter, AT.leftInner],
];

/** The session with its irises fitted anew. */
function refit(channel, fixed) {
  const shares = [[], []];
  const fitOnce = (frame, radii) => {
    const out = [];
    for (let e = 0; e < 2; e++) {
      const crop = frame.eyes[e];
      const bytes = bytesOf(crop);
      const data = new Float32Array(crop.size * crop.size);
      for (let i = 0; i < data.length; i++) data[i] = channels[channel](bytes, i);
      const [centre, ring, outer, inner] = EYES[e];
      const guess = guessOf(frame, centre, ring);
      const a = landmark(frame, outer);
      const b = landmark(frame, inner);
      const eyeWidth = Math.hypot((a.x - b.x) * width, (a.y - b.y) * height);
      const r = radii ? radii[e] * eyeWidth : guess.r;
      const found = refineIris({ data, width: crop.size, height: crop.size }, { x: guess.x - crop.left, y: guess.y - crop.top, r }, { fixedRadius: !!radii });
      if (!radii) shares[e].push(found.r / eyeWidth);
      if (found.strength < 6) return null;
      out.push((crop.left + found.x) / width, (crop.top + found.y) / height);
    }
    return out;
  };
  const frames = log.frames.map((frame) => (frame.eyes?.length === 2 ? { ...frame, iris: fitOnce(frame, null) ?? undefined } : { ...frame, iris: undefined }));
  if (!fixed) return { ...log, frames };
  const radii = shares.map((s) => s.slice().sort((a, b) => a - b)[s.length >> 1]);
  return { ...log, frames: log.frames.map((frame) => (frame.eyes?.length === 2 ? { ...frame, iris: fitOnce(frame, radii) ?? undefined } : { ...frame, iris: undefined })) };
}

const row = (name, report, estimator) => {
  const fits = report.fits.filter((f) => f.estimator === estimator && f.points === 13);
  const f = fits[fits.length - 1];
  if (!f) return console.log(`${name.padEnd(34)} no fit`);
  const n = (v) => v.toFixed(2).padStart(6);
  console.log(`${name.padEnd(34)}${n(f.A.raw.accuracy.mean.cm)}${n(f.B.raw.accuracy.mean.cm)}   ${n(f.A.raw.spread.cm)}${n(f.A.raw.step.cm)}   ${n(f.A.filtered.accuracy.mean.cm)}${n(f.A.filtered.step.cm)}   ${(100 * f.A.raw.loss).toFixed(0).padStart(3)} %`);
};
console.log("13 targets, cm".padEnd(34) + "     A     B   spread  step   A filt. step   unread");
const asIs = analyse(log);
row("look (landmark model)", asIs, "look");
row("geometry (landmark model's iris)", asIs, "geometry");
row("refined, as the page fitted it", asIs, "refined");
for (const channel of Object.keys(channels)) {
  for (const fixed of [false, true]) row(`refitted: ${channel}, ${fixed ? "radius fixed" : "radius free"}`, analyse(refit(channel, fixed)), "refined");
}
