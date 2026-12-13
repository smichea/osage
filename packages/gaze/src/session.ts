// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// A session of the bench, as it is logged, and the report made from it. The
// log holds landmark coordinates and the targets shown; the report is a pure
// function of the log, so a session can be measured again whenever the
// estimators change.

import { ESTIMATORS, irisDistanceCm } from "./features.ts";
import { benchFilter, FixationFilter } from "./filter.ts";
import type { FaceFrame, Point } from "./frame.ts";
import { type BlockStats, blockStats, length, type Length, mean, median, percentile, type PointStats, pointStats, type Screen } from "./metrics.ts";
import { BUDGETS, type DotStep, SETTLE_MS, type Step } from "./protocol.ts";
import { fitRidgeChoosing, predict, type RidgeModel, withOffset } from "./ridge.ts";

export const SESSION_FORMAT = "osage-gaze-session/1";
export const REPORT_FORMAT = "osage-gaze-report/1";

export interface SessionLog {
  format: typeof SESSION_FORMAT;
  startedAt: string;
  /** What the person was asked to point the dots with: their eyes, or their nose. */
  mode: "gaze" | "head";
  /** Where the frames come from: a camera, or the simulated face of the tests. */
  source: "camera" | "synthetic";
  screen: Screen;
  camera: { width: number; height: number };
  /** What the person said of the session; nothing that names them. */
  person: { glasses: boolean | null; notes: string };
  /** The browser, as it names itself: the device the figures are for. */
  agent: string;
  protocol: { seed: number; steps: Step[] };
  /** When each step began, on the clock of the frames. */
  events: { step: number; t: number }[];
  frames: FaceFrame[];
}

export interface FitReport {
  estimator: string;
  /** What the fit was made from, in words. */
  calibration: string;
  /** Calibration targets used; 0 for a model brought from another session. */
  points: number;
  samples: number;
  lambda: number;
  /** The first validation, and the second, after the head has moved. */
  A: { raw: BlockStats; filtered: BlockStats };
  B: { raw: BlockStats; filtered: BlockStats };
  /** Drift: the mean accuracy of the second validation less that of the first, unfiltered. */
  drift: Length;
}

export interface Spread {
  median: number;
  p95: number;
}

export interface Report {
  format: typeof REPORT_FORMAT;
  mode: SessionLog["mode"];
  /** Whether the person was asked to move their head between the validations: what B and the drift mean. */
  headMoved: boolean;
  source: SessionLog["source"];
  screen: Screen;
  frames: {
    count: number;
    perSecond: number;
    /** Shares of the frames with no face, and with a face whose eyes could not be read. */
    noFace: number;
    eyesUnread: number;
    /** How wide an eye is in the camera's picture, in pixels (the median), where the page measured it. */
    eyePx: number | null;
    /** Milliseconds to find the landmarks of a frame. */
    cost: Spread | null;
    /** Milliseconds from the camera taking a frame to its landmarks, where the browser tells. */
    age: Spread | null;
  };
  distance: {
    saidCm: number;
    /** From the size of the iris in the image, for the field of view assumed. */
    irisCm: number | null;
    irisAssumesFovDeg: number;
  };
  /** What always answering "the middle of the screen" scores: any estimator must do better. */
  centre: { A: Length; B: Length };
  fits: FitReport[];
  /** Each estimator's model at the largest calibration: what another session may start from. */
  models: Record<string, RidgeModel>;
}

export interface AnalyseOptions {
  /** Models of an earlier session, to score with no calibration and with a single target. */
  prior?: Record<string, RidgeModel>;
  /** The camera's horizontal field of view assumed for the distance from the iris. */
  horizontalFovDeg?: number;
}

export interface Window {
  step: DotStep;
  from: number;
  to: number;
}

/** Each dot shown, and the time its frames count: from the eye settled on it to its end. */
export function windows(log: SessionLog): Window[] {
  const out: Window[] = [];
  for (const event of log.events) {
    const step = log.protocol.steps[event.step];
    if (step && step.kind === "dot") out.push({ step, from: event.t + SETTLE_MS, to: event.t + step.ms });
  }
  return out;
}

const spreadOf = (values: number[]): Spread | null => (values.length ? { median: median(values), p95: percentile(values, 95) } : null);

