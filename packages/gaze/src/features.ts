// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The baselines of the bench: what each one reads of a frame before a
// calibrated regression turns it into a point of the screen. None needs a
// model trained on gaze data (research/14, phase 0).

import { AT, type FaceFrame, landmark } from "./frame.ts";

export interface Estimator {
  name: string;
  /** What the estimator reads. */
  about: string;
  /** The numbers the regression is fed, or null when the frame cannot be read. */
  features(frame: FaceFrame, aspect: number): number[] | null;
}

/**
 * A blink above this hides the iris: the eyes cannot be read. Lowered lids
 * also raise the score: in the first session measured on a person, looking at
 * the bottom of the screen held it near 0.5 for whole targets, and 0.5 threw
 * away 13 % of the frames, every one of them a target of the bottom rows;
 * only 0.4 % of the frames passed 0.7.
 */
export const BLINK = 0.7;

/** The head's place and turn: where its forward and sideways axes point, and where it is. */
export function headFeatures(frame: FaceFrame): number[] | null {
  if (!frame.face || frame.head.length !== 16) return null;
  const m = frame.head;
  // Columns of the rotation: 0-2 the head's x axis, 8-10 its forward axis.
  // Direction cosines turn smoothly; angles would wrap.
  return [m[8], m[9], m[1], m[12] / 10, m[13] / 10, m[14] / 10];
}

function eyesOpen(frame: FaceFrame): boolean {
  return frame.face && frame.shapes.length >= 10 && frame.shapes[0] < BLINK && frame.shapes[1] < BLINK;
}

/** The eight "look" blendshapes, as the landmark model gives them. */
export function lookFeatures(frame: FaceFrame): number[] | null {
  if (!eyesOpen(frame)) return null;
  return frame.shapes.slice(2, 10);
}

/**
 * One eye, in its own frame: the iris centre from the middle of the two
 * corners, along the line of the corners and across it, in eye widths; and
 * how far the lids are apart. Turning or moving the head in the image plane
 * leaves these unchanged; they are the eye in the head, not the eye in the image.
 */
function eye(frame: FaceFrame, aspect: number, outer: number, inner: number, upper: number, lower: number, iris: number, fitted?: { x: number; y: number }): number[] | null {
  const a = landmark(frame, outer);
  const b = landmark(frame, inner);
  const c = fitted ?? landmark(frame, iris);
  const top = landmark(frame, upper);
  const bottom = landmark(frame, lower);
  // Image coordinates share one unit once x is scaled by the aspect ratio.
  const ex = (b.x - a.x) * aspect;
  const ey = b.y - a.y;
  const width = Math.hypot(ex, ey);
  if (!(width > 1e-4)) return null;
  const ux = ex / width;
  const uy = ey / width;
  const dx = (c.x - (a.x + b.x) / 2) * aspect;
  const dy = c.y - (a.y + b.y) / 2;
  const along = (dx * ux + dy * uy) / width;
  const across = (-dx * uy + dy * ux) / width;
  // An iris outside its own eye is a landmark gone wrong, not a look.
  if (Math.abs(along) > 0.75 || Math.abs(across) > 0.75) return null;
  const lid = Math.hypot((top.x - bottom.x) * aspect, top.y - bottom.y) / width;
  return [along, across, lid];
}

export function geometryFeatures(frame: FaceFrame, aspect: number): number[] | null {
  if (!eyesOpen(frame) || frame.points.length < 54) return null;
  const right = eye(frame, aspect, AT.rightOuter, AT.rightInner, AT.rightUpper, AT.rightLower, AT.rightIris);
  const left = eye(frame, aspect, AT.leftOuter, AT.leftInner, AT.leftUpper, AT.leftLower, AT.leftIris);
  if (!right || !left) return null;
  return [...right, ...left];
}

/** The same, with the iris centres fitted in the camera's own picture where the landmark model's were. */
export function refinedFeatures(frame: FaceFrame, aspect: number): number[] | null {
  if (!eyesOpen(frame) || frame.points.length < 54 || frame.iris?.length !== 4) return null;
  const right = eye(frame, aspect, AT.rightOuter, AT.rightInner, AT.rightUpper, AT.rightLower, AT.rightIris, { x: frame.iris[0], y: frame.iris[1] });
  const left = eye(frame, aspect, AT.leftOuter, AT.leftInner, AT.leftUpper, AT.leftLower, AT.leftIris, { x: frame.iris[2], y: frame.iris[3] });
  if (!right || !left) return null;
  return [...right, ...left];
}

