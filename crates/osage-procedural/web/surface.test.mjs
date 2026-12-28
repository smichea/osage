// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as T from 'three';
import {refineSurface,surfaceTile} from './surface.mjs';
import {finish,limestoneBevel} from './surface-recipes.mjs';
import {bakeSurface, surfaceMaps} from './surface-maps.mjs';

const stone = {version:1, room:127, material:'limestone'};
const pins = {
  limestone: '8746623e11de250630f1105814f9d013f8274987a00de4c0061df881fd69e2f6',
  oak: 'd141f8a890861904f878cbd172c97122764d0a30286435ababdd53e9140f799f',
  enamel: '40eb882753fee58a36527fcc1ba41ddc1c04ceef36f9c042f2345052a47f9934',
  aggregate: '88441b971e1b4935241e9b8b03ad0c0fc2c8c65afe787ecb6f78337eb2d38a41',
};
const digest = l => createHash('sha256').update(l.colour).update(l.relief).digest('hex');
const bytes = t => t.levels.reduce((s,l) => s+l.colour.byteLength+l.relief.byteLength,0);

const filtered = {...stone, version:2};
const filteredPin='19678cf8328865eecaac198ef108931cc0e9c85d510be0ffbdaa1b350730ab17';
// D-1210 scalar reference. Hash each complete 512→1 pyramid in order,
// including both outer rows and columns at all four generated sizes.
const chainPins={
  'limestone v1':'4d02e4b617e32d56da8679a9d74aba10839e9577ce35380a1c2abfea34fde62e',
  'limestone v2':'e4613c0fe4cbfc8e3e05d1be4eafbc2549bd64a6ec867e3f35bfb5d26d993be8',
  'oak v1':'25ae2342a38888167703ca0900fe38eb5adf0bfc7a944668e66e71dcae37fa7e',
  'enamel v1':'95ef795a02119778a02eb67409e2bd995c9923e78f1168ebfd0fbc7208e0d507',
  'aggregate v1':'bbb0f58489495c0b129cf3362052f59ce3b1392b352dbd1b77d499edfcd4aa15',
};
for (const recipe of [...Object.keys(pins).map(material=>({...stone,material})),filtered]) {
  const {material,version}=recipe, label=material+' v'+version;
  test(label+' matches the scalar pyramids for the packed-plane key and high-bit keys',()=>{
    const hash=createHash('sha256');
    for(const [room,surface] of [[230091,701],[0xffffffff,0x80000000]]){
      for(const level of surfaceTile({...recipe,room,surface},512).levels)
        hash.update(level.colour).update(level.relief);
    }
    assert.equal(hash.digest('hex'),chainPins[label]);
  });

  test(label+' preserves every shared colour, height and roughness texel', () => {
    const high = surfaceTile(recipe,512);
    assert.equal(digest(high.levels[0]),version===1?pins[material]:filteredPin);
    assert.equal(bytes(high), 2097150);
    for (const n of [64,128,256]) {
      const t = surfaceTile(recipe,n);
      assert.deepEqual(t.levels.map(digest), high.levels.filter(l=>l.size<=n).map(digest));
      assert.deepEqual(t.metres, high.metres);
      if (n===128) assert.equal(bytes(t), 131070);
    }
    // Independent integer area oracle. Above the base no rounding is allowed.
    for (const [k,p] of high.levels.slice(1).entries()) {
      const f = high.levels[k];
      assert.equal(f.size, p.size*2);
      for (const [key, stride] of [['colour',4],['relief',2]]) {
        const a = f[key];
        let variation = 0, bias = 0;
        for (let i=0; i<p[key].length; ++i) {
          const j = 2*(i-i%stride) + i%stride + Math.floor(i/(stride*p.size))*stride*f.size;
          const s = j+stride*f.size;
          const sum = a[j]+a[j+stride]+a[s]+a[s+stride];
          let expected = sum/4;
          if (p.size<64) {
            const span = 64/p.size, base = high.levels[3][key];
            const x = Math.floor(i/stride)%p.size, y = Math.floor(i/stride/p.size);
            let total = 0;
            for (let v=0; v<span; v++) for (let u=0; u<span; u++) {
              total += base[((y*span+v)*64+x*span+u)*stride+i%stride];
            }
            expected = Math.round(total/span**2);
          }
          if (p[key][i]!==expected) assert.fail([material,key,p.size,i,expected,p[key][i]].join(' '));
          variation += Math.abs(a[j]-a[s]) + Math.abs(a[j]-a[j+stride]);
          bias += a[j]-a[j+stride]+a[s]-a[s+stride];
        }
        if (p.size>=64) assert(variation>0);
        if (p.size===256) assert(Math.abs(bias)/(a.length/2)<.1);
      }
    }
  });

  test(label+' repeats exactly across both UV boundaries', () => {
    const f = finish({...recipe, surface:0xffffffff});
    const sample = (x,y,pitch) => {
      const t = {colour:[],relief:[]};
      f.sample(f,x,y,pitch,t,0);
      return t;
    };
    for (const pitch of [2,4,8,16]) for (let p=pitch/2; p<1024; p+=pitch) {
      for (const edge of [-pitch/2,pitch/2]) {
        assert.deepEqual(sample(edge,p,pitch),sample(edge+1024,p,pitch));
        assert.deepEqual(sample(p,edge,pitch),sample(p,edge+1024,pitch));
      }
    }
  });
}

