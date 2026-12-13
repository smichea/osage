// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Where the bench's frames come from: the camera with MediaPipe's face
// landmarker, or the simulated person. The camera's pictures never leave
// this file: what comes out is coordinates.

import { FaceLandmarker, FilesetResolver } from "@mediapipe/tasks-vision";
import { type FaceFrame, KEPT, noFace, SHAPES } from "../frame.ts";
import { type EyeCrop, refineIris } from "../iris.ts";
import { DEFAULT_SYNTHETIC, type Pose, restAt, SyntheticFace } from "../synthetic.ts";

export interface FrameSource {
  readonly kind: "camera" | "synthetic";
  /** Called with each frame once the source has started. */
  onFrame: ((frame: FaceFrame) => void) | null;
  /** Starts the source; answers with the size of its pictures. */
  start(): Promise<{ width: number; height: number }>;
  stop(): void;
  /** The camera's picture, for the person to see themselves before the task; shown on this page only. */
  readonly preview: HTMLVideoElement | null;
  /** Tells the simulated person what is on the screen, in centimetres from its top left corner. */
  shown(target: [number, number] | null, movedHead: boolean): void;
}

const round = (value: number, digits: number): number => {
  const k = 10 ** digits;
  return Math.round(value * k) / k;
};

/**
 * The face landmarker, from this machine's own files: the model of the asset
 * manifest and the WebAssembly of the MediaPipe package. Needs no camera.
 */
export async function loadLandmarker(delegate: "CPU" | "GPU"): Promise<FaceLandmarker> {
  const model = new URL("models/face_landmarker.task", document.baseURI).href;
  const there = await fetch(model, { method: "HEAD" }).catch(() => null);
  if (!there?.ok) throw new Error("The landmark model is not on this machine. Fetch the assets of the manifest (python3 tools/fetch-assets.py) and start the page again.");
  const files = await FilesetResolver.forVisionTasks(new URL("mediapipe", document.baseURI).href);
  return FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: model, delegate },
    runningMode: "VIDEO",
    numFaces: 1,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  });
}

/** Which camera the pages use and the size of picture asked of it; kept in this browser. */
export interface CameraChoice {
  deviceId: string | null;
  width: number;
  height: number;
  /** Whether the frames carry the squares of the picture around the eyes. Off unless the person turns it on. */
  keepEyes: boolean;
}

const CHOICE_KEY = "osage-gaze-camera";
/** Full HD by default: a degree of gaze is half a pixel of the iris at 1280 by 720. */
export const DEFAULT_CHOICE: CameraChoice = { deviceId: null, width: 1920, height: 1080, keepEyes: false };

export function cameraChoice(): CameraChoice {
  try {
    return { ...DEFAULT_CHOICE, ...(JSON.parse(localStorage.getItem(CHOICE_KEY) ?? "{}") as Partial<CameraChoice>) };
  } catch {
    return DEFAULT_CHOICE;
  }
}

export const setCameraChoice = (choice: CameraChoice): void => localStorage.setItem(CHOICE_KEY, JSON.stringify(choice));

/** The cameras of this machine. Their names are told only once the page has been let use a camera. */
export async function cameras(): Promise<{ deviceId: string; label: string }[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((device) => device.kind === "videoinput").map((device, i) => ({ deviceId: device.deviceId, label: device.label || `camera ${i + 1}` }));
}

/** After this many fits of an eye, its iris is taken to have the size they agree on. */
const RADIUS_AFTER = 30;

/** The landmark model is run on a picture when the last one it ran on is this old; between, the irises alone are fitted. */
const LANDMARKS_EVERY_MS = 200;
/** Landmarks older than this say nothing of where the eyes are now. */
const BETWEEN_MS = 350;

/** An edge weaker than this, in grey levels of 255, is not an iris against its white. */
const IRIS_EDGE = 6;

export class CameraSource implements FrameSource {
  readonly kind = "camera";
  onFrame: ((frame: FaceFrame) => void) | null = null;
  readonly preview = document.createElement("video");
  private landmarker: FaceLandmarker | null = null;
  private stream: MediaStream | null = null;
  private running = false;
  private readonly delegate: "CPU" | "GPU";
  private readonly crop = document.createElement("canvas");
  private readonly pen = this.crop.getContext("2d", { willReadFrequently: true })!;
  private keepEyes = false;
  /** For each eye (by its centre's landmark), the fitted radii so far as shares of the eye's width. */
  private readonly radii = new Map<number, number[]>();
  /** The last picture whose landmarks were found: them, its frame, when it was taken, and where its irises were fitted. */
  private last: { landmarks: { x: number; y: number }[]; frame: FaceFrame; taken: number; irises: ([number, number] | null)[] } | null = null;

  /** The processor by default: a game's graphics card is busy drawing the game. */
  constructor(delegate: "CPU" | "GPU" = "CPU") {
    this.delegate = delegate;
  }

