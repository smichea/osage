// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {projectCrown} from '../../../crates/osage-procedural/web/forest-atlas.mjs';
import {treeGeometry} from '../../../assets/procedural/trees/web/tree.mjs';
import {seasons} from '../../../assets/procedural/trees/web/bloom.mjs';
import {readLibrary} from '../trees/library.mjs';

const [path, dir, from = '0', stride = '1', limit = '2000'] = process.argv.slice(2);
const {profiles} = readLibrary(JSON.parse(await readFile(path)));
if (![from, stride, limit].every(x => Number.isInteger(+x) && +x >= 0) || +from >= +stride)
  throw new RangeError('Invalid bake partition');
await mkdir(dir, {recursive: true});
for (let i = +from; i < Math.min(+limit, profiles.length); i += +stride) {
  const {id, species, dna} = profiles[i];
  const frames = [], chunks = [];
  for (const season of dna.bloom ? seasons : [null]) {
    const profile = season ? {...dna, bloom: {...dna.bloom, season}} : dna;
    const root = treeGeometry(species, 1253, profile);
    const {pixels, ...stats} = projectCrown(root);
    for (let view = 0; view < 3; view++) {
      if (!pixels.subarray(4096*view, 4096*(view+1)).some(Boolean)) throw Error('Empty tile ' + id);
    }
    frames.push({...stats, season});
    chunks.push(pixels);
  }
  await writeFile(resolve(dir, id + '.bin'), Buffer.concat(chunks));
  await writeFile(resolve(dir, id + '.json'), JSON.stringify({id, species, dna, frames}));
  if (i % (25 * stride) === +from) console.log(i, id, frames[0].triangles, process.memoryUsage().rss);
}
