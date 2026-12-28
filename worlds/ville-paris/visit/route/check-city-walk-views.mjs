// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Embedded in the offline software WebGL check by check-city-masonry.py.
import * as T from 'three';
import {loadCitySkyline} from 'city';

try {
  const read = name => Uint8Array.from(atob(files[name]),c => c.charCodeAt(0));
  const material = new T.MeshBasicMaterial({side:T.DoubleSide});
  const crossingMaterial = new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide});
  const load = (windowXZ,cacheBytes=0,source=read,cameraPaddingM=0) => loadCitySkyline({cacheBytes,cameraPaddingM,
    footprint:keys.footprint,skyline:keys.buildings,crossing:keys.crossing,
    readBoundary:source,readSkyline:source,readCrossing:source,material,crossingMaterial,windowXZ
  });
  const windowAt = ([x,,z]) => [x-70,z-70,x+70,z+70];
  const full = await load([-1e5,-1e5,1e5,1e5]);
  const renderer = new T.WebGLRenderer();
  renderer.setSize(240,135);
  renderer.setClearColor(0,0);
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(64,240/135,.1,2500);
  const gl = renderer.getContext();
  function draw(view) {
    scene.add(view.group);
    renderer.render(scene,camera);
    scene.remove(view.group);
    const pixels = new Uint8Array(240*135*4);
    gl.readPixels(0,0,240,135,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw Error('WebGL read failed');
    return pixels;
  }
  function differences(actual,expected) {
    let count = 0;
    for (let i=0;i<actual.length;i+=4)
      if (actual[i] !== expected[i] || actual[i+1] !== expected[i+1] ||
          actual[i+2] !== expected[i+2] || actual[i+3] !== expected[i+3]) ++count;
    return count;
  }
  async function settledViews() {
    const local = await load(windowAt(keys.poses[0])), cameraView = await load(windowAt(keys.poses[0]));
    const cached = [];
    for (const budget of [12,16,32]) cached.push(await load(windowAt(keys.poses[0]),budget*1024));
    let errors=0, baseline=0, affected=0, empty=0, peakPages=0;
    for (const pose of keys.poses) {
      const [x,y,z,dx,dz] = pose;
      camera.position.set(x,y,z);
      camera.lookAt(x+dx,y,z+dz);
      await local.update(windowAt(pose));
      await cameraView.update(windowAt(pose),camera);
      const reference = draw(full);
      if (!reference.some((v,i) => i%4 === 3 && v)) ++empty;
      const changed = differences(draw(local),reference);
      baseline += changed;
      if (changed) ++affected;
      errors += differences(draw(cameraView),reference);
      for (const view of cached) {
        await view.update(windowAt(pose),camera);
        if (view.snapshot().buffers !== cameraView.snapshot().buffers ||
            view.visibleDigests().join() !== cameraView.visibleDigests().join())
          throw Error('different camera selection');
        errors += differences(draw(view),reference);
      }
      peakPages = Math.max(peakPages,cameraView.snapshot().pages);
    }
    const result = {frames:keys.poses.length,errors,baseline,affected,empty,peakPages,
      full:full.snapshot(),local:local.snapshot(),camera:cameraView.snapshot()};
    result.sourceBytes = cameraView.cacheStats().readBytes;
    result.cached = cached.map(view => ({...view.cacheStats(),...view.snapshot()}));
    for (const stats of result.cached) {
      if (stats.peak > stats.budget || stats.readBytes >= result.sourceBytes ||
          stats.reads >= result.camera.reads || stats.reads+stats.hits !== result.camera.reads ||
          stats.peakBuffers !== result.camera.peakBuffers) throw Error(JSON.stringify(stats));
    }
    for (const view of [full,local,cameraView,...cached]) {
      view.dispose();
      if (view.cacheStats().retained || view.snapshot().buffers) throw Error('unreleased page');
    }
    if (errors || !affected || empty === keys.poses.length) throw Error(JSON.stringify(result));
    return result;
  }

  async function stalledViews(cameraPaddingM,sideDegrees=0,cacheBytes=0) {
    const left = camera.clone(), right = camera.clone();
    const selection = sideDegrees ? new T.ArrayCamera([camera,left,right]) : camera;
    const angle = sideDegrees*Math.PI/180;
    const stats = {cameraPaddingM,sideDegrees,cacheBytes,hits:0,peakCache:0,steps:0,stalls:0,frames:0,affected:0,pixels:0,worst:0,
      aborted:0,reads:0,peakBuffers:0};
    for (const poses of keys.runs) {
      let armed = false, release, deadline, signal, notify;
      function source(name,abort) {
        if (!armed) return read(name);
        armed = false;
        signal = abort;
        notify?.();
        return new Promise(resolve => { release = () => resolve(read(name)); });
      }
      const view = await load(windowAt(poses[0]),cacheBytes,source,cameraPaddingM);
      for (let i=0;i<poses.length;++i) {
        ++stats.steps;
        const pose = poses[i];
        const [x,y,z,dx,dz] = pose;
        camera.position.set(x,y,z);
        camera.lookAt(x+dx,y,z+dz);
        // Warm the starting view. Only the first transfer per batch waits.
        armed = i > 0 && !release;
        if (sideDegrees) {
          left.copy(camera).rotateY(angle);
          right.copy(camera).rotateY(-angle);
        }
        // A cache hit can defer the first source call until after decoding.
        const waiting = armed && cacheBytes ? new Promise(resolve => { notify = resolve; }) : null;
        const update = view.update(windowAt(pose),selection);
        if (waiting) await Promise.race([update,waiting]);
        notify = undefined;
        if (!release) {
          if (!await update) throw Error('unexpected supersession');
          continue;
        }
        if (deadline === undefined) {
          ++stats.stalls;
          deadline = Math.min(i+11,poses.length-1);
        }
        if (!view.snapshot().pending) throw Error('expected a pending read');
        const reference = draw(full);
        const changed = differences(draw(view),reference);
        ++stats.frames;
        if (changed) ++stats.affected;
        stats.pixels += changed;
        stats.worst = Math.max(stats.worst,changed);
        if (i < deadline) continue;
        if (signal.aborted) ++stats.aborted;
        release();
        release = deadline = undefined;
        if (!await update || differences(draw(view),reference)) throw Error('incorrect settled view');
      }
      const snapshot = view.snapshot();
      stats.hits += view.cacheStats().hits;
      stats.peakCache = Math.max(stats.peakCache,view.cacheStats().peak);
      stats.reads += snapshot.reads;
      stats.peakBuffers = Math.max(stats.peakBuffers,snapshot.peakBuffers);
      view.dispose();
      if (snapshot.pending || view.snapshot().buffers) throw Error('unfinished replay');
    }
    return stats;
  }

  async function compareStalls() {
    const results = [];
    for (const margin of [0,1,5]) results.push(await stalledViews(margin));
    for (const angle of [60,90]) results.push(await stalledViews(0,angle));
    for (const angle of [0,60]) results.push(await stalledViews(0,angle,8192));
    const fullBytes = full.snapshot().buffers;
    full.dispose();
    if (results.some(s => s.steps !== results[0].steps || s.peakCache > s.cacheBytes))
      throw Error('invalid replay accounting');
    for (const cacheBytes of [0,8192]) {
      const exact = results.find(s => !s.sideDegrees && !s.cameraPaddingM && s.cacheBytes === cacheBytes);
      const side = results.find(s => s.sideDegrees === 60 && s.cacheBytes === cacheBytes);
      if (!exact.affected || !side.frames || side.pixels || side.peakBuffers+side.peakCache >= fullBytes)
        throw Error('turn comparison failed '+JSON.stringify(side));
    }
    return {fullBytes,results};
  }
  const result = keys.runs ? await compareStalls() : await settledViews();
  material.dispose();
  crossingMaterial.dispose();
  renderer.dispose();
  document.body.textContent = 'PASS '+JSON.stringify(result);
} catch (error) {
  document.body.textContent = 'FAIL '+error.message;
}
