// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {Group, LoadingManager} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {verifiedBytes} from './content.js';

const decoder = new TextDecoder('utf-8', {fatal:true});
const maxDecodedBytes = 256 << 20; // Same bound as the native coarse decoder.

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function uint32(bytes, offset) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true);
}

function address(ref) {
  check(ref && /^[a-f0-9]{64}$/.test(ref.sha256) && typeof ref.file === 'string' &&
    ref.file.startsWith(ref.sha256+'.') && /^[0-9a-f]{64}\.[a-z0-9]+$/.test(ref.file) &&
    Number.isSafeInteger(ref.bytes) && ref.bytes > 0, 'Invalid district content address');
  return ref;
}

async function inflate(wire, magic, signal) {
  check(wire.length >= 9 && decoder.decode(wire.subarray(0,4)) === magic, 'Unexpected '+magic+' envelope');
  const size = uint32(wire,4);
  check(size > 0 && size <= maxDecodedBytes, 'Invalid decoded page size');
  const stream = new Blob([wire.subarray(8)]).stream().pipeThrough(new DecompressionStream('deflate'), {signal});
  const reader = stream.getReader();
  const output = new Uint8Array(size);
  let offset = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      check(value.length <= size-offset, 'Inflated page exceeds declared size');
      output.set(value, offset);
      offset += value.length;
    }
    check(offset === size, 'Inflated page is truncated');
    return output;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function disposeGroup(group) {
  group.removeFromParent();
  const geometry = new Set(), materials = new Set(), textures = new Set(), bitmaps = new Set();
  group.traverse(node => {
    if (node.geometry) geometry.add(node.geometry);
    for (const m of [].concat(node.material || [])) materials.add(m);
  });
  for (const m of materials) {
    for (const t of Object.values(m)) if (t?.isTexture) textures.add(t);
    m.dispose();
  }
  for (const t of textures) {
    if (t.image?.close) bitmaps.add(t.image);
    t.dispose();
  }
  for (const bitmap of bitmaps) bitmap.close();
  for (const g of geometry) g.dispose();
  group.clear();
}

function cancellable(promise, signal) {
  signal.throwIfAborted();
  return new Promise((resolve,reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
    promise.then(resolve,reject).finally(() => signal.removeEventListener('abort',abort));
  });
}

// Native cooked GLBs can have unlit materials without the required top-level
// declaration. GLTFLoader registers its unlit decoder from extensionsUsed.
function loaderBuffer(glb, doc, headerSize) {
  const unlit = 'KHR_materials_unlit';
  if (doc.extensionsUsed?.includes(unlit) || !doc.materials?.some(m => m.extensions?.[unlit])) {
    return glb.byteOffset===0 && glb.byteLength===glb.buffer.byteLength ? glb.buffer : glb.slice().buffer;
  }
  doc.extensionsUsed = [...(doc.extensionsUsed || []), unlit];
  const json = new TextEncoder().encode(JSON.stringify(doc));
  const padded = Math.ceil(json.length/4)*4;
  const normalized = new Uint8Array(glb.length+padded-headerSize);
  normalized.set(glb.subarray(0,20));
  const header = new DataView(normalized.buffer);
  header.setUint32(8,normalized.length,true);
  header.setUint32(12,padded,true);
  normalized.set(json,20);
  normalized.fill(0x20,20+json.length,20+padded);
  normalized.set(glb.subarray(20+headerSize),20+padded);
  return normalized.buffer;
}

