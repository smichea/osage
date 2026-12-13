// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The centre of an iris found to a fraction of a pixel in the camera's own
// picture. The landmark model works on a small copy of the face and places
// the iris to a pixel or so of that copy; a degree of gaze moves the iris by
// about a fifth of a millimetre, half a pixel of a webcam. Here a circle is
// fitted to the edge between the iris and the white of the eye, at the
// picture's full resolution (the operator of Daugman's "High confidence
// visual recognition of persons by a test of statistical independence",
// 1993, kept to the sides of the iris, which the lids leave bare).

export interface Grey {
  /** One number a pixel, row after row, the darker the smaller. */
  data: ArrayLike<number>;
  width: number;
  height: number;
}

/** The square of the camera's picture around one eye, as the page may keep it when the person asks. */
export interface EyeCrop {
  /** Where the square is in the picture, in pixels, and its side. */
  left: number;
  top: number;
  size: number;
  /** Its pixels, red, green and blue, row after row, in base64. */
  rgb: string;
}

/** The red of a kept square, as the fit reads it: skin and lids are bright in it, irises dark. */
export function redOf(crop: EyeCrop): Grey {
  const bytes = Uint8Array.from(atob(crop.rgb), (c) => c.charCodeAt(0));
  const data = new Float32Array(crop.size * crop.size);
  for (let i = 0; i < data.length; i++) data[i] = bytes[3 * i];
  return { data, width: crop.size, height: crop.size };
}

export interface Circle {
  x: number;
  y: number;
  r: number;
}

function sample(image: Grey, x: number, y: number): number {
  // A pixel's value is that of its middle: pixel 0 covers 0 to 1 and stands at 0.5.
  const cx = Math.min(image.width - 1.001, Math.max(0, x - 0.5));
  const cy = Math.min(image.height - 1.001, Math.max(0, y - 0.5));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const fx = cx - x0;
  const fy = cy - y0;
  const i = y0 * image.width + x0;
  const d = image.data;
  return (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + image.width] * (1 - fx) + d[i + image.width + 1] * fx) * fy;
}

/** The directions in which the edge is looked for: the two sides of the iris, a little below more than above, where the upper lid comes down. */
const RAYS: { cos: number; sin: number }[] = [];
for (let degrees = -30; degrees <= 50; degrees += 5) {
  const angle = (degrees * Math.PI) / 180;
  RAYS.push({ cos: Math.cos(angle), sin: Math.sin(angle) }, { cos: -Math.cos(angle), sin: Math.sin(angle) });
}

/** A glint is a step far larger than iris to white: no single ray may weigh more than this. */
const STEP_LIMIT = 160;

/** The narrowest step across the edge that is compared, in pixels: narrower only measures noise. */
const FINEST = 1;

/**
 * How much brighter the picture is a `margin` outside a circle than as far
 * inside it, along the sides. A wide margin sees the edge from far and does
 * not say where it is; a narrow one is highest on the edge itself.
 */
export function edgeStrength(image: Grey, circle: Circle, margin = FINEST): number {
  let sum = 0;
  for (const ray of RAYS) {
    const outside = sample(image, circle.x + (circle.r + margin) * ray.cos, circle.y + (circle.r + margin) * ray.sin);
    const inside = sample(image, circle.x + (circle.r - margin) * ray.cos, circle.y + (circle.r - margin) * ray.sin);
    sum += Math.max(-STEP_LIMIT, Math.min(STEP_LIMIT, outside - inside));
  }
  return sum / RAYS.length;
}

/**
 * The circle of the iris, from a guess that is within a third of a radius or
 * so. Climbs to the strongest edge in steps that halve, down to a twentieth
 * of a pixel. Answers the circle and the strength of its edge: a low
 * strength is an eye that was not there to be found.
 */
export function refineIris(image: Grey, guess: Circle, options: { fixedRadius?: boolean } = {}): Circle & { strength: number } {
  // An iris has one size: once it is known, only its place is looked for, and the fit has less to get wrong.
  const moves = options.fixedRadius
    ? [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]
    : [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  let best = { ...guess };
  let strength = 0;
  for (let step = Math.max(0.5, guess.r * 0.15); step >= 0.05; step /= 2) {
    // Far steps look through a wide margin, near ones through a narrow one.
    const margin = Math.max(FINEST, 1.5 * step);
    strength = edgeStrength(image, best, margin);
    for (let moved = true, rounds = 0; moved && rounds < 12; rounds++) {
      moved = false;
      for (const [dx, dy, dr] of moves) {
        const next = { x: best.x + dx * step, y: best.y + dy * step, r: best.r + dr * step };
        // An iris does not change size from one guess to its answer by more than a third.
        if (next.r < guess.r * 0.67 || next.r > guess.r * 1.5) continue;
        const s = edgeStrength(image, next, margin);
        if (s > strength) {
          best = next;
          strength = s;
          moved = true;
        }
      }
    }
  }
  return { ...best, strength: edgeStrength(image, best) };
}
