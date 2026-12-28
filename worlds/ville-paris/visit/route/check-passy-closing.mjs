// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {shopTrial} from './shop-trial.mjs';

function measure({blocks,scene,camera,renderer,conditions,select,controls,wall,outward,render}){
  const rows=[];
  if(select.value!=='late-rain' || controls.open.value!==0)throw Error('Closed state lost on visual load');
  camera.position.copy(wall).addScaledVector(outward,4.6).setY(1.05);
  camera.lookAt(wall.clone().setY(.16));
  camera.updateMatrixWorld();
  function preset(name){
    select.value=name;
    select.dispatchEvent(new Event('change'));
    if(select.value!==name || controls.open.value!==Number(!name.startsWith('late')))throw Error(name);
    conditions.draw(camera);
    const rain=scene.getObjectByName('visit-rain');
    if(!!rain?.visible!==name.endsWith('rain'))throw Error('Incorrect rain in '+name);
    if(rain)rain.visible=false;
    renderer.render(scene,camera);
    return render('room');
  }
  function delta(a,b){
    if(a.calls!==b.calls)throw Error('Draw count changed');
    let n=0;
    for(let i=0;i<a.pixels.length;i+=4)
      if([0,1,2].some(c=>a.pixels[i+c]!==b.pixels[i+c]))n++;
    return n;
  }
  function isolate(frame,control){
    control.value=0;
    const count=delta(frame,render('room'));
    control.value=1;
    return count;
  }
  // The original night palette illuminates the first pane. Disable
  // emission on the frontage alone and inspect the centre of its glass.
  function palette(frame){
    const material=blocks.material,intensity=material.emissiveIntensity;
    material.emissiveIntensity=0;
    const dark=render('room');
    material.emissiveIntensity=intensity;
    let count=0;
    for(let y=260;y<340;y++)for(let x=400;x<550;x++){
      const i=4*(960*y+x);
      if([0,1,2].some(c=>dark.pixels[i+c]!==frame.pixels[i+c]))count++;
    }
    return count;
  }
  for(const suffix of ['','-rain']){
    const open=preset('night'+suffix);
    const lit=palette(open);
    const spill=isolate(open,controls.spill),mirror=isolate(open,controls.mirror);
    const name='late'+suffix,closed=preset(name);
    const shutter=delta(closed,render('original'));
    controls.visible.value=1;
    rows.push({name,spill,mirror,shutter,lit,closedLit:palette(closed),calls:closed.calls,changed:delta(open,closed),
      residualSpill:isolate(closed,controls.spill),residualMirror:isolate(closed,controls.mirror),
      restored:delta(open,preset('night'+suffix)),image:closed.image});
  }
  preset('late-rain');
  preset('day');
  return ()=>rows;
}

const [manifest,out]=process.argv.slice(2);
for(const {image,...row} of await shopTrial(manifest,measure,'late-rain')){
  console.log(row);
  if(out)await writeFile(join(out,row.name+'.png'),Buffer.from(image,'base64'));
  assert(row.spill>100 && row.shutter>10000 && row.changed>10000);
  if(row.name==='late-rain')assert(row.mirror>100);
  assert(row.lit>100);
  assert.equal(row.closedLit,0);
  assert.equal(row.residualSpill,0);
  assert.equal(row.residualMirror,0);
  assert.equal(row.restored,0);
}
