// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {shopTrial} from './shop-trial.mjs';

function measure({root,scene,camera,renderer,conditions,select,blocks,controls,
                  pos,i,point,wall,outward,along,pane,lamp,project,render}){
  controls.mirror.value=0; // Isolate diffuse lighting and the direct pane.
  // Independently project the four corners below each awning. Clip in
  // eye space so panes behind the viewer cannot mask a leak.
  function apertures(){
    const ctx=new OffscreenCanvas(960,540).getContext('2d');
    let count=0;
    for(let k=12;k+3<pos.count;k+=4){
      if(Math.abs(pos.getY(k)-1.56)>.001 || Math.abs(pos.getY(k+2)-2.01)>.001)continue;
      count++;
      const corners=[0,1,2,3].map(j=>point(k-i-12+j).applyMatrix4(camera.matrixWorldInverse));
      ctx.beginPath();
      for(const [j,a] of corners.entries()){
        const b=corners[(j+1)%4],near=-camera.near;
        const line=v=>{
          const p=v.clone().applyMatrix4(camera.projectionMatrix);
          ctx.lineTo((p.x+1)*480,(p.y+1)*270);
        };
        if(a.z<=near)line(a);
        if((a.z<=near)!==(b.z<=near))line(a.clone().lerp(b,(near-a.z)/(b.z-a.z)));
      }
      ctx.closePath();
      ctx.fill();
    }
    if(count!==controls.count)throw Error('awning count '+count);
    return ctx.getImageData(0,0,960,540).data;
  }
  const images={},rows=[];
  let light,disposed=0;
  function projection(surface){
    const uniforms={};
    surface.material.onBeforeCompile({vertexShader:'',fragmentShader:'',uniforms},renderer);
    return uniforms.shopIrradiance?.value;
  }
  const avenue=root.getObjectsByProperty('isMesh',true).find(n=>n.userData.name==='visual/Passy-avenue');
  function capture(preset,offset){
    select.value=preset;
    select.dispatchEvent(new Event('change'));
    camera.position.copy(wall).addScaledVector(outward,2.95).addScaledVector(along,offset).setY(1.05);
    camera.lookAt(pane.clone().setY(.71));
    camera.updateMatrixWorld();
    conditions.draw(camera);
    const rain=scene.getObjectByName('visit-rain');
    if(rain)rain.visible=false;
    // Warm the preset's river reflection and shadow caches before counting draws.
    renderer.render(scene,camera);
    const original=render('original'),room=render('room');
    if(room.calls!==original.calls)throw Error([preset,offset,room.calls,original.calls].join(' '));
    const key=preset+'-'+offset;
    controls.front.value=0;
    const flat=render('room');
    controls.front.value=1;
    if(flat.calls!==room.calls)throw Error('extra frontage draw');
    images[key+'-flat']=flat.image;
    images[key]=room.image;
    images[key+'-original']=original.image;
    const [x,y]=project(lamp);
    function locate({pixels}){
      let sumX=0,sumY=0,n=0;
      for(let j=0;j<540;j++)for(let k=0;k<960;k++){
        if(Math.abs(k-x)>110 || Math.abs(j-y)>38)continue;
        const index=(j*960+k)*4;
        if(pixels[index]>245 && pixels[index+1]>183 && pixels[index+2]>100){
          sumX+=k+.5;sumY+=j+.5;n++;
        }
      }
      return {n,error:n?Math.hypot(sumX/n-x,sumY/n-y):null};
    }
    const row={key,calls:room.calls,changed:0,leak:0};
    const dark=preset.startsWith('night');
    if(dark){
      const texture=projection(blocks);
      if(!texture || texture!==projection(avenue))throw Error('missing shared shop lighting');
      if(!light){
        light=texture;
        light.addEventListener('dispose',()=>disposed++);
      }
      if(texture!==light)throw Error('duplicate light map');
      controls.spill.value=0;
      const before=render('room');
      controls.spill.value=1;
      if(before.calls!==room.calls)throw Error('extra light draw');
      images[key+'-poles']=before.image;
      if(!offset){
        // The near eye crops out the 1.4 m join. Retreat along the
        // normal for the four registered patches, then restore the eye.
        const saved=camera.position.clone();
        camera.position.addScaledVector(outward,1.65);
        camera.lookAt(wall.clone().setY(.16));
        camera.updateMatrixWorld();
        renderer.render(scene,camera); // Warm reflections for the new eye.
        const wide=render('room');
        controls.spill.value=0;
        const poles=render('room');
        controls.spill.value=1;
        if(wide.calls!==poles.calls)throw Error('extra wide draw');
        images[preset+'-wide']=wide.image;
        images[preset+'-wide-poles']=poles.image;
        function gain(distance){
          const [sx,sy]=project(wall.clone().addScaledVector(outward,distance).addScaledVector(along,.37));
          if(sx<4||sx>=956||sy<1||sy>=539)throw Error('patch outside frame');
          let red=0;
          for(let j=-1;j<=1;j++)for(let k=-4;k<=4;k++){
            const index=4*((Math.floor(sy)+j)*960+Math.floor(sx)+k);
            red+=wide.pixels[index]-poles.pixels[index];
          }
          return red/27;
        }
        row.gain=[-.09,.44,1.35,1.45].map(gain);
        camera.position.copy(saved);
        camera.lookAt(pane.clone().setY(.71));
        camera.updateMatrixWorld();
        renderer.render(scene,camera);
        for(let n=4*960*125;n<room.pixels.length;n++){
          if(room.pixels[n]!==before.pixels[n])throw Error('light outside walk');
        }
      }
    }else{
      if(projection(blocks)||projection(avenue))throw Error('daytime shop lighting');
      images[key+'-poles']=room.image;
    }
    if(!offset){
      function changedIn(left,bottom,width,height){
        let changed=0;
        for(let j=bottom;j<bottom+height;j++)for(let k=left;k<left+width;k++){
          const index=4*(960*j+k);
          if([0,1,2].some(c=>flat.pixels[index+c]!==room.pixels[index+c]))changed++;
        }
        return changed;
      }
      row.door=changedIn(100,160,100,200);
      row.stone=changedIn(250,160,50,200);
      row.paving=changedIn(0,0,960,90);
      row.books=changedIn(350,150,260,200);
    }
    if(preset==='day'&&Math.abs(offset)<=.45){
      // Probe the same two cream stripes and their adjacent green
      // intervals on both sides of the physical fold.
      const ridge=point(0).lerp(point(1),.5);
      const points=[ridge.clone().lerp(point(2).lerp(point(3),.5),.35),
                    ridge.clone().lerp(point(4).lerp(point(5),.5),.5)];
      function red(origin,u){
        const [x,y]=project(origin.clone().addScaledVector(along,u));
        return room.pixels[4*(960*Math.floor(y)+Math.floor(x))];
      }
      row.stripes=points.flatMap(p=>[-1,1].map(s=>red(p,s*1.06)-red(p,s*.9275)));
    }
    const mask=apertures();
    for(let n=0;n<room.pixels.length;n+=4){
      if([0,1,2].every(c=>room.pixels[n+c]===original.pixels[n+c]))continue;
      row.changed++;
      if(!mask[n+3])row.leak++;
    }
    const paint=render('paint');
    images[key+'-paint']=paint.image;
    if(Math.abs(offset)<=.9){
      row.room=locate(room);
      row.paint=locate(paint);
    }
    rows.push(row);
  }
  for(const preset of ['day','night']){
    for(const offset of [-2.4,-.9,-.45,0,.45,.9,2.4])capture(preset,offset);
  }
  for(const preset of ['rain','night-rain','sunset'])capture(preset,0);
  const first=images['day-0'];
  capture('day',0);
  if(images['day-0']!==first)throw Error('nonrepeatable shop');
  return ()=>{
    if(disposed!==1)throw Error('light disposal '+disposed);
    return {images,rows,lightBytes:light.image.data.byteLength,count:controls.count,doors:controls.doors,bytes:controls.bytes};
  };
}

