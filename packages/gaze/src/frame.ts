// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// What osage keeps of one camera frame: coordinates of a few points of the
// face, never its pixels. A source of frames (the camera with a landmark
// model, or the simulated face of the tests) fills this; everything else in
// the package reads it.

export interface Point {
  x: number;
  y: number;
}

/**
 * The landmarks kept, as indices into the 478 points of MediaPipe's face mesh
 * (mediapipe/python/solutions/face_mesh_connections.py). "Left" and "right"
 * are the person's own, as in that file.
 */
export const KEPT = [
  // Right eye: outer corner, inner corner, upper lid, lower lid, iris centre, iris ring.
  33, 133, 159, 145, 468, 469, 470, 471, 472,
  // Left eye, in the same order.
  263, 362, 386, 374, 473, 474, 475, 476, 477,
  // The rigid face: nose tip, between the eyes, forehead, chin, right side, left side.
  1, 168, 10, 152, 234, 454,
] as const;

/** Where each kept landmark sits in `FaceFrame.points` (times three). */
export const AT = {
  rightOuter: 0,
  rightInner: 1,
  rightUpper: 2,
  rightLower: 3,
  rightIris: 4,
  rightRing: 5, // to 8
  leftOuter: 9,
  leftInner: 10,
  leftUpper: 11,
  leftLower: 12,
  leftIris: 13,
  leftRing: 14, // to 17
  nose: 18,
  bridge: 19,
  forehead: 20,
  chin: 21,
  rightSide: 22,
  leftSide: 23,
} as const;

/**
 * The blendshapes kept, by the names of MediaPipe's face landmarker
 * (face_blendshapes_graph.cc): the two blinks, then the eight looks.
 */
export const SHAPES = [
  "eyeBlinkLeft",
  "eyeBlinkRight",
  "eyeLookDownLeft",
  "eyeLookDownRight",
  "eyeLookInLeft",
  "eyeLookInRight",
  "eyeLookOutLeft",
  "eyeLookOutRight",
  "eyeLookUpLeft",
  "eyeLookUpRight",
] as const;

export interface FaceFrame {
  /** Milliseconds on the page's clock when the landmarks of the frame were ready. */
  t: number;
  /** Whether a face was found. Without one, the arrays below are empty. */
  face: boolean;
  /** The kept landmarks, x y z each, in the order of `KEPT`; x and y from 0 to 1 across the image. */
  points: number[];
  /** The kept blendshapes, in the order of `SHAPES`, each from 0 to 1. */
  shapes: number[];
  /** The head's place before the camera: a 4×4 matrix by columns, lengths in centimetres. */
  head: number[];
  /**
   * The centres of the two irises fitted in the camera's own picture
   * (`iris.ts`): right x and y, left x and y, as fractions of the picture
   * like the landmarks. Absent where the fit was not made or found no edge.
   */
  iris?: number[];
  /**
   * The squares of the picture around the right eye and the left, kept only
   * when the person asked for it: pictures of their eyes, for working on the
   * fit away from the camera.
   */
  eyes?: import("./iris.ts").EyeCrop[];
  /** How wide an eye is in the camera's picture, corner to corner, in pixels: the mean of the two. */
  eyePx?: number;
  /**
   * Set on a frame whose landmarks are those of an earlier picture, by this
   * many milliseconds: only its irises were fitted anew, in its own picture.
   * The landmark model is slow; the fit is not.
   */
  stale?: number;
  /** Milliseconds spent finding the landmarks of this frame. */
  cost?: number;
  /** Milliseconds between the camera taking the frame and its landmarks being ready, where the browser tells. */
  age?: number;
}

export function landmark(frame: FaceFrame, at: number): { x: number; y: number; z: number } {
  const i = at * 3;
  return { x: frame.points[i], y: frame.points[i + 1], z: frame.points[i + 2] };
}

export const noFace = (t: number): FaceFrame => ({ t, face: false, points: [], shapes: [], head: [] });
