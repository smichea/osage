// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// A regular XZ patch with one upward-facing receiving layer. Inputs are
// packed world-space triangles, independent of the client scene graph.
function checkSurface(data) {
  if (!(data instanceof Float32Array || data instanceof Float64Array) ||
      data.length % 9 || data.length > 9 * 100000 || !data.every(Number.isFinite))
    throw new RangeError('Invalid static triangles');
}

function grid(receivers, [x, z], columns, rows) {
  const size = Math.hypot(x, z);
  if (!Number.isFinite(size) || size < 1e-8) throw new RangeError('Invalid horizontal axis');
  x /= size;
  z /= size;
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  for (let i = 0; i < receivers.length; i += 3) {
    const s = receivers[i] * x + receivers[i+2] * z;
    const t = receivers[i] * z - receivers[i+2] * x;
    left = Math.min(left, s);
    bottom = Math.min(bottom, t);
    right = Math.max(right, s);
    top = Math.max(top, t);
  }
  const width = right - left, height = top - bottom;
  if (!(width > 1e-5 && height > 1e-5)) throw new RangeError('Empty receiving patch');
  // Dot each vector with (world x, world z, 1) to obtain texture UVs.
  const u = [x / width, z / width, -left / width];
  const v = [z / height, -x / height, -bottom / height];
  const scaleU = columns / width, scaleV = rows / height;
  function local(data) {
    const out = new Float64Array(data.length);
    for (let i = 0; i < data.length; i += 3) {
      out[i] = (data[i]*x + data[i+2]*z - left) * scaleU - .5;
      out[i+1] = data[i+1];
      out[i+2] = (data[i]*z - data[i+2]*x - bottom) * scaleV - .5;
    }
    return out;
  }
  return {u, v, scaleU, scaleV, local};
}

// Min/max sparse table over strips of 16 receiver columns. At level k,
// entry i covers 2^k consecutive strips starting at i. Empty strips
// contribute nothing to either extremum.
function elevations(heights, columns) {
  const stride = Math.ceil(columns/16);
  const count = stride * (32 - Math.clz32(stride));
  const min = new Float64Array(count).fill(Infinity);
  const max = new Float64Array(count).fill(-Infinity);
  for (let i=0; i<heights.length; i++) {
    if (heights[i] === -Infinity) continue;
    const strip = (i%columns) >> 4;
    min[strip] = Math.min(min[strip], heights[i]);
    max[strip] = Math.max(max[strip], heights[i]);
  }
  for (let size=2, base=0; size<=stride; size*=2, base+=stride) {
    for (let i=base; i<=base+stride-size; i++) {
      min[i+stride] = Math.min(min[i], min[i+size/2]);
      max[i+stride] = Math.max(max[i], max[i+size/2]);
    }
  }
  return {min, max, stride};
}

