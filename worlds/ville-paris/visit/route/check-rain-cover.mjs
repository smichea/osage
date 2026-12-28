// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {withReplayBrowser} from './recovery-browser.mjs';

async function measure(pin){
  const imports=document.createElement('script');
  imports.type='importmap';
  imports.textContent=JSON.stringify({imports:{three:'/three/build/three.module.js','three/addons/':'/three/examples/jsm/'}});
  document.head.append(imports);
  const T=await import('three');
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
  const {openContent}=await import('/route/content.js');
  const {visitConditions}=await import('/route/conditions.js');
  const stop=new AbortController(),select=new EventTarget();
  const content=await openContent(location.origin+'/',pin,stop.signal);
  const [court,contact,bytes]=await Promise.all([content.json('courtyard'),content.json('contact'),content.file('visual')]);
  const {scene:root}=await new GLTFLoader().parseAsync(bytes,'');
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-9,9,3,-3,.1,30);
  const renderer=new T.WebGLRenderer({preserveDrawingBuffer:true});
  renderer.setSize(864,288);
  const gl=renderer.getContext();
  if(!gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL).includes('SwiftShader'))
    throw Error('software renderer required');
  const floor=root.getObjectsByProperty('isMesh',true).find(n=>n.userData.name==='collider/'+court.support_id);
  const dry=floor.material;
  const visit=visitConditions(scene,contact,'rain',select,stop.signal,renderer);
  scene.add(root);
  visit.visual(root);
  const images={},rows=[];
  const ends=court.route_xz.slice(-2).map(([x,z])=>new T.Vector3(x,0,z));
  const centre=ends[0].clone().lerp(ends[1],.5);
  // Compare from inside with the same drops, architecture and light.
  const eye=new T.PerspectiveCamera(67,16/9,.08,900);
  eye.position.copy(ends[0]).lerp(ends[1],.29).setY(1.7);
  eye.lookAt(ends[1].clone().setY(.22));
  renderer.setSize(768,432);
  visit.draw(eye);
  const shaded=floor.material,plain=shaded.clone();
  for(const [label,material] of [['before',plain],['after',shaded]]){
    floor.material=material;
    renderer.render(scene,eye);
    images[label]=renderer.domElement.toDataURL().split(',')[1];
  }
  plain.dispose();
  renderer.setSize(864,288);
  // Hide the roof after admission. The rain field still includes it.
  root.traverse(n=>{if(n.isMesh && n!==floor)n.visible=false;});
  camera.up.subVectors(ends[0],ends[1]).normalize().cross(new T.Vector3(0,1,0));
  camera.position.copy(centre).setY(10);
  camera.lookAt(centre);
  for(const name of ['rain','night-rain','rain']){
    select.value=name;
    select.dispatchEvent(new Event('change'));
    scene.getObjectByName('visit-rain').visible=false;
    const wet=floor.material,uniform=wet.clone();
    function sample(material,label){
      floor.material=material;
      renderer.render(scene,camera);
      const pixels=new Uint8Array(864*288*4);
      gl.readPixels(0,0,864,288,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      if(!rows.length)images[label]=renderer.domElement.toDataURL().split(',')[1];
      return pixels;
    }
    const original=sample(dry,'dry'),blanket=sample(uniform,'blanket'),actual=sample(wet,'shelter');
    const patches=[centre,ends[1]].map(point=>{
      const x=Math.round(432*(1+point.clone().project(camera).x));
      let dryError=0,wetError=0,signal=0;
      for(let j=128;j<160;j++)for(let i=x-16;i<x+16;i++){
        const k=(j*864+i)*4+1;
        dryError+=Math.abs(actual[k]-original[k]);
        wetError+=Math.abs(actual[k]-blanket[k]);
        signal+=Math.abs(blanket[k]-original[k]);
      }
      return {x,dryError,wetError,signal};
    });
    rows.push({name,patches});
    uniform.dispose();
  }
  stop.abort();
  renderer.dispose();
  return {images,rows};
}

const [manifest,out]=process.argv.slice(2);
await withReplayBrowser(manifest,async(tab,pin)=>{
  const {images,rows}=await tab.evaluate('('+measure.toString()+')('+JSON.stringify(pin)+')');
  if(out)for(const [label,png] of Object.entries(images))
    await writeFile(join(out,'rain-'+label+'.png'),Buffer.from(png,'base64'));
  if(out)await writeFile(join(out,'grenelle-pluie.html'),`<!doctype html>
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: MIT OR Apache-2.0 -->
<html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Grenelle · Le passage sous la pluie</title>
<style>
*{box-sizing:border-box}body{background:#142129;color:#eef6f7;font:17px system-ui;margin:4vh auto;width:min(94vw,960px)}
h1{font-size:clamp(22px,4vw,36px)}figure{margin:0;position:relative}img{width:100%;display:block}
#new{position:absolute;inset:0;clip-path:inset(0 0 0 var(--split))}
figure:after{content:"";position:absolute;top:0;bottom:0;left:var(--split);width:2px;background:#a5f4dc}
header{display:flex;justify-content:space-between;margin:1em 0}
input{width:100%;accent-color:#a5f4dc;cursor:ew-resize;margin:1em 0}p{color:#c3d6dc}
</style>
<h1>Grenelle · Le passage sous la pluie</h1>
<header><span>Avant</span><span>Avec abri</span></header>
<figure id="view" style="--split:50%">
<img alt="Sol mouillé jusque sous le toit" src="data:image/png;base64,${images.before}">
<img id="new" alt="Passage sec et cour mouillée" src="data:image/png;base64,${images.after}">
</figure>
<input type="range" min="0" max="100" value="50" aria-label="Répartition avant et après"
oninput="document.getElementById('view').style.setProperty('--split',this.value+'%')">
<p>Déplace le curseur pour comparer les pavés. Sous le toit, ils restent secs. La pluie assombrit les pavés de la cour.</p>
</html>`);
  assert.notEqual(images.before,images.after);
  console.log(JSON.stringify(rows));
  for(const {patches:[inside,outside]} of rows){
    assert(inside.signal>4096 && outside.signal>4096);
    assert(inside.dryError<=1024 && outside.wetError<=1024);
  }
  assert.deepEqual(rows[0],rows[2]);
});
