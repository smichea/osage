// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {tileSize, views} from '../../../crates/osage-procedural/web/forest-atlas.mjs';
import {readLibrary} from '../trees/library.mjs';
import {valley} from './valley.mjs';

export async function catalogue(path, dir) {
  const library = readLibrary(JSON.parse(await readFile(path)));
  const {profiles} = library;
  const frames = [], chunks = [];
  let offset = 0;
  for (const {id, species, dna} of profiles) {
    const row = JSON.parse(await readFile(resolve(dir, id + '.json')));
    assert.deepEqual({id, species, dna}, {id: row.id, species: row.species, dna: row.dna});
    const bytes = await readFile(resolve(dir, id + '.bin'));
    assert.equal(bytes.length, row.frames.length * views * tileSize**2);
    assert.deepEqual(row.frames.map(f => f.season), dna.bloom ? ['spring','summer','autumn','winter'] : [null]);
    for (const f of row.frames) {
      f.offset = offset;
      offset += views * tileSize**2;
    }
    frames.push(row.frames);
    chunks.push(bytes);
  }
  const slots = valley(profiles, frames);
  return {data: {library, frames, slots, seed: 1253}, pixels: Buffer.concat(chunks)};
}
