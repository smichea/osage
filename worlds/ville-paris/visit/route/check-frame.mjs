// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// node check-frame.mjs CONTENT_ROOT/manifests/DIGEST.json
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Quaternion, Texture, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const filename = process.argv[2];
const raw = await readFile(filename);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
assert.ok(filename.endsWith('/' + sha256(raw) + '.json'));
const {files, frame} = JSON.parse(raw);
const bytes = await readFile(resolve(dirname(filename), '..', files.visual.path));
assert.equal(sha256(bytes), files.visual.sha256);
assert.deepEqual(frame.axes, ['east', 'up', 'south']);
assert.equal(frame.horizontal, 'WGS84-local-tangent');
assert.equal(frame.vertical, 'NGF-IGN69');

const ref = async name => JSON.parse(await readFile(new URL('../reference/' + name, import.meta.url)));
const controls = await ref('frame-controls.json');
const block = await ref('block.geojson');
const building = block.features.find(f => f.id === controls.feature);
assert.ok(building);
const q = new Quaternion(...controls.localToEnuXyzw);
for (let i = 0; i < 3; i++) {
  const axis = new Vector3().setComponent(i, 1).applyQuaternion(q);
  assert.ok(axis.distanceTo(new Vector3(...controls.enuBasisImages[i])) < 1e-12);
}

// Geometry-only test. Texture decoding requires a browser image context.
const loader = new GLTFLoader();
loader.register(() => ({name: 'coordinate_check', loadTexture: () => Promise.resolve(new Texture())}));
const {scene} = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
scene.updateMatrixWorld(true);
const vertices = [];
scene.traverse(object => {
  if (object.userData.sourceId !== controls.feature || !object.geometry) return;
  const positions = object.geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    vertices.push(new Vector3().fromBufferAttribute(positions, i).applyMatrix4(object.matrixWorld));
  }
});
const radians = Math.PI / 180;
const lat = frame.latitude_deg * radians;
const e2 = 6.6943799901413165e-3;
const normal = Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
const east = 6378137 / normal * Math.cos(lat) * radians;
const north = 6378137 * (1 - e2) / normal ** 3 * radians;
for (const [i, vertex] of controls.vertexIndices.entries()) {
  const [lon, latitude] = building.geometry.coordinates[0][0][vertex];
  const expected = new Vector3(...controls.expectedLocal[i]);
  const projected = new Vector3((lon - frame.longitude_deg) * east, i === 0 ? 0 : building.properties.hauteur, -(latitude - frame.latitude_deg) * north);
  assert.ok(projected.distanceTo(expected) < 1e-6);
  const error = Math.min(...vertices.map(p => p.distanceTo(projected)));
  assert.ok(error < 1e-4, `missing control ${i}, nearest vertex ${error} m`);
  const closest = vertices.find(p => p.distanceTo(projected) === error);
  const backLon = frame.longitude_deg + closest.x / east;
  const backLat = frame.latitude_deg - closest.z / north;
  console.log(JSON.stringify({vertex, metres: closest.toArray(), error_m: error,
    roundtrip_m: Math.hypot((backLon-lon)*east, (backLat-latitude)*north)}));
}
