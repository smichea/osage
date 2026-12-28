// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {verifiedBytes} from './content.js';

export function districtAt(run,tick) {
  const changes = run.districts;
  if (!changes) return 0;
  let lo = 0, hi = changes.length;
  while (lo+1 < hi) {
    const mid = Math.floor((lo+hi)/2);
    if (changes[mid][0] <= tick) lo = mid;
    else hi = mid;
  }
  return changes[lo][1];
}

export function traceReader(walk,source,report,base,signal,read=verifiedBytes) {
  const validKey = key => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key);
  if (walk.format !== 'osage.paris.walk-pages/1' || walk.width !== 600 ||
      !validKey(source) || walk.source !== source || walk.visit !== report.visit ||
      walk.step_s !== 1/60 || !Array.isArray(walk.runs) || !walk.runs.length ||
      ['footprint','streets'].some(k => walk[k] !== report.manifests[k].sha256))
    throw Error('Trajectoire incompatible');
  for (const run of walk.runs) {
    if (!Number.isSafeInteger(run.ticks) || run.ticks < 1 || typeof run.route !== 'string' ||
        !['forward','reverse'].includes(run.direction) || !Array.isArray(run.pages) ||
        run.pages.length !== 1+Math.floor(run.ticks/walk.width) ||
        !run.pages.every(p => Array.isArray(p) && p.length === 2 && validKey(p[0]) &&
          Number.isInteger(p[1]) && p[1] > 0 && p[1] <= 16384)) throw Error('Trajectoire invalide');
    const changes = run.districts;
    if (changes !== undefined && (!Array.isArray(changes) || !changes.length ||
        !changes.every((p,i) => Array.isArray(p) && p.length === 2 &&
          Number.isInteger(p[0]) && p[0] <= run.ticks && Number.isInteger(p[1]) &&
          p[1] >= 0 && p[1] <= 20 && (i === 0 ? p[0] === 0 :
            p[0] > changes[i-1][0] && p[1] !== changes[i-1][1]))))
      throw Error('Arrondissements invalides');
  }

  let resident, pending, staged, bytes = 0;
  signal.addEventListener('abort',() => {
    staged = undefined;
    resident = undefined;
    pending = undefined;
  },{once:true});
  async function decode(entry,start,end,abort) {
    const [key,length] = entry;
    const data = await read(base,key+'.z',key,length,abort);
    bytes += data.byteLength;
    abort.throwIfAborted();
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'),{signal:abort});
    const count = end-start;
    const raw = new Uint8Array(count*24);
    let offset = 0;
    const reader = stream.getReader();
    try {
      for (;;) {
        const {value,done} = await reader.read();
        abort.throwIfAborted();
        if (done) break;
        if (value.length > raw.length-offset) {
          await reader.cancel();
          throw Error('Taille de trajectoire invalide');
        }
        // A chunk can begin or end inside any of the 24 byte lanes.
        for (let k=0;k<value.length;) {
          const lane = Math.floor(offset/count), sample = offset%count;
          const n = Math.min(count-sample,value.length-k);
          for (let i=0;i<n;++i) raw[24*(sample+i)+lane] = value[k+i];
          k += n;
          offset += n;
        }
      }
    } finally {
      reader.releaseLock();
    }
    if (offset !== raw.length) throw Error('Taille de trajectoire invalide');
    const view = new DataView(raw.buffer);
    for (let i=0;i<raw.length;i+=8)
      if (!Number.isFinite(view.getFloat64(i,true))) throw Error('Position invalide');
    return {entry,start,view};
  }

  function requestPage(run,index) {
    const controller = new AbortController();
    const abort = AbortSignal.any([signal,controller.signal]);
    const start = Math.max(0,index*walk.width-3);
    const end = Math.min(run.ticks+1,(index+1)*walk.width+3);
    const entry = run.pages[index];
    return {entry,controller,promise:decode(entry,start,end,abort)};
  }

  function cancelPending() {
    pending?.controller.abort();
    pending = undefined;
  }

  function cancelAhead() {
    staged?.controller.abort();
    staged = undefined;
  }

  // Speculation never replaces the visible page. Remember a failed attempt
  // until the boundary so each display frame cannot trigger another fetch.
  function ahead(run,tick) {
    const index = Math.floor(tick/walk.width);
    if (signal.aborted || pending || resident?.entry !== run.pages[index] ||
        tick%walk.width < walk.width-30 || !run.pages[index+1]) return;
    if (!staged) {
      const next = staged = requestPage(run,index+1);
      next.ready = next.promise.then(page => {
        next.size = page.view.byteLength;
        return !next.controller.signal.aborted && !signal.aborted;
      },() => { next.failed = true; return false; });
    }
    return staged.ready;
  }

  async function pose(run,tick) {
    signal.throwIfAborted();
    if (!Number.isInteger(tick) || tick < 0 || tick > run.ticks) throw RangeError('Instant invalide');
    const index = Math.floor(tick/walk.width), entry = run.pages[index];
    if (pending && pending.entry !== entry) cancelPending();
    if (resident?.entry !== entry) {
      if (!pending && staged) {
        if (staged.entry === entry && !staged.failed) {
          const next = pending = staged;
          staged = undefined;
          // A failure racing promotion gets one ordinary shared demand read.
          next.promise = next.promise.catch(error => {
            if (next.controller.signal.aborted || signal.aborted) throw error;
            const retry = requestPage(run,index);
            next.controller = retry.controller;
            return retry.promise;
          });
        } else cancelAhead();
      }
      pending ??= requestPage(run,index);
      const request = pending;
      try {
        const page = await request.promise;
        signal.throwIfAborted();
        if (request.controller.signal.aborted) return null;
        resident = page;
      } catch (error) {
        if (request.controller.signal.aborted) return null;
        throw error;
      } finally {
        if (pending === request) pending = undefined;
      }
    }
    const {view,start} = resident;
    const value = (i,j) => view.getFloat64((i-start)*24+j*8,true);
    const point = i => [value(i,0),value(i,1)];
    return {xz:point(tick),feet:value(tick,2),a:point(Math.max(0,tick-3)),b:point(Math.min(run.ticks,tick+3))};
  }
  return {pose,ahead,cancelAhead,cancelPending,stats:() => ({bytes,staged:staged?.size ?? 0,digest:resident?.entry[0],resident:resident?.view.byteLength ?? 0})};
}