test('bounded splits preserve the scalar result for saturated and nonopaque parents',()=>{
  // An odd period rotates the byte limits through all six channels.
  const pattern=[0,255,1,254,127,128,64];
  const fill=stride=>Uint8Array.from({length:64*64*stride},(_,i)=>pattern[i%pattern.length]);
  const parent={size:64,colour:fill(4),relief:fill(2)}, before=digest(parent);
  assert.equal(digest(refineSurface(filtered,parent)),
    '480989382982a44f66513a8ed6fb4905b6d4af7c52a9134c730d2509cf30bbdc');
  assert.equal(digest(parent),before);
  const alpha=tile=>tile.colour.filter((_,i)=>i%4===3);
  assert.deepEqual(alpha(refineSurface({...stone,material:'aggregate'},parent)),
    alpha(refineSurface(filtered,parent)));
  assert.equal(digest(parent),before);
});

test('five-metre aggregate retains scan contrast without a strong dyadic grid',()=>{
  const recipe={...stone,material:'aggregate'};
  const style=finish(recipe);
  assert.deepEqual(style.metres,[5,5]);
  assert.equal(style.reliefMetres,.003);
  assert.throws(()=>style.sample(style,8,8,3,{},0),RangeError);
  assert.throws(()=>finish({...recipe,version:2}),RangeError);
  // Standard deviations of linear green on the installed asphalt
  // reference, normalised to the fallback mean at 9.77 to 625 mm.
  const target=[55.54,35.26,23.99,18.09,13.76,10.80,8.07];
  for(const [room,surface] of [[127,0],[230091,701],[0xffffffff,0x80000000]]) {
    const tile=surfaceTile({...recipe,room,surface},512);
    let error=0;
    for(const [index,goal] of target.entries()){
      const {size:n,colour}=tile.levels[index];
      let sum=0,squares=0;
      const jumps=[0,0,0,0],counts=[0,0,0,0];
      function edge(t,difference) {
        const group=t&1?0:t&2?1:t&4?2:3;
        jumps[group]+=difference*difference;
        counts[group]++;
      }
      for(let y=0;y<n;y++)for(let x=0;x<n;x++){
        const i=4*(y*n+x),g=colour[i+1];
        if(colour[i]!==g || colour[i+2]!==g || colour[i+3]!==255)assert.fail('Expected neutral aggregate');
        sum+=g;
        squares+=g*g;
        if(x)edge(x,g-colour[i-3]);
        if(y)edge(y,g-colour[i+1-4*n]);
      }
      const mean=sum/(n*n);
      assert(Math.abs(mean-158.5)<2);
      error+=(Math.sqrt(squares/(n*n)-mean*mean)-goal)**2;
      if(n>=64){
        const rms=jumps.map((v,i)=>Math.sqrt(v/counts[i]));
        assert(Math.max(...rms)/Math.min(...rms)<1.07,room+' '+surface+' '+n+' '+rms);
      }
    }
    assert(Math.sqrt(error/target.length)<2);
  }
});

test('a limestone bevel integrates both edges at corners, even where one side clips',()=>{
  const n=128;
  for(const pitch of [2,4,8,16])for(const edge of [2.1,4.3,6.5])
    for(let i=0;i<5;i++)for(let j=0;j<7;j++){
      const x=(i+.5)*pitch, y=(j+.5)*pitch;
      const exact=limestoneBevel(x,y,edge,pitch);
      assert(exact>=0 && exact<=1);
      let sum=0;
      for(let u=0;u<n;u++)for(let v=0;v<n;v++){
        const dx=(i+(u+.5)/n)*pitch, dy=(j+(v+.5)/n)*pitch;
        const height=(Math.min(2.7*dx,dy)-edge+2)/6;
        sum+=Math.max(0,Math.min(1,height));
      }
      assert(Math.abs(exact-sum/(n*n))<.0002);
      // The four-child mean must agree before any byte rounding.
      let children=0;
      for(const u of [-.25,.25])for(const v of [-.25,.25])
        children+=limestoneBevel(x+u*pitch,y+v*pitch,edge,pitch/2);
      assert(Math.abs(exact-children/4)<1e-12);
    }
});

