// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The drift of a calibration, measured: a person clicks on a cross they are
// looking at, again and again, while the camera's frames are kept. Each
// click says where the eyes were; the model's answer for the frames around
// it says where the model thought they were. The difference, click after
// click, is the drift, and the head's place at each click is what it is
// compared with.

import { ESTIMATORS, eyesCurved, eyesRead, headCurved, headFeatures } from "./features.ts";
import type { FaceFrame, Point } from "./frame.ts";
import { mean, median, type Screen, toCm, toDeg } from "./metrics.ts";
import { fitRidge, fitRidgeChoosing, predict, type RidgeModel } from "./ridge.ts";

export const DRIFT_FORMAT = "osage-gaze-drift/1";

export interface DriftRecording {
  format: typeof DRIFT_FORMAT;
  startedAt: string;
  estimator: string;
  /** The calibration's model as it was fitted: no later centring is in it. */
  model: RidgeModel;
  screen: Screen;
  camera: { width: number; height: number };
  /** Every frame of the camera while the recording ran. */
  frames: FaceFrame[];
  /** Each click: when, and where the cross was, in pixels of the calibration's screen. */
  clicks: { t: number; x: number; y: number }[];
  /** When the person centred the model again by looking at the middle. */
  recentres: number[];
  /** The lessons the page started from: the calibration's dots, and the clicks kept from earlier. Absent from older recordings. */
  seen?: Lesson[];
}

/**
 * The frames that count for a click: the eye is on the cross before the
 * finger moves and leaves it as the button goes down. On 206 clicks of a
 * person, the half second that ends a tenth of a second before the click
 * told the eyes' place best; the frames after the click told it worst.
 */
export const CLICK_WINDOW_MS: readonly [number, number] = [-600, -100];

export const HEAD_NAMES = ["head forward, sideways", "head forward, up or down", "head tilt", "head left or right (cm/10)", "head up or down (cm/10)", "head near or far (cm/10)"];

export interface ClickSample {
  t: number;
  target: Point;
  /** The model's answer, averaged over the click's frames. */
  answer: Point;
  /** Target less answer, in pixels: what should have been added. */
  error: Point;
  /** The head at the click, as `headFeatures` gives it. */
  head: number[];
  /** What the estimator read of the eyes at the click: the mean of its features. */
  features: number[];
  /** All that was read of the eyes at the click, as `eyesRead` gives it: what the clicks' lessons are made of. */
  read: number[];
  frames: number;
}

/** One sample a click, for the clicks around which the eyes and the head were read. */
export function clickSamples(recording: DriftRecording): ClickSample[] {
  const estimator = ESTIMATORS.find((e) => e.name === recording.estimator);
  if (!estimator) throw new Error(`drift: no estimator named "${recording.estimator}"`);
  const aspect = recording.camera.width / recording.camera.height;
  const out: ClickSample[] = [];
  for (const click of recording.clicks) {
    const answers: Point[] = [];
    const heads: number[][] = [];
    const eyes: number[][] = [];
    const reads: number[][] = [];
    for (const frame of recording.frames) {
      if (frame.t < click.t + CLICK_WINDOW_MS[0] || frame.t > click.t + CLICK_WINDOW_MS[1]) continue;
      const features = estimator.features(frame, aspect);
      const head = headFeatures(frame);
      const read = eyesRead(frame, aspect);
      if (!features || !head || !read) continue;
      const p = predict(recording.model, features);
      answers.push({ x: p[0], y: p[1] });
      heads.push(head);
      eyes.push(features);
      reads.push(read);
    }
    if (!answers.length) continue;
    const answer = { x: mean(answers.map((a) => a.x)), y: mean(answers.map((a) => a.y)) };
    out.push({
      t: click.t,
      target: { x: click.x, y: click.y },
      answer,
      error: { x: click.x - answer.x, y: click.y - answer.y },
      head: heads[0].map((_, i) => mean(heads.map((h) => h[i]))),
      features: eyes[0].map((_, i) => mean(eyes.map((f) => f[i]))),
      read: reads[0].map((_, i) => mean(reads.map((f) => f[i]))),
      frames: answers.length,
    });
  }
  return out;
}

