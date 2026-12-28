// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {skyVisibility} from './sky-visibility.mjs';

self.onmessage = async ({data}) => {
  try {
    const field = data?.kind === 'volume'
      ? (await import('./sky-volume.mjs')).skyVolume(data)
      : skyVisibility(data);
    const buffers = [field.pixels.buffer];
    if (field.ground) buffers.push(field.ground.pixels.buffer);
    self.postMessage(field, buffers);
  } catch {
    self.postMessage(null);
  }
};
