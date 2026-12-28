// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// D-1267. Compare a static group extracted from a full LOD with the
// same group built directly. Render one frame per fresh collection.
import * as T from 'three';
import {treeLevel, treeLOD} from '../../../assets/procedural/trees/web/tree.mjs';

const species = ['birch', 'oak', 'fir', 'beech', 'willow'];
const bands = [{distance: 20, share: .15, minRadius: .01}, {distance: 50, share: .03, minRadius: .015}];
const history = [{id: 1, year: 1, kind: 'wound', height: 1.8, turn: .5, width: .16, length: .43}];
const width = 768, height = 432;

export function measureLevel(seed = 1253) {
  return compare(seed, false);
}

// D-1268. Compare reduced, dated maps against the driver's full mip
// chain on identical directly generated trees.
export function measureBark(seed = 1253) {
  return compare(seed, true);
}

function compare(seed, textures) {
  const renderer = new T.WebGLRenderer({antialias: true, preserveDrawingBuffer: true});
  renderer.setSize(width, height);
  const gl = renderer.getContext();
  let bytes = 0, textureBytes = 0, uploads = 0;
  const subImage = gl.texSubImage2D;
  gl.texSubImage2D = function (...args) {
    if (args[0] === gl.TEXTURE_2D && args[1] === 0 && args[8] instanceof Uint8Array) {
      textureBytes += args[8].byteLength;
      uploads++;
    }
    return subImage.apply(this, args);
  };
  const upload = gl.bufferData;
  gl.bufferData = function (target, data, usage, ...rest) {
    if (rest.length) throw Error('Unexpected partial buffer upload');
    bytes += typeof data === 'number' ? data : data.byteLength;
    return upload.call(this, target, data, usage);
  };
  function render(band, direct, textureMip = 0) {
    const far = band === bands[1];
    const camera = new T.PerspectiveCamera(far ? 33 : 64, width / height, .1, 150);
    camera.position.set(0, 7, far ? 55 : 24);
    camera.lookAt(0, 7, 0);
    const scene = new T.Scene(), sun = new T.DirectionalLight(0xfff9eb, 2.1);
    sun.position.set(1, 2, 1.3);
    scene.background = new T.Color(0xcfdce1);
    scene.add(sun, new T.HemisphereLight(0xfffffa, 0xb7bd9e, 1.6));
    let expected = 0;
    for (const [i, kind] of species.entries()) {
      const tree = direct ? treeLevel(kind, seed, {...band, textureMip}, history, 2)
        : treeLOD(kind, seed, [band], history, 2, 'two-triangle').levels[1].object;
      tree.visible = true;
      tree.position.x = 9 * (i - 2);
      tree.rotation.y = .3 * i;
      for (const part of tree.children)
        expected += part.geometry.index.count / 3 * (part.isInstancedMesh ? part.count : 1);
      scene.add(tree);
    }
    bytes = textureBytes = uploads = 0;
    renderer.render(scene, camera);
    const image = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, image);
    const {triangles, calls} = renderer.info.render;
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR || triangles !== expected ||
        calls !== 3 * species.length || !bytes) throw Error('Incomplete collection render');
    scene.traverse(m => {
      if (!m.isMesh) return;
      if (m.isInstancedMesh) m.dispose();
      m.geometry.dispose();
      for (const key of ['map', 'roughnessMap', 'normalMap']) m.material[key]?.dispose();
      m.material.dispose();
    });
    if (textures && uploads !== species.length * 6) throw Error('Expected six base map uploads per tree');
    return {image, triangles, calls, bytes, textureBytes};
  }
  try {
    if (textures) return bands.flatMap(band => {
      const control = render(band, true);
      return [1, 2, 3].map(textureMip => {
        const {image, triangles, calls, bytes, textureBytes} = render(band, true, textureMip);
        if (triangles !== control.triangles || bytes !== control.bytes ||
            textureBytes > control.textureBytes / 4 ** textureMip) throw Error('Unexpected bark cost');
        const ref = control.image;
        let occupied = 0, sum = 0, peak = 0, above16 = 0;
        for (let i = 0; i < ref.length; i += 4) {
          if (ref[i] === ref[0] && ref[i+1] === ref[1] && ref[i+2] === ref[2]) continue;
          occupied++;
          let max = 0;
          for (let c = 0; c < 3; c++) {
            const delta = Math.abs(image[i+c] - ref[i+c]);
            sum += delta;
            max = Math.max(max, delta);
          }
          peak = Math.max(peak, max);
          if (max > 16) above16++;
        }
        if (!occupied) throw Error('Empty image');
        return {seed, distance: band.distance, textureMip, triangles, calls, bytes,
          controlBytes: control.textureBytes, textureBytes, occupied, mean: sum / (3 * occupied), peak, above16};
      });
    });
    return bands.map(band => {
      const control = render(band, false), direct = render(band, true);
      const {triangles, calls, bytes, image} = direct;
      if (triangles !== control.triangles || bytes >= control.bytes) throw Error('Unexpected geometry cost');
      let changed = 0, occupied = 0;
      for (let i = 0; i < image.length; i += 4) {
        for (let c = 0; c < 4; c++) {
          if (image[i + c] !== control.image[i + c]) { changed++; break; }
        }
        if (image[i] !== image[0] || image[i+1] !== image[1] || image[i+2] !== image[2]) occupied++;
      }
      if (!occupied) throw Error('Empty image');
      return {seed, distance: band.distance, triangles, calls, controlBytes: control.bytes,
        directBytes: bytes, occupied, changed};
    });
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
