// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The gaze bench's page: asks about the session, sizes the screen with a
// card, shows the dots while the source's frames are logged, then prints the
// report and lets the person save the log.
//
//   ?source=synthetic   the simulated person instead of the camera
//   ?delegate=GPU       landmarks on the graphics card instead of the processor
//   ?seed=7             another order of dots
//   ?move=180           seconds of moving the head between the validations (48; 0 for none)

import { ASSUMED_PX_PER_CM, type Screen } from "../metrics.ts";
import { calibrationOf } from "../calibration.ts";
import { buildProtocol, DEFAULT_PROTOCOL } from "../protocol.ts";
import { analyse, formatReport, type Report, SESSION_FORMAT, type SessionLog } from "../session.ts";
import { wireCameraChoice } from "./choice.ts";
import { runDots } from "./dots.ts";
import { CameraSource, type FrameSource, SyntheticSource } from "./source.ts";
import { saveCalibration } from "./store.ts";

const query = new URLSearchParams(location.search);
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const sections = ["intro", "size", "check", "done"];
const show = (id: string): void => {
  for (const section of sections) $(section).hidden = section !== id;
  $("error").textContent = "";
};
const fail = (error: unknown): void => {
  $("error").textContent = error instanceof Error ? error.message : String(error);
};

/** The width of a bank card (ISO/IEC 7810 ID-1), in centimetres. */
const CARD_CM = 8.56;

let pxPerCm = ASSUMED_PX_PER_CM;
let pxPerCmFrom: Screen["pxPerCmFrom"] = "assumed";
let source: FrameSource | null = null;
let camera = { width: 0, height: 0 };
let log: SessionLog | null = null;
let report: Report | null = null;

// 1. About the session.
wireCameraChoice($<HTMLSelectElement>("camera"), $<HTMLSelectElement>("size"), $<HTMLInputElement>("keepEyes"));
$("toCard").onclick = () => show("size");

// 2. The size of the screen.
const slider = $<HTMLInputElement>("cardWidth");
const sizeCard = (): void => {
  $("card").style.width = `${slider.value}px`;
  $("cardNote").textContent = `${(Number(slider.value) / CARD_CM).toFixed(1)} pixels to the centimetre`;
};
slider.oninput = sizeCard;
sizeCard();
$("cardDone").onclick = () => {
  pxPerCm = Number(slider.value) / CARD_CM;
  pxPerCmFrom = "card";
  void check();
};
$("cardSkip").onclick = () => {
  pxPerCm = ASSUMED_PX_PER_CM;
  pxPerCmFrom = "assumed";
  void check();
};

// 3. The camera.
async function check(): Promise<void> {
  show("check");
  $<HTMLButtonElement>("begin").disabled = true;
  $("checkText").textContent = "Starting…";
  const distance = Number($<HTMLInputElement>("distance").value) || 60;
  const head = $<HTMLSelectElement>("mode").value === "head";
  source?.stop();
  source = query.get("source") === "synthetic" ? new SyntheticSource(distance, head) : new CameraSource(query.get("delegate") === "GPU" || $<HTMLSelectElement>("delegate").value === "GPU" ? "GPU" : "CPU");
  let seen = 0;
  let faces = 0;
  source.onFrame = (frame) => {
    seen++;
    if (frame.face) faces++;
    if (seen % 15 === 0 && source?.kind === "camera") $("checkText").textContent = faces / seen > 0.9 ? "Your face is found." : "Looking for your face… Sit before the camera, with light on your face.";
  };
  try {
    camera = await source.start();
  } catch (error) {
    fail(error);
    $("checkText").textContent = "The camera could not be started.";
    return;
  }
  $("previewHolder").replaceChildren(...(source.preview ? [source.preview] : []));
  $("checkText").textContent = source.kind === "synthetic" ? "The simulated person is ready: no camera is used." : "Looking for your face…";
  $<HTMLButtonElement>("begin").disabled = false;
}

// 4. The dots.
$("begin").onclick = () => void run();

async function run(): Promise<void> {
  if (!source) return;
  const active = source;
  const seed = Number(query.get("seed")) || Math.floor(Math.random() * 1e9);
  const asked = query.get("move");
  const moveMs = $<HTMLSelectElement>("moves").value === "none" ? 0 : asked !== null && Number(asked) >= 0 ? Number(asked) * 1000 : DEFAULT_PROTOCOL.moveMs;
  const steps = buildProtocol(seed, { ...DEFAULT_PROTOCOL, moveMs });
  const what = $<HTMLSelectElement>("mode").value === "head" ? "Aim your nose at each dot" : "Look at each dot";
  const ran = await runDots($("stage"), active, steps, what);
  active.stop();
  source = null;

  if (!ran) {
    show("intro");
    fail("The session was stopped before its end (Escape, the page was hidden, or the screen changed size): nothing was kept.");
    return;
  }
  const { widthPx: width, heightPx: height, events, frames } = ran;

  const glasses = $<HTMLSelectElement>("glasses").value;
  log = {
    format: SESSION_FORMAT,
    startedAt: new Date().toISOString(),
    mode: $<HTMLSelectElement>("mode").value === "head" ? "head" : "gaze",
    source: active.kind,
    screen: { widthPx: width, heightPx: height, pxPerCm, pxPerCmFrom, distanceCm: Number($<HTMLInputElement>("distance").value) || 60 },
    camera,
    person: { glasses: glasses === "" ? null : glasses === "yes", notes: $<HTMLInputElement>("notes").value },
    agent: navigator.userAgent,
    protocol: { seed, steps },
    events,
    frames,
  };
  try {
    report = analyse(log);
    $("report").textContent = formatReport(report);
    // A person's calibration is kept in this browser, for the pages that follow the eyes.
    if (log.source === "camera" && log.mode === "gaze") saveCalibration(calibrationOf(log));
    $("doneNote").textContent = active.kind === "synthetic" ? "The simulated person: these figures check the bench, they measure no one." : "";
  } catch (error) {
    report = null;
    $("report").textContent = "";
    fail(error);
  }
  show("done");
}

// 5. The report.
function save(name: string, value: unknown): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(value)], { type: "application/json" }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

const stamp = (): string => (log?.startedAt ?? "").replace(/[:.]/g, "-");
$("saveLog").onclick = () => log && save(`gaze-session-${stamp()}.json`, log);
$("saveReport").onclick = () => report && save(`gaze-report-${stamp()}.json`, report);
$("again").onclick = () => show("intro");
