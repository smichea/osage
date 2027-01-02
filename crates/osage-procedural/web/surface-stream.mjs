// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {RedFormat, RGFormat, RGBAFormat, UnsignedByteType} from 'three';
import {finish} from './surface-recipes.mjs';
import {surfaceMaps,useSurfacePlane} from './surface-maps.mjs';
import {useMetricRelief} from './surface-relief.mjs';
import {previewTint} from './surface-preview-data.mjs';
import {budgetSurfaces, surfaceBytes} from './surface-budget.mjs';

/**
 * Keep an opaque source and its lighting copies on one packed stream.
 * The owner forwards the source compile hook and cache key when cloning,
 * calls include before first use of each copy and update(handle.current)
 * after each changed advance, including during mip transitions.
 * Dispose copies before releasing this group and its stream handle.
 * Set varyAggregate only with a shared, unwrapped projection across cuts.
 */
export function surfaceVariants(source,recipe,detailed,{varyAggregate=false}={}) {
  const {reliefMetres}=finish(recipe);
  const [red,second,rough]=previewTint(recipe).map(Math.round);
  const undoColour=useSurfacePlane(source,recipe,detailed,undefined,{varyAggregate});
  let undoRelief;
  try {
    if(detailed)undoRelief=useMetricRelief(source,reliefMetres);
  } catch(error) {
    undoColour();
    throw error;
  }
  // One fixed texel outside the pool (two or four bytes). Keep map
  // presence and channel layout stable through admission and eviction.
  const plane=new Uint8Array(detailed?[128,rough,red,second]:[red,second]);
  const fallback=surfaceMaps({levels:[{size:1,plane}]},1,detailed);
  const original=source.roughness, copies=new Set();
  // r187 keeps the last uniform dictionary on each material. A
  // hidden copy may go many frames without a refresh. Keep only the
  // sampler slots so eviction releases its old CPU mip chain too.
  const slots=new WeakMap(), compile=source.onBeforeCompile;
  source.onBeforeCompile=function(shader,renderer){
    compile.call(this,shader,renderer);
    const {map,bumpMap,roughnessMap}=shader.uniforms;
    slots.set(this,{map,bumpMap,roughnessMap});
  };
  let current=fallback, disposed=false;
  function apply(material) {
    material.map=current.map;
    material.bumpMap=material.roughnessMap=current.relief;
    material.roughness=detailed?1:(current.mean?.relief[1]??rough)/255;
    if(detailed)material.bumpScale=reliefMetres*(current.reliefScale??0);
    const uniforms=slots.get(material);
    if(uniforms?.map)uniforms.map.value=current.map;
    if(uniforms?.bumpMap)uniforms.bumpMap.value=current.relief;
    if(uniforms?.roughnessMap)uniforms.roughnessMap.value=current.relief;
  }
  function remove({target}) {
    target.removeEventListener('dispose',remove);
    copies.delete(target);
    slots.delete(target);
  }
  apply(source);
  return {
    include(copy) {
      if(disposed)throw new Error('Surface variants disposed');
      if(copy===source || copies.has(copy))return;
      if(!copy?.isMeshStandardMaterial)throw new TypeError('Expected a standard lighting variant');
      copies.add(copy);
      copy.addEventListener('dispose',remove);
      apply(copy);
    },
    update(maps) {
      if(disposed)throw new Error('Surface variants disposed');
      if(maps && (maps.map?.format!==fallback.map.format ||
          maps.relief!==(detailed?maps.map:null)))throw new TypeError('Expected matching packed surface maps');
      current=maps??fallback;
      apply(source);
      for(const copy of copies)apply(copy);
    },
    dispose() {
      if(disposed)return;
      disposed=true;
      for(const copy of copies)remove({target:copy});
      source.map=source.bumpMap=source.roughnessMap=null;
      source.roughness=original;
      source.onBeforeCompile=compile;
      slots.delete(source);
      undoRelief?.();
      undoColour();
      fallback.dispose();
      current=undefined;
    },
  };
}

