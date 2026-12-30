// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// An ordered subsequence of the original rings. Hold both ends of a
// support and every fork. Measure error at the original knot parameter,
// so linear interpolation bounds the combined error between knots too.
export function branchRings(axes, error) {
  if (!(error > 0) || !Number.isFinite(error)) throw new RangeError('Bad branch tolerance');
  const locks = new Map();
  for (const {path,points,radii} of axes) {
    if (!path || locks.has(path) || points.length < 2 || points.length !== radii.length)
      throw new RangeError('Bad axis layout');
    const chosen = new Uint8Array(points.length);
    chosen[0] = chosen[points.length-1] = 1;
    locks.set(path,chosen);
  }
  for (const {path,knot} of axes) {
    const parent = path.slice(0,path.lastIndexOf('/'));
    if (!parent) continue;
    const pins = locks.get(parent);
    if (!pins || !Number.isInteger(knot) || knot < 0 || knot >= pins.length)
      throw new RangeError('Missing branch fork');
    pins[knot] = 1;
  }
  const spans = [];
  return axes.map(({points:p,radii:r,path})=>{
    const chosen = locks.get(path);
    for (let a=0, b=1; b<p.length; b++) if (chosen[b]) {
      spans.push(a,b);
      a=b;
    }
    while (spans.length) {
      const b = spans.pop(), a = spans.pop(), lo = p[a], hi = p[b];
      let worst = error, split;
      for (let i=a+1; i<b; i++) {
        const t=(i-a)/(b-a), u=1-t;
        const x=p[i].x-u*lo.x-t*hi.x, y=p[i].y-u*lo.y-t*hi.y, z=p[i].z-u*lo.z-t*hi.z;
        const deviation = Math.sqrt(x*x+y*y+z*z) + Math.abs(r[i]-u*r[a]-t*r[b]);
        if (deviation>worst) { worst=deviation; split=i; }
      }
      if (split!==undefined) {
        chosen[split]=1;
        spans.push(a,split,split,b);
      }
    }
    const rows = [];
    for (let i=0; i<chosen.length; i++) if (chosen[i]) rows.push(i);
    return rows;
  });
}
