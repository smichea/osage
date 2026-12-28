// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0


// Select two position tables from the geometry of a running bond.
// No room keys, textures or rendered colours enter the search.
import assert from 'node:assert/strict';
import {finish} from './surface-recipes.mjs';

function* permutations(prefix,remaining) {
  if(!remaining.length) yield prefix;
  for(const n of remaining)yield* permutations([...prefix,n],remaining.filter(i=>i!==n));
}
const pack=a=>a.reduce((word,x,i)=>word|(x<<(3*i)),0);
const sizes=Array.from({length:256},(_,i)=>i.toString(2).replaceAll('0','').length);
// Any odd relabelling on the output is a permutation, so it suffices to
// check the 64 translations of the input. Lines wrap inside a group.
function measure(table,first,early=false) {
  let grid=8,stagger=8,sum=0;
  for(let shape=0;shape<4;shape++)for(let dx=0;dx<8;dx++)for(let dy=0;dy<8;dy++) {
    let mask=0;
    for(let i=0;i<8;i++){
      const offset=shape===0?i:shape===1?-i:shape===2?(i+1)>>1:-(i>>1);
      const x=(dx+offset)&7,y=(dy+i)&7;
      mask|=1<<(first?(y^table[x]):(x^table[y]));
    }
    const count=sizes[mask];
    if(shape<2)grid=Math.min(grid,count);
    else stagger=Math.min(stagger,count);
    if(early && (grid<4 || stagger<4))return;
    sum+=count;
  }
  return {table,grid,stagger,sum};
}

const seen=new Uint32Array(64);
let attempt=0;
function complete(a,b) {
  attempt++;
  for(let x=0;x<8;x++)for(let y=0;y<8;y++){
    const slot=8*(x^b[y])+(y^a[x]);
    if(seen[slot]===attempt)return false;
    seen[slot]=attempt;
  }
  return true;
}

const old=[0,2,4,6,3,1,7,5];
console.log('old',measure(old,true),measure(old,false));
const columns=[],rows=[];
// XORing every output by a constant can put zero first without
// changing the counts of distinct values or the palette size.
for(const table of permutations([0],[1,2,3,4,5,6,7])) {
  const x=measure(table,true,true),y=measure(table,false,true);
  if(x)columns.push(x);
  if(y)rows.push(y);
}
let best,considered=0,gridMax=0;
for(const a of columns)for(const b of rows) {
  if(!complete(a.table,b.table))continue;
  considered++;
  gridMax=Math.max(gridMax,Math.min(a.grid,b.grid));
  // Maximise the weakest staggered line first, then total diversity.
  const score=Math.min(a.stagger,b.stagger)*10000+a.sum+b.sum;
  if(!best || score>best.score)best={a,b,score};
}
console.log('tables and pairs',columns.length,rows.length,considered);
assert.equal(gridMax,4);
assert.equal(considered,976);
assert.equal(pack(best.a.table),0xef2a60);
assert.equal(pack(best.b.table),0x50faf0);
console.log(best,pack(best.a.table).toString(16),pack(best.b.table).toString(16));

// Separate holdout. Use the same signed lattice as the version-one
// limestone recipe. Exclude grain and weight every stone equally.
function lattice(key,x,y) {
  let k=key^Math.imul(x,0x9e3779b1)^Math.imul(y,0x85ebca77);
  k=Math.imul(k^(k>>>16),0x7feb352d);
  k=Math.imul(k^(k>>>15),0x846ca68b);
  return (k^(k>>>16))>>>0;
}
function address(i,k,tables){
  if(!tables)return (Math.imul(i^(k>>>12),k|1)+(k>>>6))&63;
  const x=(i+k)&7,y=((i>>3)+(k>>>3))&7;
  const col=((y^tables[0][x])*((k>>>6)|1)+(k>>>9))&7;
  const row=((x^tables[1][y])*((k>>>12)|1)+(k>>>15))&7;
  return col+8*row;
}
function holdout(tables) {
  let copies=0,repeated=0,contacts=0,pairs=0;
  const peaks=[];
  for(let room=1024;room<1280;room++) {
    const {key}=finish({version:1,room,material:'limestone',surface:0});
    const palette=Array.from({length:64},(_,i)=>lattice(key,i&7,i>>3)&63);
    const mean=palette.reduce((a,b)=>a+b)/64,tones=palette.map(t=>t-mean);
    const norm=tones.reduce((s,t)=>s+t*t,0);
    assert(norm>0);
    const groups=Array.from({length:32},(_,g)=>{
      const k=lattice(key,((g&7)-4)^71,((g>>3)-2)^113);
      const ids=Uint8Array.from({length:64},(_,i)=>address(i,k,tables));
      assert.equal(new Set(ids).size,64);
      return ids;
    });
    let peak=-1;
    for(let g=0;g<32;g++){
      const a=groups[g];
      for(const [dx,dy] of [[1,0],[0,1],[1,1],[1,-1],[2,0],[0,2]]) {
        if((g&7)+dx>=8 || (g>>3)+dy<0 || (g>>3)+dy>=4)continue;
        const b=groups[g+dx+8*dy];
        let dot=0;
        for(let i=0;i<64;i++)dot+=tones[a[i]]*tones[b[i]];
        peak=Math.max(peak,dot/norm);
        if(a.every((id,i)=>id===b[i]))copies++;
        pairs++;
      }
    }
    peaks.push(peak);
    // Visit each contact once. The next row has two neighbours
    // because odd courses start half a block to the left.
    const group=(x,y)=>(x>>3)+8*(y>>3);
    const at=(x,y)=>groups[group(x,y)][(x&7)+8*(y&7)];
    for(let y=0;y<32;y++)for(let x=0;x<64;x++){
      for(const [u,v] of [[x+1,y],[x,y+1],[x+(y&1?-1:1),y+1]]){
        if(u<0 || u>=64 || v>=32 || group(x,y)===group(u,v))continue;
        contacts++;
        if(at(x,y)===at(u,v))repeated++;
      }
    }
  }
  peaks.sort((a,b)=>a-b);
  return {median:(peaks[127]+peaks[128])/2,p95:peaks[Math.ceil(.95*256)-1],
    maximum:peaks.at(-1),copies,pairs,repeated,contacts};
}
for(const [name,tables] of Object.entries({classic:null,first:[old,old],cross:[best.a.table,best.b.table]}))
  console.log(name,holdout(tables));