// Only touch maps owned by this stream, between draws. Three r187 exposes
// its WebGL handles via properties. Keep its texture-unit cache in sync.
// On a different backend the same complete chains can switch immediately.
function clampMip(renderer, maps, floor) {
  const {properties, state} = renderer;
  if (!properties?.get || !state?.activeTexture || !state.bindTexture || !state.unbindTexture) return false;
  const gl = renderer.getContext();
  const colour = properties.get(maps.map).__webglTexture;
  const relief = maps.relief && properties.get(maps.relief).__webglTexture;
  if (!colour || (maps.relief && !relief)) return false;
  // A cache hit in Three's bindTexture can leave another unit active.
  // texParameterf and unbindTexture both operate on the active unit.
  state.activeTexture(gl.TEXTURE0);
  for (const texture of relief===colour?[colour]:[colour,relief]) {
    if (!texture) continue;
    state.bindTexture(gl.TEXTURE_2D, texture, gl.TEXTURE0);
    try { gl.texParameterf(gl.TEXTURE_2D, gl.TEXTURE_MIN_LOD, floor || -1000); }
    finally { state.unbindTexture(); }
  }
  // Shaders which restore sub-texel slopes need the same clamp as the
  // sampler. Publish it only after updating both channels.
  if (maps.relief) maps.relief.userData.osageMipFloor=floor;
  return true;
}

/**
 * One pool per renderer and budget. Share each finish across all its users.
 * Call advance once BEFORE each displayed frame. Then bind handle.current
 * and request the projected tile width for every colour view of that frame.
 * A missing submission counts as zero. Rebind every consumer after a
 * change and detach it before release. Never mutate the maps in a draw.
 * With a finite maxBytes, keep submitting demand on the fallback mesh
 * even when current is missing. Invisible handles can lose their base.
 * With protectBases, retain a just-hidden base before adding detail and
 * confirm a brief priority reversal at the last visible base slot.
 * With holdRefinements, a finite pool can retain one worker request
 * across short dips in demand if no other work needs the slot.
 * With packed, install useSurfacePlane on each source material first.
 * Pass advance({maxGrowthSize:256}) to defer new 512² promotions for
 * this update. Existing detail remains eligible under the same budget.
 * With fadeBase, reveal the first map over fadeFrames displayed updates.
 * On every change, including the ones with the same maps, set bumpScale
 * to the material's full height times current.reliefScale.
 * The anisotropy limit applies to every uploaded plane in this pool.
 * Pass advance({admitFixed}) to gate fixed uploads. It receives the texel
 * bytes just before initTexture; only true admits. Refused maps stay pending.
 */
