// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {barkTile} from './bark.mjs';
import {bark} from '../../../assets/procedural/trees/web/bark.mjs';

test('periodic fields and signed tangent slopes also wrap at the first pixel', () => {
  const {normal} = barkTile(1,256,({noise,cells}) => {
    for (const field of [noise(32,16),cells(19,5)]) {
      for (const x of [-.125,0,.625,.9921875]) {
        assert.equal(field(x,x),field(x+1,x));
        assert.equal(field(x,x),field(x,x-1));
      }
    }
    return (u,v,i,p) => {
      p[3] = 50*Math.sin(2*Math.PI*u) - 25*Math.sin(2*Math.PI*v);
    };
  });
  const dx = -.1*Math.PI, dy = .05*Math.PI;
  const length = Math.hypot(dx,dy,1);
  for (const [k,v] of [dx,dy,1].entries())
    assert.ok(Math.abs(normal[k]/127.5-1-v/length) < .005);
});

test('deterministic backgrounds reject invalid keys before allocation', () => {
  for (const name of ['__proto__','pine',null]) assert.throws(() => bark(name,1),RangeError);
  for (const size of [0,255,2048,Infinity]) assert.throws(() => bark('oak',1,size),RangeError);
  assert.throws(() => bark('oak',NaN),RangeError);
  const tile = bark('birch',0,256);
  assert.deepEqual(tile,bark('birch',0,256));
  assert.notDeepEqual(tile.color,bark('birch',1,256).color);
});

function inspect({size:n,color,normal,roughness}, coarse) {
  for (const data of [color,normal,roughness]) {
    assert.ok(data instanceof Uint8Array);
    assert.equal(data.length,4*n*n);
  }
  let dx=0,dy=0,sx=0,sy=0,dark=0,green=0,slope=0,error=0,lo=255,hi=0;
  for (let y=0; y<n; y++) for (let x=0; x<n; x++) {
    const p = 4*(y*n+x), g = color[p+1];
    if (color[p+3]!==255 || normal[p+3]!==255 || roughness[p+3]!==255 ||
        roughness[p]!==roughness[p+1] || roughness[p]!==roughness[p+2])
      assert.fail('Invalid RGBA planes');
    lo = Math.min(lo,roughness[p]);
    hi = Math.max(hi,roughness[p]);
    const d = (normal[p]-127.5)**2 + (normal[p+1]-127.5)**2;
    if (normal[p+2]<128 || Math.abs(Math.sqrt(d+(normal[p+2]-127.5)**2)-127.5)>.87)
      assert.fail('Expected a unit normal in the upper hemisphere');
    slope += d;
    dark += g<110;
    green += g;
    const a = Math.abs(g-color[4*(y*n+(x+1)%n)+1]);
    const b = Math.abs(g-color[4*(((y+1)%n)*n+x)+1]);
    dx += a;
    dy += b;
    if (x===n-1) sx += a;
    if (y===n-1) sy += b;
    if (coarse && !(x%2 || y%2)) for (let k=0; k<3; k++) {
      const avg = (color[p+k]+color[p+k+4]+color[p+k+4*n]+color[p+k+4*n+4])/4;
      error += Math.abs(avg-coarse.color[4*((y/2)*(n/2)+x/2)+k]);
    }
  }
  assert.ok(hi-lo>20 && slope>0);
  assert.ok(sx*n<2*dx && sy*n<2*dy, 'outlying edge step');
  const mae = 4*error/(3*n*n);
  assert.ok(mae<8, 'fine detail changed the coarse appearance');
  return {dx,dy,dark:dark/n**2,green:green/n**2,slope:Math.sqrt(slope)/n,mae};
}

for (const name of ['birch','oak','fir','beech','willow']) {
  test(`${name} retains its markings and metric orientation`, () => {
    let coarse;
    for (const size of [256,512,1024]) {
      const start = performance.now();
      const tile = bark(name,1253,size===512 ? undefined : size);
      const elapsed = performance.now()-start;
      assert.equal(tile.size,size);
      const {dx,dy,dark,green,slope,mae} = inspect(tile,coarse);
      if (name==='birch') {
        assert.ok(green>200 && dark>.03 && dark<.12);
        assert.ok(dy>2*dx);
      } else if (name==='beech') {
        assert.ok(slope<16 && dark<.02);
      } else {
        assert.ok(dx>1.2*dy && slope>20);
      }
      console.log(name,size,'ms',elapsed.toFixed(1),'V/U',(dy/dx).toFixed(2),
        'dark fraction',dark.toFixed(4),'coarse MAE',mae.toFixed(2));
      coarse = tile;
    }
  });
}
