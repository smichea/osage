// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Compare two independent module directories, including their recipe files.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

if(!process.argv[2])throw Error('Pass the baseline web directory containing surface.mjs and surface-recipes.mjs');
const load=(dir,file)=>import(dir?pathToFileURL(resolve(dir,file)):'./'+file);
const before=await load(process.argv[2],'surface.mjs'),prior=await load(process.argv[2],'surface-recipes.mjs');
const current=await load(process.argv[3],'surface.mjs'),{finish}=await load(process.argv[3],'surface-recipes.mjs');
assert.notEqual(before.surfaceTile,current.surfaceTile);
assert.notEqual(prior.finish,finish);

function assertEqual(a,b){
  assert.equal(a.size,b.size);
  for(const key of ['colour','relief','plane']){
    if(!a[key] && !b[key])continue;
    assert(Buffer.from(a[key]).equals(b[key]),key+' changed at '+a.size);
  }
  assert.deepEqual(a.mean,b.mean);
}

function verify(recipe){
  const old=prior.finish(recipe),next=finish(recipe);
  for(const pitch of [2,4,8,16]){
    const raw=style=>{
      const output={colour:[],relief:[]};
      let n=0;
      for(const x of [-1280,-1024,-.25,0,.5,250.125,512,1023,1024,1801])
        for(const y of [-512,-1,0,124.5,454,767,1025])
          style.sample(style,x,y,pitch,output,n++);
      return output;
    };
    assert.deepEqual(raw(old),raw(next));
  }
  const reference=before.surfaceTile(recipe,512);
  assert.equal(reference.levels.length,10);
  for(const size of [64,128,256,512]){
    const tile=current.surfaceTile(recipe,size);
    assert.equal(tile.levels.length,1+Math.log2(size));
    for(const [i,level] of tile.levels.entries())assertEqual(level,reference.levels[Math.log2(512/size)+i]);
    if(size>64)assertEqual(current.refineSurface(recipe,tile.levels[1]),tile.levels[0]);
  }
  for(const detailed of [false,true]){
    const control=before.surfacePlane(recipe,512,detailed);
    assert.equal(control.levels.length,10);
    let parent;
    for(const size of [64,128,256,512]){
      const tile=current.surfacePlane(recipe,size,detailed,parent);
      assert.equal(tile.levels.length,parent?1:7);
      for(const [i,level] of tile.levels.entries())assertEqual(level,control.levels[Math.log2(512/size)+i]);
      parent=tile.levels[0];
    }
  }
}

function stats(values){
  const ordered=values.toSorted((x,y)=>x-y);
  return {median:(ordered[11]+ordered[12])/2,p95:ordered[22]};
}

for(const material of ['oak','enamel']){
  const recipes=[[127,0],[22,99],[4021,7],[0,19],[37921,19],[0xffffffff,0xffffffff]]
    .map(([room,surface])=>({version:1,material,room,surface}));
  for(const recipe of recipes)verify(recipe);
  console.log(JSON.stringify({material,keys:recipes.length,bytesMatch:true}));
  for(const size of [64,128,256,512]){
    const times=[[],[]],bakes=[before.surfaceTile,current.surfaceTile];
    for(let i=0;i<36;i++){
      const key=recipes[i%recipes.length];
      // Each key starts with each implementation equally often.
      for(const index of (i%2^(Math.floor(i/6)%2))?[1,0]:[0,1]){
        const bake=bakes[index],start=performance.now();
        const tile=bake(key,size);
        const ms=performance.now()-start;
        if(i>=12)times[index].push(ms);
        assert.equal(tile.levels[0].size,size);
      }
    }
    const [a,b]=times,percent=b.map((v,i)=>100*(v/a[i]-1));
    console.log(JSON.stringify({material,size,before:stats(a),after:stats(b),percent:stats(percent),
      wins:percent.filter(x=>x<0).length}));
  }
}
