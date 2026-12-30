// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {PerspectiveCamera, Vector3} from 'three';
import {forestPlan} from '../../../crates/osage-procedural/web/forest.mjs';
import {forestPages} from '../../../crates/osage-procedural/web/forest-pages.mjs';
import {packedLayout} from '../../../crates/osage-procedural/web/forest-packing.mjs';
import {catalogue} from './catalogue.mjs';
import {specimens} from './trees.mjs';

const [path,dir,planting,out] = process.argv.slice(2);
const {data,pixels} = await catalogue(path,dir,planting);
const count = data.slots.length;
assert.equal(count,2000);
const empty = new Map(), seasons = [], cameras = [];
const projected = new Float32Array(count);
const view = new PerspectiveCamera(48,805/628,.25,4000);
const axis = new Vector3(0,1,0);

// Each camera cut starts from the actual previous cache. Settle the
// projection budget in batches, outside a GL context and without meshes.
function cuts(entries,cache) {
  const packed = packedLayout(entries);
  for (const [name,eye,target] of [
    ['valley',[98,196,325],[1,11,0]], ['stream',[16,26,160],[1,12,26]],
    ['ridge',[-150,62,7],[-78,35,-86]], ['map',[0,595,.5],[0,0,0]],
  ]) {
    const centre = new Vector3(...target);
    for (let k=0; k<=20; k++) {
      view.position.set(...eye).sub(centre).applyAxisAngle(axis,.01*k).add(centre);
      view.lookAt(centre);
      view.updateMatrixWorld();
      const {visible} = forestPlan(entries,view,{height:628,full:0,reduced:0,projected});
      let passes=0, writes=0, r;
      do {
        r = cache.select(visible,empty,{projected});
        assert(r.writes<=32 && passes<8);
        passes++;
        writes+=r.writes;
      } while (r.pending);
      assert.equal(cache.select(visible,empty,{projected}).writes,0);
      const large = visible.filter(i=>projected[i]>=64);
      const hits = slots=>large.filter(i=>slots[i]>=0).length;
      cameras.push({name,step:k,visible:visible.length,large:large.length,
        hitsV8:hits(packed.slots),hitsV9:hits(cache.slots),refined:r.refined,writes,passes});
    }
  }
}

function tile(image,slot,width) {
  const cols=image.width/width;
  return (Math.floor(slot/cols)*image.width+slot%cols)*width*4;
}

// Compare every RGBA row of the settled base and every reused layer
// against the uniform pages, including transparent pixels and guards.
function compare(page,slot,ref,original,width) {
  const a=tile(page,slot,width), b=tile(ref,original,width);
  let covered=false;
  for (let y=0; y<width; y++) {
    const p=a+4*y*page.width, q=b+4*y*ref.width;
    const row=page.data.subarray(p,p+4*width);
    assert.deepEqual(row,ref.data.subarray(q,q+4*width));
    if (!covered) for (let x=3; x<row.length; x+=4) if (row[x]) { covered=true; break; }
  }
  assert(covered);
}

for (const season of ['spring','summer','autumn','winter']) {
  const entries = specimens(data,season);
  const pages = forestPages(pixels,entries,'streamed');
  const low = forestPages(pixels,entries,32), high = forestPages(pixels,entries,64);
  const {texture,cache} = pages.detail;
  if (season==='spring') cuts(entries,cache);
  projected.fill(128);
  for (let i=0; i<count; i++) {
    const selection = cache.select([i],empty,{projected,focus:i});
    assert.equal(selection.refined,1);
    const layer=cache.slots[i];
    for (let v=0; v<3; v++) {
      const slot=3*i+v;
      compare(pages.texture.image,slot,low.texture.image,slot,32);
      compare(texture.image,3*layer+v,high.texture.image,slot,64);
    }
  }
  const row = {season,profiles:count,baseViews:3*count,refinedViews:3*count,textureBytes:pages.bytes};
  seasons.push(row);
  console.log(row);
  for (const t of [pages.texture,texture,low.texture,high.texture]) t.dispose();
}
await writeFile(out,JSON.stringify({seed:data.seed,seasons,cameras},null,2)+'\n');
