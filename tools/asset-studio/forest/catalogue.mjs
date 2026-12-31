// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {tileSize, views} from '../../../crates/osage-procedural/web/forest-atlas.mjs';
import {projectionSeasons} from '../../../assets/procedural/trees/web/life.mjs';
import {readLibrary} from '../trees/library.mjs';
import {valley} from './valley.mjs';

export function reuseLayout(plan, profiles, frames) {
  if (!['osage.forest/1','osage.forest-measurements/1'].includes(plan.schema) ||
      plan.seed !== 1253 || plan.trees?.length !== profiles.length)
    throw new RangeError('Invalid original stand');
  const locations = new Map(plan.trees.map(t=>[t.id,t]));
  return profiles.map(({id},index)=>{
    const t = locations.get(id);
    if (!Array.isArray(t?.position) || t.position.length !== 3 ||
        !t.position.every(Number.isFinite) || !Number.isFinite(t.yaw))
      throw new RangeError('Missing or invalid location '+id);
    return {id,index,position:[...t.position],yaw:t.yaw,radius:Math.max(...frames[index].map(f=>f.radius))};
  });
}

export async function catalogue(path, dir, layout) {
  const library = readLibrary(JSON.parse(await readFile(path)));
  const {profiles} = library;
  const frames = [], chunks = [];
  let offset = 0;
  for (const {id, species, dna} of profiles) {
    const row = JSON.parse(await readFile(resolve(dir, id + '.json')));
    assert.deepEqual({id, species, dna}, {id: row.id, species: row.species, dna: row.dna});
    const bytes = await readFile(resolve(dir, id + '.bin'));
    assert.equal(bytes.length, row.frames.length * views * tileSize**2);
    assert.deepEqual(row.frames.map(f => f.season), projectionSeasons(dna));
    for (const f of row.frames) {
      f.offset = offset;
      offset += views * tileSize**2;
    }
    frames.push(row.frames);
    chunks.push(bytes);
  }
  const slots = layout ? reuseLayout(JSON.parse(await readFile(layout)),profiles,frames) : valley(profiles,frames);
  return {data: {library, frames, slots, seed: 1253}, pixels: Buffer.concat(chunks)};
}
