// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {withReplayBrowser} from './recovery-browser.mjs';

async function measure(pin,finishTrial){
  const imports=document.createElement('script');
  imports.type='importmap';
  imports.textContent=JSON.stringify({imports:{three:'/three/build/three.module.js','three/addons/':'/three/examples/jsm/'}});
  document.head.append(imports);
  const T=await import('three');
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
  const {openContent}=await import('/route/content.js');
  const {visitConditions,finishRoad}=await import('/route/conditions.js');
  const content=await openContent(location.origin+'/',pin,new AbortController().signal);
  const [contact,bytes]=await Promise.all([content.json('contact'),content.file('visual')]);
  const {scene:root}=await new GLTFLoader().parseAsync(bytes,'');
  const renderer=new T.WebGLRenderer({preserveDrawingBuffer:true});
  renderer.setSize(960,540);
  const gl=renderer.getContext();
  if(!gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL).includes('SwiftShader'))
    throw Error('software renderer required');
  renderer.debug.onShaderError=(ctx,program,vertex,fragment)=>{
    throw Error(ctx.getShaderInfoLog(fragment)||ctx.getShaderInfoLog(vertex)||ctx.getProgramInfoLog(program));
  };
  const camera=new T.PerspectiveCamera(67,16/9,.08,900);
  camera.position.set(-109.825,1.05,-87.966);
  camera.lookAt(-86.65,-1.7,-114.213);
  const forward=camera.getWorldDirection(new T.Vector3()).setY(0).normalize();
  const right=forward.clone().cross(camera.up);
  // A test-only roof over the left side of the eye plane. It participates
  // solely in exposure so both views have identical lighting and geometry.
  const positions=[];
  for(const [x,z] of [[-100,-20],[0,-20],[0,150],[-100,150]]){
    positions.push(...camera.position.clone().addScaledVector(right,x).addScaledVector(forward,z).setY(9).toArray());
  }
  const roof={positions,indices:[0,1,2,0,2,3]};
  const images={},shop={};
  // Locate the first sloping cloth panel in the pinned cook. Its front
  // edge sits 88 cm from the wall. Keep the actual awning in the view.
  const meshes=root.getObjectsByProperty('isMesh',true);
  const original=meshes.find(n=>n.userData.name==='visual/Passy-avenue').material;
  const blocks=meshes.find(n=>n.userData.name==='visual/Passy-blocks');
  const pos=blocks.geometry.attributes.position;
  let index=0;
  while(index<pos.count && !(Math.abs(pos.getY(index)-1.56)<.001 && Math.abs(pos.getY(index+2)-2.01)<.001))index+=4;
  if(index>=pos.count)throw Error('missing awning');
  const point=i=>new T.Vector3().fromBufferAttribute(pos,index+i).applyMatrix4(blocks.matrixWorld);
  const wall=point(2).lerp(point(3),.5).setY(-.5);
  const across=point(0).lerp(point(1),.5).setY(-.5).sub(wall).normalize();
  const along=point(1).sub(point(0)).normalize();
  const shopEye=camera.clone();
  shopEye.position.copy(wall).addScaledVector(across,3.8).addScaledVector(along,-1.7).setY(1.05);
  shopEye.lookAt(wall.clone().addScaledVector(across,.75).setY(.42));
  shopEye.updateMatrixWorld();
  function patch(distance){
    const p=wall.clone().addScaledVector(across,distance).project(shopEye);
    if(Math.abs(p.x)>.97 || Math.abs(p.y)>.97)throw Error('missing pavement');
    const rgba=new Uint8Array(12*12*4);
    gl.readPixels(Math.round((p.x+1)*480)-6,Math.round((p.y+1)*270)-6,12,12,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    let sum=0;
    for(let i=1;i<rgba.length;i+=4)sum+=rgba[i];
    return sum/144;
  }
  if(content.has('walkAlbedo'))return finishTrial({T,gl,camera,shopEye,wall,across,patch,
    root,renderer,content,contact,visitConditions,finishRoad});
  function capture(mask){
    const scene=new T.Scene(),stop=new AbortController(),select=new EventTarget();
    const model=root.clone();
    scene.add(model);
    const shapes=mask?[...contact.shapes,roof]:contact.shapes;
    const session={weather:{cloud:1,wetness:1,rainMmH:0,sunX:-80/165,sunY:140/165,sunZ:35/165,
      seconds:55,rainWindX:1.5,rainWindZ:-.5}};
    select.add=()=>{};
    const conditions=visitConditions(scene,{shapes},'day',select,stop.signal,renderer,session);
    conditions.visual(model);
    const street=model.getObjectsByProperty('isMesh',true).find(n=>n.userData.name==='visual/Passy-avenue');
    const frontage=model.getObjectsByProperty('isMesh',true).find(n=>n.userData.name==='visual/Passy-blocks');
    const result={};
    function record(label){
      renderer.render(scene,camera);
      const pixels=new Uint8Array(960*540*4);
      gl.readPixels(0,0,960,540,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      result[label]={pixels,calls:renderer.info.render.calls};
      if(label==='night-rain'||label==='rain')
        images[label+(mask?'-roof':'-open')]=renderer.domElement.toDataURL().split(',')[1];
    }
    for(const preset of ['rain','night-rain']){
      select.value=preset;
      select.dispatchEvent(new Event('change'));
      conditions.draw(camera);
      scene.getObjectByName('visit-rain').visible=false;
      const wet=street.material,walk=frontage.material;
      record(preset);
      if(!mask && preset==='rain'){
        const shader={uniforms:{},vertexShader:'',fragmentShader:''};
        wet.onBeforeCompile(shader);
        const map=shader.uniforms.coverHeights.value;
        shop.size=[map.image.width,map.image.height];
        shop.disposed=0;
        map.addEventListener('dispose',()=>shop.disposed++);
      }
      if(preset==='night-rain'){
        wet.userData.passyHighlights.strength.value=0;
        record('diffuse');
        wet.userData.passyHighlights.strength.value=1;
      }
      const dry=wet.clone();
      dry.color.copy(original.color);
      dry.roughness=original.roughness;
      const dryWalk=walk.clone();
      dryWalk.color.copy(blocks.material.color);
      dryWalk.roughness=blocks.material.roughness;
      frontage.material=dryWalk;
      street.material=dry;
      record(preset+'-dry');
      street.material=wet;
      frontage.material=walk;
      if(!mask && preset==='rain'){
        const blanket=wet.clone(),blanketWalk=walk.clone();
        for(const [label,material] of [['dry',dry],['blanket',blanket],['before',blanket],['shelter',wet]]){
          street.material=material;
          frontage.material=label==='shelter'?walk:label==='blanket'?blanketWalk:dryWalk;
          renderer.render(scene,shopEye);
          shop[label]=[patch(.44),patch(1.16),patch(1.65)];
          images[label]=renderer.domElement.toDataURL().split(',')[1];
        }
        blanket.dispose();
        blanketWalk.dispose();
      }
      dry.dispose();
      dryWalk.dispose();
    }
    if(!mask){
      select.value='world';
      select.dispatchEvent(new Event('change'));
      conditions.draw(shopEye);
      renderer.render(scene,shopEye);
      shop.wind=[patch(.44),patch(1.16),patch(1.65)];
      images.wind=renderer.domElement.toDataURL().split(',')[1];
    }
    stop.abort();
    return result;
  }
  const open=capture(false),masked=capture(true),rows=[];
  for(const preset of ['rain','night-rain']){
    const wet=open[preset],dry=masked[preset+'-dry'],roof=masked[preset];
    let signal=0,error=0,spill=0,glint=0,residual=0,remaining=0;
    for(let y=80;y<260;y++)for(let x=0;x<960;x++){
      const i=4*(y*960+x);
      if(x<450){
        signal+=Math.abs(dry.pixels[i]-wet.pixels[i]);
        error+=Math.abs(roof.pixels[i]-dry.pixels[i]);
        if(preset==='night-rain'){
          if(wet.pixels[i]-open.diffuse.pixels[i]>5)glint++;
          if(roof.pixels[i]-masked.diffuse.pixels[i]>5)residual++;
        }
      }else if(x>=510){
        spill+=Math.abs(roof.pixels[i]-wet.pixels[i]);
        if(preset==='night-rain'&&roof.pixels[i]-masked.diffuse.pixels[i]>5)remaining++;
      }
    }
    rows.push({preset,signal,error,spill,glint,residual,remaining,calls:[wet.calls,roof.calls]});
  }
  renderer.dispose();
  return {images,rows,shop};
}
async function finishTrial({T,gl,camera,shopEye,wall,across,patch,root,renderer,content,contact,visitConditions,finishRoad}){
  const images={},runs=[],windows=new Map();
  const surface=new T.OrthographicCamera(-.6,.6,.6,-.6,.1,3);
  surface.up.set(0,0,-1);
  function green(){
    const pixels=new Uint8Array(256*256*4);
    gl.readPixels(0,0,256,256,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return pixels.filter((_,i)=>i%4===1);
  }
  function stats(pixels){
    let sum=0,square=0;
    for(const v of pixels){sum+=v;square+=v*v;}
    const mean=sum/pixels.length;
    return {mean,spread:Math.sqrt(square/pixels.length-mean*mean)};
  }
  for(const name of ['flat','mapped']){
    const model=root.clone(),stop=new AbortController(),select=new EventTarget();
    const scene=new T.Scene();
    scene.add(model);
    const meshes=model.getObjectsByProperty('isMesh',true);
    const street=meshes.find(n=>n.userData.name==='visual/Passy-avenue');
    const frontage=meshes.find(n=>n.userData.name==='visual/Passy-blocks');
    const initial=[street.material,frontage.material];
    if(name==='mapped')await finishRoad(content,model,renderer,stop.signal);
    const conditions=visitConditions(scene,contact,'day',select,stop.signal,renderer);
    conditions.visual(model);
    const result={calls:[],patches:{},samples:{},seam:{}};
    // Isolate street materials from the separate shop window treatment.
    const shops=frontage.material.userData.shopWindows;
    if(shops){shops.mirror.value=0;shops.spill.value=0;shops.visible.value=0;shops.front.value=0;}
    const disposed=[];
    if(name==='mapped'){
      const shader={uniforms:{},vertexShader:'',fragmentShader:''};
      street.material.onBeforeCompile(shader,renderer);
      for(const [role,{value}] of Object.entries(shader.uniforms)){
        if(!value.isTexture)continue;
        if(value.colorSpace!==(role.endsWith('Base')?T.SRGBColorSpace:T.NoColorSpace))throw Error(role);
        value.addEventListener('dispose',()=>disposed.push(role));
      }
    }
    function draw(cam){
      conditions.draw(cam);
      const rain=scene.getObjectByName('visit-rain');
      if(rain)rain.visible=false;
      renderer.render(scene,cam);
    }
    function top(distance){
      const target=wall.clone().addScaledVector(across,distance);
      surface.position.copy(target).setY(.7);
      surface.lookAt(target);
      draw(surface);
      return green();
    }
    for(const preset of ['day','rain','night-rain','night','sunset','restore']){
      select.value=preset==='restore'?'day':preset;
      select.dispatchEvent(new Event('change'));
      renderer.setSize(960,540);
      for(const [label,cam] of [['shop',shopEye],['street',camera]]){
        draw(cam);
        result.calls.push(renderer.info.render.calls);
        const key=name+'-'+label+'-';
        const image=renderer.domElement.toDataURL().split(',')[1];
        if(preset==='restore'){
          if(images[key+'day']!==image)throw Error('day changed after weather cycle');
        }else images[key+preset]=image;
        if(label==='shop'){
          result.patches[preset]=[patch(.44),patch(1.16),patch(1.65)];
          const pane=new Uint8Array(64*64*4);
          gl.readPixels(350,265,64,64,gl.RGBA,gl.UNSIGNED_BYTE,pane);
          if(name==='flat')windows.set(preset,pane);
          else if(!pane.every((v,i)=>v===windows.get(preset)[i]))throw Error('window changed in '+preset);
        }
      }
      if(preset==='day'||preset==='rain'){
        renderer.setSize(256,256);
        result.samples[preset]=[.7,2.1,6.1].map(distance=>stats(top(distance)));
      }
      if(['day','rain','night-rain','night'].includes(preset)){
        renderer.setSize(256,256);
        const seam=top(1.4);
        // Replace the two batches with one horizontal slab in the same frame.
        const g=new T.PlaneGeometry(4,4).rotateX(-Math.PI/2);
        g.setAttribute('color',new T.Uint8BufferAttribute(Array.from({length:4},()=>[112,102,88,255]).flat(),4,true));
        const slab=new T.Mesh(g,street.material);
        slab.position.copy(wall).addScaledVector(across,1.4);
        if(street.material.lightMap){
          const origin=new T.Box3().setFromBufferAttribute(street.geometry.attributes.position).getCenter(new T.Vector3());
          const uv=[],pos=g.attributes.position;
          for(let i=0;i<4;i++)uv.push((pos.getX(i)+slab.position.x-origin.x)/256+.5,(pos.getZ(i)+slab.position.z-origin.z)/256+.5);
          g.setAttribute('uv2',new T.Float32BufferAttribute(uv,2));
          g.setAttribute('uv1',new T.Float32BufferAttribute(new Float32Array(8),2));
        }
        scene.add(slab);
        model.visible=false;
        const reference=top(1.4);
        model.visible=true;
        scene.remove(slab);
        g.dispose();
        let sum=0,peak=0;
        for(let i=0;i<seam.length;i++){
          const error=Math.abs(seam[i]-reference[i]);
          sum+=error;
          peak=Math.max(peak,error);
        }
        result.seam[preset]={mean:sum/seam.length,peak};
      }
    }
    stop.abort();
    if(name==='mapped' && (disposed.length!==6 || new Set(disposed).size!==6))throw Error('texture leak');
    if(frontage.geometry.attributes.uv2 || street.geometry.attributes.uv2)throw Error('lighting attribute leak');
    if(street.material!==initial[0]||frontage.material!==initial[1])throw Error('material leak');
    runs.push(result);
  }
  renderer.dispose();
  return {images,runs};
}

const [manifest,out]=process.argv.slice(2);
await withReplayBrowser(manifest,async(tab,pin)=>{
  const {images,rows,shop,runs}=await tab.evaluate('('+measure.toString()+')('+JSON.stringify(pin)+','+finishTrial.toString()+')');
  if(runs){
    console.log(JSON.stringify(runs,null,2));
    if(out)for(const [name,image] of Object.entries(images))
      await writeFile(join(out,name+'.png'),Buffer.from(image,'base64'));
    const [flat,mapped]=runs;
    assert.deepEqual(flat.calls,mapped.calls);
    assert(mapped.samples.day.every((p,i)=>p.spread>flat.samples.day[i].spread+4));
    assert(mapped.samples.rain.every(p=>p.spread>4));
    assert(Object.values(mapped.seam).every(row=>row.mean<1 && row.peak<=4));
    for(const preset of ['night','night-rain'])assert(flat.seam[preset].mean>10);
    assert.equal(mapped.patches.night[0],mapped.patches['night-rain'][0]);
    assert(mapped.patches.night[1]-mapped.patches['night-rain'][1]>10);
    if(out)await writeFile(join(out,'passy-materiaux.html'),finishGallery(images));
    return;
  }
  console.log(rows,shop);
  if(out)for(const [name,image] of Object.entries(images))
    await writeFile(join(out,name+'.png'),Buffer.from(image,'base64'));
  if(out){
    const cards=[
      ['before','Ancien rendu','La bande de 1,40 m au pied des façades reste entièrement sèche.'],
      ['shelter','Pluie verticale','Seuls les débords protègent le sol. Repère la limite irrégulière sous les stores.'],
      ['wind','Pluie oblique','Le vent pousse la pluie depuis les immeubles. Leur façade abrite une plus grande partie du trottoir.'],
      ['night-rain-open','Avenue de nuit','Les reflets des lampadaires apparaissent des deux côtés sur la chaussée mouillée.'],
      ['night-rain-roof','Toit d’essai','Un toit invisible protège la moitié gauche. Seule la moitié droite conserve les reflets de la pellicule d’eau.']
    ];
    await writeFile(join(out,'passy-pluie.html'),`<!doctype html>
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: MIT OR Apache-2.0 -->
<html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Passy · Sous les stores</title>
<style>
body{background:#101a25;color:#eff4fa;margin:4vh auto;width:min(94vw,960px);font:17px/1.5 system-ui}
h1{font-size:clamp(23px,4vw,36px);margin:0}img{width:100%;display:block;border-radius:6px}
nav{display:flex;flex-wrap:wrap;gap:6px;margin:18px 0}
button{flex:auto;background:#243648;color:inherit;font:inherit;border:0;border-radius:5px;padding:.55em;cursor:pointer}
button[aria-pressed=true]{background:#ffcf8e;color:#101a25}p{color:#b3c9df}small{color:#a5bdd6}
</style>
<h1>Passy · Sous les stores</h1>
<small>Osage · Cinq captures de la maquette de la rue des Eaux, gouttes masquées pour comparer les surfaces.</small>
<nav aria-label="Vue"></nav><img alt="Trottoir de Passy"><p aria-live="polite"></p>
<script>
const cards=${JSON.stringify(cards.map(([key,title,caption])=>[title,caption,images[key]]))};
function show(i){
  const [title,caption,src]=cards[i],pic=document.querySelector('img');
  pic.src='data:image/png;base64,'+src;
  pic.alt=title;
  document.querySelector('p').textContent=caption;
  document.querySelectorAll('button').forEach((b,j)=>b.setAttribute('aria-pressed',j===i));
}
cards.forEach(([title],i)=>{
  const b=document.createElement('button');
  b.textContent=title;
  b.onclick=()=>show(i);
  document.querySelector('nav').append(b);
});
show(1);
</script></html>`);
  }
  for(const row of rows){
    assert(row.signal>10000 && row.error<row.signal*.01 && row.spill<row.signal*.01);
    assert.equal(row.calls[0],row.calls[1]);
  }
  assert(shop.size.every(n=>n>0 && n<=1536));
  assert.equal(shop.disposed,1);
  assert(shop.dry.every((v,i)=>v-shop.blanket[i]>15));
  assert.deepEqual(shop.before,[shop.dry[0],shop.dry[1],shop.blanket[2]]);
  assert.deepEqual(shop.shelter,[shop.dry[0],shop.blanket[1],shop.blanket[2]]);
  assert.deepEqual(shop.wind,shop.dry);
  assert(rows[1].glint>100 && rows[1].residual===0 && rows[1].remaining>100);
});

function finishGallery(images){
  return `<!doctype html>
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: MIT OR Apache-2.0 -->
<html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Passy · Matières et lumière</title>
<style>
*{box-sizing:border-box}body{margin:4vh auto;width:min(94vw,960px);background:#101820;color:#f5f4ed;font:17px/1.5 system-ui}
h1{font-size:clamp(23px,4vw,36px);margin:0}p{color:#c4cdd4;margin:.45em 0}
nav,footer{display:flex;align-items:center;gap:12px;margin:16px 0;flex-wrap:wrap}
select{font:inherit;background:#253643;color:#fff;padding:.4em;border:1px solid #536775;border-radius:6px;margin-left:6px}
figure{aspect-ratio:16/9;position:relative;margin:0;overflow:hidden;border-radius:6px;--edge:38%}
img{position:absolute;width:100%;height:100%;inset:0}#old{clip-path:inset(0 calc(100% - var(--edge)) 0 0)}
figure::after{content:'';position:absolute;left:var(--edge);top:0;bottom:0;border-left:2px solid #fff}
input{flex:1;min-width:100px;accent-color:#ffc985}small{color:#98b3c5}
</style>
<h1>Passy · Matières et lumière</h1>
<p>Déplace le curseur pour comparer le même point de vue. Observe le grain de la chaussée et la lumière au pied des boutiques.</p>
<nav><label>Vue<select id="view"><option value="street">Avenue</option><option value="shop">Trottoir</option></select></label>
<label>Ambiance<select id="light"><option value="day">Jour</option><option value="sunset">Soleil bas</option><option value="rain">Pluie</option><option value="night">Nuit</option><option value="night-rain" selected>Nuit pluvieuse</option></select></label></nav>
<figure><img id="new" alt="Béton et asphalte texturés"><img id="old" alt="Rendu précédent"></figure>
<footer><span>Avant</span><input aria-label="Position de la séparation" type="range" min="0" max="100" value="38"><span>Après</span></footer>
<small>Osage · Rue des Eaux · 20 captures à 960 × 540. Les gouttes sont masquées pour isoler les matériaux.</small>
<script>
const frames=${JSON.stringify(images)};
const query=s=>document.querySelector(s);
function draw(){
  const key='-'+query('#view').value+'-'+query('#light').value;
  query('#old').src='data:image/png;base64,'+frames['flat'+key];
  query('#new').src='data:image/png;base64,'+frames['mapped'+key];
}
query('#view').onchange=query('#light').onchange=draw;
query('input').oninput=e=>query('figure').style.setProperty('--edge',e.target.value+'%');
draw();
</script></html>`;
}
