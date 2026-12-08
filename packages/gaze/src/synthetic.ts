// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// A simulated face before a simulated camera: two eyeballs in a head, a
// pinhole camera above the screen, and a person who looks at what they are
// shown. It stands in for the camera in the tests and in the bench's
// `?source=synthetic`, where the truth is known: the bench itself can be
// checked before any person sits before it. It is geometry, not a model of
// a landmark detector: its noise is plain, and real frames will be worse.

import { type FaceFrame, noFace, SHAPES } from "./frame.ts";
import { ASSUMED_PX_PER_CM, type Screen } from "./metrics.ts";
import { buildProtocol, DEFAULT_PROTOCOL, type ProtocolOptions, random, type Step } from "./protocol.ts";
import { SESSION_FORMAT, type SessionLog } from "./session.ts";

type Vec = [number, number, number];

const RAD = Math.PI / 180;
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scaled = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a: Vec): Vec => scaled(a, 1 / Math.hypot(a[0], a[1], a[2]));

/** Three columns: where the head's own x, y and z axes point. */
type Rotation = [Vec, Vec, Vec];

function rotation(yawDeg: number, pitchDeg: number, rollDeg: number): Rotation {
  const [cy, sy] = [Math.cos(yawDeg * RAD), Math.sin(yawDeg * RAD)];
  const [cp, sp] = [Math.cos(pitchDeg * RAD), Math.sin(pitchDeg * RAD)];
  const [cr, sr] = [Math.cos(rollDeg * RAD), Math.sin(rollDeg * RAD)];
  // Ry(yaw) · Rx(pitch) · Rz(roll), by columns.
  return [
    [cy * cr + sy * sp * sr, cp * sr, -sy * cr + cy * sp * sr],
    [-cy * sr + sy * sp * cr, cp * cr, sy * sr + cy * sp * cr],
    [sy * cp, -sp, cy * cp],
  ];
}

const turn = (r: Rotation, v: Vec): Vec => add(add(scaled(r[0], v[0]), scaled(r[1], v[1])), scaled(r[2], v[2]));
const unturn = (r: Rotation, v: Vec): Vec => [
  r[0][0] * v[0] + r[0][1] * v[1] + r[0][2] * v[2],
  r[1][0] * v[0] + r[1][1] * v[1] + r[1][2] * v[2],
  r[2][0] * v[0] + r[2][1] * v[1] + r[2][2] * v[2],
];

/** Where the head is and how it is turned. Centimetres from the screen's top left corner, z towards the person; degrees. */
export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
}

export interface SyntheticOptions {
  /** The screen, in centimetres. */
  widthCm: number;
  heightCm: number;
  /** The camera: how wide it sees, the shape of its image, and how far above the screen's top edge it sits. */
  horizontalFovDeg: number;
  aspect: number;
  cameraAboveCm: number;
  /** The person: between the eyes, the eyeball's radius, and how far the line of sight is from the eye's axis. */
  eyesApartCm: number;
  eyeRadiusCm: number;
  kappaDeg: [number, number];
  /** Noise of the landmarks, as a share of the distance between the eyes; of the blendshapes; of the head's turn and place. */
  jitter: number;
  shapeNoise: number;
  headJitterDeg: number;
  headJitterCm: number;
  /** How unsteady the eye is on a target, in degrees. */
  fixationDeg: number;
}

export const DEFAULT_SYNTHETIC: SyntheticOptions = {
  widthCm: 53,
  heightCm: 30,
  horizontalFovDeg: 60,
  aspect: 16 / 9,
  cameraAboveCm: 1,
  eyesApartCm: 6.3,
  eyeRadiusCm: 1.2,
  kappaDeg: [5, 1.5],
  jitter: 0.004,
  shapeNoise: 0.02,
  headJitterDeg: 0.15,
  headJitterCm: 0.05,
  fixationDeg: 0.15,
};

