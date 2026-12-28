// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {Box3, Triangle, Vector3} from 'three';

// Any separating direction is sufficient. Failing to find one is inconclusive.
const guard = 1e-6;
function separates(a,b,axis,radius) {
  const size = axis.length();
  if (!(size > 0)) return false;
  const u = a.map(p => p.dot(axis)), v = b.map(p => p.dot(axis));
  const gap = Math.max(Math.min(...u)-Math.max(...v),Math.min(...v)-Math.max(...u));
  return gap > size*(radius+guard);
}

function edges(points) {
  return points.map((p,i) => points[(i+1)%points.length].clone().sub(p));
}

export function separated(a,b,radius) {
  const first = edges(a), second = edges(b);
  const test = axis => separates(a,b,axis,radius);
  if (test(first[0].clone().cross(first[1])) || test(second[0].clone().cross(second[1]))) return true;
  for (const e of first) for (const f of second)
    if (test(e.clone().cross(f))) return true;
  for (let i=0;i<a.length;++i) for (let j=0;j<b.length;++j) {
    const d = a[i].clone().sub(b[j]);
    if (test(d)) return true;
    for (const e of [first[i],second[j]]) {
      if (e.lengthSq() && test(d.clone().addScaledVector(e,-d.dot(e)/e.lengthSq()))) return true;
    }
  }
  return false;
}

// Group consecutive faces so traversal preserves the first failing witness.
const fanout = 8;
export function triangleIndex(shapes) {
  const ranges = new Map();
  const triangles = [];
  for (const {name,positions,indices} of shapes) {
    if (!ranges.has(name)) ranges.set(name,[]);
    ranges.get(name).push({first:triangles.length,count:indices.length/3});
    const vertices = new Float32Array(positions);
    for (let i=0;i<indices.length;i+=3) {
      const points = [0,1,2].map(j => new Vector3().fromArray(vertices,3*indices[i+j]));
      if (points.some(p => !Number.isFinite(p.lengthSq()))) throw Error('invalid contact triangle');
      triangles.push({name,face:i/3,points,box:new Box3().setFromPoints(points)});
    }
  }
  const levels = [];
  let count = triangles.length;
  while (count > fanout) {
    const parent = new Float64Array(6*Math.ceil(count/fanout));
    const previous = levels.at(-1);
    for (let j=0;j<count;++j) {
      const offset = 6*Math.floor(j/fanout);
      const box = previous ? null : triangles[j].box;
      for (let k=0;k<3;++k) {
        const lo = box ? box.min.getComponent(k) : previous[6*j+k];
        const hi = box ? box.max.getComponent(k) : previous[6*j+k+3];
        parent[offset+k] = j%fanout ? Math.min(parent[offset+k],lo) : lo;
        parent[offset+k+3] = j%fanout ? Math.max(parent[offset+k+3],hi) : hi;
      }
    }
    levels.push(parent);
    count = parent.length/6;
  }
  return {triangles,levels,ranges};
}

export function supportFace(index,name,face) {
  if (!Number.isSafeInteger(face) || face < 0) return;
  for (const range of index.ranges.get(name) ?? [])
    if (face < range.count) return index.triangles[range.first+face];
}

// Keep parent tests inclusive, matching Box3.intersectsBox at a leaf.
export function* contacts(index,query,stats) {
  const {min,max} = query;
  const {triangles,levels} = index;
  function* visit(level,first,end) {
    if (level < 0) {
      for (let i=first;i<end;++i) {
        if (stats) ++stats.boxes;
        if (triangles[i].box.intersectsBox(query)) yield triangles[i];
      }
      return;
    }
    const bounds = levels[level];
    const children = level ? levels[level-1].length/6 : triangles.length;
    for (let i=first;i<end;++i) {
      if (stats) ++stats.boxes;
      const j = 6*i;
      if (bounds[j] > max.x || bounds[j+1] > max.y || bounds[j+2] > max.z ||
          bounds[j+3] < min.x || bounds[j+4] < min.y || bounds[j+5] < min.z) continue;
      yield* visit(level-1,i*fanout,Math.min(children,(i+1)*fanout));
    }
  }
  if (levels.length) yield* visit(levels.length-1,0,levels.at(-1).length/6);
  else yield* visit(-1,0,triangles.length);
}

export function certify(index,path,{radius,halfSegment,foot,skin},stats) {
  if (!path.length || !index.triangles.length) throw Error('empty clearance case');
  const spine = ([,x,y,z]) => [-1,1].map(sign =>
    new Vector3(x,y+foot+skin+sign*halfSegment,z));
  let start = spine(path[0]), candidates = 0;
  for (let i=0;i<path.length;++i) {
    const end = spine(path[i]);
    const core = [start[0],start[1],end[1],end[0]];
    const box = new Box3().setFromPoints(core).expandByScalar(radius+guard);
    for (const tri of contacts(index,box,stats)) {
      ++candidates;
      if (!separated(core,tri.points,radius))
        return {clear:false,candidates,segment:i,hit:tri.name,face:tri.face};
    }
    start = end;
  }
  return {clear:true,candidates,segments:path.length-1};
}

// A point on the common part of every permitted spine supplies a sufficient
// obstruction witness. Failure to find one says nothing about clearance.
export function endpointBlocker(triangles,[,x,y,z],{radius,foot,halfSegment},horizontal,vertical) {
  const span = halfSegment-vertical;
  if (!(span > 0 && vertical >= 0 && horizontal >= 0 && horizontal < radius))
    throw Error('invalid endpoint tolerance');
  let best = null;
  const closest = new Vector3();
  for (const sign of [-1,0,1]) {
    const p = new Vector3(x,y+foot+sign*span,z);
    const query = new Box3(p.clone(),p.clone()).expandByScalar(radius+guard);
    for (const {box,name,face,points} of triangles.levels ? contacts(triangles,query) : triangles) {
      if (box.distanceToPoint(p) >= radius) continue;
      const triangle = new Triangle(...points);
      if (!triangle.getArea()) continue;
      triangle.closestPointToPoint(p,closest);
      const distance = p.distanceTo(closest);
      const margin = radius-horizontal-distance-guard;
      if (margin > (best?.margin ?? 0))
        best = {name,face,spine:p.toArray(),surface:closest.toArray(),distance,margin,horizontal,vertical};
    }
  }
  return best;
}
