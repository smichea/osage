// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The page that follows the eyes with a calibration made earlier. Three
// experiments: a text and a picture that are sharp only in a disc around
// the place looked at, and a black screen with the point and the disc alone.
// The person sets the disc's radius; the radius they keep is recorded.
//
//   ?source=mouse   the pointer stands for the eyes: no camera
//   ?blur=6         the blur outside the disc, in pixels

import { wireCameraChoice } from "../bench/choice.ts";
import { runDots } from "../bench/dots.ts";
import { CameraSource } from "../bench/source.ts";
import { type KeptLessons, keptLessons, loadCalibration, loadFovea, loadLessons, loadLight, restoreLessons, saveCalibration, saveFovea, saveLessons, saveLight } from "../bench/store.ts";
import { type Gaze, Tracker } from "../bench/tracker.ts";
import { bestEstimator, type Calibration, CALIBRATION_FORMAT, calibrationOf } from "../calibration.ts";
import { type Experiment, foveaOf, rings } from "../fovea.ts";
import { DRIFT_FORMAT, type DriftRecording, type Lesson } from "../drift.ts";
import type { FaceFrame, Point } from "../frame.ts";
import { ASSUMED_PX_PER_CM, toDeg } from "../metrics.ts";
import { buildProtocol, DEFAULT_PROTOCOL } from "../protocol.ts";
import { SESSION_FORMAT, type SessionLog } from "../session.ts";
import { drawnPicture, textHtml, wordsHtml } from "./content.ts";
import { SwappedText } from "./letters.ts";
import { HeadView } from "./head.ts";
import { FoveatedScene } from "./scene.ts";

/** How many blurs stand for the curve: the sharp layer, three between, the most blurred. */
const BLURS = 5;

const query = new URLSearchParams(location.search);
const mouse = query.get("source") === "mouse";
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const fail = (error: unknown): void => {
  $("error").textContent = error instanceof Error ? error.message : String(error);
};

let calibration = loadCalibration();
let picture: string | null = null;
/** The clicks and frames of the last time the eyes were followed, until they are saved. */
let recording: DriftRecording | null = null;

/** The log of the calibration just made on this page, until the page is left. */
let session: SessionLog | null = null;