// Rasterize in a plane perpendicular to world up. The direction is
// (du, 1, dv) in grid units. A ray through (u, h, v) projects to
// (u - h*du, v - h*dv) at y=0. Visit a conservative rectangle for all
// receiver heights, then test each ray at its own exact projected point.
function project(points, cols, rows, heights, mask, du, dv, low, high, bases = false, table) {
  const loU = du * (du < 0 ? high : low), hiU = du * (du < 0 ? low : high);
  const loV = dv * (dv < 0 ? high : low), hiV = dv * (dv < 0 ? low : high);
  for (let i = 0; i < points.length; i += 9) {
    const ya = points[i+1], yb = points[i+4], yc = points[i+7];
    if (bases) {
      if (Math.max(ya,yb,yc) < low-.002 || Math.min(ya,yb,yc) > high+.002) continue;
    } else if (mask && Math.max(ya, yb, yc) <= low) continue;
    const ax = points[i] - du*ya, az = points[i+2] - dv*ya;
    const bx = points[i+3] - du*yb, bz = points[i+5] - dv*yb;
    const cx = points[i+6] - du*yc, cz = points[i+8] - dv*yc;
    const ex = bx-ax, ez = bz-az, fx = cx-ax, fz = cz-az;
    const det = ex*fz - ez*fx;
    // Upward receiving faces, downward support bases, two-sided blockers.
    if (Math.abs(det) < 1e-12 || (!mask && det < 0) || (bases && det > 0)) continue;
    const left = Math.min(ax,bx,cx), right = Math.max(ax,bx,cx);
    const back = Math.min(az,bz,cz), front = Math.max(az,bz,cz);
    let x0 = Math.max(0, Math.ceil(left + loU));
    let x1 = Math.min(cols-1, Math.floor(right + hiU));
    let z0 = Math.max(0, Math.ceil(back + loV));
    let z1 = Math.min(rows-1, Math.floor(front + hiV));
    if (x1 < x0 || z1 < z0) continue;
    if (table) {
      // The global rectangle contains every candidate. Two overlapping
      // intervals cover its column strips. Retain the outer pixel at
      // each boundary for hits near an edge of a projected triangle.
      const a = x0 >> 4, b = x1 >> 4;
      const k = 31 - Math.clz32(b-a+1);
      const start = k*table.stride + a, end = k*table.stride + b+1-(1<<k);
      const lo = Math.min(table.min[start], table.min[end]);
      const hi = Math.max(table.max[start], table.max[end]);
      if (hi < lo || Math.max(ya,yb,yc) <= lo) continue;
      x0 = Math.max(x0, Math.floor(left + du*(du<0 ? hi : lo)));
      x1 = Math.min(x1, Math.ceil(right + du*(du<0 ? lo : hi)));
      z0 = Math.max(z0, Math.floor(back + dv*(dv<0 ? hi : lo)));
      z1 = Math.min(z1, Math.ceil(front + dv*(dv<0 ? lo : hi)));
      if (x1 < x0 || z1 < z0) continue;
    }
    const bU = fz/det, bV = -fx/det, cU = -ez/det, cV = ex/det;
    for (let z = z0; z <= z1; z++) {
      let j = z*cols+x0;
      for (let x = x0; x <= x1; x++, j++) {
        if (mask && (mask[j] || heights[j] === -Infinity)) continue;
        const h = mask ? heights[j] : 0;
        const u = x-ax-h*du, v = z-az-h*dv;
        const b = u*bU + v*bV, c = u*cU + v*cV;
        if (b < -1e-9 || c < -1e-9 || b+c > 1+1e-9) continue;
        const y = ya + b*(yb-ya) + c*(yc-ya);
        if (!mask) heights[j] = Math.max(heights[j], y);
        else if (bases ? Math.abs(y-h) <= .002 : y > h + 1e-4) mask[j] = 1;
      }
    }
  }
}

// A supplied solid is a simple XZ polygon extruded between two elevations.
// Reject crossing and overlapping edges. The last edge closes the loop.
function checkLoop(p, n) {
  function side(i, j, k) {
    return (p[j]-p[i])*(p[k+1]-p[i+1]) - (p[j+1]-p[i+1])*(p[k]-p[i]);
  }
  for (let i=0; i<n; i+=2) {
    const j = (i+2)%n, next = (j+2)%n;
    if (p[i]===p[j] && p[i+1]===p[j+1] ||
        side(i,j,next)===0 && (p[i]-p[j])*(p[next]-p[j])+(p[i+1]-p[j+1])*(p[next+1]-p[j+1])>0)
      throw new RangeError('Invalid support edge');
    for (let k=i+4; k<n; k+=2) {
      const l = (k+2)%n;
      if (l===i) continue;
      if (Math.max(p[i],p[j]) < Math.min(p[k],p[l]) || Math.max(p[k],p[l]) < Math.min(p[i],p[j]) ||
          Math.max(p[i+1],p[j+1]) < Math.min(p[k+1],p[l+1]) || Math.max(p[k+1],p[l+1]) < Math.min(p[i+1],p[j+1])) continue;
      if (side(i,j,k)*side(i,j,l)<=0 && side(k,l,i)*side(k,l,j)<=0)
        throw new RangeError('Crossed support edges');
    }
  }
}

function inside(p, n, x, z) {
  let odd = false;
  for (let i=n-2, j=0; j<n; i=j,j+=2) {
    const a=p[i]-x, b=p[i+1]-z, c=p[j]-x, d=p[j+1]-z;
    const cross=a*d-b*c;
    if (Math.abs(cross)<1e-8 && a*c+b*d<=1e-8) return false;
    // A horizontal ray includes the lower endpoint only, in either winding.
    if ((b>0)!==(d>0) && (cross>0)===(d>b)) odd=!odd;
  }
  return odd;
}

