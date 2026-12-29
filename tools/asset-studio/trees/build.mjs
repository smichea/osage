// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {rolldown} from 'rolldown';
import {readLibrary} from './library.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const target = resolve(here, '../../../bench/out/asset-studio/arbres-osage.html');
const revision = process.env.GITHUB_SHA ?? 'main';
if (!/^(main|[0-9a-f]{40})$/.test(revision)) throw Error('Invalid source revision');
const library = process.argv[2] ? readLibrary(JSON.parse(await readFile(process.argv[2], 'utf8'))) : null;
const template = (await readFile(resolve(here, 'index.html'), 'utf8')).replace('SOURCE_REVISION', revision);
const license = await readFile(new URL('../LICENSE', import.meta.resolve('three')), 'utf8');
const bundle = await rolldown({input: resolve(here, 'main.mjs')});
try {
  const {output} = await bundle.generate({format: 'iife'});
  if (output.length !== 1 || output[0].type !== 'chunk') throw Error('Expected one offline script');
  const code = output[0].code.replace(/<\/script/gi, '<\\/script');
  const page = template.replace(/LIBRARY_HERE|APP_HERE/g, token => token === 'LIBRARY_HERE'
    ? JSON.stringify(library).replaceAll('<', '\\u003c') : `/*!\n${license}*/\n${code}`);
  await mkdir(dirname(target), {recursive: true});
  await writeFile(target, page);
  console.log(target);
} finally {
  await bundle.close();
}