test('filtering a limestone bevel changes only height at each shared level',()=>{
  const a=surfaceTile(stone,512), b=surfaceTile(filtered,512);
  assert.equal(finish(stone).key,finish(filtered).key);
  assert.deepEqual(a.metres,b.metres);
  assert.equal(finish(stone).reliefMetres,finish(filtered).reliefMetres);
  for(const [k,level] of a.levels.entries()){
    const other=b.levels[k];
    assert.deepEqual(level.colour,other.colour);
    for(let i=1;i<level.relief.length;i+=2)
      if(level.relief[i]!==other.relief[i])assert.fail('roughness changed');
    if(level.size>=64)assert.notDeepEqual(level.relief,other.relief);
  }
});

test('oak keeps contrast without repeating every 25 mm', () => {
  for (const n of [128,512]) for (const surface of [0,1]) {
    const {colour} = surfaceTile({...stone, material:'oak', surface},n).levels[0];
    function difference(distance) {
      let sum=0, count=0;
      for (let i=0; i<n*n; ++i) {
        const row = Math.floor(i/n) % (n/4);
        if (row<n/64 || row+distance>=n/4-n/64) continue;
        sum += Math.abs(colour[4*i]-colour[4*(i+n*distance)]);
        ++count;
      }
      return sum/count;
    }
    const half = difference(n/64);
    assert(half>10);
    assert(difference(n/32)/half>.75);
  }
});

test('room style survives changes of surface, recipe and evaluation order', () => {
  const keys = [stone, {...stone, surface:1}, {...stone, material:'oak'},
    {...stone, material:'enamel'}, {...stone, room:128}];
  const tiles = keys.map(k=>surfaceTile(k,128));
  const style = t => [t.warmth,t.wear];
  for (const t of tiles.slice(1,4)) assert.deepEqual(style(t),style(tiles[0]));
  assert.notDeepEqual(style(tiles[4]),style(tiles[0]));
  const ids = tiles.map(t=>digest(t.levels[0]));
  assert.equal(new Set(ids).size,keys.length);
  assert.deepEqual(keys.reverse().map(k=>digest(surfaceTile({...k},128).levels[0])),ids.reverse());
  assert.equal(digest(surfaceTile({...stone, surface:0},128).levels[0]),digest(tiles[0].levels[0]));
});

test('reject invalid identities and budgets before allocating', () => {
  for (const key of [NaN,-1,1.5,2**32,'0',null]) {
    for (const part of ['room','surface']) assert.throws(()=>surfaceTile({...stone,[part]:key},64),RangeError);
  }
  for (const change of [{material:'constructor'},{material:'__proto__'},{version:3},{version:'2'},
    {version:2,material:'oak'},{version:2,material:'enamel'}])
    assert.throws(()=>surfaceTile({...stone,...change},64),RangeError);
  for (const n of [0,32,'64',150,1024,Infinity]) assert.throws(()=>surfaceTile(stone,n),RangeError);
});

test('manual Three mip chain and low-cost colour-only upload', async () => {
  const t = surfaceTile(stone,128);
  const a = surfaceMaps(t,16), b = surfaceMaps(t,1,false);
  assert.equal(b.relief,null);
  assert.equal(a.relief.format,T.RGFormat);
  assert.equal(a.map.anisotropy,4);
  let disposed = 0;
  for (const m of [a.map,a.relief,b.map]) {
    assert.equal(m.mipmaps.length,8);
    assert.equal(m.colorSpace,T.NoColorSpace);
    assert.equal(m.generateMipmaps,false);
    assert.equal(m.wrapS,T.RepeatWrapping);
    assert.equal(m.wrapT,T.RepeatWrapping);
    for (const [i,l] of t.levels.entries()) {
      assert.equal(m.mipmaps[i].width,l.size);
      assert(m.mipmaps[i].data === (m===a.relief ? l.relief : l.colour));
    }
    m.addEventListener('dispose',()=>disposed++);
  }
  a.dispose();
  b.dispose();
  assert.equal(disposed,3);
  await assert.rejects(bakeSurface(stone,128,AbortSignal.abort()), {name:'AbortError'});
});
