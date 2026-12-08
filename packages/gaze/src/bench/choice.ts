// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The two lists of a page where the person picks the camera and the size of
// its picture: a phone plugged in as a webcam is one more camera here.

import { cameraChoice, cameras, setCameraChoice } from "./source.ts";

const SIZES: [number, number][] = [
  [1280, 720],
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
];

export function wireCameraChoice(camera: HTMLSelectElement, size: HTMLSelectElement, eyes: HTMLInputElement): void {
  const keep = (): void => {
    const [width, height] = size.value.split("x").map(Number);
    setCameraChoice({ deviceId: camera.value || null, width, height, keepEyes: eyes.checked });
  };
  const choice = cameraChoice();
  eyes.checked = choice.keepEyes;
  eyes.onchange = keep;
  for (const [width, height] of SIZES) {
    const option = document.createElement("option");
    option.value = `${width}x${height}`;
    option.textContent = `${width} × ${height}`;
    option.selected = width === choice.width && height === choice.height;
    size.append(option);
  }
  const list = async (): Promise<void> => {
    const chosen = cameraChoice().deviceId;
    const found = await cameras().catch(() => []);
    camera.replaceChildren();
    const any = document.createElement("option");
    any.value = "";
    any.textContent = "the one the browser picks";
    camera.append(any);
    for (const device of found) {
      // Before the page has been let use a camera, the browser tells neither names nor identifiers.
      if (!device.deviceId) continue;
      const option = document.createElement("option");
      option.value = device.deviceId;
      option.textContent = device.label;
      option.selected = device.deviceId === chosen;
      camera.append(option);
    }
  };
  camera.onchange = keep;
  size.onchange = keep;
  // The names come once a camera has been used, and a phone may be plugged in at any time.
  camera.onfocus = () => void list();
  navigator.mediaDevices?.addEventListener?.("devicechange", () => void list());
  void list();
}
