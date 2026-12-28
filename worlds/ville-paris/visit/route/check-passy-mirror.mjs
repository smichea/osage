// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {shopTrial} from './shop-trial.mjs';

function measure({blocks,scene,camera,renderer,conditions,select,controls,wall,outward,along,lamp,project,render}){
  const images={},rows=[];
  const mirror=lamp.clone().setY(2*wall.y-lamp.y);
  function capture(offset,distance,down=false,preset='night-rain',height=1.55){
    select.value=preset;
    select.dispatchEvent(new Event('change'));
    camera.position.copy(wall).addScaledVector(outward,distance).addScaledVector(along,offset).setY(wall.y+height);
    camera.lookAt(wall.clone().setY(down?-3.:.06));
    camera.updateMatrixWorld();
    conditions.draw(camera);
    const rain=scene.getObjectByName('visit-rain');
    if(rain)rain.visible=false;
    renderer.render(scene,camera);
    controls.mirror.value=0;
    const before=render('room');
    controls.mirror.value=1;
    controls.distortion.value=0;
    const smooth=render('room');
    controls.distortion.value=1;
    const wet=render('room');
    if(wet.calls!==before.calls||smooth.calls!==before.calls)throw Error('extra draw');
    if(preset!=='night-rain'){
      if(wet.image!==before.image)throw Error('reflection on '+preset);
      return;
    }
    const key=(height<1?'low':down?'down':distance===3.6?'near':'walk')+'-'+offset;
    if(images[key]&&images[key]!==wet.image)throw Error('return image changed');
    images[key]=wet.image;
    images[key+'-smooth']=smooth.image;
    images[key+'-before']=before.image;
    const [x,y]=project(mirror);
    const [cx,cy]=project(wall.clone().addScaledVector(outward,.44));
    const row={key,x,y,source:project(lamp)[1],peak:0,n:0,rough:0,covered:0,changed:0};
    let sx=0,sy=0;
    for(let j=Math.floor(y)-14;j<=y+14;j++)for(let k=Math.floor(x)-14;k<=x+14;k++){
      const index=4*(j*960+k);
      row.peak=Math.max(row.peak,smooth.pixels[index]-before.pixels[index]);
    }
    if(x<22||x>=938||y<22||y>=518||cx<6||cx>=954||cy<3||cy>=537)throw Error('cropped sample');
    for(let j=0;j<540;j++)for(let k=0;k<960;k++){
      const index=4*(j*960+k);
      const delta=smooth.pixels[index]-before.pixels[index];
      const gain=wet.pixels[index]-before.pixels[index];
      if(gain>0)row.changed++;
      if(Math.abs(k-cx)<6&&Math.abs(j-cy)<3&&gain!==0)row.covered++;
      if(Math.abs(k-x)>22||Math.abs(j-y)>22)continue;
      if(gain>6)row.rough++;
      if(delta>Math.max(10,row.peak*.55)){sx+=k+.5;sy+=j+.5;row.n++;}
    }
    row.error=row.n?Math.hypot(sx/row.n-x,sy/row.n-y):null;
    rows.push(row);
  }
  for(const x of [-.9,-.45,0,.45,.9])capture(x,4.6);
  capture(0,3.6);
  capture(0,4.6,false,'night-rain',.65);
  capture(0,4.6,true);
  capture(0,4.6,false,'night');
  capture(0,4.6,false,'rain');
  capture(0,4.6);
  // Place the ideal lamp reflection underneath the first awning.
  // Removing cover in the test must reveal it at the very same pixels.
  camera.position.copy(wall).addScaledVector(outward,2).setY(1.05);
  camera.lookAt(mirror);
  camera.updateMatrixWorld();
  conditions.draw(camera);
  scene.getObjectByName('visit-rain').visible=false;
  renderer.render(scene,camera);
  controls.distortion.value=0;
  function peak(){
    controls.mirror.value=0;
    const before=render('room');
    controls.mirror.value=1;
    const lit=render('room');
    let red=0;
    for(let j=265;j<275;j++)for(let k=475;k<485;k++){
      const index=4*(j*960+k);
      red=Math.max(red,lit.pixels[index]-before.pixels[index]);
    }
    return red;
  }
  const covered=peak(),uniforms={};
  blocks.material.onBeforeCompile({uniforms,vertexShader:'',fragmentShader:''},renderer);
  const map=uniforms.coverHeights.value;
  map.image.data.fill(0);
  map.needsUpdate=true;
  const exposed=peak();
  return ()=>({rows,images,covered,exposed});
}

