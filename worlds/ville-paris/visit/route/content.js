// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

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
  function file(name) {
    const f = manifest.files?.[name];
    if (!f || typeof f.path !== 'string' || !Number.isSafeInteger(f.bytes) || f.bytes < 0) throw Error('Manifeste incomplet : '+name);
    return verifiedBytes(base, f.path, f.sha256, f.bytes, signal);
  }
  return {digest, url:new URL('manifests/'+digest+'.json', base), has:name => Object.hasOwn(manifest.files, name), sha256:name => manifest.files?.[name]?.sha256, file, json:async name => parse(await file(name))};
}

// A published replay URL pins the manifest and determines its content-store root.
export function openReplay(url, signal) {
  const digest = url.pathname.match(/\/manifests\/([0-9a-f]{64})\.json$/)?.[1];
  if (!digest || url.username || url.password || url.search || url.hash) throw Error('Adresse de manifeste invalide.');
  return openContent(new URL('../',url),digest,signal);
}