// Keep the 2 mm test for flush bases. A buried footprint can supplement
// it only at fully hidden centres, away from a step, void or patch edge.
function buriedSupports(supports, cols, rows, u, v, heights, pixels, bases) {
  if (!Array.isArray(supports) || supports.length>4096) throw new RangeError('Invalid supports');
  const p = new Float64Array(256);
  let budget = 32*1024*1024;
  for (const shape of supports) {
    if (!(shape instanceof Float64Array) || shape.length<8 || shape.length>258 || shape.length%2 ||
        !shape.every(Number.isFinite) || shape[0]>=shape[1]) throw new RangeError('Invalid prism');
    const n=shape.length-2;
    let left=cols, right=-1, back=rows, front=-1;
    for (let k=0; k<n; k+=2) {
      const px=shape[k+2], pz=shape[k+3];
      const x=p[k]=(px*u[0]+pz*u[1]+u[2])*cols-.5;
      const z=p[k+1]=(px*v[0]+pz*v[1]+v[2])*rows-.5;
      if (!Number.isFinite(x*x+z*z)) throw new RangeError('Invalid projected prism');
      left=Math.min(left,x); right=Math.max(right,x);
      back=Math.min(back,z); front=Math.max(front,z);
    }
    const x0=Math.max(1,Math.ceil(left)), x1=Math.min(cols-2,Math.floor(right));
    const z0=Math.max(1,Math.ceil(back)), z1=Math.min(rows-2,Math.floor(front));
    const area=Math.max(0,x1-x0+1)*Math.max(0,z1-z0+1);
    budget-=(n/2+area)*n/2;
    if (budget<0) throw new RangeError('Excessive support work');
    checkLoop(p,n);
    if (!bases) continue;
    for (let z=z0; z<=z1; z++) for (let x=x0; x<=x1; x++) {
      const i=z*cols+x, h=heights[i];
      if (bases[i] || pixels[i]!==0 || h<=shape[0]+.002 || h>=shape[1]-.002) continue;
      if (Math.abs(heights[i-1]+heights[i+1]-2*h)>.002 ||
          Math.abs(heights[i-cols]+heights[i+cols]-2*h)>.002 ||
          !Number.isFinite(heights[i-cols-1]+heights[i-cols+1]+heights[i+cols-1]+heights[i+cols+1])) continue;
      if (inside(p,n,x,z)) bases[i]=2;
    }
  }
}

// Samples inside a support are invisible but can enter the bilinear footprint
// of the ground outside. Extend only the first ring, never across a void.
function pad(pixels, heights, bases, cols, gradient) {
  // An embedded solid has no flush face at the receiver. Limit the
  // amplification of small differences between blocker meshes there.
  function extend(i, j, k, next) {
    const fall = gradient && next ? Math.max(0, pixels[k]-pixels[j]) : 0;
    return Math.max(0, pixels[j] - (bases[i] === 2 ? .5*fall : fall));
  }
  function exposed(j) {
    return j >= 0 && j < pixels.length && !bases[j] && heights[j] !== -Infinity;
  }
  function valid(i, j) {
    return exposed(j) &&
      (Math.abs(i-j) === cols || Math.floor(i/cols) === Math.floor(j/cols));
  }
  // At an inside corner only the diagonal of the bilinear footprint
  // may be exposed. Do not mix openings on opposite sides of a wall.
  function corner(i) {
    const col = i % cols;
    let dx = 0, dy = 0;
    for (const x of [-1,1]) {
      if (col+x < 0 || col+x >= cols) continue;
      for (const y of [-cols,cols]) {
        if (!exposed(i+x+y)) continue;
        if (dx) return 0;
        dx = x;
        dy = y;
      }
    }
    if (!dx || !bases[i+dx] || !bases[i+dy]) return 0;
    const j = i+dx+dy, k = j+dx+dy;
    // Both differences vanish on a planar grade. Reject a step across
    // the footprint or between it and the next exposed sample.
    const delta = heights[j]-heights[i];
    if (Math.abs(heights[i]+heights[j]-heights[i+dx]-heights[i+dy]) > .002) return 0;
    const next = col+2*dx >= 0 && col+2*dx < cols && exposed(k);
    if (Math.abs((next ? heights[k]-heights[j] : 0)-delta) > .002) return 0;
    // Successive steps can mimic a constant diagonal slope. Require
    // each non-flat axis to continue behind this contact as well.
    for (const step of [dx,dy]) {
      const rise = heights[i+step]-heights[i];
      if (Math.abs(rise) <= .002) continue;
      if (step === dx && (col-dx < 0 || col-dx >= cols)) return 0;
      const back = heights[i-step];
      if (!Number.isFinite(back) || Math.abs(heights[i]-back-rise) > .002) return 0;
    }
    return extend(i, j, k, next);
  }
  for (let i = 0; i < pixels.length; i++) {
    if (!bases[i] || pixels[i] !== 0) continue;
    let sum = 0, count = 0;
    for (const j of [i-cols, i+cols, i-1, i+1]) {
      if (!valid(i, j)) continue;
      const k = j + (j-i);
      sum += extend(i, j, k, valid(j,k));
      count++;
    }
    pixels[i] = Math.round(count ? sum/count : corner(i));
  }
}

