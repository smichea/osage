// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The dots shown and the frames logged while they are: the part of a session
// that happens on the full screen.

import type { FaceFrame } from "../frame.ts";
import { MOVE_OUT, type Step } from "../protocol.ts";
import type { SessionLog } from "../session.ts";
import { DEFAULT_SYNTHETIC } from "../synthetic.ts";
import type { FrameSource } from "./source.ts";

export interface DotsRun {
  widthPx: number;
  heightPx: number;
  events: SessionLog["events"];
  frames: FaceFrame[];
}

export interface DotsOptions {
  /**
   * A light screen in place of the dark one. The screen is a lamp before
   * the face: dots shown on a dark screen teach the eyes as they are in the
   * dark, and a page of text is not dark.
   */
  light?: boolean;
  /** The full screen is the caller's: it is neither asked for nor left here. */
  held?: boolean;
}

const DARK = { ground: "#0d1117", text: "#e6edf3", faint: "#8b949e", accent: "#58a6ff", rail: "#30363d", dot: "#ffffff" };
const LIGHT = { ground: "#f6f3ea", text: "#1b1b1b", faint: "#57606a", accent: "#0969da", rail: "#d0d7de", dot: "#000000" };

/**
 * Fills the screen with `stage`, shows the steps on its canvas and logs the
 * source's frames. Answers null when the session was stopped: Escape, the
 * page hidden, or a screen that changed size and so moved every target.
 */
export async function runDots(stage: HTMLElement, source: FrameSource, steps: Step[], what: string, options: DotsOptions = {}): Promise<DotsRun | null> {
  const canvas = stage.querySelector("canvas")!;
  const ink = options.light ? LIGHT : DARK;
  stage.hidden = false;
  if (!options.held) await stage.requestFullscreen?.().catch(() => undefined);
  // Let the screen settle into its full size before measuring it.
  await new Promise((resolve) => setTimeout(resolve, 400));

  const width = stage.clientWidth;
  const height = stage.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const pen = canvas.getContext("2d")!;
  pen.scale(ratio, ratio);

  const frames: FaceFrame[] = [];
  const events: SessionLog["events"] = [];
  source.onFrame = (frame) => frames.push(frame);

  let stopped = false;
  const stop = (): void => {
    stopped = true;
  };
  const resized = (): void => {
    if (stage.clientWidth !== width || stage.clientHeight !== height) stop();
  };
  const key = (event: KeyboardEvent): void => {
    if (event.key === "Escape") stop();
  };
  const hidden = (): void => {
    // A page that is not shown shows no target.
    if (document.visibilityState !== "visible") stop();
  };
  window.addEventListener("resize", resized);
  window.addEventListener("keydown", key);
  document.addEventListener("visibilitychange", hidden);

  const moves = steps.filter((step) => step.kind === "move");
  const draw = (step: Step | null, elapsed: number, countdown: string): void => {
    pen.fillStyle = ink.ground;
    pen.fillRect(0, 0, width, height);
    pen.textAlign = "center";
    pen.fillStyle = ink.text;
    pen.font = "22px system-ui, sans-serif";
    if (!step) {
      pen.fillText(countdown, width / 2, height / 2);
    } else if (step.kind === "pause") {
      pen.fillText(step.prompt, width / 2, height / 2 - 16);
      pen.fillStyle = ink.faint;
      pen.font = "16px system-ui, sans-serif";
      pen.fillText(String(Math.max(1, Math.ceil((step.ms - elapsed) / 1000))), width / 2, height / 2 + 20);
    } else if (step.kind === "move") {
      // One thing asked at a time: go, then come back, each with the time it has left.
      const out = elapsed < step.ms * MOVE_OUT;
      const done = out ? elapsed / (step.ms * MOVE_OUT) : (elapsed - step.ms * MOVE_OUT) / (step.ms * (1 - MOVE_OUT));
      pen.font = "28px system-ui, sans-serif";
      pen.fillStyle = out ? ink.text : ink.accent;
      pen.fillText(out ? step.prompt : "Come back as you were", width / 2, height / 2 - 16);
      pen.fillStyle = ink.rail;
      pen.fillRect(width / 2 - 160, height / 2 + 16, 320, 6);
      pen.fillStyle = out ? ink.text : ink.accent;
      pen.fillRect(width / 2 - 160, height / 2 + 16, 320 * Math.min(1, done), 6);
      pen.fillStyle = ink.faint;
      pen.font = "16px system-ui, sans-serif";
      pen.fillText(`movement ${moves.indexOf(step) + 1} of ${moves.length}`, width / 2, height / 2 + 56);
    } else {
      // A ring that closes on a point holds the eye, and the point is what is looked at.
      const x = step.x * width;
      const y = step.y * height;
      const left = Math.max(0, 1 - elapsed / step.ms);
      pen.strokeStyle = ink.accent;
      pen.lineWidth = 3;
      pen.beginPath();
      pen.arc(x, y, 6 + 22 * left, 0, 2 * Math.PI);
      pen.stroke();
      pen.fillStyle = ink.dot;
      pen.beginPath();
      pen.arc(x, y, 4, 0, 2 * Math.PI);
      pen.fill();
    }
  };

  const frame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));
  for (let t0 = await frame(), t = t0; t - t0 < 3000 && !stopped; t = await frame()) draw(null, 0, `${what} until it leaves — ${3 - Math.floor((t - t0) / 1000)}`);

  let movedHead = false;
  for (let i = 0; i < steps.length && !stopped; i++) {
    const step = steps[i];
    const began = await frame();
    events.push({ step: i, t: Math.round(performance.now() * 10) / 10 });
    if (step.kind === "move") movedHead = true;
    source.shown(step.kind === "dot" ? [step.x * DEFAULT_SYNTHETIC.widthCm, step.y * DEFAULT_SYNTHETIC.heightCm] : null, movedHead);
    for (let t = began; t - began < step.ms && !stopped; t = await frame()) draw(step, t - began, "");
  }

  window.removeEventListener("resize", resized);
  window.removeEventListener("keydown", key);
  document.removeEventListener("visibilitychange", hidden);
  source.onFrame = null;
  if (!options.held && document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
  stage.hidden = true;
  return stopped ? null : { widthPx: width, heightPx: height, events, frames };
}
