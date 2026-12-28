// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Embedded in the offline test document with keys, files and png by check-city-masonry.py.
import * as T from 'three';
import {loadCitySkyline} from 'city';

try {
  const read = name => Uint8Array.from(atob(files[name]), c => c.charCodeAt(0));
  const view = await loadCitySkyline({
    footprint:keys.footprint, skyline:keys.buildings, crossing:keys.crossing,
    readBoundary:read, readSkyline:read, readCrossing:read, windowXZ:[1050,-920,1050,-920],
    material:new T.MeshBasicMaterial(),
    crossingMaterial:new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide})
  });
  const mesh = view.group.children.find(m => Array.isArray(m.material));
  const geometry = mesh.geometry;
  const group = geometry.groups.find(g => g.materialIndex === 1);
  // Aim squarely at a large textured face, avoiding an empty comparison.
  const point = i => new T.Vector3().fromBufferAttribute(geometry.attributes.position,geometry.index.getX(i));
  let face;
  for (let i=group.start;i<group.start+group.count;i+=3) {
    const tri = new T.Triangle(point(i),point(i+1),point(i+2));
    if (!face || tri.getArea()>face.getArea()) face = tri;
  }
  const renderer = new T.WebGLRenderer();
  renderer.setSize(256,256);
  const scene = new T.Scene();
  scene.add(mesh);
  const camera = new T.OrthographicCamera(-3,3,3,-3,.01,30);
  const centre = face.getMidpoint(new T.Vector3()).add(mesh.position);
  camera.position.copy(centre).addScaledVector(face.getNormal(new T.Vector3()),10);
  camera.lookAt(centre);
  const render = () => {
    renderer.render(scene,camera);
    const gl = renderer.getContext(), pixels = new Uint8Array(256*256*4);
    gl.readPixels(0,0,256,256,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    if (gl.getError() !== gl.NO_ERROR) throw Error('WebGL read failed');
    return pixels;
  };
  const actual = render();
  const original = mesh.material[1].map;
  const image = new Image();
  image.src = 'data:image/png;base64,'+png;
  await image.decode();
  const reference = new T.Texture(image);
  reference.colorSpace = T.SRGBColorSpace;
  reference.wrapS = reference.wrapT = T.RepeatWrapping;
  reference.flipY = false;
  reference.needsUpdate = true;
  mesh.material[1].map = reference;
  const expected = render();
  mesh.material[1].map = null;
  mesh.material[1].needsUpdate = true;
  const flat = render();
  const different = other => {
    let count = 0;
    for (let i=0;i<actual.length;i+=4)
      if (actual[i]!==other[i] || actual[i+1]!==other[i+1] || actual[i+2]!==other[i+2]) ++count;
    return count;
  };
  const errors = different(expected), changed = different(flat);
  if (errors || changed < 512) throw Error(JSON.stringify({errors,changed}));
  mesh.material[1].map = original;
  reference.dispose();
  view.dispose();
  renderer.dispose();
  document.body.textContent = 'PASS '+JSON.stringify({errors,changed});
} catch (error) {
  document.body.textContent = 'FAIL '+error.message;
}