// A bilinear footprint can include a void even at a valid receiving
// point. Extend into one ring only, including diagonal contacts. Use
// the original coverage mask so filled samples cannot propagate.
function padEdges(pixels, heights, bases, cols) {
  for (let i = 0; i < pixels.length; i++) {
    if (heights[i] !== -Infinity) continue;
    const col = i % cols;
    let sum = 0, count = 0;
    for (let row = i-cols; row <= i+cols; row += cols) {
      if (row < 0 || row >= pixels.length) continue;
      const end = col === cols-1 ? row : row+1;
      for (let j = col ? row-1 : row; j <= end; j++) {
        if (heights[j] === -Infinity || bases[j]) continue;
        sum += pixels[j];
        count++;
      }
    }
    if (count) pixels[i] = Math.round(sum/count);
  }
}

export function skyVisibility({receivers, blockers, axis = [1,0], columns = 1024, rows = 96,
                               samples = 128, padding = 'gradient', localBounds = true, supports}) {
  checkSurface(receivers);
  checkSurface(blockers);
  if (![columns, rows, samples].every(n => Number.isInteger(n) && n > 0) ||
      columns > 4096 || rows > 4096 || columns*rows > 512*1024 || samples > 256)
    throw new RangeError('Invalid sky visibility budget');
  const {u, v, scaleU, scaleV, local} = grid(receivers, axis, columns, rows);
  const count = columns*rows;
  const heights = new Float64Array(count).fill(-Infinity);
  project(local(receivers), columns, rows, heights, null, 0, 0, 0, 0);
  let low = Infinity, high = -Infinity;
  for (const y of heights) {
    if (y === -Infinity) continue;
    low = Math.min(low, y);
    high = Math.max(high, y);
  }
  if (low > high) throw new RangeError('No upward surface at patch samples');
  const faces = local(blockers);
  const table = localBounds && low < high && columns > 16 ? elevations(heights, columns) : undefined;
  const mask = new Uint8Array(count), hits = new Uint16Array(count);
  const golden = Math.PI * (3 - Math.sqrt(5));
  // Uniform disk samples lift to cosine-weighted directions. Each
  // direction contributes at most once even on overlapping projections.
  for (let i = 0; i < samples; i++) {
    const radius2 = (i+.5) / samples;
    const slope = Math.sqrt(radius2 / (1-radius2));
    mask.fill(0);
    project(faces, columns, rows, heights, mask,
      scaleU*slope*Math.cos(i*golden), scaleV*slope*Math.sin(i*golden), low, high, false, table);
    for (let j = 0; j < count; j++) hits[j] += mask[j];
  }
  const pixels = Uint8Array.from(hits, n => Math.round(255*(1-n/samples)));
  if (padding !== 'none') {
    if (padding !== 'extend' && padding !== 'gradient') throw new RangeError('Unknown contact padding');
    mask.fill(0);
    project(faces, columns, rows, heights, mask, 0, 0, low, high, true);
  }
  if (supports !== undefined)
    buriedSupports(supports,columns,rows,u,v,heights,pixels,padding === 'none' ? null : mask);
  if (padding !== 'none') {
    pad(pixels, heights, mask, columns, padding === 'gradient');
    padEdges(pixels, heights, mask, columns);
  }
  return {columns, rows, u, v, pixels};
}

// The volume texture contains three blocks of XZ planes.
export function skyVolumeCount(size) {
  if (!Array.isArray(size) || size.length !== 3 ||
      ![0,1,2].every(i => Number.isInteger(size[i]) && size[i] >= 2 && size[i] <= 256) ||
      size[1]*3 > 256 || size[0]*size[1]*size[2] > 262144)
    throw new RangeError('Invalid sky volume dimensions');
  return size[0]*size[1]*size[2];
}