function download(name: string, at: string, value: unknown): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(value)], { type: "application/json" }));
  link.download = `${name}-${at.replace(/[:.]/g, "-")}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
}
// The calibration's file carries what the clicks have taught since: one file brings both back, here or in another browser.
$("saveCalibration").onclick = () => calibration && download("gaze-calibration", calibration.sessionAt, { ...calibration, taught: keptLessons(calibration) ?? undefined });
$("saveSession").onclick = () => session && download("gaze-session", session.startedAt, session);

function saveRecording(): void {
  if (!recording || !recording.clicks.length) return;
  download("gaze-drift", recording.startedAt, recording);
  recording = null;
  describe();
}
$("saveClicks").onclick = saveRecording;

// ── The calibration ────────────────────────────────────────────────────

function describe(): void {
  const select = $<HTMLSelectElement>("estimator");
  select.replaceChildren();
  if (!calibration) {
    $("calibrationText").textContent = mouse ? "No calibration: the pointer stands for the eyes." : "No calibration in this browser yet: make one, or use a calibration or the log of a session you saved.";
  } else {
    const { screen } = calibration;
    $("calibrationText").textContent = `From the session of ${new Date(calibration.sessionAt).toLocaleString()}: a screen of ${screen.widthPx}×${screen.heightPx} pixels, ${screen.pxPerCm.toFixed(1)} to the centimetre (${screen.pxPerCmFrom}), eyes at ${screen.distanceCm} cm.`;
    $<HTMLInputElement>("distance").value = String(screen.distanceCm);
    const best = bestEstimator(calibration);
    for (const name of Object.keys(calibration.models)) {
      // The head alone says nothing of the eyes.
      if (name === "head") continue;
      const option = document.createElement("option");
      option.value = name;
      const deg = calibration.accuracyDeg[name];
      option.textContent = `${name}${deg === undefined ? "" : ` — ${deg.toFixed(1)}° at its validation`}`;
      option.selected = name === best;
      select.append(option);
    }
    // One fit follows the eyes: it starts from the dots and goes on with the clicks.
    $("calibrationText").textContent += calibration.seen?.length
      ? ` Its ${calibration.seen.length} dots are the first lessons of what follows the eyes; each click on the cross adds one.`
      : " It was made before the dots were kept as lessons: the calibration's screen will begin with the dots.";
    const taught = keptLessons(calibration);
    if (taught) {
      // The clicks taught one estimator: it is the one to go on with.
      const name = taught.of.split(" ")[1];
      for (const option of select.options) if (option.value === name) option.selected = true;
      $("calibrationText").textContent += ` ${taught.lessons.length} clicks on the cross have taught "${name}" since; they are kept here and in the calibration's file.`;
    }
  }
  const fovea = loadFovea();
  $("foveaText").textContent = fovea ? `Radii kept on ${new Date(fovea.savedAt).toLocaleString()} (${fovea.chosenOn}): everything within ${fovea.innerCm} cm (${fovea.innerDeg}°), a tenth at ${fovea.outerCm} cm (${fovea.outerDeg}°), at ${fovea.distanceCm} cm.` : "";
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-start]")) button.disabled = !calibration && !mouse;
  $("saveClicks").hidden = !recording?.clicks.length;
  $<HTMLButtonElement>("saveCalibration").disabled = !calibration;
  $("saveSession").hidden = !session;
  $("saveClicks").textContent = `Save the last recording — ${recording?.clicks.length ?? 0} clicks`;
}

function keep(log: SessionLog): void {
  const made = calibrationOf(log);
  if (!Object.keys(made.models).length) throw new Error("The session gave no fit: the eyes were not read on enough targets.");
  calibration = made;
  session = log;
  saveCalibration(calibration);
  describe();
}

const delegate = (): "CPU" | "GPU" => ($<HTMLSelectElement>("delegate").value === "GPU" ? "GPU" : "CPU");

/**
 * The dots: a minute of looking at known places, which makes a calibration
 * and its first lessons. `held` says the full screen is already the
 * caller's. Answers whether a calibration was made.
 */
async function dots(held: boolean): Promise<boolean> {
  $("error").textContent = "";
  const source = new CameraSource(delegate());
  try {
    const camera = await source.start();
    const seed = Math.floor(Math.random() * 1e9);
    // The eyes only: calibration, then two validations that tell how good it is.
    const steps = buildProtocol(seed, { ...DEFAULT_PROTOCOL, moveMs: 0 });
    const startedAt = new Date().toISOString();
    const ran = await runDots($("dots"), source, steps, "Look at each dot", { light: loadLight(), held });
    if (!ran) throw new Error("The calibration was stopped before its end: nothing was kept.");
    keep({
      format: SESSION_FORMAT,
      startedAt,
      mode: "gaze",
      source: "camera",
      screen: {
        widthPx: ran.widthPx,
        heightPx: ran.heightPx,
        pxPerCm: calibration?.screen.pxPerCm ?? ASSUMED_PX_PER_CM,
        pxPerCmFrom: calibration?.screen.pxPerCmFrom ?? "assumed",
        distanceCm: Number($<HTMLInputElement>("distance").value) || 60,
      },
      camera,
      person: { glasses: null, notes: "" },
      agent: navigator.userAgent,
      protocol: { seed, steps },
      events: ran.events,
      frames: ran.frames,
    });
    return true;
  } catch (error) {
    fail(error);
    return false;
  } finally {
    source.stop();
  }
}

/**
 * The calibration, one screen from its first dot to its last click: the
 * dots when there are none yet or when it is started over, then the cross
 * to click on, for as long as the person likes. The screen stays full from
 * one to the other, so that a place is the same place in both.
 */