  async start(): Promise<{ width: number; height: number }> {
    // The landmarker first: the camera is not asked for if the page cannot read its pictures.
    this.landmarker = await loadLandmarker(this.delegate);

    const choice = cameraChoice();
    this.keepEyes = choice.keepEyes;
    this.radii.clear();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { ...(choice.deviceId ? { deviceId: { exact: choice.deviceId } } : { facingMode: "user" }), width: { ideal: choice.width }, height: { ideal: choice.height }, frameRate: { ideal: 30 } },
    });
    this.preview.srcObject = this.stream;
    this.preview.muted = true;
    this.preview.playsInline = true;
    await this.preview.play();

    this.running = true;
    this.next();
    return { width: this.preview.videoWidth, height: this.preview.videoHeight };
  }

  private next(): void {
    if (!this.running) return;
    const video = this.preview;
    if ("requestVideoFrameCallback" in video) {
      video.requestVideoFrameCallback((now, metadata) => {
        // When the camera took the picture, where the browser tells; else when the page was given it.
        this.read(now, metadata.captureTime ?? metadata.presentationTime ?? now, metadata.captureTime);
        this.next();
      });
    } else {
      requestAnimationFrame((now) => {
        this.read(now, now, undefined);
        this.next();
      });
    }
  }

  /**
   * A picture between two of the landmark model's: the face is taken to be
   * where it was a moment ago, and the irises are fitted in the new picture
   * from where they were. A frame-to-frame spread of 1.7 cm on the screen
   * was what limited a person's 206 clicks, with four or five frames a
   * click: more fits a second is what brings it down.
   */
  private between(taken: number): boolean {
    const last = this.last;
    if (!last || !last.frame.face || taken - last.taken > BETWEEN_MS || taken <= last.frame.t) return false;
    const before = performance.now();
    const width = this.preview.videoWidth;
    const height = this.preview.videoHeight;
    const wide = (a: number, b: number): number => Math.hypot((last.landmarks[a].x - last.landmarks[b].x) * width, (last.landmarks[a].y - last.landmarks[b].y) * height);
    const kept: EyeCrop[] = [];
    const right = this.fit(last.landmarks, 468, 469, wide(33, 133), kept, last.irises[0]);
    const left = this.fit(last.landmarks, 473, 474, wide(263, 362), kept, last.irises[1]);
    if (!right || !left) return false;
    last.irises = [right, left];
    const frame: FaceFrame = { ...last.frame, t: round(taken, 1), iris: [...right, ...left], stale: round(taken - last.taken, 1), cost: round(performance.now() - before, 2) };
    delete frame.age;
    delete frame.eyes;
    if (this.keepEyes && kept.length === 2) frame.eyes = kept;
    this.onFrame?.(frame);
    return true;
  }

  private read(now: number, taken: number, captured: number | undefined): void {
    if (!this.landmarker || !this.running) return;
    // The landmark model on one picture in a few; the irises alone on the others.
    if (this.last && taken - this.last.taken < LANDMARKS_EVERY_MS && this.between(taken)) return;
    const before = performance.now();
    const result = this.landmarker.detectForVideo(this.preview, now);
    const after = performance.now();
    const landmarks = result.faceLandmarks[0];
    let frame: FaceFrame;
    if (!landmarks || landmarks.length < 478) {
      frame = noFace(round(taken, 1));
      this.last = null;
    } else {
      const scores = new Map<string, number>();
      for (const category of result.faceBlendshapes?.[0]?.categories ?? []) scores.set(category.categoryName, category.score);
      const matrix = result.facialTransformationMatrixes?.[0]?.data;
      frame = {
        t: round(taken, 1),
        face: true,
        points: KEPT.flatMap((i) => [round(landmarks[i].x, 5), round(landmarks[i].y, 5), round(landmarks[i].z, 5)]),
        shapes: scores.size ? SHAPES.map((name) => round(scores.get(name) ?? 0, 4)) : [],
        head: matrix ? Array.from(matrix, (value) => round(value, 4)) : [],
      };
      const width = this.preview.videoWidth;
      const height = this.preview.videoHeight;
      const wide = (a: number, b: number): number => Math.hypot((landmarks[a].x - landmarks[b].x) * width, (landmarks[a].y - landmarks[b].y) * height);
      frame.eyePx = round((wide(33, 133) + wide(263, 362)) / 2, 1);
      // The irises again, in the picture itself: right (centre 468, ring 469 to 472), then left (473, 474 to 477).
      const kept: EyeCrop[] = [];
      const right = this.fit(landmarks, 468, 469, wide(33, 133), kept, null);
      const left = this.fit(landmarks, 473, 474, wide(263, 362), kept, null);
      this.last = { landmarks, frame, taken, irises: [right, left] };
      if (right && left) frame.iris = [...right, ...left];
      if (this.keepEyes && kept.length === 2) frame.eyes = kept;
    }
    frame.cost = round(after - before, 2);
    if (captured !== undefined) frame.age = round(after - captured, 1);
    this.onFrame?.(frame);
  }

  /** One iris fitted in the camera's picture, as fractions of it; null where no edge was found. */
  private fit(landmarks: { x: number; y: number }[], centre: number, ring: number, eyeWidth: number, kept: EyeCrop[], from: [number, number] | null): [number, number] | null {
    const width = this.preview.videoWidth;
    const height = this.preview.videoHeight;
    // From where the iris was last fitted, when the landmarks are an earlier picture's.
    const cx = (from ? from[0] : landmarks[centre].x) * width;
    const cy = (from ? from[1] : landmarks[centre].y) * height;
    let r = 0;
    for (let k = 0; k < 4; k++) r += Math.hypot((landmarks[ring + k].x - landmarks[centre].x) * width, (landmarks[ring + k].y - landmarks[centre].y) * height) / 4;
    if (!(r >= 3)) return null;
    const half = Math.ceil(2.2 * r);
    const size = 2 * half;
    const left = Math.round(cx) - half;
    const top = Math.round(cy) - half;
    if (left < 0 || top < 0 || left + size > width || top + size > height) return null;
    if (this.crop.width < size || this.crop.height < size) {
      this.crop.width = size;
      this.crop.height = size;
    }
    this.pen.drawImage(this.preview, left, top, size, size, 0, 0, size, size);
    const rgba = this.pen.getImageData(0, 0, size, size).data;
    const grey = new Float32Array(size * size);
    // The red of a picture tells iris from white best: skin and lids are bright in it, brown and blue irises dark.
    for (let i = 0; i < grey.length; i++) grey[i] = rgba[4 * i];
    if (this.keepEyes) {
      let text = "";
      for (let i = 0; i < grey.length; i++) text += String.fromCharCode(rgba[4 * i], rgba[4 * i + 1], rgba[4 * i + 2]);
      kept.push({ left, top, size, rgb: btoa(text) });
    }
    // Once the iris's size is known, as a share of the eye's width, only its place is fitted.
    const shares = this.radii.get(centre) ?? [];
    this.radii.set(centre, shares);
    const known = shares.length >= RADIUS_AFTER && eyeWidth > 0;
    const guess = { x: cx - left, y: cy - top, r: known ? shares.slice().sort((a, b) => a - b)[shares.length >> 1] * eyeWidth : r };
    const found = refineIris({ data: grey, width: size, height: size }, guess, { fixedRadius: known });
    if (found.strength < IRIS_EDGE) return null;
    if (!known && eyeWidth > 0) shares.push(found.r / eyeWidth);
    return [round((left + found.x) / width, 6), round((top + found.y) / height, 6)];
  }

  stop(): void {
    this.running = false;
    this.last = null;
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.preview.srcObject = null;
    this.landmarker?.close();
    this.landmarker = null;
  }

  shown(): void {}
}