const [manifest,out]=process.argv.slice(2);
{
  const {images,rows,lightBytes,count,doors,bytes}=await shopTrial(manifest,measure);
  console.log({count,doors,bytes,lightBytes});
  assert(count===59 && doors===12 && bytes===217992);
  for(const row of rows)console.log(JSON.stringify(row));
  if(out)for(const [name,image] of Object.entries(images))
    await writeFile(join(out,name+'.png'),Buffer.from(image,'base64'));
  for(const row of rows){
    assert(row.changed>10000 && !row.leak);
    if(row.gain)assert(row.gain.every(v=>v>2));
    if(row.stripes)assert(row.stripes.every(diff=>diff>40));
    if(row.door!==undefined)assert(row.door>1000 && row.stone>500 && !row.paving && !row.books);
    if(row.room)assert(row.room.n>75 && row.room.error<2 && row.paint.n>75 && row.paint.error>row.room.error+2);
  }
}

if(out)await writeFile(join(out,'passy-vitrines.html'),`<!doctype html>
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: MIT OR Apache-2.0 -->
<html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Osage · Vitrines de Passy</title>
<style>
body{background:#12181b;color:#f2eee7;font:16px/1.5 system-ui;margin:3vh auto;width:min(94%,1060px)}
header,footer{display:flex;align-items:center;gap:1em;flex-wrap:wrap}
h1{font:normal clamp(26px,4vw,42px) Georgia;margin:0 auto 0 0}
small,output{color:#ffcb86;font-variant-numeric:tabular-nums}
select{font:inherit;background:#253034;color:inherit;padding:.5em;border:1px solid #576260;border-radius:6px}
img{display:block;width:100%;margin:1.2em auto;aspect-ratio:16/9;border-radius:6px}
#walk{flex:1;accent-color:#ffcb86;cursor:ew-resize}
output{min-width:5em;text-align:right}p{color:#b7c4c6}
</style>
<small>OSAGE　 /　 PARIS XVIᵉ</small>
<header><h1>Vitrines de Passy</h1>
<select aria-label="Éclairage"><option value="night">Nuit</option><option value="night-rain">Nuit pluvieuse</option><option value="day">Jour</option></select>
<select aria-label="Vitrine"><option value="">Rendu actuel</option><option value="-poles">Lampadaires seuls</option><option value="-flat">Ancienne façade</option><option value="-paint">Décor à plat</option><option value="-original">Vitre d’origine</option></select></header>
<img alt="Librairie vue depuis le trottoir">
<footer><label><input id="wide" type="checkbox" checked> Plan large</label><label for="walk">Position sur le trottoir</label><input id="walk" type="range" min="0" max="6" value="3"><output></output></footer>
<p>De nuit, comparez le trottoir avec et sans lumière des vitrines. Décochez « Plan large » et déplacez ensuite le curseur pour observer la lampe par rapport aux livres du premier plan.</p>
<script>
const [light,mode]=document.querySelectorAll('select'),walk=document.querySelector('#walk'),wide=document.querySelector('#wide');
function show(){
  wide.disabled=light.value==='day'||mode.selectedIndex>1;
  mode.options[1].disabled=light.value==='day';
  if(mode.selectedIndex===1&&light.value==='day')mode.selectedIndex=0;
  if(wide.disabled)wide.checked=false;
  walk.disabled=wide.checked||light.value==='night-rain';
  if(walk.disabled)walk.value=3;
  const x=[-2.4,-.9,-.45,0,.45,.9,2.4][walk.value];
  document.images[0].src=light.value+'-'+(wide.checked?'wide':x)+mode.value+'.png';
  document.querySelector('output').value=x.toLocaleString('fr-FR',{signDisplay:'exceptZero'})+' m';
}
wide.onchange=light.onchange=mode.onchange=walk.oninput=show;
show();
</script></html>`);