/** Scores one model over a session: every frame answered, then each validation target. */
function score(log: SessionLog, features: (number[] | null)[], model: RidgeModel, dots: Window[]): Pick<FitReport, "A" | "B" | "drift"> {
  const { screen } = log;
  const filter = new FixationFilter(benchFilter(screen.pxPerCm));
  const raw: (Point | null)[] = [];
  const filtered: (Point | null)[] = [];
  log.frames.forEach((frame, i) => {
    const f = features[i];
    const p = f ? predict(model, f) : null;
    const point = p ? { x: p[0], y: p[1] } : null;
    raw.push(point);
    const out = filter.push(frame.t, point);
    filtered.push(out && !out.stale ? { x: out.x, y: out.y } : null);
  });

  const block = (name: DotStep["block"], stream: (Point | null)[]): BlockStats => {
    const stats: (PointStats | null)[] = [];
    let frames = 0;
    let unread = 0;
    for (const dot of dots) {
      if (dot.step.block !== name) continue;
      const samples: Point[] = [];
      log.frames.forEach((frame, i) => {
        if (frame.t < dot.from || frame.t >= dot.to) return;
        frames++;
        const point = stream[i];
        if (point) samples.push(point);
        else unread++;
      });
      stats.push(pointStats(samples, { x: dot.step.x * screen.widthPx, y: dot.step.y * screen.heightPx }));
    }
    return blockStats(stats, frames, unread, screen);
  };

  const A = { raw: block("validationA", raw), filtered: block("validationA", filtered) };
  const B = { raw: block("validationB", raw), filtered: block("validationB", filtered) };
  const px = B.raw.accuracy.mean.px - A.raw.accuracy.mean.px;
  return { A, B, drift: { px, cm: B.raw.accuracy.mean.cm - A.raw.accuracy.mean.cm, deg: B.raw.accuracy.mean.deg - A.raw.accuracy.mean.deg } };
}

export function analyse(log: SessionLog, options: AnalyseOptions = {}): Report {
  if (log.format !== SESSION_FORMAT) throw new Error(`not a session of the gaze bench: ${String(log.format)}`);
  const { screen, frames } = log;
  const aspect = log.camera.width / log.camera.height;
  const dots = windows(log);
  const fovDeg = options.horizontalFovDeg ?? 60;

  const fits: FitReport[] = [];
  const models: Record<string, RidgeModel> = {};
  for (const estimator of ESTIMATORS) {
    const features = frames.map((frame) => estimator.features(frame, aspect));

    const samplesOf = (keep: (dot: Window) => boolean) => {
      const x: number[][] = [];
      const y: number[][] = [];
      const groups: number[] = [];
      for (const dot of dots) {
        if (dot.step.block !== "calibration" || !keep(dot)) continue;
        frames.forEach((frame, i) => {
          const f = features[i];
          if (!f || frame.t < dot.from || frame.t >= dot.to) return;
          x.push(f);
          y.push([dot.step.x * screen.widthPx, dot.step.y * screen.heightPx]);
          groups.push(dot.step.id);
        });
      }
      return { x, y, groups };
    };

    const prior = options.prior?.[estimator.name];
    if (prior) {
      fits.push({ estimator: estimator.name, calibration: "an earlier session, as it was", points: 0, samples: 0, lambda: prior.lambda, ...score(log, features, prior, dots) });
      const one = samplesOf((dot) => dot.step.id === 0);
      if (one.x.length) {
        const moved = withOffset(prior, one.x, one.y[0]);
        fits.push({ estimator: estimator.name, calibration: "an earlier session, moved by one target", points: 1, samples: one.x.length, lambda: prior.lambda, ...score(log, features, moved, dots) });
      }
    }

    for (const budget of BUDGETS) {
      const { x, y, groups } = samplesOf((dot) => dot.step.id < budget);
      // A fit needs targets apart from one another: fewer than three say too little.
      if (new Set(groups).size < 3) continue;
      const model = fitRidgeChoosing(x, y, groups);
      fits.push({ estimator: estimator.name, calibration: `${budget} targets`, points: budget, samples: x.length, lambda: model.lambda, ...score(log, features, model, dots) });
      models[estimator.name] = model;
    }
  }

  const centreOf = (name: DotStep["block"]): Length => {
    const far = dots.filter((dot) => dot.step.block === name).map((dot) => Math.hypot((dot.step.x - 0.5) * screen.widthPx, (dot.step.y - 0.5) * screen.heightPx));
    return length(mean(far), screen);
  };

  const withFace = frames.filter((frame) => frame.face);
  const readable = ESTIMATORS.find((e) => e.name === "geometry")!;
  const eyesRead = withFace.filter((frame) => readable.features(frame, aspect) !== null).length;
  const seconds = frames.length > 1 ? (frames[frames.length - 1].t - frames[0].t) / 1000 : 0;
  const iris = withFace.map((frame) => irisDistanceCm(frame, aspect, fovDeg)).filter((d): d is number => d !== null);

  return {
    format: REPORT_FORMAT,
    mode: log.mode,
    headMoved: log.protocol.steps.some((step) => step.kind === "move"),
    source: log.source,
    screen,
    frames: {
      count: frames.length,
      perSecond: seconds > 0 ? (frames.length - 1) / seconds : NaN,
      noFace: frames.length ? 1 - withFace.length / frames.length : NaN,
      eyesUnread: frames.length ? (withFace.length - eyesRead) / frames.length : NaN,
      eyePx: frames.some((frame) => frame.eyePx !== undefined) ? median(frames.map((frame) => frame.eyePx).filter((e): e is number => e !== undefined)) : null,
      cost: spreadOf(frames.map((frame) => frame.cost).filter((c): c is number => c !== undefined)),
      age: spreadOf(frames.map((frame) => frame.age).filter((a): a is number => a !== undefined)),
    },
    distance: { saidCm: screen.distanceCm, irisCm: iris.length ? median(iris) : null, irisAssumesFovDeg: fovDeg },
    centre: { A: centreOf("validationA"), B: centreOf("validationB") },
    fits,
    models,
  };
}

