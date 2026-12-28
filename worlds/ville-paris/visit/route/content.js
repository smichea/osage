// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

export const grenelleLatitude=48.8557191467;
export const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

export async function verifiedBytes(base, path, expected, length, signal) {
  if (!/^[a-f0-9]{64}$/.test(expected)) throw Error('Empreinte de contenu invalide.');
  const url = new URL(path, base);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw Error('Chemin de contenu invalide.');
  const response = await fetch(url, {redirect:'error', credentials:'omit', signal});
  if (!response.ok) throw Error('Ressource indisponible : '+path);
  const bytes = await response.arrayBuffer();
  if ((length !== undefined && length !== bytes.byteLength) ||
      hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))) !== expected) {
    throw Error('Contenu divergent : '+path);
  }
  signal?.throwIfAborted();
  return bytes;
}

export async function openContent(base, digest, signal) {
  base = new URL(base);
  if (!['http:', 'https:'].includes(base.protocol) || !base.pathname.endsWith('/')) throw Error('Adresse de contenu invalide.');
  const parse = bytes => JSON.parse(new TextDecoder().decode(bytes));
  const manifest = parse(await verifiedBytes(base, 'manifests/'+digest+'.json', digest, undefined, signal));
  if (manifest.version !== 1 || manifest.scene !== 'grenelle-ground') throw Error('Manifeste de visite incompatible.');
  const {frame}=manifest;
  if (frame!=null) {
    if (frame.horizontal!=='WGS84-local-tangent' || frame.units!=='m' || frame.vertical!=='NGF-IGN69' ||
        !Number.isFinite(frame.latitude_deg) || Math.abs(frame.latitude_deg-grenelleLatitude)>=1e-10 ||
        !Number.isFinite(frame.longitude_deg) || Math.abs(frame.longitude_deg-2.28755943222)>=1e-10 ||
        !Number.isFinite(frame.origin_height_m) || !Array.isArray(frame.axes) || frame.axes.length!==3 ||
        !['east','up','south'].every((axis,i)=>frame.axes[i]===axis)) throw Error('Repère de Grenelle incompatible.');
    Object.freeze(frame.axes);
    Object.freeze(frame);
  }
  function file(name,{signal:page}={}) {
    const f = manifest.files?.[name];
    if (!f || typeof f.path !== 'string' || !Number.isSafeInteger(f.bytes) || f.bytes < 0) throw Error('Manifeste incomplet : '+name);
    const lifetime=page && signal ? AbortSignal.any([signal,page]) : page??signal;
    return verifiedBytes(base, f.path, f.sha256, f.bytes, lifetime);
  }
  async function json(name) {
    const data=parse(await file(name));
    if (name==='route' && frame && data?.height_controls?.vertical_datum_m!==frame.origin_height_m)
      throw Error('Altitude du parcours incompatible.');
    return data;
  }
  return {digest, frame, url:new URL('manifests/'+digest+'.json', base), has:name => Object.hasOwn(manifest.files, name),
    sha256:name => manifest.files?.[name]?.sha256, file, json};
}

// A published replay URL pins the manifest and determines its content-store root.
export function openReplay(url, signal) {
  const digest = url.pathname.match(/\/manifests\/([0-9a-f]{64})\.json$/)?.[1];
  if (!digest || url.username || url.password || url.search || url.hash) throw Error('Adresse de manifeste invalide.');
  return openContent(new URL('../',url),digest,signal);
}
