// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {readFile, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {rolldown} from 'rolldown';
import {catalogue} from './catalogue.mjs';

const [path, dir, target, layout] = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
const {data, pixels} = await catalogue(path, dir, layout);
const payload = gzipSync(pixels, {level: 6}).toString('base64');
const license = await readFile(new URL('../LICENSE',import.meta.resolve('three')), 'utf8');
async function compile(file) {
  const bundle = await rolldown({input: resolve(here,file)});
  try {
    const {output} = await bundle.generate({format:'iife'});
    if (output.length !== 1 || output[0].type !== 'chunk') throw Error('Expected one script');
    return output[0].code.replace(/<\/script/gi,'<\\/script');
  } finally { await bundle.close(); }
}
const life = data.library.schema==='osage.tree-library/5';
const values = {
  EDITION_HERE: life ? 'V11' : 'V10',
  COLLECTION_HERE: life ? 'V11' : 'V7',
  CATALOGUE_HERE: JSON.stringify(data).replaceAll('<','\\u003c'),
  ATLAS_HERE: payload,
  WORKER_HERE: await compile('worker.mjs'),
  MAIN_HERE: '/*!\n' + license + '*/\n' + await compile('main.mjs'),
};
const page = (await readFile(resolve(here,'index.html'),'utf8')).replace(
  /EDITION_HERE|COLLECTION_HERE|CATALOGUE_HERE|ATLAS_HERE|WORKER_HERE|MAIN_HERE/g, key => values[key]);
await writeFile(target, page);
console.log(target, data.slots.length, 'trees,', Buffer.byteLength(page), 'bytes');
