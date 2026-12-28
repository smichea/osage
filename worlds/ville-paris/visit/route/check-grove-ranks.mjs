// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {groveRanks} from './conditions.js';

const ranks=groveRanks(),bayer=[0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5];
assert.deepEqual(ranks,groveRanks());
assert.equal(ranks.length,4096);
for(let y=0;y<64;y+=4)for(let x=0;x<64;x+=4){
  const block=[];
  for(const q of [0,2,128,130]){
    const cells=[0,1,64,65].map(i=>ranks[y*64+x+q+i]);
    assert.deepEqual(cells.map(c=>c>>2).sort(),[0,1,2,3]);
    block.push(...cells);
  }
  assert.equal(new Set(block).size,16);
  for(let level=0;level<=16;level++)assert.equal(block.filter(v=>v<level).length,level);
}
function measure(sample){
  const side=128;
  const values=Int8Array.from({length:side*side},(_,i)=>sample(i%side,i>>7)?1:-1);
  let peak=0,error=0;
  // Do not wrap the non-periodic interleaved gradient control.
  for(let dy=0;dy<=8;dy++)for(let dx=-8;dx<=8;dx++){
    if(dx===0 && dy===0)continue;
    let corr=0;
    for(let y=0;y<120;y++)for(let x=8;x<120;x++)
      corr+=values[y*side+x]*values[(y+dy)*side+x+dx];
    peak=Math.max(peak,Math.abs(corr)/(112*120));
  }
  for(let y=0;y<=124;y++)for(let x=0;x<=124;x++){
    let sum=0;
    for(let j=0;j<4;j++)for(let i=0;i<4;i++)sum+=values[(y+j)*side+x+i];
    error+=(sum/2)**2;
  }
  return {peak,rmsPixels:Math.sqrt(error)/125};
}
const ordered=measure((x,y)=>bayer[(y%4)*4+x%4]<8);
const gradient=measure((x,y)=>(52.9829189*((x*.06711056+y*.00583715)%1))%1<.5);
const stratified=measure((x,y)=>ranks[(y%64)*64+x%64]<8);
console.log({ordered,gradient,stratified});
assert(stratified.peak<Math.min(ordered.peak,gradient.peak,.25));
