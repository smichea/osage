// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,symlink,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';

export const hash=data=>createHash('sha256').update(data).digest('hex');
export async function assets(manifestFile,wasm,entries,options={}) {
  const bytes=await readFile(manifestFile), manifest=JSON.parse(bytes);
  assert(manifestFile.endsWith(hash(bytes)+'.json'));
  const resources=new Map([['/motion',await readFile(wasm)]]);
  for(const name of ['route','contact','door','doorAcoustics']) {
    const part=manifest.files[name],data=await readFile(join(dirname(dirname(manifestFile)),part.path));
    assert.equal(hash(data),part.sha256);
    resources.set('/'+name,data);
  }
  for(const [name,source] of Object.entries(entries)) {
    const entry=fileURLToPath(new URL('./'+source+'.js',import.meta.url));
    const result=await build({configFile:false,logLevel:'error',build:{write:false,minify:false,target:'esnext',
    ...options[source],
      lib:{entry,formats:['es'],fileName:name}}});
    const chunks=[result].flat().flatMap(r=>r.output).filter(item=>item.type==='chunk');
    assert.equal(chunks.length,1);
    resources.set('/route/'+name+'.bundle.js',chunks[0].code);
  }
  return {bytes,resources};
}

export async function stageThreshold(dir,manifestFile,bytes,resources) {
  const yaw=JSON.parse(resources.get('/door')).frame_yaw_deg*Math.PI/180;
  const [x,y,z]=JSON.parse(resources.get('/doorAcoustics')).rooms[0].origin_m;
  const manifest=JSON.parse(bytes),store=dirname(dirname(resolve(manifestFile)));
  const header=manifest.files.walkHeader,source=await readFile(join(store,header.path));
  assert.equal(hash(source),header.sha256);
  const grid=JSON.parse(source);
  // A passer at the door would force a different arrival spiral candidate.
  grid.patrols=[];
  // Undo the first arrival spiral offset (session 1, k=0).
  grid.start=[x-.34*Math.sin(yaw)-.8*Math.cos(2.399963),y,z-.34*Math.cos(yaw)-.8*Math.sin(2.399963)];
  await mkdir(join(dir,'objects'));
  await mkdir(join(dir,'manifests'));
  for(const path of new Set(Object.values(manifest.files).map(f=>f.path))) {
    assert.match(path,/^objects\/[a-f0-9]{64}\.[a-zA-Z0-9]+$/);
    if(path!==header.path) await symlink(join(store,path),join(dir,path));
  }
  const data=Buffer.from(JSON.stringify(grid));
  header.sha256=hash(data);
  header.bytes=data.length;
  header.path='objects/'+header.sha256+'.json';
  await writeFile(join(dir,header.path),data);
  const text=JSON.stringify(manifest),path=join(dir,'manifests',hash(text)+'.json');
  await writeFile(path,text);
  return path;
}