export class SyntheticFace {
  readonly options: SyntheticOptions;
  private readonly next: () => number;

  constructor(options: SyntheticOptions, seed: number) {
    this.options = options;
    this.next = random(seed);
  }

  /** A number from a bell curve of unit spread (Box–Muller). */
  private bell(): number {
    const u = Math.max(this.next(), 1e-12);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.next());
  }

  /**
   * One frame: the head at `pose`, the eyes on `target` (centimetres on the
   * screen). `blink` closes the eyes; the landmark model still answers then,
   * with an iris it cannot see.
   */
  frame(t: number, target: [number, number], pose: Pose, blink = false): FaceFrame {
    const o = this.options;
    const camera: Vec = [o.widthCm / 2, -o.cameraAboveCm, 0];
    const tanH = Math.tan((o.horizontalFovDeg * RAD) / 2);
    const tanV = tanH / o.aspect;
    const head: Vec = [pose.x, pose.y, pose.z];
    const r = rotation(pose.yaw, pose.pitch, pose.roll);
    const sigma = (o.jitter * o.eyesApartCm) / pose.z / (2 * tanH);

    const points: number[] = [];
    const put = (local: Vec, world?: Vec): void => {
      const p = sub(world ?? add(head, turn(r, local)), camera);
      // The camera faces the person: what is to their right is to its left.
      points.push(0.5 - p[0] / p[2] / (2 * tanH) + this.bell() * sigma, 0.5 + p[1] / p[2] / (2 * tanV) + this.bell() * sigma * o.aspect, (p[2] - (head[2] - camera[2])) / pose.z / (2 * tanH));
    };

    // The eye's own noise on its target, in centimetres on the screen.
    const unsteady = pose.z * Math.tan(o.fixationDeg * RAD);
    const aim: Vec = [target[0] + this.bell() * unsteady, target[1] + this.bell() * unsteady, 0];
    const looks: { h: number; v: number }[] = [];
    for (const side of [1, -1]) {
      // The person's right is the screen's right: they face it.
      const centre: Vec = [(side * o.eyesApartCm) / 2, 0, 1.0];
      const eye = add(head, turn(r, centre));
      const sight = unit(sub(aim, eye));
      // The eye's axis is off the line of sight by the angle kappa, towards the temple.
      const h = Math.atan2(sight[0], -sight[2]) + side * o.kappaDeg[0] * RAD;
      const v = Math.atan2(sight[1], Math.hypot(sight[0], sight[2])) + o.kappaDeg[1] * RAD;
      const axis: Vec = [Math.sin(h) * Math.cos(v), Math.sin(v), -Math.cos(h) * Math.cos(v)];
      const inHead = unturn(r, axis);
      const look = { h: Math.atan2(inHead[0], -inHead[2]), v: Math.asin(Math.max(-1, Math.min(1, inHead[1]))) };
      looks.push(look);
      const iris = add(eye, scaled(axis, o.eyeRadiusCm));

      put([centre[0] + side * 1.45, 0, 0.4]); // outer corner
      put([centre[0] - side * 1.45, 0.1, 0.2]); // inner corner
      // The lids follow the eye up and down.
      put([centre[0], -0.55 + 0.6 * Math.sin(look.v), -0.1]);
      put([centre[0], 0.5 + 0.3 * Math.sin(look.v), -0.05]);
      // A closed lid hides the iris: the model's guess wanders.
      const lost: Vec = blink ? [this.bell() * 0.4, 0.3 + this.bell() * 0.4, 0] : [0, 0, 0];
      put([0, 0, 0], add(iris, lost));
      for (const [dx, dy] of [
        [0.585, 0],
        [0, -0.585],
        [-0.585, 0],
        [0, 0.585],
      ]) {
        put([0, 0, 0], add(add(iris, lost), turn(r, [dx, dy, 0])));
      }
    }
    // The rigid face: nose tip, between the eyes, forehead, chin, right side, left side.
    put([0, 3.5, -2.2]);
    put([0, 0, -0.3]);
    put([0, -6, 0]);
    put([0, 11, 0.5]);
    put([7.2, 1.5, 6]);
    put([-7.2, 1.5, 6]);

    // Blendshapes: how far each eye is turned in the head, squashed a little, as a learnt estimate would be.
    const shape = (angle: number): number => Math.min(1, Math.max(0, Math.max(0, angle / (35 * RAD)) ** 0.85 + this.bell() * o.shapeNoise));
    const [right, left] = looks;
    const named: Record<(typeof SHAPES)[number], number> = {
      eyeBlinkLeft: blink ? 0.9 : Math.max(0, 0.05 + this.bell() * 0.02),
      eyeBlinkRight: blink ? 0.9 : Math.max(0, 0.05 + this.bell() * 0.02),
      eyeLookDownLeft: shape(left.v),
      eyeLookDownRight: shape(right.v),
      eyeLookInLeft: shape(left.h),
      eyeLookInRight: shape(-right.h),
      eyeLookOutLeft: shape(-left.h),
      eyeLookOutRight: shape(right.h),
      eyeLookUpLeft: shape(-left.v),
      eyeLookUpRight: shape(-right.v),
    };

    const noisy = rotation(pose.yaw + this.bell() * o.headJitterDeg, pose.pitch + this.bell() * o.headJitterDeg, pose.roll + this.bell() * o.headJitterDeg);
    const place = sub(head, camera).map((c) => c + this.bell() * o.headJitterCm) as Vec;
    return {
      t,
      face: true,
      points,
      shapes: SHAPES.map((name) => named[name]),
      head: [...noisy[0], 0, ...noisy[1], 0, ...noisy[2], 0, ...place, 1],
    };
  }
}

