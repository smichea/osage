// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Box3,Vector3} from 'three';
import {separated,triangleIndex,certify,endpointBlocker,supportFace} from './city-clearance.mjs';
import {gradeOffset} from './city-walk.mjs';
import {walkCapsule} from './walker.js';

// Keep the exhaustive broad phase independent of the indexed traversal.
export function linearCertify(triangles,path,{radius,halfSegment,foot,skin},stats) {
  if (!path.length || !triangles.length) throw Error('empty clearance case');
  const spine = ([,x,y,z]) => [-1,1].map(sign =>
    new Vector3(x,y+foot+skin+sign*halfSegment,z));
  let start = spine(path[0]), candidates = 0;
  for (let i=0;i<path.length;++i) {
    const end = spine(path[i]);
    const core = [start[0],start[1],end[1],end[0]];
    const box = new Box3().setFromPoints(core).expandByScalar(radius+1e-6);
    for (const tri of triangles) {
      if (stats) ++stats.boxes;
      if (!tri.box.intersectsBox(box)) continue;
      ++candidates;
      if (!separated(core,tri.points,radius))
        return {clear:false,candidates,segment:i,hit:tri.name,face:tri.face};
    }
    start = end;
  }
  return {clear:true,candidates,segments:path.length-1};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2], raw = await readFile(file);
  assert.equal(basename(file),createHash('sha256').update(raw).digest('hex')+'.json');
  const {shapes} = JSON.parse(raw);
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const routes = JSON.parse(input);
  const start = performance.now(), index = triangleIndex(shapes);
  const build_ms = performance.now()-start;
  const paths = [];
  for (const {path,supportPlanes=[],lift} of routes) {
    paths.push(path);
    const adjusted = gradeOffset(path);
    if (adjusted) paths.push(adjusted.path);
    if (lift !== undefined) paths.push(path.map(([s,x,y,z]) => [s,x,y+lift,z]));
    for (const [name,face] of supportPlanes)
      assert.equal(supportFace(index,name,face),index.triangles.find(t => t.name === name && t.face === face));
    for (const point of [path[0],path.at(-1)])
      assert.deepEqual(endpointBlocker(index,point,walkCapsule,.025,.09),
        endpointBlocker(index.triangles,point,walkCapsule,.025,.09));
  }
  function measure(source,stats) {
    const before = performance.now();
    const check = source === index ? certify : linearCertify;
    const results = paths.map(path => check(source,path,walkCapsule,stats));
    return {ms:performance.now()-before,results};
  }
  const linear = {boxes:0}, indexed = {boxes:0};
  const expected = measure(index.triangles,linear).results;
  assert.deepEqual(measure(index,indexed).results,expected);
  const timings = [[],[]];
  for (let i=0;i<5;++i) {
    for (const j of i%2 ? [1,0] : [0,1]) {
      const {ms,results} = measure(j ? index : index.triangles);
      assert.deepEqual(results,expected);
      timings[j].push(ms);
    }
  }
  [linear.median_ms,indexed.median_ms] = timings.map(values => values.sort((a,b) => a-b)[2]);
  console.log(JSON.stringify({profiles:routes.length,paths:paths.length,triangles:index.triangles.length,
    bounds_bytes:index.levels.reduce((sum,row) => sum+row.byteLength,0),build_ms,linear,indexed}));
}