// A level floor shares its first and last sample with the volume.
// One fine grid covers all materials enrolled for the ground pass.
export function skyGroundLayout([nx,,nz], ground) {
  const {subdivisions, height} = ground ?? {};
  if (!Number.isInteger(subdivisions) || subdivisions<2 || subdivisions>32 ||
      !Number.isFinite(height) || height<=0)
    throw new RangeError('Invalid sky ground detail');
  const width = (nx-1)*subdivisions+1, depth = (nz-1)*subdivisions+1;
  if (width>2048 || depth>2048 || width*depth>262144)
    throw new RangeError('Sky ground exceeds storage budget');
  if ((ground.width!==undefined && ground.width!==width) ||
      (ground.depth!==undefined && ground.depth!==depth))
    throw new RangeError('Inconsistent sky ground dimensions');
  return {subdivisions,height,width,depth};
}

// Retain the high blockers' mask for one direction, before the low
// triangles join it. A low triangle crossing the split stays intact.
function groundDetail(faces,size,ground) {
  const {subdivisions:n,height,width,depth} = skyGroundLayout(size,ground);
  let split = 0;
  for (let i=0; i<faces.length; i+=9) {
    if (Math.min(faces[i+1],faces[i+4],faces[i+7])<=height) continue;
    if (split!==i) {
      for (let k=0; k<9; k++) {
        const tmp = faces[split+k];
        faces[split+k] = faces[i+k];
        faces[i+k] = tmp;
      }
    }
    split += 9;
  }
  const high = faces.subarray(0,split), low = faces.subarray(split);
  const near = low.slice();
  for (let i=0; i<near.length; i+=3) {
    near[i] *= n;
    near[i+2] *= n;
  }
  const origin = new Float64Array(1), [nx,,nz] = size;
  const upper = new Uint32Array(nx*nz);
  const lost = new Uint32Array(width*depth), covered = new Uint8Array(lost.length);
  // Keep the odd elevation numerators and bilinear weights integral
  // until quantisation. At 512 rays and 32 subdivisions the maximum is 2^27.
  const scale = n*n;
  let total = 0;
  function footprint(data,x,z) {
    const col = Math.min(nx-2,Math.floor(x/n)), u = x-col*n;
    const row = Math.min(nz-2,Math.floor(z/n)), v = z-row*n, p = row*nx+col;
    const a = data[p]*(n-u)+data[p+1]*u;
    const b = data[p+nx]*(n-u)+data[p+nx+1]*u;
    return a*(n-v)+b*v;
  }
  function accumulate(mask,du,dv,weight) {
    if (!Number.isInteger(weight) || weight<=0 || total+weight>131072)
      throw new RangeError('Invalid sky ground ray weight');
    total += weight;
    for (let i=0; i<upper.length; i++) upper[i] += weight*mask[i];
    if (!near.length) return;
    covered.fill(0);
    projectSlices(near,width,depth,origin,covered,du*n,dv*n,origin,origin,0,1);
    if (!high.length) {
      for (let j=0; j<covered.length; j++) lost[j] += weight*scale*covered[j];
      return;
    }
    // Interpolation commutes with the angular sum. Only local hits
    // need the high mask now, to remove the overlap on this very ray.
    for (let z=0,j=0; z<depth; z++) for (let x=0; x<width; x++,j++) {
      if (covered[j]) lost[j] += weight*(scale-footprint(mask,x,z));
    }
  }
  function finish() {
    if (!total) throw new RangeError('Missing sky ground rays');
    const denominator = total*scale;
    const result = new Uint8Array(lost.length);
    for (let z=0,j=0; z<depth; z++) for (let x=0; x<width; x++,j++) {
      const visible = denominator-footprint(upper,x,z)-lost[j];
      result[j] = Math.round(255*visible/denominator);
    }
    return result;
  }
  return {high,low,accumulate,finish};
}