/** How the simulated person behaves through a session. */
export interface Behaviour {
  /** Pointing with the eyes, or with the nose. */
  mode: "gaze" | "head";
  /** Where the head rests, and where it rests after the person has moved it about. */
  rest: Pose;
  restAfter: Pose;
  /** How long the eye takes to leave for a new dot, in milliseconds. */
  reactionMs: number;
  /** A blink every so often, this long. Zero for none. */
  blinkEveryMs: number;
  blinkMs: number;
  /** The share of frames in which the camera finds no face. */
  faceLost: number;
  framesPerSecond: number;
}

export const restAt = (options: SyntheticOptions, distanceCm: number): Pose => ({ x: options.widthCm / 2, y: options.heightCm * 0.4, z: distanceCm, yaw: 0, pitch: 0, roll: 0 });

export function defaultBehaviour(options: SyntheticOptions, distanceCm = 60): Behaviour {
  const rest = restAt(options, distanceCm);
  return {
    mode: "gaze",
    rest,
    // Nobody comes back to where they were.
    restAfter: { ...rest, x: rest.x + 2, z: rest.z - 3, yaw: 3, pitch: -2 },
    reactionMs: 250,
    blinkEveryMs: 4000,
    blinkMs: 150,
    faceLost: 0,
    framesPerSecond: 30,
  };
}

export interface SimulateOptions {
  seed?: number;
  synthetic?: Partial<SyntheticOptions>;
  behaviour?: Partial<Behaviour>;
  protocol?: ProtocolOptions;
  distanceCm?: number;
}

/** What the six prompts of the head-moving step do to the head, at their fullest. */
const EXCURSIONS: Partial<Pose>[] = [{ yaw: -15 }, { yaw: 15 }, { pitch: -10 }, { pitch: 10 }, { z: -8 }, { z: 8 }];

