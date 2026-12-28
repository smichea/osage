// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {MeshoptSimplifier} from '../../../node_modules/meshoptimizer/meshopt_simplifier.js';

self.onmessage = async ({data}) => {
  try {
    await MeshoptSimplifier.ready;
    const {indices, positions, colours} = data;
    const [reduced, relative] = MeshoptSimplifier.simplifyWithAttributes(
      new Uint32Array(indices), positions, 3, colours, 3, [.5, .5, .5], null,
      6000, .007, ['Prune', 'Permissive']);
    const error = relative * MeshoptSimplifier.getScale(positions, 3);
    const output = positions.length / 3 < 65535 ? new Uint16Array(reduced) : reduced;
    self.postMessage({indices: output, error}, [output.buffer]);
  } catch {
    self.postMessage(null);
  }
};
