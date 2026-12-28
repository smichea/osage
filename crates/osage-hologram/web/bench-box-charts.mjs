// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Isolate host setup and binding costs. Replay one finished worker
// packet per room. No worker creation, GPU upload or draw is timed.
import * as T from 'three';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {boxVisibility} from './box-visibility.mjs';
import {shareBoxPages} from './box-pages.mjs';
import {prepareBoxLight} from './box-layer.mjs';

function assembly(boxes,shared) {
  const shape=new T.BoxGeometry(), material=new T.MeshStandardMaterial();
  return boxes.map(box=>{
    const mesh=new T.Mesh(shared?shape:shape.clone(),material);
    for(let i=0;i<3;i++) {
      mesh.position.setComponent(i,(box[i]+box[i+3])/2);
      mesh.scale.setComponent(i,box[i+3]-box[i]);
    }
    return mesh;
  });
}

function stats(values) {
  values.sort((a,b)=>a-b);
  return {median:values[values.length>>1],p95:values[Math.ceil(.95*values.length)-1]};
}

async function compare(input,shared) {
  const field=shareBoxPages(boxVisibility(input),input.density>28?8:4);
  let captured;
  globalThis.Worker=class {
    postMessage({boxes}) {
      captured=boxes;
      this.onmessage({data:field});
    }
    terminate(){}
  };
  const modes=['copy','uv','texels'];
  const samples=modes.map(chartStorage=>{
    const meshes=assembly(input.boxes,shared);
    return {chartStorage,meshes,originals:meshes.map(m=>m.geometry),prepare:[],bind:[],total:[]};
  });
  const expected=[];
  for(let trial=0;trial<54;trial++)for(let i=0;i<modes.length;i++) {
    // All six permutations in each six consecutive trials.
    const index=(trial+(trial%2?2:1)*i)%3;
    const row=samples[index], {meshes,chartStorage,originals}=row;
    const start=performance.now();
    const layer=await prepareBoxLight(meshes,{...input,chartStorage});
    const ready=performance.now();
    layer.apply();
    const applied=performance.now();
    if(!trial) {
      assert.equal(captured.length,meshes.length);
      for(const [j,m] of meshes.entries()) {
        assert(captured[j].every((x,k)=>Math.abs(x-input.boxes[j][k])<1e-10));
        const values=m.geometry.attributes.osageFaceUV.array;
        const decoded=Float32Array.from(values,(v,k)=>chartStorage==='texels'?
          v/(k%2?field.pages?.height??field.height:field.pages?.width??field.width):v);
        if(!index)expected.push(decoded);
        else assert.deepEqual(decoded,expected[j]);
      }
    }
    const views=meshes.filter((m,j)=>m.geometry!==originals[j]);
    row.copies=new Set(views.map(m=>m.geometry.index)).size;
    assert.equal(views.length,chartStorage==='copy'?meshes.length:shared?meshes.length-1:0);
    assert.equal(row.copies,chartStorage==='copy'?meshes.length:shared?1:0);
    layer.dispose();
    assert(meshes.every((m,j)=>m.geometry===originals[j]));
    if(trial>=9) {
      row.prepare.push(ready-start);
      row.bind.push(applied-ready);
      row.total.push(applied-start);
    }
  }
  return samples.map(({chartStorage,copies,prepare,bind,total})=>({chartStorage,copies,
    prepareMs:stats(prepare),bindMs:stats(bind),totalMs:stats(total)}));
}

for(const file of process.argv.slice(2)) {
  const {input}=JSON.parse(await readFile(file,'utf8')).records.pool.lighting;
  for(const shared of [false,true])console.log(JSON.stringify({file,shared,
    boxes:input.boxes.length,results:await compare(input,shared)}));
}