/** The simulated person, at the pace of a camera: for checking the page itself. */
export class SyntheticSource implements FrameSource {
  readonly kind = "synthetic";
  onFrame: ((frame: FaceFrame) => void) | null = null;
  readonly preview = null;
  private readonly face = new SyntheticFace(DEFAULT_SYNTHETIC, 1);
  private readonly rest: Pose;
  private looking: [number, number];
  private moved = false;
  private timer = 0;
  private readonly head: boolean;

  constructor(distanceCm: number, head: boolean) {
    this.rest = restAt(DEFAULT_SYNTHETIC, distanceCm);
    this.looking = [DEFAULT_SYNTHETIC.widthCm / 2, DEFAULT_SYNTHETIC.heightCm / 2];
    this.head = head;
  }

  async start(): Promise<{ width: number; height: number }> {
    this.timer = window.setInterval(() => {
      const t = performance.now();
      let pose: Pose = this.moved ? { ...this.rest, x: this.rest.x + 2, z: this.rest.z - 3, yaw: 3, pitch: -2 } : this.rest;
      if (this.head) {
        const degrees = (opposite: number): number => (0.8 * Math.atan2(opposite, pose.z) * 180) / Math.PI;
        pose = { ...pose, yaw: pose.yaw - degrees(this.looking[0] - pose.x), pitch: pose.pitch + degrees(this.looking[1] - pose.y) };
      }
      const frame = this.face.frame(round(t, 1), this.looking, pose, t % 4000 < 150);
      frame.cost = 0;
      this.onFrame?.(frame);
    }, 1000 / 30);
    return { width: 1280, height: 720 };
  }

  stop(): void {
    window.clearInterval(this.timer);
  }

  shown(target: [number, number] | null, movedHead: boolean): void {
    this.moved = movedHead;
    // The simulated screen is 53 by 30 cm whatever the window: the page passes fractions of it.
    const next: [number, number] = target ?? [DEFAULT_SYNTHETIC.widthCm / 2, DEFAULT_SYNTHETIC.heightCm / 2];
    // An eye takes a quarter of a second to leave for a new target.
    window.setTimeout(() => {
      this.looking = next;
    }, 250);
  }
}