export function surfaceStream(renderer, {
  maxSize = 512, detailed = true, maxBytes = Infinity, fadeFrames = 6, holdFrames = 24, protectBases=true,
  packed=false, fadeBase=false, holdRefinements=false, timeout = 15000, maxAnisotropy=4,
  onError = error => console.warn('Surface unavailable', error),
} = {}) {
  if (![64,128,256,512].includes(maxSize) ||
      !Number.isSafeInteger(maxAnisotropy) || maxAnisotropy<1 ||
      !(maxBytes===Infinity || (Number.isSafeInteger(maxBytes) && maxBytes>=0)) ||
      !Number.isSafeInteger(fadeFrames) || fadeFrames<0 || typeof fadeBase!=='boolean' ||
      !Number.isSafeInteger(holdFrames) || holdFrames<1 || typeof protectBases!=='boolean' ||
      typeof packed!=='boolean' || typeof detailed!=='boolean' || typeof holdRefinements!=='boolean' ||
      !(timeout>0 && Number.isFinite(timeout))) throw new RangeError('Invalid surface budget');

  const entries = new Map(), limited = maxBytes!==Infinity;
  const fixed = new Map();
  const baseBytes=limited && protectBases && holdFrames>1 ? surfaceBytes(64,detailed,packed) : 0;
  let edge;
  let reserved = 0;
  let worker, job, ready, closed = false, stable = 0;
  // One update at a time. Maps pinned during a scan wait for the next.
  let advancing = false, pins = 0;

  function stop() {
    clearTimeout(job?.timer);
    worker?.terminate();
    worker = job = undefined;
  }

  function discard() {
    ready?.maps?.dispose();
    ready = undefined;
  }

  function fail(entry, error) {
    if (job?.entry===entry) {
      stop();
      // One delayed retry for transient worker failure. A failed
      // refinement must not prevent a later CPU-only demotion.
      entry.retry = entry.retried ? Infinity : 30;
      entry.retried = true;
    } else entry.failed = true;
    if (ready?.entry===entry) discard();
    onError(error);
  }

  function request(entry, size) {
    const task = job = {entry, size, dips:0};
    try {
      worker ??= new Worker(new URL('./surface-worker.mjs', import.meta.url), {type:'module'});
      worker.onmessage = ({data}) => {
        if (job!==task || task.levels) return;
        const levels = data?.levels;
        if (!Array.isArray(levels) || levels.length!==(size===64 ? 7 : 1) ||
            !levels.every((l,i) => l?.size===(size>>i) && (packed ?
              l.plane instanceof Uint8Array && l.plane.length===(detailed?4:2)*l.size**2 &&
              (l.size!==1 || (l.mean?.colour?.length===4 && l.mean?.relief?.length===2)) :
              !l.plane && l.colour instanceof Uint8Array && l.relief instanceof Uint8Array &&
              l.colour.length===4*l.size**2 && l.relief.length===2*l.size**2))) {
          fail(entry, new Error('Invalid surface level'));
          return;
        }
        clearTimeout(task.timer);
        entry.retried = false;
        // A persistent idle worker must not retain an evicted packet
        // or the maps that will later be staged on it.
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        // A CPU demotion may be between uploads while this arrives.
        task.levels = levels.concat(entry.levels);
      };
      worker.onerror = worker.onmessageerror = event => {
        if (job===task && !task.levels) fail(entry, new Error(event.message || 'Surface worker failed'));
      };
      task.timer = setTimeout(() => {
        if (job===task && !task.levels) fail(entry, new Error('Surface worker timed out'));
      }, timeout);
      // Clone only the parent. Its arrays are still needed by the displayed
      // texture and by WebGL context restoration. The child transfers back.
      worker.postMessage({recipe:entry.recipe, size, parent:entry.levels[0], packed, detailed});
    } catch (error) {
      fail(entry, error);
    }
  }

  // Fill the reserved buffer before uploading it. Share the existing
  // serial worker, including its cancellation and timeout boundaries.
  function preparePreview(texture,item) {
    const task=job={preview:item};
    function reject(error) {
      if(job!==task)return;
      texture.dispose();
      onError(error);
    }
    try {
      worker??=new Worker(new URL('./surface-worker.mjs',import.meta.url),{type:'module'});
      worker.onmessage=({data})=>{
        if(job!==task)return;
        try {item.preparation.accept(data);}
        catch(error){reject(error);return;}
        clearTimeout(task.timer);
        worker.onmessage=worker.onerror=worker.onmessageerror=null;
        item.preparation=undefined;
        job=undefined;
      };
      worker.onerror=worker.onmessageerror=e=>reject(new Error(e.message||'Surface preview failed'));
      task.timer=setTimeout(()=>reject(new Error('Surface preview timed out')),timeout);
      const {input}=item.preparation;
      worker.postMessage({preview:input},[input.data.buffer]);
    } catch(error) {reject(error);}
  }

  function schedule(canUpload=false) {
    if (ready) return;
    if(!job)for(const [texture,item] of fixed)if(item.preparation) {
      preparePreview(texture,item);
      break;
    }
    let next, shrink, shrinking = false;
    for (const entry of entries.values()) {
      if (entry.failed || entry.size===entry.target) continue;
      if (entry.size>entry.target) {
        shrinking = true;
        if (!entry.fading && (!shrink || entry.size>shrink.size)) shrink = entry;
      } else if (!entry.retry && !job &&
          (!next || (limited ? entry.rank<next.rank : entry.size<next.size))) next = entry;
    }
    // Prefetch work between updates but select the next replacement
    // only after the latest grants, with an upload slot available.
    // Otherwise an old promotion can jump ahead of a new reduction.
    if (shrink) {
      if (!canUpload) return;
      const offset = Math.log2(shrink.size/shrink.target);
      ready = {entry:shrink, size:shrink.target, levels:shrink.levels.slice(offset)};
    } else if (!shrinking && job?.levels && !job.dips && !job.entry.fading) {
      if (!canUpload) return;
      ready = job;
      job = undefined;
    } else if (next) request(next, next.size ? 2*next.size : 64);
  }

  // Keep the CPU packet only. No extra grant, upload or reservation.
  function keepRequest(task,growth) {
    const {entry,size,dips}=task;
    if (size<=entry.target) {
      if (!dips) return true;
      // On return the held job competes as a new request. An incoming
      // base or a higher-ranked refinement must still go first.
      for (const item of fixed.values()) if (item.preparation) return false;
      for (const other of entries.values()) if (other.rank<entry.rank) return false;
      task.dips=0;
      return true;
    }
    if (!holdRefinements || !limited || stable===holdFrames || dips+1>=holdFrames ||
        size>growth || !entry.size || entry.last<size*.375 || entry.wanted!==entry.size ||
        entry.target!==entry.size || ready) return false;
    for (const item of fixed.values()) if (!item.current) return false;
    for (const other of entries.values()) if (other.target!==other.size) return false;
    if (usage().textureBytes+surfaceBytes(size,detailed,packed)>maxBytes) return false;
    task.dips++;
    return true;
  }

  function update(entry,maxGrowthSize) {
    if (entry.retry) entry.retry--;
    let pixels = 0;
    for (const user of entry.users) {
      pixels = Math.max(pixels,user.pixels);
      user.pixels = 0;
    }
    // Ignore isolated dips in a different camera or at a size boundary.
    // Count absence from raw samples so the hold interval stays exact.
    if (pixels!==entry.last) stable = 0;
    entry.pixels = limited && holdFrames>1 ? Math.max(pixels,entry.last) : pixels;
    entry.last = pixels;
    if (limited) {
      entry.idle = pixels ? 0 : entry.idle+1;
      if (entry.idle>=holdFrames) {
        entry.retry = 0;
        entry.failed = entry.retried = false;
      }
    }
    // Apply the temporary cap before allocation. Filtering uploads only
    // at dispatch could evict useful detail to reserve a deferred chain.
    const ceiling=Math.max(entry.size,maxGrowthSize);
    let size = limited && !entry.pixels ? 0 : 64;
    while (size && size<ceiling && size<entry.pixels*1.15) size *= 2;
    entry.ideal = size;
    if (pixels<entry.size*.375) entry.spare++;
    else entry.spare = 0;
    // Publishing a smaller map resets spare. Only a new submission
    // can restart the finite pool's hold interval for a hidden finish.
    entry.wanted = entry.spare>=holdFrames || entry.idle>=holdFrames ? size : Math.max(entry.size,size);
    if (limited && protectBases && entry.size && entry.idle<holdFrames)
      entry.wanted=Math.max(64,entry.wanted);
    if (!limited) entry.target = entry.wanted;
  }

  // The initial floor starts two levels below 64². Keep this offset
  // independent of a promotion's own floor so entry never blocks the queue.
  const baseFloor = left => left ? 2*(left/fadeFrames)**2 : 0;
  const reliefScale = left => left ? 1-left/fadeFrames : 1;

  function transition(entry) {
    const maps = entry.current;
    entry.fading = false;
    if (!maps || !fadeFrames) return false;
    // Fade down only if pressure forces the loss of visible detail.
    // Invisible levels can be released without a transition.
    const forced = entry.size>entry.target && entry.pixels*1.15>entry.target;
    const end = forced ? Math.log2(entry.size/entry.target)*fadeFrames : 0;
    // The final mip reset may need a retry if the renderer temporarily
    // lost its texture handles. The height can finish independently.
    if (entry.step===end && !entry.baseSteps && maps.floor===end/fadeFrames) return false;
    const rising = entry.baseSteps>0;
    if (rising) {
      entry.baseSteps--;
      maps.reliefScale = reliefScale(entry.baseSteps);
    }
    const step = entry.step + Math.sign(end-entry.step);
    const floor = step/fadeFrames + baseFloor(entry.baseSteps);
    // Keep changing height even on renderers without WebGL mip controls.
    if ((!maps.floor && !step) || !clampMip(renderer,maps,floor)) return rising;
    entry.step = step;
    maps.floor = floor;
    entry.fading = step!==end;
    return true;
  }

  function usage() {
    let textureBytes = 0, levelBytes = reserved;
    const cpuBytes=size=>surfaceBytes(size,packed?detailed:true,packed);
    for (const item of fixed.values()) if (item.current) textureBytes+=item.bytes;
    for (const entry of entries.values()) {
      textureBytes += surfaceBytes(entry.size,detailed,packed);
      levelBytes += cpuBytes(entry.size);
    }
    if (ready?.colourReady) textureBytes += surfaceBytes(ready.size,false);
    for (const packet of [job,ready]) {
      if (packet?.levels && packet.size>packet.entry.size)
        levelBytes += cpuBytes(packet.size)-cpuBytes(packet.entry.size);
    }
    return {textureBytes,levelBytes};
  }

  // Admit a new, unbound, immutable byte texture. The reservation follows
  // the texture identity until its owner disposes it or the pool closes.
  function pin(texture, minFreeBytes=0, preparation) {
    if (closed) throw new Error('Surface stream disposed');
    const existing = fixed.get(texture);
    if (existing) return existing.handle;
    const {width,height,data} = texture?.image??{};
    const channels = texture?.format===RedFormat ? 1 :
      texture?.format===RGFormat ? 2 : texture?.format===RGBAFormat ? 4 : 0;
    if (!texture?.isDataTexture || !channels || texture.type!==UnsignedByteType ||
        texture.internalFormat!==null || texture.generateMipmaps || texture.mipmaps.length ||
        !(data instanceof Uint8Array) || ![width,height].every(x=>Number.isSafeInteger(x) && x>0) ||
        data.byteLength!==width*height*channels)
      throw new TypeError('Expected a single uncompressed byte texture');
    const bytes = data.byteLength;
    if (!Number.isSafeInteger(minFreeBytes) || minFreeBytes<0 ||
        reserved+bytes+minFreeBytes>maxBytes) throw new RangeError('Fixed texture exceeds budget');
    if(preparation && (preparation.input?.data!==data || typeof preparation.accept!=='function'))
      throw new TypeError('Expected a preview for this reservation');
    const item = {bytes,preparation,serial:++pins};
    item.handle = {get current() { return item.current; }};
    function removeFixed() {
      if(job?.preview===item || (!job && entries.size===0 && fixed.size===1))stop();
      item.preparation=undefined;
      texture.removeEventListener('dispose',removeFixed);
      fixed.delete(texture);
      reserved-=bytes;
      item.current=undefined;
    }
    fixed.set(texture,item);
    reserved+=bytes;
    texture.addEventListener('dispose',removeFixed);
    return item.handle;
  }

  function uploadFixed(admit) {
    if (ready?.colourReady) return false;
    const last=pins;
    // During a scan callbacks can release resident textures, but only
    // advance can upload one. A single count safely bounds the pass.
    let held;
    for (const [texture,item] of fixed) {
      // Later pins are all at the end of the map.
      if (item.serial>last) break;
      if (item.current || item.preparation) continue;
      if (limited && held===undefined) {
        // Reclaim under the previous ceiling. Even when demand changes
        // again, one complete half-width replacement must still fit.
        let overlap=0;
        for (const entry of entries.values()) if (entry.size>64)
          overlap=Math.max(overlap,surfaceBytes(entry.size/2,detailed,packed));
        held=usage().textureBytes+overlap;
      }
      if (limited && held+item.bytes>maxBytes) return false;
      if (admit) {
        let admitted = false;
        try { admitted = admit(item.bytes)===true; }
        catch (error) { onError(error); }
        // The predicate may have disposed this texture or the pool.
        if (!admitted || fixed.get(texture)!==item) continue;
      }
      try {
        renderer.initTexture(texture);
        if (fixed.get(texture)===item) item.current=texture;
      } catch (error) {
        // The same texture may already hold a new reservation. Keep it.
        if (fixed.get(texture)===item) texture.dispose();
        onError(error);
      }
      return true;
    }
    return false;
  }

  function apply(growth) {
    const {entry, size, levels, colourReady} = ready;
    const growing = size>entry.size;
    if (growing ? size>entry.target : size!==entry.target) {
      discard();
      // Drop the partial GPU pair. The finished CPU octave can wait
      // under the same limits and priorities as a late worker reply.
      if (colourReady && growing && holdRefinements && !job) {
        const task = {entry, size, levels, dips:0};
        if (keepRequest(task,growth)) job = task;
      }
      return false;
    }
    if (entry.fading) return false;
    try {
      if (limited && !ready.colourReady && usage().textureBytes+surfaceBytes(size,detailed,packed)>maxBytes)
        throw new Error('Surface replacement exceeds pool capacity');
      const maps = ready.maps ??= surfaceMaps({levels},renderer.capabilities.getMaxAnisotropy(),detailed,maxAnisotropy);
      // Upload one plane per frame. Never bind a mixture of the new colour
      // and the old height. The old pair stays current until both are ready.
      renderer.initTexture(ready.colourReady ? maps.relief : maps.map);
      // The upload may have released the entry or disposed the pool.
      if (ready?.maps!==maps) return false;
      if (maps.relief && maps.relief!==maps.map && !ready.colourReady) {
        ready.colourReady = true;
        return false;
      }
      const base = entry.size ? entry.baseSteps : fadeBase ? fadeFrames : 0;
      const growFloor = entry.size && growing && fadeFrames ? 1 : 0;
      const floor = growFloor + baseFloor(base);
      const clamped = floor>0 && clampMip(renderer,maps,floor);
      entry.step = clamped && growFloor ? fadeFrames : 0;
      entry.baseSteps = clamped || maps.relief ? base : 0;
      entry.current?.dispose();
      const mean=packed?levels.at(-1).mean:levels.at(-1);
      entry.current = Object.assign(maps, {size, floor:clamped ? floor : 0, mean,
        reliefScale:reliefScale(entry.baseSteps)});
      entry.size = size;
      entry.levels = levels;
      entry.spare = 0;
      ready = undefined;
      return true;
    } catch (error) {
      fail(entry,error);
      return false;
    }
  }

  function evict(entry) {
    entry.current?.dispose();
    entry.current = undefined;
    entry.levels = [];
    entry.size = entry.spare = entry.step = entry.baseSteps = 0;
  }

  function remove(entry) {
    if (edge && (edge.kept===entry || edge.waiting===entry)) edge=undefined;
    if (job?.entry===entry || (entries.size===1 && !job?.preview)) stop();
    if (ready?.entry===entry) discard();
    evict(entry);
    entry.users.clear();
    entries.delete(entry.id);
    stable = 0;
  }

  function acquire({version, room, material, surface=0}) {
    if (closed) throw new Error('Surface stream disposed');
    const recipe = {version, room, material, surface};
    finish(recipe); // Validate before allocating a slot or building its key.
    const id = [version,room,material,surface].join('/');
    let entry = entries.get(id);
    if (!entry) {
      entry = {id, recipe, levels:[], size:0, target:limited?0:64,
        spare:0, last:0, idle:0, users:new Set()};
      entries.set(id,entry);
      stable = 0;
    }
    const user = {pixels:0};
    entry.users.add(user);
    schedule();
    return {
      get current() { return entry.users.has(user) ? entry.current : undefined; },
      request(pixels) {
        if (typeof pixels!=='number' || !(pixels>=0)) throw new RangeError('Invalid projected size');
        user.pixels = Math.max(user.pixels,pixels);
      },
      release() {
        if (!entry.users.delete(user) || entry.users.size) return;
        remove(entry);
        schedule();
      },
    };
  }

  return {
    acquire,
    pin,
    get usage() { return usage(); },
    get pending() {
      if (ready || job) return true;
      for (const item of fixed.values()) if (!item.current) return true;
      return false;
    },
    advance(options={}) {
      if (advancing) return false;
      advancing = true;
      try {
        // Even a getter on options can try to advance this pool.
        const {maxGrowthSize=maxSize,admitFixed}=options;
        if (![64,128,256,512].includes(maxGrowthSize)) throw new RangeError('Invalid growth size');
        if (admitFixed!==undefined && typeof admitFixed!=='function')
          throw new RangeError('Invalid upload admission');
        const growth=Math.min(maxSize,maxGrowthSize);
        let changed = false;
        for (const entry of entries.values()) update(entry,growth);
        if (limited) {
          stable = Math.min(holdFrames,stable+1);
          const free=maxBytes-reserved;
          if (free<entries.size*baseBytes && free>=baseBytes) {
            const slots=Math.floor(free/baseBytes);
            if (edge?.slots!==slots) edge={slots};
          } else edge=undefined;
          budgetSurfaces(entries.values(),free,maxSize,detailed,stable===holdFrames,protectBases,packed,edge);
        }
        if (job?.entry && !keepRequest(job,growth)) {
          if (job.levels) job = undefined;
          else stop();
        }
        for (const entry of entries.values()) {
          if (entry.size && (!entry.target || (entry.failed && entry.target<entry.size))) {
            evict(entry);
            changed = true;
          } else changed = transition(entry) || changed;
        }
        const uploaded = uploadFixed(admitFixed);
        if (!uploaded) {
          schedule(true);
          if (ready) changed = apply(growth) || changed;
        }
        schedule();
        return changed || uploaded;
      } finally {
        advancing = false;
      }
    },
    dispose() {
      closed = true;
      for (const entry of entries.values()) remove(entry);
      stop();
      for (const texture of fixed.keys()) texture.dispose();
    },
  };
}
