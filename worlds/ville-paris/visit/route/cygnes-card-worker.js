// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {rasterCrown} from './cygnes-raster.js';

self.onmessage=({data})=>{
  const result=rasterCrown(data);
  self.postMessage(result,[result.rgba.buffer]);
};
