// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {batchBuildings} from './building-batches.js';

function worldRadius(mesh) {
  if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
  return mesh.geometry.boundingSphere.clone().applyMatrix4(mesh.matrixWorld).radius;
}

function summary(rows) {
  const extraTriangles = rows.map(([, , original, batched]) => batched - original).sort((a,b) => a-b);
  const deltaCalls = rows.map(([a,b]) => b-a);
  return {
    poses: rows.length,
    originalCalls: rows.reduce((n, [a]) => n+a, 0),
    batchedCalls: rows.reduce((n, [,b]) => n+b, 0),
    extraCallSamples: deltaCalls.filter(n => n>0).length,
    oneExtraCall: deltaCalls.filter(n => n===1).length,
    worstExtraCalls: Math.max(...deltaCalls),
    extraTrianglesP95: extraTriangles[Math.ceil(.95*rows.length)-1],
    extraTrianglesMax: extraTriangles.at(-1)
  };
}

// All variants reuse the same feet and orientation sequence and the production
// merger. Resetting the scene between sizes restores the original visibility.
export function compareBuildingCells({gltf, originals, sourceNodes, costs, triangles, camera, compare, samples, headings, views, observeRows}) {
  const cells = {};
  for (const size of [16, 32, 48, 64]) {
    const abort = new AbortController();
    batchBuildings(gltf, abort.signal, size);
    const groups = [];
    gltf.scene.traverseVisible(n => { if (n.userData.buildingSourceIds) groups.push(n); });
    const meshes = [...originals.filter(m => m.visible), ...groups];
    gltf.scene.updateWorldMatrix(true, true);
    const spheres = groups.map(m => {
      costs.set(m, triangles(m));
      const members = m.userData.buildingSourceIds;
      assert.equal(costs.get(m), members.reduce((n,id) => n+costs.get(sourceNodes.get(id)), 0));
      return {members, groupRadius: worldRadius(m),
        maxMemberRadius: Math.max(...members.map(id => worldRadius(sourceNodes.get(id))))};
    });
    const shell = spheres.map(s => s.groupRadius / s.maxMemberRadius);
    const cameras = {};
    for (const [name, view] of Object.entries(views)) {
      camera.position.fromArray(view.eye);
      camera.quaternion.fromArray(view.orientation);
      const {before, after} = compare(meshes);
      const counts = [before.calls, after.calls, before.triangles, after.triangles];
      assert.equal(before.calls, view.before.buildingCalls);
      assert.equal(before.triangles, view.before.buildingTriangles);
      if (size === 64) {
        assert.equal(after.calls, view.after.buildingCalls);
        assert.equal(after.triangles, view.after.buildingTriangles);
      }
      cameras[name] = counts;
    }
    const byDirection = {}, all = [];
    for (const [direction, offset] of Object.entries(headings)) {
      const rows = [];
      for (const pose of samples) {
        camera.position.fromArray(pose.eye);
        camera.rotation.set(.03, pose.heading + offset, 0, 'YXZ');
        const {before, after} = compare(meshes);
        const row = [before.calls, after.calls, before.triangles, after.triangles];
        const control = pose[direction];
        assert.equal(row[0], control[0]);
        assert.equal(row[2], control[2]);
        if (size === 64) assert.deepEqual(row, control);
        rows.push(row);
      }
      observeRows?.(size, direction, rows);
      const stats = summary(rows);
      const firstWorst = rows.findIndex(([, , original, batched]) => batched-original === stats.extraTrianglesMax);
      const pose = samples[firstWorst];
      byDirection[direction] = {...stats,
        firstWorst: {step: pose.step, metres: pose.metres, eye: pose.eye, yaw: pose.heading + offset, counts: rows[firstWorst]}};
      all.push(...rows);
    }
    cells[size] = {groups: groups.length, singletons: meshes.length - groups.length,
      largestGroupToMemberRadius: shell.length ? Math.max(...shell) : null,
      spheres, cameraPredictions: cameras, byDirection, all: summary(all)};
    abort.abort();
    assert(originals.every(n => n.visible));
  }
  return cells;
}