/** How closely two series move together, from -1 to 1; nought when either does not move. */
export function correlation(a: number[], b: number[]): number {
  const ma = mean(a);
  const mb = mean(b);
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += (a[i] - ma) * (b[i] - mb);
    aa += (a[i] - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
}

/** A correction learnt from clicks: the error to expect for a head held so. */
export interface Corrector {
  model: RidgeModel;
}

export const CORRECTOR_LAMBDA = 0.1;
/** Fewer clicks than this teach nothing about six numbers of the head. */
export const CORRECTOR_MIN_CLICKS = 10;

export function fitCorrector(samples: ClickSample[], lambda = CORRECTOR_LAMBDA): Corrector {
  return {
    model: fitRidge(
      samples.map((s) => s.head),
      samples.map((s) => [s.error.x, s.error.y]),
      lambda,
    ),
  };
}

/** What to add to the model's answer when the head is held so. */
export function correction(corrector: Corrector, head: number[]): Point {
  const p = predict(corrector.model, head);
  return { x: p[0], y: p[1] };
}

/**
 * What one click teaches: all that was read of the eyes (`eyesRead`) and the
 * head, where the cross was, and what the calibration missed it by, in pixels.
 */
export interface Lesson {
  features: number[];
  head: number[];
  target: Point;
  error: Point;
}

/** Until this many clicks, the calibration's answer moved by the mean miss of the last few: too few to tell what the miss follows. */
export const LEARN_FROM = 8;
/** From this many clicks, the squares and products of what is read of the eyes are learnt from too. */
export const CURVED_FROM = 25;
/** From this many, the head's squares and products, and the products of the eyes with the head: what turning the head does to the reading of the eyes. */
export const CROSSED_FROM = 60;
/** The strictness is chosen again every so many clicks, and kept in between: choosing costs ten fits and more. */
export const CHOOSE_EVERY = 10;
const STRICTNESSES = [1e-1, 1, 10];
/**
 * The least spread each number of the head is taken to have in the fit:
 * 0.03 of a direction cosine is 1.7°, 0.05 is half a centimetre. A head that
 * stayed in place through the lessons so far has only its jitter to show,
 * and a fit that reads the jitter as signal answers wildly when the head
 * does move. On 247 clicks of a person who began to turn their head after
 * the thirtieth, the floor took the miss of clicks 25 to 60 from 4.8 cm to
 * 2.5 cm, and of all of them from 3.0 cm to 2.5 cm.
 */
export const HEAD_FLOOR = [0.03, 0.03, 0.03, 0.05, 0.05, 0.05];
/** A lesson was taken with the head moved when one of its numbers is this many floors from its middle value. */
const MOVED_BY = 1.5;
/** The products of the eyes with the head are fitted once this many lessons were taken with the head moved: the dots of a calibration, the head still, say nothing of them. */
export const MOVED_FROM = 40;

function spreads(rows: number[][]): number[] {
  return rows[0].map((_, i) => {
    const middle = mean(rows.map((row) => row[i]));
    return Math.sqrt(mean(rows.map((row) => (row[i] - middle) ** 2)));
  });
}

function moved(lessons: Lesson[]): number {
  const middle = lessons[0].head.map((_, i) => median(lessons.map((l) => l.head[i])));
  return lessons.filter((l) => l.head.some((value, i) => Math.abs(value - middle[i]) > MOVED_BY * HEAD_FLOOR[i])).length;
}
const LAST_FEW = 5;
/** The clicks kept: older ones were made by a person sitting otherwise. */
export const LESSONS_KEPT = 300;

type Shape = (read: number[], head: number[]) => number[];
/**
 * What the clicks' places are fitted from, richer as the clicks come.
 * Measured on 247 clicks of a person who turned their head by 17° and 26°
 * and tilted it, hardly moving its place (a centimetre or so), each click
 * answered from the ones before it: 4.1 cm
 * with the fitted irises curved and the head on a straight line, 3.0 cm with
 * these three steps, 2.4 to 2.6 cm past the hundredth click; 2.5 cm for
 * all of them with the floor under the head (`HEAD_FLOOR`).
 */
const SHAPES: { from: number; shape: Shape }[] = [
  { from: LEARN_FROM, shape: (read, head) => [...read, ...head] },
  { from: CURVED_FROM, shape: (read, head) => [...eyesCurved(read), ...head] },
  {
    from: CROSSED_FROM,
    shape: (read, head) => {
      const out = [...eyesCurved(read), ...headCurved(head)];
      for (const eye of read) for (const turn of head) out.push(eye * turn);
      return out;
    },
  },
];

/**
 * Learns, click after click, where the eyes look: a ridge from what is read
 * of the eyes and the head to the place of the cross, as strict as leaving a
 * tenth of the clicks out in turn says it must be. From `LEARN_FROM` clicks
 * it answers in the calibration's stead, and so mends at once what the
 * calibration got wrong across the screen and what moving the head does to
 * it. It is fitted to the places and not to the calibration's misses: a
 * calibration made with the head still answers wildly once the head has
 * moved, and its misses were the harder of the two to learn (4.1 cm against
 * 3.0 cm on those 247 clicks; the same 2.2 cm on 206 clicks with the head
 * still). With fewer clicks, the calibration's answer moved by the mean miss
 * of the last ones.
 */
export class Learner {
  private strictness: number | null = null;
  private step = -1;
  private answer: (read: number[], head: number[], calibrated: Point) => Point = (_read, _head, calibrated) => calibrated;

  /** Where the eyes look, for what is read now and what the calibration answers for it. */
  place(read: number[], head: number[], calibrated: Point): Point {
    return this.answer(read, head, calibrated);
  }

  /** Fits to these lessons: all of them at every click, the oldest left behind. */
  learn(lessons: Lesson[]): void {
    if (!lessons.length) {
      this.answer = (_read, _head, calibrated) => calibrated;
      return;
    }
    if (lessons.length < LEARN_FROM) {
      const last = lessons.slice(-LAST_FEW);
      const offset = { x: mean(last.map((l) => l.error.x)), y: mean(last.map((l) => l.error.y)) };
      this.answer = (_read, _head, calibrated) => ({ x: calibrated.x + offset.x, y: calibrated.y + offset.y });
      return;
    }
    const used = lessons.slice(-LESSONS_KEPT);
    let step = 0;
    SHAPES.forEach(({ from }, i) => {
      if (used.length >= from) step = i;
    });
    if (step === SHAPES.length - 1 && moved(used) < MOVED_FROM) step--;
    const { shape } = SHAPES[step];
    const features = used.map((l) => shape(l.features, l.head));
    const targets = used.map((l) => [l.target.x, l.target.y]);
    // The floors, shaped as the features are: a product of the eyes with the head has the eyes' spread times the head's floor.
    const floors = shape(spreads(used.map((l) => l.features)), HEAD_FLOOR);
    let model: RidgeModel;
    if (this.strictness === null || step !== this.step || lessons.length % CHOOSE_EVERY === 0) {
      model = fitRidgeChoosing(
        features,
        targets,
        used.map((_, i) => i % 10),
        STRICTNESSES,
        floors,
      );
      this.strictness = model.lambda;
      this.step = step;
    } else {
      model = fitRidge(features, targets, this.strictness, floors);
    }
    this.answer = (read, head) => {
      const p = predict(model, shape(read, head));
      return { x: p[0], y: p[1] };
    };
  }
}

export interface Miss {
  cm: number;
  deg: number;
}

export interface DriftReport {
  clicks: number;
  minutes: number;
  /** Mean distance from the cross to the answer, over the clicks scored (those after the first few). */
  scored: number;
  /** The calibration as it was. */
  asItWas: Miss;
  /** The whole recording's mean error taken away: what one perfect centring would leave. */
  centredOnce: Miss;
  /** Each click's error taken from the click before: centring at every click, which is what a person does by hand. */
  lastClick: Miss;
  /** The error foretold from the head alone, by a corrector fitted on the clicks before. */
  fromHead: Miss;
  /** The head's corrector, then what the click before still missed. */
  fromHeadAndLastClick: Miss;
  /** What the page does as the clicks come: the place learnt from all earlier clicks, eyes and head together. */
  learntAsItWent: Miss;
  /** The error's growth: centimetres a minute along each axis, from a straight line through the clicks. */
  perMinute: { xCm: number; yCm: number };
  /** How the error moves with time and with each number of the head: across, then down. */
  correlations: { name: string; x: number; y: number }[];
}

/** What a recording says of the drift, and of how much of it each remedy takes away. */
export function analyseDrift(recording: DriftRecording): DriftReport {
  const samples = clickSamples(recording);
  const { screen } = recording;
  if (samples.length < 3) throw new Error("drift: fewer than three clicks around which the eyes were read");
  const miss = (errors: Point[]): Miss => {
    const px = mean(errors.map((e) => Math.hypot(e.x, e.y)));
    return { cm: toCm(px, screen), deg: toDeg(px, screen) };
  };
  // The remedies that learn from earlier clicks are scored on the later ones only, all on the same.
  const from = Math.min(CORRECTOR_MIN_CLICKS, samples.length - 1);
  const later = samples.slice(from);
  const all = { x: mean(samples.map((s) => s.error.x)), y: mean(samples.map((s) => s.error.y)) };

  const lastClick: Point[] = [];
  const fromHead: Point[] = [];
  const both: Point[] = [];
  let leftover: Point = { x: 0, y: 0 };
  const asItWent: Point[] = [];
  const lessons: Lesson[] = samples.map((s) => ({ features: s.read, head: s.head, target: s.target, error: s.error }));
  const learner = new Learner();
  for (let i = from; i < samples.length; i++) {
    const sample = samples[i];
    const before = samples[i - 1];
    lastClick.push({ x: sample.error.x - before.error.x, y: sample.error.y - before.error.y });
    const told = i >= CORRECTOR_MIN_CLICKS ? correction(fitCorrector(samples.slice(0, i)), sample.head) : before.error;
    const rest = { x: sample.error.x - told.x, y: sample.error.y - told.y };
    fromHead.push(rest);
    both.push({ x: rest.x - leftover.x, y: rest.y - leftover.y });
    learner.learn([...(recording.seen ?? []), ...lessons.slice(0, i)]);
    const placed = learner.place(sample.read, sample.head, sample.answer);
    asItWent.push({ x: sample.target.x - placed.x, y: sample.target.y - placed.y });
    leftover = rest;
  }

  const minutes = samples.map((s) => (s.t - samples[0].t) / 60000);
  const slope = (values: number[]): number => {
    const mt = mean(minutes);
    const mv = mean(values);
    let tv = 0;
    let tt = 0;
    for (let i = 0; i < values.length; i++) {
      tv += (minutes[i] - mt) * (values[i] - mv);
      tt += (minutes[i] - mt) ** 2;
    }
    return tt > 0 ? tv / tt : 0;
  };
  const ex = samples.map((s) => s.error.x);
  const ey = samples.map((s) => s.error.y);
  const correlations = [{ name: "time", x: correlation(minutes, ex), y: correlation(minutes, ey) }];
  HEAD_NAMES.forEach((name, i) => {
    const series = samples.map((s) => s.head[i]);
    correlations.push({ name, x: correlation(series, ex), y: correlation(series, ey) });
  });

  return {
    clicks: samples.length,
    minutes: minutes[minutes.length - 1],
    scored: later.length,
    asItWas: miss(later.map((s) => s.error)),
    centredOnce: miss(later.map((s) => ({ x: s.error.x - all.x, y: s.error.y - all.y }))),
    lastClick: miss(lastClick),
    fromHead: miss(fromHead),
    fromHeadAndLastClick: miss(both),
    learntAsItWent: miss(asItWent),
    perMinute: { xCm: toCm(slope(ex), screen), yCm: toCm(slope(ey), screen) },
    correlations,
  };
}

export function formatDriftReport(report: DriftReport): string {
  const row = (name: string, m: Miss): string => `${name.padEnd(58)}${m.cm.toFixed(2).padStart(6)} cm ${m.deg.toFixed(2).padStart(6)}°`;
  const lines = [
    `drift — ${report.clicks} clicks over ${report.minutes.toFixed(1)} minutes; mean miss over the last ${report.scored}:`,
    row("the calibration as it was", report.asItWas),
    row("less the recording's mean miss (one perfect centring)", report.centredOnce),
    row("centred again at every click, on the click before", report.lastClick),
    row("corrected from the head alone, learnt on earlier clicks", report.fromHead),
    row("corrected from the head, then centred on the click before", report.fromHeadAndLastClick),
    row("learnt from every earlier click, eyes and head (the page)", report.learntAsItWent),
    "",
    `the miss grows by ${report.perMinute.xCm.toFixed(2)} cm a minute across and ${report.perMinute.yCm.toFixed(2)} cm a minute down`,
    "",
    "how the miss moves with (correlation, -1 to 1)             across    down",
  ];
  for (const c of report.correlations) lines.push(`${c.name.padEnd(58)}${c.x.toFixed(2).padStart(6)}  ${c.y.toFixed(2).padStart(6)}`);
  return lines.join("\n");
}
