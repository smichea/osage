// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The task a person does before the bench: look at dots. Calibration, a
// first validation, a while of moving the head, a second validation whose
// difference from the first is the drift (research/14, "Oracle").

export type Block = "calibration" | "validationA" | "validationB";

export interface DotStep {
  kind: "dot";
  block: Block;
  /** The target's number within its block's layout, the same from run to run. */
  id: number;
  /** Where the dot is, as fractions of the screen's width and height. */
  x: number;
  y: number;
  ms: number;
}

export interface MoveStep {
  kind: "move";
  /** What the person is asked to do. */
  prompt: string;
  ms: number;
}

/** Words on the screen with nothing to do yet: time to read what comes next. */
export interface PauseStep {
  kind: "pause";
  prompt: string;
  ms: number;
}

export type Step = DotStep | MoveStep | PauseStep;

export interface ProtocolOptions {
  /** How long each dot stays, in milliseconds. */
  dotMs: number;
  /** How long the person moves their head between the validations: the six movements together. Nought: no movement is asked, and the second validation follows the first. */
  moveMs: number;
}

// Eight seconds a movement: five seconds were too few to read the words, move and come back.
export const DEFAULT_PROTOCOL: ProtocolOptions = { dotMs: 2000, moveMs: 48000 };

/** The share of a movement spent going; the rest is for coming back. */
export const MOVE_OUT = 0.6;

/** The words before the movements, and the words before the dots come back. */
export const BEFORE_MOVES_MS = 5000;
export const BEFORE_DOTS_MS = 4000;

/** The start of each dot is left out of the figures: the eye is still on its way. */
export const SETTLE_MS = 500;

/**
 * Calibration targets, ordered so that the first 5, the first 9 and all 13
 * each cover the screen: the centre and the corners, then the middles of the
 * sides, then four in between.
 */
export const CALIBRATION: readonly [number, number][] = [
  [0.5, 0.5],
  [0.1, 0.1],
  [0.9, 0.1],
  [0.1, 0.9],
  [0.9, 0.9],
  [0.5, 0.1],
  [0.1, 0.5],
  [0.9, 0.5],
  [0.5, 0.9],
  [0.3, 0.3],
  [0.7, 0.3],
  [0.3, 0.7],
  [0.7, 0.7],
];

/** How many of the calibration targets each reported fit uses. */
export const BUDGETS = [5, 9, 13] as const;

/** Validation targets: none where a calibration target is. */
export const VALIDATION: readonly [number, number][] = [
  [0.2, 0.2],
  [0.5, 0.2],
  [0.8, 0.2],
  [0.2, 0.5],
  [0.4, 0.6],
  [0.8, 0.5],
  [0.2, 0.8],
  [0.5, 0.8],
  [0.8, 0.8],
];

const MOVES = ["Turn your head to the left", "Turn your head to the right", "Look up with your head", "Look down with your head", "Lean towards the screen", "Lean back"];

/** A repeatable source of numbers from 0 to 1 (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: T[], next: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** The steps of a session. The same seed gives the same order of dots. */
export function buildProtocol(seed: number, options: ProtocolOptions = DEFAULT_PROTOCOL): Step[] {
  const next = random(seed);
  const dots = (block: Block, layout: readonly [number, number][]): DotStep[] =>
    shuffled(
      layout.map(([x, y], id): DotStep => ({ kind: "dot", block, id, x, y, ms: options.dotMs })),
      next,
    );
  const each = options.moveMs / MOVES.length;
  if (options.moveMs <= 0) return [...dots("calibration", CALIBRATION), ...dots("validationA", VALIDATION), ...dots("validationB", VALIDATION)];
  return [
    ...dots("calibration", CALIBRATION),
    ...dots("validationA", VALIDATION),
    { kind: "pause", prompt: "Next: six movements of the head, one at a time. There is no dot to look at.", ms: BEFORE_MOVES_MS },
    ...MOVES.map((prompt): MoveStep => ({ kind: "move", prompt, ms: each })),
    { kind: "pause", prompt: "Sit as you were: the dots come back.", ms: BEFORE_DOTS_MS },
    ...dots("validationB", VALIDATION),
  ];
}

export const protocolMs = (steps: Step[]): number => steps.reduce((sum, step) => sum + step.ms, 0);
