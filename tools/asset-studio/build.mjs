// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {rolldown} from 'rolldown';
import {execFileSync} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname,resolve} from 'node:path';

const here=dirname(fileURLToPath(import.meta.url));
const root=resolve(here,'../..');
const output=resolve(root,'bench/out/asset-studio/atelier-osage.html');
const catalogue=process.argv[2]?await readFile(process.argv[2],'utf8'):execFileSync('cargo',[
  'run','--quiet','--offline','-p','osage-asset-oak','--no-default-features','--features','geometry',
  '--example','catalogue'],{cwd:root,encoding:'utf8',maxBuffer:4000000});
const template=await readFile(resolve(here,'index.html'),'utf8');
const bundle=await rolldown({input:resolve(here,'main.mjs')});
const {output:chunks}=await bundle.generate({format:'iife'});
await bundle.close();
if(chunks.length!==1)throw Error('Expected one offline script');
const page=template.replace('CATALOGUE_HERE',()=>JSON.stringify(JSON.parse(catalogue)).replaceAll('<','\\u003c'))
  .replace('APP_HERE',()=>chunks[0].code.replace(/<\/script/gi,'<\\/script'));
await mkdir(dirname(output),{recursive:true});
await writeFile(output,page);
console.log(output);