async function calibrateOnOneScreen(over: boolean): Promise<void> {
  $("error").textContent = "";
  document.documentElement.classList.add("staged");
  await document.documentElement.requestFullscreen?.().catch(() => undefined);
  try {
    for (let again = over; ; again = true) {
      if (!mouse && (again || !calibration?.seen?.length) && !(await dots(true))) break;
      if (!(await follow("pointer", true))) break;
    }
  } finally {
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
    document.documentElement.classList.remove("staged");
    describe();
  }
}
$("calibrate").onclick = () => void calibrateOnOneScreen(false);
$("calibrateOver").onclick = () => void calibrateOnOneScreen(true);

$("loadLog").onclick = () => $<HTMLInputElement>("logFile").click();
$<HTMLInputElement>("logFile").onchange = async (event) => {
  $("error").textContent = "";
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  try {
    const log = JSON.parse(await file.text()) as SessionLog | Calibration;
    if (log.format === CALIBRATION_FORMAT) {
      if (!log.models || !Object.keys(log.models).length || !log.screen) throw new Error("This calibration holds no model.");
      const { taught, ...made } = log as Calibration & { taught?: KeptLessons };
      calibration = made;
      session = null;
      saveCalibration(calibration);
      restoreLessons(taught, calibration);
      describe();
      return;
    }
    if (log.format !== SESSION_FORMAT) throw new Error("This file is neither a calibration nor a session log of the bench.");
    if (log.source !== "camera" || log.mode !== "gaze") throw new Error("This session was not done with the camera and the eyes.");
    keep(log);
  } catch (error) {
    fail(error);
  }
};

$<HTMLInputElement>("pictureFile").onchange = (event) => {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (picture?.startsWith("blob:")) URL.revokeObjectURL(picture);
  picture = file ? URL.createObjectURL(file) : null;
};

// ── Following ──────────────────────────────────────────────────────────

/** A calibration for the pointer: only the screen matters. */
function pointerCalibration(): Calibration {
  return {
    format: CALIBRATION_FORMAT,
    sessionAt: new Date().toISOString(),
    screen: { widthPx: screen.width, heightPx: screen.height, pxPerCm: ASSUMED_PX_PER_CM, pxPerCmFrom: "assumed", distanceCm: Number($<HTMLInputElement>("distance").value) || 60 },
    camera: { width: 1280, height: 720 },
    models: {},
    accuracyDeg: {},
  };
}

/**
 * Follows the eyes through the experiments. `held` says the full screen is
 * the caller's. Answers whether the person asked for the calibration to be
 * started over.
 */
