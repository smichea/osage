// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';

// Only Q243 receives this illustrative illumination. Its material is
// shared with the upstream ground, so retain the original for daylight.
export function nightLandmark(mesh) {
  const g = mesh.geometry, original = mesh.material;
  const {position, normal, color} = g.attributes;
  const decks = mesh.userData.platformsM;
  if (!decks || !color || !normal || g.attributes.uv1 || !original.isMeshStandardMaterial) return;
  let lit;
  function build() {
    // At this distance one horizontal texel covers about 1.3 vertical metres.
    const pixels = new Uint8Array(256 * 32 * 4);
    for (let x = 0; x < 256; x++) {
      const height = 330 * x / 255;
      const distance = Math.min(...decks.map(y => Math.abs(height - y)));
      const rim = Math.exp(-distance * distance / 4);
      const wash = .58 + .28 * Math.cos(height * .113) + .33 * Math.exp(-distance / 12);
      const mast = height > 300 ? .35 : 1;
      for (let y = 0; y < 32; y++) {
        const gain = Math.min(1, mast * (wash * (.06 + .91 * y / 31) + .46 * rim));
        pixels.set([Math.round(255 * gain), Math.round((88 + 75 * rim) * gain),
                    Math.round((16 + 52 * rim) * gain), 255], 4 * (256 * y + x));
      }
    }
    const coords = new Uint8Array(position.count * 2);
    for (let i = 0; i < position.count; i++) {
      const facing = Math.abs(.8 * normal.getX(i) - .6 * normal.getZ(i));
      const red = Math.round(color.getX(i) * 255);
      const member = red === 47 ? 1 : red === 65 ? .48 : .22;
      coords[2*i] = Math.round(255 * THREE.MathUtils.clamp(position.getY(i) / 330, 0, 1));
      coords[2*i+1] = Math.round(255 * member * (.14 + .86 * facing));
    }
    const ramp = new THREE.DataTexture(pixels, 256, 32);
    ramp.channel = 1;
    ramp.minFilter = ramp.magFilter = THREE.LinearFilter;
    ramp.needsUpdate = true;
    g.setAttribute('uv1', new THREE.BufferAttribute(coords, 2, true));
    const material = original.clone();
    material.emissiveMap = ramp;
    material.emissive.setHex(0xffffff);
    material.emissiveIntensity = .92;
    return material;
  }
  return {
    fade(weight) { if(lit)lit.emissiveIntensity=.92*weight; },
    apply(dark) {
      if (dark) { lit ??= build(); lit.emissiveIntensity=.92; }
      mesh.material = dark ? lit : original;
    },
    dispose() {
      if (!lit) return;
      mesh.material = original;
      lit.emissiveMap.dispose();
      lit.dispose();
      g.deleteAttribute('uv1');
    }
  };
}