/** A whole session of the bench with the simulated person, as the page would log it. */
export function simulateSession(options: SimulateOptions = {}): SessionLog {
  const seed = options.seed ?? 1;
  const synthetic = { ...DEFAULT_SYNTHETIC, ...options.synthetic };
  const distanceCm = options.distanceCm ?? 60;
  const behaviour = { ...defaultBehaviour(synthetic, distanceCm), ...options.behaviour };
  const face = new SyntheticFace(synthetic, seed);
  const chance = random(seed ^ 0x9e3779b9);
  const steps = buildProtocol(seed, options.protocol ?? DEFAULT_PROTOCOL);

  const pxPerCm = ASSUMED_PX_PER_CM;
  const screen: Screen = {
    widthPx: Math.round(synthetic.widthCm * pxPerCm),
    heightPx: Math.round(synthetic.heightCm * pxPerCm),
    pxPerCm,
    pxPerCmFrom: "assumed",
    distanceCm,
  };

  const events: SessionLog["events"] = [];
  let at = 1000;
  for (let i = 0; i < steps.length; i++) {
    events.push({ step: i, t: at });
    at += steps[i].ms;
  }
  const end = at;

  const frames: FaceFrame[] = [];
  const middle: [number, number] = [synthetic.widthCm / 2, synthetic.heightCm / 2];
  let looking = middle;
  let moves = 0;
  for (let t = 0; t < end; t += 1000 / behaviour.framesPerSecond) {
    // The step on screen at t.
    let index = -1;
    for (let i = 0; i < events.length; i++) if (events[i].t <= t) index = i;
    const step: Step | undefined = steps[index];
    const since = index >= 0 ? t - events[index].t : 0;

    let pose = moves >= EXCURSIONS.length ? behaviour.restAfter : behaviour.rest;
    if (step?.kind === "dot") {
      if (since >= behaviour.reactionMs) looking = [step.x * synthetic.widthCm, step.y * synthetic.heightCm];
    } else if (step?.kind === "move") {
      const which = steps.slice(0, index + 1).filter((s) => s.kind === "move").length - 1;
      moves = which + 1;
      looking = middle;
      // Out and back, smoothly; the last move ends where the head will rest from now on.
      const swing = Math.sin((Math.PI * since) / step.ms) ** 2;
      const towards = which === EXCURSIONS.length - 1 ? since / step.ms : 0;
      const excursion = EXCURSIONS[which] ?? {};
      pose = { ...behaviour.rest };
      for (const key of ["x", "y", "z", "yaw", "pitch", "roll"] as const) {
        pose[key] += (excursion[key] ?? 0) * swing + (behaviour.restAfter[key] - behaviour.rest[key]) * towards;
      }
    }
    // A head is never quite still.
    pose = { ...pose, x: pose.x + 0.3 * Math.sin(t / 1700), y: pose.y + 0.2 * Math.sin(t / 2300), yaw: pose.yaw + 0.5 * Math.sin(t / 1900), pitch: pose.pitch + 0.4 * Math.sin(t / 2700) };
    if (behaviour.mode === "head") {
      // The nose does most of the pointing, the eyes the rest.
      const dx = looking[0] - pose.x;
      const dy = looking[1] - pose.y;
      pose = { ...pose, yaw: pose.yaw - 0.8 * Math.atan2(dx, pose.z) / RAD, pitch: pose.pitch + 0.8 * Math.atan2(dy, pose.z) / RAD };
    }

    if (chance() < behaviour.faceLost) {
      frames.push(noFace(t));
      continue;
    }
    const blink = behaviour.blinkEveryMs > 0 && t % behaviour.blinkEveryMs < behaviour.blinkMs && t > behaviour.blinkMs;
    frames.push(face.frame(t, looking, pose, blink));
  }

  return {
    format: SESSION_FORMAT,
    startedAt: "synthetic",
    mode: behaviour.mode,
    source: "synthetic",
    screen,
    camera: { width: Math.round(720 * synthetic.aspect), height: 720 },
    person: { glasses: null, notes: `simulated person, seed ${seed}` },
    agent: "synthetic",
    protocol: { seed, steps },
    events,
    frames,
  };
}
