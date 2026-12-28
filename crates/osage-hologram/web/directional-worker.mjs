// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {directionalAtlas} from './directional-atlas.mjs';

self.onmessage=({data})=>{
  const atlas=directionalAtlas(data,true,data.layout);
  self.postMessage(atlas,[atlas.rgba.buffer]);
};
