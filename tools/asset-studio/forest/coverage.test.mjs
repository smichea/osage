// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import test from 'node:test';
import assert from 'node:assert/strict';
import {silhouette} from './coverage.mjs';

test('half-covered mask is independent of organ and light at every analysis scale', () => {
  for (const size of [8,16,32,64]) {
    const p = new Uint8Array(3*4096);
    for (let v=0; v<3; v++) {
      for (let y=0; y<64/size; y++) for (let x=0; x<64/size; x++) {
        const a = v*4096+y*64+x;
        p[a] = (v<<6)|15;
        p[a+64/size] = (v<<6)|17;
      }
    }
    const result = silhouette(p,size);
    for (let v=0; v<3; v++) assert.equal(result[v*size**2/32],2);
  }
});

test('smaller masks pool raw coverage before the threshold', () => {
  const p = new Uint8Array(12288);
  p[0]=p[1]=0x71;
  p[4096]=0x71;
  p[4097]=0x61;
  const mask = silhouette(p,32);
  assert.equal(mask[0],1);
  assert.equal(mask[32],0);
  assert.throws(()=>silhouette(p,30));
  assert.throws(()=>silhouette(p.subarray(1),64));
});