const fixed = (value: number, digits: number): string => (Number.isFinite(value) ? value.toFixed(digits) : "—");
const pad = (text: string, width: number): string => text.padEnd(width);

/** The report as a table of plain text: what the bench prints, and what a pull request quotes. */
export function formatReport(report: Report): string {
  const lines: string[] = [];
  const f = report.frames;
  lines.push(`gaze bench — ${report.source} frames, pointing with the ${report.mode === "head" ? "head" : "eyes"}`);
  lines.push(
    `screen ${report.screen.widthPx}×${report.screen.heightPx} px, ${fixed(report.screen.pxPerCm, 1)} px/cm (${report.screen.pxPerCmFrom}), eyes at ${fixed(report.distance.saidCm, 0)} cm as said` +
      (report.distance.irisCm === null ? "" : `, ${fixed(report.distance.irisCm, 0)} cm from the iris if the camera sees ${report.distance.irisAssumesFovDeg}° across`),
  );
  lines.push(
    `${f.count} frames at ${fixed(f.perSecond, 1)} a second; no face in ${fixed(f.noFace * 100, 1)} %, eyes unread in ${fixed(f.eyesUnread * 100, 1)} %` +
      (f.eyePx ? `; an eye is ${fixed(f.eyePx, 0)} pixels wide in the camera's picture` : "") +
      (f.cost ? `; landmarks in ${fixed(f.cost.median, 1)} ms (95 %: ${fixed(f.cost.p95, 1)})` : "") +
      (f.age ? `; frame to landmarks ${fixed(f.age.median, 0)} ms (95 %: ${fixed(f.age.p95, 0)})` : ""),
  );
  lines.push(`always answering the middle of the screen: ${fixed(report.centre.A.cm, 2)} cm, ${fixed(report.centre.A.deg, 2)}°`);
  lines.push("");
  lines.push("accuracy: mean distance from each target to the middle of its samples; spread and step: precision, median over targets");
  lines.push(`A: first validation; B: ${report.headMoved ? "after moving the head" : "the same again, no movement asked"}; drift: B less A; → : unfiltered to filtered`);
  lines.push("");
  const head = [pad("estimator", 14), pad("calibration", 38), pad("A cm", 6), pad("A °", 6), pad("B cm", 6), pad("B °", 6), pad("drift °", 8), pad("spread cm", 12), pad("step cm", 12), "unread"];
  lines.push(head.join(" "));
  for (const fit of report.fits) {
    lines.push(
      [
        pad(fit.estimator, 14),
        pad(fit.calibration, 38),
        pad(fixed(fit.A.raw.accuracy.mean.cm, 2), 6),
        pad(fixed(fit.A.raw.accuracy.mean.deg, 2), 6),
        pad(fixed(fit.B.raw.accuracy.mean.cm, 2), 6),
        pad(fixed(fit.B.raw.accuracy.mean.deg, 2), 6),
        pad(fixed(fit.drift.deg, 2), 8),
        pad(`${fixed(fit.A.raw.spread.cm, 2)}→${fixed(fit.A.filtered.spread.cm, 2)}`, 12),
        pad(`${fixed(fit.A.raw.step.cm, 2)}→${fixed(fit.A.filtered.step.cm, 2)}`, 12),
        `${fixed(fit.A.raw.loss * 100, 1)} %`,
      ].join(" "),
    );
  }
  return lines.join("\n");
}