export async function openVisualPages(indexURL, {signal}={}) {
  const url = new URL(indexURL, globalThis.location?.href);
  const name = url.pathname.split('/').pop();
  const pin = /^([a-f0-9]{64})\.json$/.exec(name);
  check(pin && /^https?:$/.test(url.protocol) && !url.search && !url.hash && !url.username && !url.password,
    'Expected an immutable HTTP district index URL');
  const base = new URL('.',url);
  const bytes = await verifiedBytes(base,name,pin[1],undefined,signal);
  const index = JSON.parse(decoder.decode(bytes));
  check(index.format === 'ville-paris/pages/4' && /^[a-f0-9]{64}$/.test(index.source_sha256) &&
    Number.isFinite(index.edge_m) && index.edge_m > 0 && Array.isArray(index.tiles),'Unsupported district index');
  address(index.parent);
  check(!index.model_variants?.length, 'This reader requires pages with local mesh placements');
  const tiles = new Set(index.tiles), coordinates = new Set(), images = new Map();
  let placements = 0;
  for (const tile of tiles) {
    address(tile.visual);
    const bounds = tile.visual.bounds, key = tile.x+','+tile.z;
    check(Number.isSafeInteger(tile.x) && Number.isSafeInteger(tile.z) && !coordinates.has(key) &&
      tile.parent_first === placements && Number.isSafeInteger(tile.parent_count) && tile.parent_count >= 0 &&
      Number.isSafeInteger(tile.visual.triangles) && tile.visual.triangles >= 0 &&
      Array.isArray(bounds) && bounds.length===2 && bounds.every(v => Array.isArray(v) && v.length===3 && v.every(Number.isFinite)) &&
      bounds[0].every((v,i) => v <= bounds[1][i]), 'Invalid district tile');
    coordinates.add(key);
    placements += tile.parent_count;
  }
  for (const image of index.texture_resources || []) images.set(address(image).file,image);
  const groups = new Set(), pending = new Map(), lifetime = new AbortController();
  function release(group) {
    if (groups.delete(group)) disposeGroup(group);
  }
  function dispose() {
    lifetime.abort();
    for (const group of groups) release(group);
    signal?.removeEventListener('abort',dispose);
  }
  signal?.throwIfAborted();
  signal?.addEventListener('abort',dispose,{once:true});

  // Share verified bytes between concurrent reads. Each parse owns its GPU
  // resources and object URLs, so releasing one view leaves the others usable.
  function borrow(ref, consumer, leases) {
    let entry = pending.get(ref.file);
    if (!entry) {
      const controller = new AbortController();
      entry = {controller, users:0, bytes:verifiedBytes(base, ref.file, ref.sha256, ref.bytes, controller.signal)};
      pending.set(ref.file,entry);
    }
    entry.users++;
    leases.push(() => {
      if (--entry.users === 0) {
        pending.delete(ref.file);
        entry.controller.abort();
      }
    });
    return cancellable(entry.bytes,consumer);
  }

  async function parse(glb, consumer, leases) {
    check(glb.length >= 20 && decoder.decode(glb.subarray(0,4)) === 'glTF' &&
      uint32(glb,4) === 2 && uint32(glb,8) === glb.length && uint32(glb,16) === 0x4e4f534a, 'Invalid GLB');
    const headerSize = uint32(glb,12);
    check(headerSize <= glb.length-20,'Truncated GLB JSON');
    const doc = JSON.parse(decoder.decode(glb.subarray(20,20+headerSize)));
    check(doc.buffers?.length === 1 && !Object.hasOwn(doc.buffers[0],'uri'), 'Expected an embedded binary buffer');
    const urls = new Map(), manager = new LoadingManager();
    let failed = false;
    manager.onError = () => { failed = true; };
    try {
      for (const image of doc.images || []) {
        if (image.uri === undefined || urls.has(image.uri)) continue;
        const ref = images.get(image.uri);
        check(ref && (image.mimeType === undefined || ref.mimeType === image.mimeType), 'Unpinned district texture');
        const data = await borrow(ref,consumer,leases);
        consumer.throwIfAborted();
        urls.set(image.uri,URL.createObjectURL(new Blob([data],{type:ref.mimeType})));
      }
      manager.setURLModifier(uri => {
        if (urls.has(uri)) return urls.get(uri);
        // GLTFLoader creates blob URLs for embedded binary image views.
        if (uri.startsWith('blob:')) return uri;
        throw new Error('Unpinned GLB resource');
      });
      const {scene} = await new GLTFLoader(manager).parseAsync(loaderBuffer(glb,doc,headerSize),'');
      if (failed) { disposeGroup(scene); throw new Error('Incomplete district texture'); }
      return scene;
    } finally {
      for (const blob of urls.values()) URL.revokeObjectURL(blob);
    }
  }

  async function load(tile, requestSignal) {
    const consumer = requestSignal ? AbortSignal.any([lifetime.signal,requestSignal]) : lifetime.signal;
    consumer.throwIfAborted();
    const leases = [];
    let group;
    try {
      const ref = tile ? tile.visual : index.parent;
      const wire = new Uint8Array(await borrow(ref,consumer,leases));
      let glb = wire, order;
      if (ref.file.endsWith('.vpage')) {
        const page = await inflate(wire,'OVP1',consumer);
        const n = uint32(page,0);
        check(n <= page.length-4,'Truncated placement list');
        order = JSON.parse(decoder.decode(page.subarray(4,4+n)));
        check(Array.isArray(order) && order.every(Number.isSafeInteger), 'Shared model placements require a model decoder');
        glb = page.subarray(4+n);
      } else if (ref.file.endsWith('.coarse')) {
        glb = await inflate(wire,'OVC1',consumer);
      }
      consumer.throwIfAborted();
      group = glb.length === 0 && order?.length === 0 ? new Group() : await parse(glb,consumer,leases);
      if (order) {
        const children = group.children.slice();
        check(children.length === order.length && new Set(order).size === order.length &&
          order.every(i => i >= 0 && i < children.length), 'Invalid local placement list');
        group.clear();
        for (const i of order) group.add(children[i]);
      }
      if (!tile) check(group.children.length === placements,'Coarse placement count differs from index');
      consumer.throwIfAborted();
      groups.add(group);
      return group;
    } catch (error) {
      if (group) disposeGroup(group);
      throw error;
    } finally {
      for (const drop of leases) drop();
    }
  }
  return {index, loadParent:({signal}={}) => load(null,signal), loadTile:(tile,{signal}={}) => {
    check(tiles.has(tile),'Tile does not belong to this district');
    return load(tile,signal);
  }, release,dispose};
}