const [manifest,out]=process.argv.slice(2);
const {rows,images,covered,exposed}=await shopTrial(manifest,measure);
console.log({covered,exposed});
assert(covered===0 && exposed>5);
for(const row of rows)console.log(JSON.stringify(row));
if(out)for(const [name,image] of Object.entries(images))
  await writeFile(join(out,name+'.png'),Buffer.from(image,'base64'));
for(const row of rows){
  assert(row.n>10 && row.error<2 && row.rough>5 && row.changed>1000);
  assert(!row.covered);
  assert(row.key.startsWith('down')?row.source>540:row.source<540);
}

if(out)await writeFile(join(out,'passy-reflets.html'),`<!doctype html>
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: MIT OR Apache-2.0 -->
<html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Osage · Reflets à Passy</title>
<style>
body{background:#12181b;color:#f2eee7;font:16px/1.5 system-ui;margin:3vh auto;width:min(94%,1060px)}
header,footer{display:flex;align-items:center;gap:1em;flex-wrap:wrap}
h1{font:normal clamp(26px,4vw,42px) Georgia;margin:0 auto 0 0}
small,output{color:#ffcb86;font-variant-numeric:tabular-nums}
select{font:inherit;background:#253034;color:inherit;padding:.5em;border:1px solid #576260;border-radius:6px}
figure{margin:1em 0;aspect-ratio:16/9;position:relative;overflow:hidden;border-radius:.5em}
img{position:absolute;width:100%;height:100%;inset:0}
img+img{clip-path:inset(0 calc(100% - var(--edge)) 0 0)}
figure::after{content:"";position:absolute;left:var(--edge);top:0;bottom:0;border-left:1px solid #ffd08f}
input{flex:1;accent-color:#ffcb86;cursor:ew-resize}
p{color:#b7c4c6}strong{color:#ffcb86}
</style>
<small>OSAGE　 /　 PARIS XVIᵉ　 /　 NUIT PLUVIEUSE</small>
<header><h1>Reflets à Passy</h1>
<select aria-label="Point de vue">
<option value="low-0">Vue basse</option>
<option value="walk--0.9">Marche −90 cm</option><option value="walk--0.45">Marche −45 cm</option>
<option value="walk-0">Marche au centre</option><option value="walk-0.45">Marche +45 cm</option>
<option value="walk-0.9">Marche +90 cm</option><option value="near-0">Vue rapprochée</option>
<option value="down-0">Lampe hors champ</option></select>
<select aria-label="Surface"><option value="">Sol mouillé</option><option value="-smooth">Miroir lisse</option></select></header>
<figure><img alt="Trottoir avec reflets"><img alt="Trottoir avant les reflets des vitrines"></figure>
<footer><label for="edge">Avant</label><input id="edge" type="range" min="0" max="100" value="28"><strong>Avec reflets</strong></footer>
<p>Déplacez la séparation pour isoler les reflets des vitrines. En vue « Lampe hors champ », cherchez la tache dorée au sol. La lumière diffuse reste active des deux côtés. Les gouttes sont masquées pour la comparaison.</p>
<script>
const [eye,mode]=document.querySelectorAll('select'),edge=document.querySelector('input');
function show(){
  document.images[0].src=eye.value+mode.value+'.png';
  document.images[1].src=eye.value+'-before.png';
}
function split(){document.querySelector('figure').style.setProperty('--edge',edge.value+'%')}
eye.onchange=mode.onchange=show;
edge.oninput=split;
show();split();
</script></html>`);