async function follow(first: Experiment, held = false): Promise<boolean> {
  $("error").textContent = "";
  const used = calibration ?? pointerCalibration();
  const estimator = mouse ? "pointer" : $<HTMLSelectElement>("estimator").value;
  const stage = $("stage");
  const overlay = $<HTMLCanvasElement>("overlay");
  const innerSlider = $<HTMLInputElement>("inner");
  const outerSlider = $<HTMLInputElement>("outer");
  const maxBlur = Number(query.get("blur")) || 6;
  stage.hidden = false;
  if (!held) await stage.requestFullscreen?.().catch(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 400));

  const width = stage.clientWidth;
  const height = stage.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  overlay.width = Math.round(width * ratio);
  overlay.height = Math.round(height * ratio);
  const pen = overlay.getContext("2d")!;
  pen.scale(ratio, ratio);
  // The models answer in pixels of the screen they were fitted on.
  const scaleX = width / used.screen.widthPx;
  const scaleY = height / used.screen.heightPx;
  const pxPerCm = used.screen.pxPerCm * scaleX;

  let experiment: Experiment = first;
  // Two centimetres whole, by default: about what the eye has sharp at this distance, with a margin for the tracker.
  let innerCm = loadFovea()?.innerCm ?? 2;
  let outerCm = loadFovea()?.outerCm ?? 6;
  let following = true;
  let scene: FoveatedScene | null = null;
  let layers: HTMLElement[] = [];
  let words: SwappedText | null = null;
  let at: Point = { x: width / 2, y: height / 2 };
  let raw: Point | null = null;
  let seen = false;
  let outline = false;
  /** The calibration's screen is light unless the person chose the dark one: the screen lights the face. */
  let light = loadLight();
  let over = false;
  let centring: string | null = null;
  let note = "";
  let costs: number[] = [];
  let count = 0;
  let since = performance.now();
  // Where the pointer is: a cross the person looks at and clicks on.
  let cross: Point | null = null;
  let eyePx = 0;
  let headView: HeadView | null = null;
  let headNow: number[] = [];
  /** By how much the page missed at each of the last clicks, in centimetres. */
  const misses: number[] = [];
  const recent: { t: number; raw: Point }[] = [];
  const frames: FaceFrame[] = [];
  const clicks: DriftRecording["clicks"] = [];
  /** The lessons the following began with: the calibration's dots, and the clicks kept from earlier. */
  let startedFrom: Lesson[] = [];
  const recentres: number[] = [];
  const startedAt = new Date().toISOString();
  let perSecond = 0;

  const show = (which: Experiment): void => {
    experiment = which;
    const html = which === "text" ? textHtml() : which === "image" ? `<img class="picture" alt="" src="${picture ?? drawnPicture(width, height, ratio)}" />` : "";
    // The same content once a blur, the most blurred at the bottom and the sharp one on top.
    layers = [];
    $("layers").replaceChildren();
    if (html) {
      for (let k = BLURS - 1; k >= 0; k--) {
        const layer = document.createElement("div");
        layer.className = "layer";
        layer.innerHTML = html;
        $("layers").append(layer);
        layers[k] = layer;
      }
    }
    words = null;
    if (which === "letters") {
      const layer = document.createElement("div");
      layer.className = "layer";
      layer.innerHTML = wordsHtml();
      $("layers").append(layer);
      words = new SwappedText(layer, width, height);
    }
    stage.classList.toggle("light", light && which === "pointer");
    $("scene").hidden = which !== "scene";
    if (which === "scene" && !scene) scene = new FoveatedScene($<HTMLCanvasElement>("scene"), width, height, ratio);
    note = "";
  };

  const tenth = (cm: number, max: number): number => Math.min(max, Math.max(0, Math.round(cm * 10) / 10));
  const setRadii = (inner: number, outer: number): void => {
    innerCm = tenth(inner, Number(innerSlider.max));
    // The second radius is never within the first.
    outerCm = Math.max(innerCm, tenth(outer, Number(outerSlider.max)));
    innerSlider.value = String(innerCm);
    outerSlider.value = String(outerCm);
    note = "";
  };
  innerSlider.oninput = () => setRadii(Number(innerSlider.value), Math.max(outerCm, Number(innerSlider.value)));
  outerSlider.oninput = () => setRadii(Math.min(innerCm, Number(outerSlider.value)), Number(outerSlider.value));

  const save = (): void => {
    const fovea = foveaOf({ inner: innerCm, outer: outerCm }, used, estimator, experiment, new Date().toISOString());
    saveFovea(fovea);
    note = `kept: ${fovea.innerCm} and ${fovea.outerCm} cm`;
  };
  $("saveRadius").onclick = save;

  let tracker: Tracker | null = null;
  const centre = async (): Promise<void> => {
    if (!tracker || centring) return;
    centring = "Look at the dot";
    recentres.push(Math.round(performance.now() * 10) / 10);
    const read = await tracker.recentre({ x: used.screen.widthPx / 2, y: used.screen.heightPx / 2 }, 2000);
    centring = null;
    note = read ? "centred" : "the eyes were not read: not centred";
  };

  const onMouse = (event: MouseEvent): void => {
    if (event.target instanceof Element && event.target.closest("#hud")) {
      cross = null;
      return;
    }
    cross = { x: event.clientX, y: event.clientY };
    if (!mouse) return;
    at = cross;
    raw = at;
    seen = true;
  };
  const onClick = (event: MouseEvent): void => {
    // A click on the cross says: this is where I am looking.
    if (mouse || experiment !== "pointer" || centring || (event.target instanceof Element && event.target.closest("#hud"))) return;
    const t = performance.now();
    clicks.push({ t: Math.round(t * 10) / 10, x: event.clientX / scaleX, y: event.clientY / scaleY });
    const number = clicks.length;
    void tracker?.learn(t, { x: event.clientX / scaleX, y: event.clientY / scaleY }).then((missed) => {
      if (missed === null) {
        note = `click ${number}: the eyes were not read`;
        return;
      }
      misses.push((missed * scaleX) / pxPerCm);
      if (tracker) saveLessons(used, estimator, tracker.lessons);
      const last = misses.slice(-10);
      note = `click ${number}: off by ${misses[misses.length - 1].toFixed(1)} cm · last ${last.length}: ${(last.reduce((a, b) => a + b, 0) / last.length).toFixed(1)} cm`;
    });
  };
  const onGaze = (gaze: Gaze): void => {
    count++;
    if (gaze.cost !== null) costs.push(gaze.cost);
    if (gaze.frame.eyePx) eyePx = gaze.frame.eyePx;
    if (gaze.frame.head.length === 16) headNow = gaze.frame.head;
    raw = gaze.raw ? { x: gaze.raw.x * scaleX, y: gaze.raw.y * scaleY } : null;
    if (experiment === "pointer") frames.push(gaze.frame);
    if (raw) {
      recent.push({ t: performance.now(), raw });
      if (recent.length > 60) recent.shift();
    }
    if (gaze.point) {
      at = { x: gaze.point.x * scaleX, y: gaze.point.y * scaleY };
      seen = true;
    }
  };

  let running = true;
  const leave = (): void => {
    running = false;
  };
  const onKey = (event: KeyboardEvent): void => {
    const key = event.key.toLowerCase();
    if (key === "escape") leave();
    else if (key === "arrowup" || key === "+" || key === "=") setRadii(innerCm + 0.1, Math.max(outerCm, innerCm + 0.1));
    else if (key === "arrowdown" || key === "-") setRadii(innerCm - 0.1, outerCm);
    else if (key === "arrowright") setRadii(innerCm, outerCm + 0.2);
    else if (key === "arrowleft") setRadii(innerCm, outerCm - 0.2);
    else if (key === "4") show("scene");
    else if (key === "5") show("letters");
    else if (key === "w" && scene) scene.wire = !scene.wire;
    else if (key === "f") following = !following;
    else if (key === "s") save();
    else if (key === "c") void centre();
    else if (key === "b") {
      light = !light;
      saveLight(light);
      stage.classList.toggle("light", light && experiment === "pointer");
      note = light ? "a light screen for the calibration" : "a dark screen for the calibration";
    } else if (key === "n" && held && experiment === "pointer" && !mouse) {
      over = true;
      leave();
    }
    else if (key === "d") saveNow();
    else if (key === "x" && tracker) {
      tracker.teach([]);
      saveLessons(used, estimator, []);
      misses.length = 0;
      note = "the clicks' lessons are forgotten";
    }
    else if (key === "o") outline = !outline;
    else if (key === "h") $("hud").hidden = !$("hud").hidden;
    else if (key === "1") show("text");
    else if (key === "2") show("image");
    else if (key === "3") show("pointer");
    else return;
    event.preventDefault();
  };
  const onWheel = (event: WheelEvent): void => {
    const inner = innerCm - Math.sign(event.deltaY) * 0.2;
    setRadii(inner, Math.max(outerCm, inner));
    event.preventDefault();
  };
  const onFullscreen = (): void => {
    // Out of the full screen the targets are elsewhere than the calibration put them.
    if (!document.fullscreenElement && fullscreen) leave();
  };
  const fullscreen = !!document.fullscreenElement;
  window.addEventListener("keydown", onKey);
  window.addEventListener("wheel", onWheel, { passive: false });
  document.addEventListener("fullscreenchange", onFullscreen);
  window.addEventListener("mousemove", onMouse);
  stage.addEventListener("click", onClick);
  const keepRecording = (): void => {
    if (!tracker || !clicks.length) return;
    recording = { format: DRIFT_FORMAT, startedAt, estimator, model: tracker.fitted, screen: used.screen, camera: used.camera, frames: frames.slice(), clicks: clicks.slice(), recentres: recentres.slice(), seen: startedFrom };
  };
  const saveNow = (): void => {
    keepRecording();
    const kept = recording?.clicks.length ?? 0;
    saveRecording();
    // What is saved is not saved twice.
    frames.length = 0;
    clicks.length = 0;
    note = kept ? `${kept} clicks saved` : "no click to save";
  };
  $("saveClicksNow").onclick = saveNow;

  show(first);
  setRadii(innerCm, outerCm);

  try {
    if (mouse) {
      stage.classList.add("showing-cursor");
    } else {
      tracker = new Tracker(new CameraSource(delegate()), used, estimator);
      tracker.onGaze = onGaze;
      const kept = loadLessons(used, estimator);
      startedFrom = [...(used.seen ?? []), ...kept];
      tracker.teach(kept);
      headView = new HeadView($<HTMLCanvasElement>("head"), 170, ratio);
      centring = "Starting the camera…";
      draw();
      await tracker.start();
      centring = null;
      // Whoever sits down sits a little elsewhere than at the calibration: one look at the centre takes that away.
      // On the calibration's own screen the clicks do it.
      if (first !== "pointer") await centre();
    }
    while (running) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      draw();
    }
  } catch (error) {
    fail(error);
  }

  function draw(): void {
    const now = performance.now();
    if (now - since >= 1000) {
      perSecond = (count * 1000) / (now - since);
      count = 0;
      since = now;
      costs = costs.slice(-30);
    }
    const falloff = { inner: innerCm * pxPerCm, outer: outerCm * pxPerCm };
    if (layers.length) {
      const steps = rings(BLURS, falloff);
      layers.forEach((layer, k) => {
        const step = steps[k];
        // With the following off, the sharp layer alone, whole.
        const mask = !following ? (k === 0 ? "none" : "linear-gradient(transparent, transparent)") : k === BLURS - 1 ? "none" : `radial-gradient(circle at ${at.x}px ${at.y}px, #000 ${step.from}px, transparent ${Math.max(step.to, step.from + 1)}px)`;
        layer.style.maskImage = mask;
        layer.style.setProperty("-webkit-mask-image", mask);
        layer.style.filter = step.lost > 0 ? `blur(${(maxBlur * step.lost).toFixed(2)}px)` : "none";
      });
    }
    if (experiment === "scene" && scene) scene.draw(at, following ? falloff : null, now / 1000);
    $("head").hidden = experiment !== "pointer" || !headView;
    if (experiment === "pointer" && headView) headView.draw(headNow);
    if (experiment === "letters" && words) words.update(at, following ? falloff : null, 1.2 * pxPerCm);
    pen.clearRect(0, 0, width, height);
    // What is drawn over a light ground is dark, and the veil of the centring keeps the ground's light on the face.
    const pale = experiment === "text" || experiment === "image" || experiment === "letters" || (experiment === "pointer" && light);
    const ink = pale && experiment === "pointer" ? { ring: "#0969da", far: "#0969da66", each: "#00000055", point: "#1b1b1b", lost: "#8b949e", cross: "#cf222e" } : { ring: "#58a6ff", far: "#58a6ff66", each: "#ffffff55", point: "#ffffff", lost: "#8b949e", cross: "#ffd33d" };
    if (centring) {
      pen.fillStyle = pale ? "#f6f3eae6" : "#000000cc";
      pen.fillRect(0, 0, width, height);
      pen.fillStyle = pale ? "#1b1b1b" : "#ffffff";
      pen.beginPath();
      pen.arc(width / 2, height / 2, 5, 0, 2 * Math.PI);
      pen.fill();
      pen.font = "20px system-ui, sans-serif";
      pen.textAlign = "center";
      pen.fillText(centring, width / 2, height / 2 + 48);
    } else if (experiment === "pointer" || outline) {
      pen.lineWidth = 2;
      for (const [radius, colour] of [[falloff.inner, ink.ring], [falloff.outer, ink.far]] as const) {
        pen.strokeStyle = colour;
        pen.beginPath();
        pen.arc(at.x, at.y, radius, 0, 2 * Math.PI);
        pen.stroke();
      }
      if (experiment === "pointer") {
        // The answer of each frame, faint, and the filtered point the disc is centred on.
        if (raw) {
          pen.fillStyle = ink.each;
          pen.beginPath();
          pen.arc(raw.x, raw.y, 3, 0, 2 * Math.PI);
          pen.fill();
        }
        pen.fillStyle = seen ? ink.point : ink.lost;
        pen.beginPath();
        pen.arc(at.x, at.y, 5, 0, 2 * Math.PI);
        pen.fill();
        if (cross && !mouse) {
          // The pointer as a cross with an open middle: look at its centre, then click.
          pen.strokeStyle = ink.cross;
          pen.lineWidth = 2;
          pen.beginPath();
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            pen.moveTo(cross.x + 4 * dx, cross.y + 4 * dy);
            pen.lineTo(cross.x + 16 * dx, cross.y + 16 * dy);
          }
          pen.stroke();
          pen.fillStyle = ink.cross;
          pen.fillRect(cross.x - 1, cross.y - 1, 2, 2);
        }
      }
    }
    const deg = (cm: number): string => toDeg(cm * used.screen.pxPerCm, used.screen).toFixed(1);
    $("radiusText").textContent = `${innerCm.toFixed(1)} cm (${deg(innerCm)}°) · ${outerCm.toFixed(1)} cm (${deg(outerCm)}°)${following ? "" : " · not following"}`;
    if (experiment === "letters" && words) note = `${Math.round(100 * (words as SwappedText).swappedShare)} % of the letters swapped`;
    if (experiment === "scene" && scene) note = `${Math.round((100 * scene.drawn) / scene.full)} % of ${(scene.full / 1000).toFixed(0)} k faces`;
    const cost = costs.length ? costs.reduce((sum, value) => sum + value, 0) / costs.length : 0;
    $("status").textContent = `${mouse ? "pointer" : `${estimator} · ${perSecond.toFixed(0)} a second · ${cost.toFixed(0)} ms · eye ${eyePx.toFixed(0)} px${clicks.length ? ` · ${clicks.length} clicks` : ""}`}${note ? ` · ${note}` : ""}`;
  }

  window.removeEventListener("keydown", onKey);
  window.removeEventListener("wheel", onWheel);
  window.removeEventListener("mousemove", onMouse);
  stage.removeEventListener("click", onClick);
  stage.classList.remove("showing-cursor");
  keepRecording();
  document.removeEventListener("fullscreenchange", onFullscreen);
  tracker?.stop();
  if (!held && document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
  stage.hidden = true;
  stage.classList.remove("light");
  $("layers").replaceChildren();
  (scene as FoveatedScene | null)?.dispose();
  (headView as HeadView | null)?.dispose();
  $("head").hidden = true;
  $("scene").hidden = true;
  describe();
  return over;
}

wireCameraChoice($<HTMLSelectElement>("camera"), $<HTMLSelectElement>("size"), $<HTMLInputElement>("keepEyes"));

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-start]")) {
  button.onclick = () => void follow(button.dataset.start as Experiment);
}

describe();
