// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as T from 'three';

function focalLength(camera,projection,dx,dy) {
  const focal = .5 * Math.max(dx,dy);
  if (projection !== 'mean' || !camera.isPerspectiveCamera || camera.isArrayCamera) return focal;
  const p = camera.projectionMatrix.elements;
  if (!p[0]) return focal;
  const slope = 1 / Math.abs(p[0]);
  const tile = camera.view?.enabled && camera.view;
  if (p[8] === 0 && !tile) return focal * (slope / Math.atan(slope));
  // Reconstruct the parent window for a tiled view. Adjacent
  // tiles share an angular mean even with a shifted lens.
  let span = 2 * slope, left = p[8] / p[0] - slope;
  if (tile) {
    left -= span * tile.offsetX / tile.width;
    span *= tile.fullWidth / tile.width;
  }
  // Mean sec² is the tangent span divided by the angle between
  // the two edge rays. atan2 also covers fields wider than 90°.
  return focal * (span / Math.atan2(span, 1 + left * (left + span)));
}

function steppedFocal(state,focal,step) {
  // Even a partial rebound reads the exact pose history immediately.
  return !state || focal>state.actual ? focal : Math.max(focal,state.focal/step);
}

/** Call draw once per presented view with the complete camera and physical
 * source dimensions, before setting view offsets. Keep the same lens and
 * pose throughout the synchronous callback. Off-grid probes and other
 * cameras read their own exact density. A false result cancels the step. */
export function presentationDensity(step,projection='view') {
  if (!(step>1 && Number.isFinite(step)) || !['view','radial','mean'].includes(projection))
    throw new RangeError('Invalid presentation density');
  const previous = new WeakMap();
  let active, width, height, reading;
  return {
    projection,
    // A changed physical display starts a new density sequence. Each
    // participating batch keeps its observations of the camera pose.
    reset(camera) {
      if (active) throw new Error('Cannot reset an active density presentation');
      previous.delete(camera);
    },
    draw(camera,w,h,render) {
      if (active) throw new Error('Nested density presentation');
      if (!Number.isSafeInteger(w) || w<=0 || !Number.isSafeInteger(h) || h<=0)
        throw new RangeError('Invalid presentation size');
      const p = camera.projectionMatrix.elements;
      const focal = focalLength(camera,projection,w*Math.abs(p[0]),h*Math.abs(p[5]));
      const last = previous.get(camera);
      reading = focal>0 && Number.isFinite(focal) ? steppedFocal(last,focal,step) : 0;
      active=camera;
      width=w;
      height=h;
      try {
        const result=render();
        if (typeof result?.then==='function') {
          // The caller receives a synchronous error and cannot await the result.
          Promise.resolve(result).catch(()=>{});
          throw new TypeError('Expected a synchronous presentation');
        }
        if (result!==false) {
          if (!reading) previous.delete(camera);
          else if (last) {
            last.actual=focal;
            last.focal=reading;
          } else previous.set(camera,{actual:focal,focal:reading});
        }
        return result;
      } finally {
        active=undefined;
      }
    },
    read(camera,w,h) {
      if (camera!==active) return;
      const tile=camera.view;
      if (tile?.enabled) {
        if (tile.fullWidth===width && tile.fullHeight===height && tile.width===w && tile.height===h)
          return reading;
      } else if (width===w && height===h) return reading;
    },
  };
}