const LOOKS = 8;

/**
 * All that is read of the eyes, for what learns from clicks: the eye-look
 * blendshapes, then the irises in their eyes — fitted in the picture when
 * they were, the landmark model's otherwise. The two err differently (the
 * blendshapes are steady and bent, the fitted irises true and shaky): on 247
 * clicks of a person who moved their head, a model given both missed the
 * clicks it had not seen by 2.4 cm, and by 2.75 cm given the better one alone.
 */
export function eyesRead(frame: FaceFrame, aspect: number): number[] | null {
  return join(lookFeatures(frame), refinedFeatures(frame, aspect) ?? geometryFeatures(frame, aspect));
}

function withProducts(values: number[]): number[] {
  const out = values.slice();
  for (let i = 0; i < values.length; i++) for (let j = i; j < values.length; j++) out.push(values[i] * values[j]);
  return out;
}

/**
 * `eyesRead` with the squares and products within each of its two parts:
 * neither reading is a straight line of where the eyes look. The products of
 * one part with the other only gave the fit more to go wrong with.
 */
export function eyesCurved(read: number[]): number[] {
  return [...withProducts(read.slice(0, LOOKS)), ...withProducts(read.slice(LOOKS))];
}

/** The head's place and turn with their squares and products. */
export function headCurved(head: number[]): number[] {
  return withProducts(head);
}

/** Products of the two irises' offsets: a look far to the side is not a straight line of the offset. */
function squares(geometry: number[]): number[] {
  const along = (geometry[0] + geometry[3]) / 2;
  const across = (geometry[1] + geometry[4]) / 2;
  return [along * along, along * across, across * across];
}

function join(...parts: (number[] | null)[]): number[] | null {
  const all: number[] = [];
  for (const part of parts) {
    if (!part) return null;
    all.push(...part);
  }
  return all;
}

export const ESTIMATORS: Estimator[] = [
  {
    name: "head",
    about: "the head's turn and place alone",
    features: (frame) => headFeatures(frame),
  },
  {
    name: "look",
    about: "the landmark model's eight eye-look blendshapes",
    features: (frame) => lookFeatures(frame),
  },
  {
    name: "look+head",
    about: "the eye-look blendshapes and the head",
    features: (frame) => join(lookFeatures(frame), headFeatures(frame)),
  },
  {
    name: "geometry",
    about: "each iris from the middle of its eye's corners, in eye widths",
    features: (frame, aspect) => {
      const g = geometryFeatures(frame, aspect);
      return g && [...g, ...squares(g)];
    },
  },
  {
    name: "refined",
    about: "the same, with each iris fitted to a fraction of a pixel in the camera's own picture",
    features: (frame, aspect) => {
      const g = refinedFeatures(frame, aspect);
      return g && [...g, ...squares(g)];
    },
  },
  {
    name: "geometry+head",
    about: "the irises in their eyes and the head",
    features: (frame, aspect) => {
      const g = geometryFeatures(frame, aspect);
      return g && join([...g, ...squares(g)], headFeatures(frame));
    },
  },
];

/**
 * How far the eyes are from the camera, from the size of the iris in the
 * image: a human iris is 11.7 mm across, within half a millimetre (MediaPipe
 * Iris). It needs the camera's field of view, which a browser does not tell:
 * the figure is as good as the angle assumed.
 */
export function irisDistanceCm(frame: FaceFrame, aspect: number, horizontalFovDeg: number): number | null {
  if (!frame.face || frame.points.length < 54) return null;
  const across = (ring: number): number => {
    const p = [0, 1, 2, 3].map((k) => landmark(frame, ring + k));
    const d = (a: number, b: number) => Math.hypot((p[a].x - p[b].x) * aspect, p[a].y - p[b].y);
    return (d(0, 2) + d(1, 3)) / 2;
  };
  // In units of the image's height, as the features are.
  const iris = (across(AT.rightRing) + across(AT.leftRing)) / 2;
  if (!(iris > 1e-5)) return null;
  const focal = aspect / 2 / Math.tan((horizontalFovDeg * Math.PI) / 360);
  return (focal * 1.17) / iris;
}
