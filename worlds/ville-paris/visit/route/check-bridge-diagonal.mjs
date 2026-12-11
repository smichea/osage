// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import {createWalker} from './walker.js';

const manifest=process.argv[2], raw=await readFile(manifest);
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(basename(manifest),sha(raw)+'.json');
const {files}=JSON.parse(raw);
async function read(role) {
  const record=files[role], data=await readFile(join(dirname(dirname(manifest)),record.path));
  assert.equal(sha(data),record.sha256);
  return JSON.parse(data);
}
const [route,contact,court]=await Promise.all(['route','contact','courtyard'].map(read));
const cases=[
  [[-4.2818169593811035,-1.1380323719978331,-22.23834991455078],court.passy_xz],
  [[-6.401566028594971,-1.1404432010650634,-25.473722457885742],route.route[0].xz],
];
const result=[];
for (const [[x,y,z],goal] of cases) {
  const distance=Math.hypot(goal[0]-x,goal[1]-z), dx=(goal[0]-x)/distance, dz=(goal[1]-z)/distance;
  for (const barrier of ['none','same mesh','separate mesh']) {
    const mesh=structuredClone(contact);
    if (barrier!=='none') {
      const positions=[];
      for (const [side,h] of [[-1,-.05],[-1,1],[1,1],[1,-.05]]) {
        positions.push(x+.62*dx+side*dz, y+h, z+.62*dz-side*dx);
      }
      const indices=[0,1,2,0,2,3,2,1,0,3,2,0];
      if (barrier==='separate mesh') mesh.shapes.push({name:'collider/diagonal-test-wall',positions,indices});
      else {
        const road=mesh.shapes.find(s=>s.name==='collider/road');
        const offset=road.positions.length/3;
        road.positions.push(...positions);
        road.indices.push(...indices.map(i=>offset+i));
      }
    }
    const walker=await createWalker(route,mesh);
    walker.reset({x,y,z});
    let progress=0,peak=0;
    for(let i=0;i<90;i++){
      const p=walker.move(dx*1.4/60,dz*1.4/60);
      assert.equal(p.support,'collider/road');
      progress=(p.x-x)*dx+(p.z-z)*dz;
      peak=Math.max(peak,p.y-y);
    }
    assert(peak<.025,JSON.stringify({barrier,peak}));
    assert(barrier==='none' ? progress>1.8 : progress>.15 && progress<.37, JSON.stringify({barrier,progress}));
    result.push({start:[x,y,z],barrier,progress_m:progress,peak_rise_m:peak});
  }
}
console.log(JSON.stringify(result,null,2));
