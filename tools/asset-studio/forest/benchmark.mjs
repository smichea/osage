// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

const next = () => new Promise(resolve => requestAnimationFrame(resolve));
const percentile = (a, q) => a.slice().sort((x,y) => x-y)[Math.ceil(q*a.length)-1];

export function device(gl) {
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  return {renderer, software:/swiftshader|llvmpipe|softpipe|software/i.test(renderer),
    timerExtension:!!gl.getExtension('EXT_disjoint_timer_query_webgl2'),
    width:gl.drawingBufferWidth, height:gl.drawingBufferHeight};
}

// Force completion using a one-pixel read, outside the timer query.
// The wall clock includes driver wait and readback overhead. A missing
// or disjoint GPU timer is null, never replaced with the CPU interval.
async function sample(gl, extension, render) {
  const pixel = new Uint8Array(4);
  const query = extension && gl.createQuery();
  const start = performance.now();
  if (query) gl.beginQuery(extension.TIME_ELAPSED_EXT,query);
  const stats = render();
  if (query) gl.endQuery(extension.TIME_ELAPSED_EXT);
  const submitted = performance.now();
  gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
  const end = performance.now();
  if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error('WebGL readback failed');
  let gpuMs = null;
  if (query) {
    for (let i=0; i<10; i++) {
      await next();
      if (gl.getParameter(extension.GPU_DISJOINT_EXT)) break;
      if (gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE)) {
        const ns = gl.getQueryParameter(query,gl.QUERY_RESULT);
        if (Number.isFinite(ns) && ns > 0) gpuMs = ns/1e6;
        break;
      }
    }
    gl.deleteQuery(query);
  }
  return {...stats, submitMs:submitted-start, completeMs:end-start, gpuMs};
}

export async function benchmark({gl, change, move, ready, render, progress, season, seed, count, samples}) {
  const hardware = device(gl);
  const timer = hardware.software ? null : gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const modes = ['eco','atlas','mixed'], views = ['map','valley','stream','detail'];
  const n = samples ?? (hardware.software ? 5 : 20);
  if (!Number.isInteger(n) || n < 3 || n > 60) throw new RangeError('Bad sample count');
  const results = [];
  const info = {schema:'osage.forest-benchmark/1',hardware, seed, season, count, samples:n, results};
  const started = performance.now();
  for (const mode of modes) {
    const m = performance.now();
    change(mode);
    const setupMs = performance.now()-m;
    for (const view of views) {
      const frames = [];
      const start = performance.now();
      move(view,0);
      await ready();
      await sample(gl,null,render);
      const warmupMs = performance.now()-start;
      for (let i=0; i<n; i++) {
        if (!progress(mode,view,(results.length+i/n)/(views.length*modes.length))) return null;
        await next();
        const t = performance.now();
        move(view,.045*Math.sin(i*2*Math.PI/n));
        await ready();
        const settleMs = performance.now()-t;
        frames.push({...await sample(gl,timer,render),settleMs});
      }
      const elapsed = frames.map(r=>r.completeMs), gpu = frames.map(r=>r.gpuMs).filter(v=>v!==null);
      results.push({mode, view, setupMs, warmupMs, medianMs:percentile(elapsed,.5),
        p95Ms:percentile(elapsed,.95), gpuMedianMs:gpu.length ? percentile(gpu,.5) : null,
        jsHeapBytes:performance.memory?.usedJSHeapSize ?? null, frames});
    }
  }
  info.elapsedMs = performance.now()-started;
  return info;
}