// Static placements. Each coarser profile states the size in local metres
// of the features it omits. Retention sets the exit / entry ratio.
// holdOnResize delays new omissions after a density drop on both axes.
// refreshOnGrowth narrows retention as both densities grow.
// densityStep limits how fast the focal length for new omissions falls.
// poseRetention applies hysteresis before choosing the current pixel grid.
// Together they step the grid read on drops and restore it on any growth.
export function instanceDetail(renderer, levels, matrices, material, {
  pixels=1, shadow=0, projection='view', retention=1.15, holdOnResize=false,
  refreshOnGrowth=false, densityStep=Infinity, poseRetention=false, presentation,
}={}) {
  if (!matrices.length || !levels.length || levels[0].feature !== 0 ||
      !['view','radial','mean'].includes(projection) ||
      !(retention >= 1 && Number.isFinite(retention)) ||
      typeof holdOnResize !== 'boolean' || typeof refreshOnGrowth !== 'boolean' ||
      typeof poseRetention !== 'boolean' ||
      (poseRetention && (holdOnResize || refreshOnGrowth)) ||
      (presentation!==undefined && (!poseRetention || densityStep!==Infinity ||
        presentation?.projection!==projection || typeof presentation.read!=='function')) ||
      typeof densityStep !== 'number' || !(densityStep>1) || (holdOnResize && densityStep<Infinity) ||
      !(pixels > 0 && Number.isFinite(pixels)) || !Number.isInteger(shadow) || !levels[shadow])
    throw new RangeError('Invalid detail budget');
  const bounds = new T.Sphere();
  let vertices = 0, indices = 0;
  for (const [i, {geometry, feature}] of levels.entries()) {
    if (!geometry?.index || !geometry.attributes.position || !Number.isFinite(feature) ||
        (i && feature <= levels[i-1].feature))
      throw new RangeError('Expected indexed profiles in increasing feature size');
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    bounds.union(geometry.boundingSphere);
    vertices += geometry.attributes.position.count;
    indices += geometry.index.count;
  }
  // Without multi-draw a batched mesh can expand to one call per object.
  // Keep the fixed shadow profile visible as a single instanced draw.
  if (!renderer.extensions.has('WEBGL_multi_draw')) {
    const mesh = new T.InstancedMesh(levels[shadow].geometry, material, matrices.length);
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.computeBoundingSphere();
    return mesh;
  }

  const mesh = new T.BatchedMesh(matrices.length, vertices, indices, material);
  mesh.sortObjects = false;
  const ids = levels.map(({geometry}) => mesh.addGeometry(geometry));
  mesh.boundingSphere = new T.Sphere();
  const placements = matrices.map(matrix => {
    const id = mesh.addInstance(ids[0]);
    mesh.setMatrixAt(id, matrix);
    const sphere = bounds.clone().applyMatrix4(matrix);
    mesh.boundingSphere.union(sphere);
    return {id, sphere, scale: matrix.getMaxScaleOnAxis()};
  });

  const History = poseRetention ? Float64Array : levels.length <= 256 ? Uint8Array : Uint32Array;
  const previous = new WeakMap(), viewport = new T.Vector4();
  const view = new T.Matrix4(), centre = new T.Vector3(), eye = new T.Vector3();
  const render = mesh.onBeforeRender, depth = mesh.onBeforeShadow;
  function set(id, level) {
    if (mesh.getGeometryIdAt(id) !== ids[level]) mesh.setGeometryIdAt(id, ids[level]);
  }
  mesh.onBeforeShadow = function(...args) {
    for (const {id} of placements) set(id, shadow);
    depth.apply(this, args);
  };
  mesh.onBeforeRender = function(r, scene, camera, ...rest) {
    let state = previous.get(camera);
    if (!state) {
      const history = new History(placements.length);
      state = poseRetention ? {history, actual:0, focal:0} : {history, dx:0, dy:0, focal:0};
      previous.set(camera, state);
    }
    const {history} = state;
    r.getCurrentViewport(viewport);
    // Unequal tiles of the same view retain the same projected density.
    // Compare each axis and expire the hold on the next equal draw.
    const p = camera.projectionMatrix.elements;
    const dx = viewport.z * Math.abs(p[0]), dy = viewport.w * Math.abs(p[5]);
    let entry = pixels, exit = pixels * retention;
    if ((holdOnResize || refreshOnGrowth) && dx > 0 && dy > 0) {
      if (state.dx) {
        const x = state.dx / dx, y = state.dy / dy;
        if (holdOnResize) entry /= Math.max(1, Math.min(x, y));
        if (refreshOnGrowth) {
          const ratio = Math.max(x, y);
          exit = pixels * Math.max(1, retention * Math.min(1, ratio));
          // A full refresh also clears any unfinished decline.
          if (ratio < 1 && retention * ratio <= 1) state.focal = 0;
        }
      }
      state.dx = dx;
      state.dy = dy;
    }
    const focal = presentation?.read(camera,viewport.z,viewport.w) ?? focalLength(camera,projection,dx,dy);
    const radial = projection !== 'view' && camera.isPerspectiveCamera && !camera.isArrayCamera;
    if (radial) {
      // Use world coordinates so even a placement right at the threshold
      // keeps the same distance when the eye turns without moving.
      eye.setFromMatrixPosition(camera.matrixWorld);
      view.copy(this.matrixWorld);
    } else view.multiplyMatrices(camera.matrixWorldInverse, this.matrixWorld);
    // The projected size includes the angular mean for a wide lens.
    let readFocal = focal;
    if (densityStep < Infinity) {
      if (focal > 0 && Number.isFinite(focal)) {
        if (poseRetention) {
          state.focal = steppedFocal(state,focal,densityStep);
          state.actual = focal;
          readFocal = state.focal;
        } else {
          state.focal = Math.max(focal,state.focal/densityStep);
          entry *= focal / state.focal; // Ordinary exits use the actual size.
        }
      } else if (poseRetention) state.actual = state.focal = 0;
    }
    const scale = view.getMaxScaleOnAxis();
    for (const {id, sphere, scale: local} of placements) {
      centre.copy(sphere.center).applyMatrix4(view);
      const radius = scale * sphere.radius;
      const z = (radial ? centre.distanceTo(eye) : -centre.z) - radius;
      let size = Infinity, distance = 0;
      if (focal > 0 && camera.isPerspectiveCamera && !camera.isArrayCamera && z > camera.near) {
        const factor = radial ? 1 : Math.hypot(1, (Math.hypot(centre.x, centre.y) + radius) / z);
        if (poseRetention) distance = z / (factor * scale * local);
        else size = focal / z * factor;
      } else if (focal > 0 && camera.isOrthographicCamera) {
        size = focal;
        if (poseRetention) distance = 1 / (scale * local);
      }
      let boundary;
      if (poseRetention) {
        // Zero scale in a valid view gives infinite distance.
        if (!(distance > 0 && Number.isFinite(focal))) {
          history[id] = 0;
          set(id, 0);
          continue;
        }
        // For any fixed grid a boundary b is crossed when d >= b,
        // or retained when the old distance and retention*d both reach b.
        // Store that comparison for every b in one clamped distance.
        history[id] = Math.max(distance, Math.min(history[id], retention * distance));
        boundary = pixels * history[id];
      }
      let level = 0;
      for (let i=1; i<levels.length; i++) {
        // A retained boundary must not be rounded again at each new pose.
        if (poseRetention) {
          if (levels[i].feature * readFocal > boundary) break;
        } else {
          const threshold = history[id] >= i ? exit : entry;
          if (levels[i].feature * size * scale * local > threshold) break;
        }
        level = i;
      }
      set(id, level);
      if (!poseRetention) history[id] = level;
    }
    render.call(this, r, scene, camera, ...rest);
  };
  return mesh;
}