// Use the original one-plane rasterizer when no sharing is requested.
// A wider batch returns one XZ mask per layer, concatenated bottom up.
// The callback must consume the scratch mask before the next projection.
// With ground detail, pass the vertical sampling numerator as argument
// four to project. The return value of skySlices is then a visibility map.
export function skySlices(blockers, min, spacing, size, visit, batch = 1, ground) {
  checkSurface(blockers);
  skyVolumeCount(size);
  if (min?.length !== 3 || spacing?.length !== 3 ||
      ![0,1,2].every(i => Number.isFinite(min[i]) && Number.isFinite(spacing[i]) &&
        spacing[i] > 0 && Number.isFinite(spacing[i]*(size[i]-1))))
    throw new RangeError('Invalid sky slice coordinates');
  const [nx, ny, nz] = size;
  const stride = nx*nz;
  if (!Number.isInteger(batch) || batch < 1 || batch > ny || batch*stride > 65536)
    throw new RangeError('Invalid sky slice batch');
  const [sx, sy, sz] = spacing;
  const faces = new Float64Array(blockers.length);
  for (let i=0; i<faces.length; i+=3) {
    faces[i] = (blockers[i]-min[0])/sx;
    faces[i+1] = blockers[i+1]-min[1];
    faces[i+2] = (blockers[i+2]-min[2])/sz;
  }
  const scratch = new Uint8Array(batch*stride);
  const height = Float64Array.from({length:ny}, (_,i) => i*sy);
  const us = new Float64Array(ny), vs = new Float64Array(ny);
  const plane = batch===1 ? new Float64Array(stride) : null;
  const detail = ground===undefined ? null : groundDetail(faces,size,ground);
  for (let first=0; first<ny; first+=batch) {
    const end = Math.min(first+batch,ny);
    const mask = scratch.subarray(0,(end-first)*stride);
    if (plane) plane.fill(height[first]);
    visit(first, (x, up, z, weight) => {
      const du = x/(up*sx), dv = z/(up*sz);
      mask.fill(0);
      if (!plane) {
        for (let layer=first; layer<end; layer++) {
          us[layer] = du*height[layer];
          vs[layer] = dv*height[layer];
        }
      }
      function cast(triangles) {
        if (plane) project(triangles,nx,nz,plane,mask,du,dv,height[first],height[first]);
        else projectSlices(triangles,nx,nz,height,mask,du,dv,us,vs,first,end);
      }
      if (detail && first===0) {
        cast(detail.high);
        detail.accumulate(mask,du,dv,weight);
        cast(detail.low);
      } else cast(faces);
      return mask;
    }, end-first);
  }
  return detail?.finish();
}

// Project a triangle once along the common direction. Only its
// translation changes with receiver height. The two endpoint shifts
// bound every plane in the batch, including when a slope is negative.
// Keep the original operation order on edges and near the 0.1 mm cutoff.
function projectSlices(points,nx,nz,height,mask,du,dv,us,vs,first,end) {
  const stride = nx*nz;
  const minU = Math.min(us[first],us[end-1]), maxU = Math.max(us[first],us[end-1]);
  const minV = Math.min(vs[first],vs[end-1]), maxV = Math.max(vs[first],vs[end-1]);
  for (let i=0; i<points.length; i+=9) {
    const ya = points[i+1], yb = points[i+4], yc = points[i+7];
    const top = Math.max(ya,yb,yc);
    if (top<=height[first]) continue;
    const ax = points[i] - du*ya, bx = points[i+3] - du*yb, cx = points[i+6] - du*yc;
    const left = Math.min(ax,bx,cx), right = Math.max(ax,bx,cx);
    if (right+maxU<0 || left+minU>nx-1) continue;
    const az = points[i+2] - dv*ya, bz = points[i+5] - dv*yb, cz = points[i+8] - dv*yc;
    const back = Math.min(az,bz,cz), front = Math.max(az,bz,cz);
    if (front+maxV<0 || back+minV>nz-1) continue;
    let ready = false, bU = 0, bV = 0, cU = 0, cV = 0;
    for (let layer=first; layer<end; layer++) {
      const h = height[layer];
      if (top<=h) break;
      const u0 = us[layer], v0 = vs[layer];
      const x0 = Math.max(0, Math.ceil(left+u0));
      const x1 = Math.min(nx-1, Math.floor(right+u0));
      if (x1<x0) continue;
      const z0 = Math.max(0, Math.ceil(back+v0));
      const z1 = Math.min(nz-1, Math.floor(front+v0));
      if (z1<z0) continue;
      // Many small triangles never cover a lattice point.
      if (!ready) {
        const ex = bx-ax, ez = bz-az, fx = cx-ax, fz = cz-az;
        const det = ex*fz - ez*fx;
        if (Math.abs(det)<1e-12) break;
        bU = fz/det; bV = -fx/det; cU = -ez/det; cV = ex/det;
        ready = true;
      }
      for (let z=z0; z<=z1; z++) {
        let j = (layer-first)*stride+z*nx+x0;
        for (let x=x0; x<=x1; x++, j++) {
          if (mask[j]) continue;
          const u = x-ax-u0, v = z-az-v0;
          const b = u*bU + v*bV, c = u*cU + v*cV;
          if (b < -1e-9 || c < -1e-9 || b+c > 1+1e-9) continue;
          const y = ya + b*(yb-ya) + c*(yc-ya);
          if (y > h + 1e-4) mask[j] = 1;
        }
      }
    }
  }
}
