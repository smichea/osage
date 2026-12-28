// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openTab} from './browser-tab.mjs';

const [debug,site,gateway,digest,expected,output,mode]=process.argv.slice(2);
const tab=await openTab(debug);
const {evaluate,call,waitFor}=tab;

function install() {
  window.__THREE_DEVTOOLS__=new EventTarget();
  const lens=window.districtLens={};
  window.__THREE_DEVTOOLS__.addEventListener('observe',({detail:renderer})=>{
    if(!renderer.isWebGLRenderer)return;
    const render=renderer.render;
    renderer.render=function(scene,camera){
      if(scene.isScene && !renderer.getRenderTarget())Object.assign(lens,{renderer,scene,camera});
      return render.call(this,scene,camera);
    };
  });
}

function comparePixels(label) {
  const {renderer,scene,camera}=window.districtLens;
  const gl=renderer.getContext(), w=gl.drawingBufferWidth, h=gl.drawingBufferHeight;
  const roots=scene.children.filter(n=>n.name.startsWith('district-passer/'));
  const meshes=[];
  for(const root of roots)root.traverse(mesh=>{
    if(mesh.isSkinnedMesh)meshes.push({mesh,initial:mesh.geometry,pair:mesh.userData.districtGeometry,root});
  });
  const coarse=new Set(meshes.filter(m=>m.pair && m.initial===m.pair.coarse && m.initial!==m.pair.full).map(m=>m.root));
  if(!coarse.size)throw Error('No active reduced geometry at '+label);
  function draw(){
    renderer.render(scene,camera);
    const rgba=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    return {rgba,triangles:renderer.info.render.triangles,png:renderer.domElement.toDataURL('image/png')};
  }
  const visible=roots.map(n=>n.visible);
  try {
    // Isolate the reduced actors in the actual district, retaining lighting and occlusion.
    for(const root of roots)root.visible=false;
    const empty=draw();
    for(const root of coarse)root.visible=true;
    const selected=draw();
    for(const {mesh,pair,root} of meshes)if(pair && coarse.has(root))mesh.geometry=pair.full;
    const full=draw();
    let reference=0,reduced=0,intersection=0,union=0,sumRgb=0;
    const mask=new Uint8Array(w*h);
    for(let p=0;p<w*h;p++){
      const i=p*4;
      let refDelta=0,lowDelta=0,rgb=0;
      for(let k=0;k<3;k++){
        refDelta=Math.max(refDelta,Math.abs(full.rgba[i+k]-empty.rgba[i+k]));
        lowDelta=Math.max(lowDelta,Math.abs(selected.rgba[i+k]-empty.rgba[i+k]));
        rgb+=Math.abs(selected.rgba[i+k]-full.rgba[i+k]);
      }
      const ref=refDelta>2, low=lowDelta>2;
      mask[p]=(ref?1:0)|(low?2:0);
      if(ref)reference++; if(low)reduced++; if(ref&&low)intersection++;
      if(ref||low){union++;sumRgb+=rgb;}
    }
    let missingBeyondOnePx=0,extraBeyondOnePx=0;
    for(let p=0;p<mask.length;p++){
      if(mask[p]!==1&&mask[p]!==2)continue;
      const other=mask[p]===1?2:1, x=p%w, y=Math.floor(p/w);
      let found=false;
      for(let j=Math.max(0,y-1);j<=Math.min(h-1,y+1);j++){
        for(let i=Math.max(0,x-1);i<=Math.min(w-1,x+1);i++){
          if(mask[j*w+i]&other)found=true;
        }
      }
      if(!found){if(other===2)missingBeyondOnePx++;else extraBeyondOnePx++;}
    }
    return {label,w,h,camera:camera.position.toArray(),direction:camera.quaternion.toArray(),coarse:[...coarse].map(r=>r.name),reference,reduced,intersection,union,
      iou:intersection/union,meanAbsoluteRgb:sumRgb/(3*union),missingBeyondOnePx,extraBeyondOnePx,
      selectedTriangles:selected.triangles,fullTriangles:full.triangles,staticTriangles:empty.triangles,
      images:{full:full.png,selected:selected.png}};
  } finally {
    for(const {mesh,initial} of meshes)mesh.geometry=initial;
    roots.forEach((r,i)=>{r.visible=visible[i];});
    renderer.render(scene,camera);
  }
}

// Render D-300 slopes at time zero with the same mirror, scene and camera.
// Keep the reference shader out of the visit bundle.
function analyticWater(material,draw){
  const compile=material.onBeforeCompile;
  try {
    material.onBeforeCompile=shader=>{
      compile(shader);
      const start=shader.fragmentShader.indexOf('uniform sampler2D seineSlopes;');
      const end=shader.fragmentShader.indexOf('vec3 wave =',start);
      if(start<0 || end<0)throw Error('Missing water shader anchors');
      shader.fragmentShader=shader.fragmentShader.replace(/vec2 ripple\(float scale,[^}]+}/,`
        vec2 ripple(vec2 k,float weight){
          vec2 p=riverPoint.xz;
          float phase=dot(k,p)+1.7*sin(dot(p,vec2(.36,-.57)))+.7*cos(dot(p,vec2(.89,.26)));
          return normalize(k)*(weight*(1.-smoothstep(.7,3.,fwidth(phase)))*cos(phase));
        }`).replace(/vec2 slope = [^;]+;/,`
        vec2 slope=ripple(vec2(1.7,3.2),.045)+ripple(vec2(-4.3,5.2),.042)
          +ripple(vec2(.7,12.4),.055)+ripple(vec2(9.3,18.1),.048)+ripple(vec2(-12.4,33.2),.046);`);
    };
    material.needsUpdate=true;
    return draw();
  } finally {
    material.onBeforeCompile=compile;
    material.needsUpdate=true;
  }
}

function bridgeLight(analyticWater) {
  const {renderer,scene,camera}=window.districtLens;
  const selector=document.querySelector('#visit-condition');
  const sun=scene.children.find(n=>n.isDirectionalLight);
  const road=[];
  scene.traverse(n=>{
    if(n.userData.name==='collider/road')n.traverse(m=>{if(m.isMesh)road.push(m);});
  });
  const switchTo=value=>{
    selector.value=value;
    selector.dispatchEvent(new Event('change'));
    if(selector.value!==value)throw Error('Missing condition '+value);
  };
  const capture=(view=camera)=>{
    renderer.render(scene,view);
    return {image:renderer.domElement.toDataURL(),calls:renderer.info.render.calls,
      eye:view.position.toArray(),rotation:view.quaternion.toArray()};
  };
  const gl=renderer.getContext();
  const read=()=>{
    const pixels=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
    gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return pixels;
  };
  const water=scene.getObjectsByProperty('isMesh',true)
    .find(m=>m.userData.sourceId==='SURF_EAU0000000000144775');
  const original=water.material;
  const dayCast=water.castShadow,dayReceive=water.receiveShadow;
  const day=capture();
  switchTo('sunset');
  const first=capture(),lit=capture();
  const shaded=read();
  const mapSize=sun.shadow.map?.width;
  let elevations=0;
  scene.traverseVisible(node=>{
    if(node.material?.map?.name==='Illustrative bays')elevations++;
  });
  for(const mesh of road)mesh.receiveShadow=false;
  const clear=capture(),unshaded=read();
  let shadowPixels=0;
  for(let i=0;i<shaded.length;i+=4){
    if(unshaded[i]-shaded[i]>12)shadowPixels++;
  }
  for(const mesh of road)mesh.receiveShadow=true;
  switchTo('rain');
  capture();
  switchTo('sunset');
  const repeat=capture();
  // Detached inspection camera. Keep the route controller and walkers fixed.
  const side=camera.clone(), sky=scene.getObjectByName('bridge-sky');
  side.position.set(58.6,12,30);
  side.lookAt(91,-2,82);
  const old=sky.position.clone();
  let river,flat,reuse,waves,low,lowFlat,skyline,waterTest,oldRiver,oldLow;
  try {
    sky.position.copy(side.position);
    const material=water.material, state=material.userData.seine;
    if(!state)throw Error('Missing reflection '+material.type);
    state.time.value=0;
    const refreshes=state.refreshes;
    river=capture(side);
    const reflected=read();
    reuse=capture(side);
    const saved=state.refreshes-refreshes;
    if(water.castShadow || !water.receiveShadow)throw Error('Missing receiver-only water');
    water.receiveShadow=false;
    capture(side);
    const unshadowed=read();
    water.receiveShadow=true;
    let shadedWater=0;
    for(let i=1;i<reflected.length;i+=4)
      if(unshadowed[i]-reflected[i]>8)shadedWater++;
    function compareFull(reduced){
      const range=state.pedestrianRange;
      state.pedestrianRange=Infinity;
      state.dirty=true;
      const full=capture(side), pixels=read();
      state.pedestrianRange=range;
      state.dirty=true;
      let changed=0;
      for(let i=0;i<pixels.length;i+=4)
        if(Math.abs(pixels[i]-reduced[i])>5 || Math.abs(pixels[i+1]-reduced[i+1])>5 ||
           Math.abs(pixels[i+2]-reduced[i+2])>5)changed++;
      return {changed,calls:full.calls};
    }
    const phase=state.time.value;
    state.time.value=phase+.2;
    waves=capture(side);
    const moved=read();
    const rippleRefreshes=state.refreshes-refreshes-saved;
    state.time.value=phase+.26;
    capture(side);
    const expired=state.refreshes-refreshes-saved-rippleRefreshes;
    state.time.value=phase;
    const riverFull=compareFull(reflected);
    oldRiver=analyticWater(material,()=>capture(side));
    water.material=original;
    flat=capture(side);
    const base=read();
    water.material=material;
    let changed=0,upper=0,motion=0;
    for(let i=0;i<base.length;i+=4){
      const different=a=>Math.max(...[0,1,2].map(j=>Math.abs(a[i+j]-reflected[i+j])))>5;
      if(different(base)){changed++; if(i>=base.length*2/3)upper++;}
      if(different(moved))motion++;
    }
    side.position.y=-3.2;
    side.lookAt(91,-2,82);
    sky.position.copy(side.position);
    low=capture(side);
    const lowFull=compareFull(read());
    oldLow=analyticWater(material,()=>capture(side));
    water.material=original;
    lowFlat=capture(side);
    water.material=material;
    side.position.set(81,68,61);
    side.lookAt(136,16,143);
    sky.position.copy(side.position);
    skyline=capture(side);
    waterTest={changed,upper,motion,shadedWater,rippleRefreshes,expired,riverFull,lowFull,saved,refreshes:state.refreshes};
  } finally {sky.position.copy(old);}
  switchTo('day');
  if(water.castShadow!==dayCast || water.receiveShadow!==dayReceive)throw Error('Water flags changed');
  const restored=capture();
  return {day,first,lit,clear,repeat,restored,river,flat,reuse,waves,low,lowFlat,skyline,oldRiver,oldLow,waterTest,mapSize,elevations,shadowPixels,road:road.length};
}

async function daylight() {
  const {mapSize,elevations,shadowPixels,road,waterTest,...views}=await evaluate('('+bridgeLight.toString()+')('+analyticWater.toString()+')');
  assert(road>0 && mapSize===2048 && elevations>0);
  assert(shadowPixels>10000);
  assert(waterTest.shadedWater>100);
  assert(views.lit.calls<=views.day.calls+1);
  assert(views.first.calls>views.lit.calls);
  for(const [name,v] of Object.entries(views)){
    if(name==='skyline')assert.deepEqual(v.eye,[81,68,61]);
    else if(['river','reuse','waves','flat','oldRiver'].includes(name)){
      assert.deepEqual(v.eye,[58.6,12,30]);
      assert.deepEqual(v.rotation,views.river.rotation);
    }else if(['low','lowFlat','oldLow'].includes(name)){
      assert.deepEqual(v.eye,[58.6,-3.2,30]);
      assert.deepEqual(v.rotation,views.low.rotation);
    }
    else {
      assert.deepEqual(v.eye,views.day.eye);
      assert.deepEqual(v.rotation,views.day.rotation);
    }
    const png=Buffer.from(v.image.split(',')[1],'base64');
    if(['day','lit','clear','river','flat','waves','low','lowFlat','skyline','oldLow','oldRiver'].includes(name))await writeFile(join(output,'light-'+name+'.png'),png);
    v.image=createHash('sha256').update(png).digest('hex');
  }
  assert.equal(views.day.image,views.restored.image);
  assert.equal(views.lit.image,views.repeat.image);
  assert.notEqual(views.lit.image,views.clear.image);
  assert.deepEqual([waterTest.saved,waterTest.upper],[1,0],JSON.stringify(waterTest));
  assert(waterTest.changed>20000 && waterTest.motion>10000,JSON.stringify(waterTest));
  for(const name of ['river','low']){
    const full=waterTest[name+'Full'];
    assert(full.changed<921.6 && full.calls-views[name].calls>=100,JSON.stringify({name,full,view:views[name]}));
  }
  assert.deepEqual([waterTest.rippleRefreshes,waterTest.expired],[0,1]);
  assert.equal(views.waves.calls,views.reuse.calls);
  assert.equal(views.river.image,views.reuse.image);
  assert(views.river.calls>views.reuse.calls);
  return {mapSize,elevations,shadowPixels,road,waterTest,views};
}

function samplingView(label) {
  const {renderer,scene,camera}=window.districtLens;
  const gl=renderer.getContext(), w=1280,h=720;
  const samples=gl.getParameter(gl.SAMPLES);
  const control=document.querySelector('#fine-detail');
  const menu=document.querySelector('#visit-condition');
  menu.value='sunset';
  menu.dispatchEvent(new Event('change'));
  const aerial=label==='skyline';
  if(aerial)routeAudit.setView([81,68,61],[136,16,143]);
  else routeAudit.setView([58.6,12,30],[91,-2,82]);
  const read=(k=1)=>{
    const data=new Uint8Array(w*h*k*k*4);
    gl.readPixels(0,0,w*k,h*k,gl.RGBA,gl.UNSIGNED_BYTE,data);
    return data;
  };
  const images={},calls={},memory={};
  function shot(name){
    routeAudit.renderView();
    calls[name]=renderer.info.render.calls;
    memory[name]=renderer.info.memory.textures;
    images[name]=renderer.domElement.toDataURL();
    return read();
  }
  const ordinary=shot('ordinary');
  control.click();
  const fine=shot('fine');
  // Force the nested reflection pass while the larger target is bound.
  const river=scene.getObjectsByProperty('isMesh',true).find(n=>n.material.userData.seine);
  const state=river.material.userData.seine;
  state.dirty=true;
  shot('refresh');
  routeAudit.renderView(true);
  images.reduced=renderer.domElement.toDataURL();
  const resize=[];
  for(const [width,height] of [[640,360],[1921,1080],[w,h]]){
    renderer.setSize(width,height,false);
    routeAudit.renderView();
    resize.push([control.disabled,renderer.info.memory.textures]);
  }
  shot('resized');
  control.click();
  shot('restored');
  // Independently integrate nine screen pixels in linear light.
  let big;
  try {
    renderer.setSize(3*w,3*h,false);
    if(gl.drawingBufferWidth!==3*w || gl.drawingBufferHeight!==3*h)throw Error('Clamped reference');
    renderer.render(scene,camera);
    big=read(3);
  } finally {
    renderer.setSize(w,h,false);
    routeAudit.renderView();
  }
  const linear=Array.from({length:256},(_,i)=>i<=10 ? i/3294.6 : ((i/255+.055)/1.055)**2.4);
  const canvas=document.createElement('canvas');
  canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d'), picture=ctx.createImageData(w,h);
  const errors=[0,0], top=aerial?160:80, bottom=aerial?480:320;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const dst=4*(y*w+x), out=4*((h-1-y)*w+x), src=4*(y*9*w+x*3);
    for(let c=0;c<3;c++){
      let total=0;
      for(let j=0;j<3;j++)for(let k=0;k<3;k++)total+=linear[big[src+j*12*w+4*k+c]];
      const v=total/9;
      const ref=255*(v<=.0031308 ? 12.92*v : 1.055*v**(1/2.4)-.055);
      picture.data[out+c]=ref;
      if(h-1-y>=top && h-1-y<bottom){
        errors[0]+=(ordinary[dst+c]-ref)**2;
        errors[1]+=(fine[dst+c]-ref)**2;
      }
    }
    picture.data[out+3]=255;
  }
  ctx.putImageData(picture,0,0);
  images.reference=canvas.toDataURL();
  const rms=errors.map(sum=>Math.sqrt(sum/(3*w*(bottom-top))));
  return {label,samples,calls,memory,resize,rms,images,eye:camera.position.toArray(),glError:gl.getError()};
}

async function sampling(){
  const views=[];
  for(const label of ['river','skyline']){
    const row=await evaluate('('+samplingView.toString()+')('+JSON.stringify(label)+')');
    const {images,...receipt}=row;
    receipt.sha256={};
    for(const [name,url] of Object.entries(images)){
      const buffer=Buffer.from(url.split(',')[1],'base64');
      if(['ordinary','fine','reference'].includes(name))await writeFile(join(output,label+'-'+name+'.png'),buffer);
      receipt.sha256[name]=createHash('sha256').update(buffer).digest('hex');
    }
    views.push(receipt);
  }
  console.log(JSON.stringify({digest,views},null,2));
  for(const row of views){
    assert(row.samples>1 && row.glError===0);
    assert.equal(row.sha256.ordinary,row.sha256.restored);
    assert.equal(row.calls.fine,row.calls.ordinary+1);
    assert.equal(row.memory.ordinary,row.memory.restored);
    assert.deepEqual(row.resize,[[false,row.memory.fine],[true,row.memory.ordinary],[false,row.memory.fine]]);
    assert.equal(row.sha256.ordinary,row.sha256.reduced);
    assert.equal(row.sha256.fine,row.sha256.refresh);
    assert.equal(row.sha256.fine,row.sha256.resized);
    assert(row.calls.refresh>row.calls.fine);
    assert(row.rms[1]<row.rms[0]);
  }
}

function towerView(condition, aerial) {
  const {renderer,scene,camera}=window.districtLens;
  const tower=scene.getObjectsByProperty('isMesh',true).find(n=>n.userData.sourceId==='Q243');
  if(!tower)throw Error('Missing tower');
  const menu=document.querySelector('#visit-condition');
  menu.value=condition;
  menu.dispatchEvent(new Event('change'));
  const eye=aerial?[0,600,0]:[52.6380605362,.788,66.0631175909];
  routeAudit.setView(eye,[507.688,150,-286.7]);
  const gl=renderer.getContext(), w=gl.drawingBufferWidth, h=gl.drawingBufferHeight;
  const read=()=>{
    routeAudit.renderView();
    const data=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
    return data;
  };
  const full=read(),calls=renderer.info.render.calls;
  const image=renderer.domElement.toDataURL();
  let plain,baseCalls;
  try {
    tower.visible=false;
    plain=read();
    baseCalls=renderer.info.render.calls;
  } finally {tower.visible=true;}
  // Measure the lower silhouette against the sky. A dense warm fog
  // can make an otherwise detectable landmark brighter than the sky.
  let darker=0, denseDarker=0;
  if(condition==='sunset'){
    const original=scene.fog.density;
    try {
      scene.fog.density=.0037;
      const dense=read();
      for(let y=400;y<500;y++)for(let x=550;x<730;x++){
        const i=4*((h-1-y)*w+x);
        if(plain[i]-full[i]>30)darker++;
        if(plain[i]-dense[i]>30)denseDarker++;
      }
    } finally {scene.fog.density=original;}
  }
  let changed=0, left=w, top=h, right=-1, bottom=-1;
  for(let i=0;i<full.length;i+=4){
    const difference=Math.max(Math.abs(full[i]-plain[i]),Math.abs(full[i+1]-plain[i+1]),Math.abs(full[i+2]-plain[i+2]));
    if(difference<=5)continue;
    const x=(i/4)%w, y=h-1-Math.floor(i/(4*w));
    left=Math.min(x,left);right=Math.max(x,right);top=Math.min(y,top);bottom=Math.max(y,bottom);
    changed++;
  }
  return {condition,darker,denseDarker,eye:camera.position.toArray(),calls,baseCalls,changed,left,top,right,bottom,image};
}

async function landmark(){
  const views=[];
  for(const [condition,aerial] of [['day',false],['day',true],['rain',false],['night',false],['sunset',false]]){
    const row=await evaluate('('+towerView.toString()+')('+JSON.stringify(condition)+','+aerial+')');
    const bytes=Buffer.from(row.image.split(',')[1],'base64');
    await writeFile(join(output,'tower-'+(aerial?'air':condition)+'.png'),bytes);
    row.image=createHash('sha256').update(bytes).digest('hex');
    views.push(row);
  }
  console.log(JSON.stringify({digest,views},null,2));
  for(const row of views){
    if(row.condition==='sunset')assert(row.darker>row.denseDarker+500);
    assert.equal(row.calls,row.baseCalls+1);
    assert(row.changed>1000 && row.bottom-row.top>100 && row.left<640 && row.right>640);
  }
}

function islandView(analyticWater,eye,target,condition){
  const {scene,renderer}=window.districtLens;
  const menu=document.querySelector('#visit-condition');
  menu.value=condition;
  menu.dispatchEvent(new Event('change'));
  routeAudit.setView(eye,target);
  const island=scene.getObjectsByProperty('isMesh',true).find(n=>n.userData.name==='visual/Cygnes');
  const gl=renderer.getContext();
  function read(){
    routeAudit.renderView();
    const pixels=new Uint8Array(1280*720*4);
    gl.readPixels(0,0,1280,720,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return pixels;
  }
  const water=scene.getObjectsByProperty('isMesh',true).find(n=>n.material.userData?.seine);
  if(water){
    water.material.userData.seine.time.value=0;
    routeAudit.renderView(); // Refresh the mirror before measuring cached draws.
  }
  const pixels=read(), image=renderer.domElement.toDataURL(), calls=renderer.info.render.calls;
  const triangles=renderer.info.render.triangles;
  const trees=scene.getObjectsByProperty('isMesh',true).filter(n=>n.userData.name?.startsWith('visual/Cygnes-tree-'));
  let changed=0,base=calls;
  if(island){
    try {
      for(const mesh of [island,...trees]) mesh.visible=false;
      const hidden=read();
      base=renderer.info.render.calls;
      for(let i=0;i<hidden.length;i+=4)
        if(Math.max(Math.abs(hidden[i]-pixels[i]),Math.abs(hidden[i+1]-pixels[i+1]),
            Math.abs(hidden[i+2]-pixels[i+2]))>5)changed++;
    } finally {for(const mesh of [island,...trees]) mesh.visible=true;}
  }
  let shadow,oldImage;
  if(condition==='sunset' && eye[1]<1 && trees.length===8){
    const sun=scene.children.find(n=>n.isDirectionalLight);
    const side=island.material.shadowSide;

    if(water.castShadow || !water.receiveShadow)throw Error('Water caster active');
    function refresh(){
      sun.shadow.needsUpdate=true;
      return read();
    }
    try {
      water.castShadow=true;
      const caster=refresh();
      water.castShadow=false;
      water.receiveShadow=false;
      const lit=refresh();
      water.receiveShadow=true;
      let oldError=0,newError=0;
      for(let y=450;y<520;y++)for(let x=1000;x<1240;x++){
        const i=4*((719-y)*1280+x)+1;
        oldError+=Math.abs(lit[i]-caster[i]);
        newError+=Math.abs(lit[i]-pixels[i]);
      }
      const analytic=analyticWater(water.material,()=>{
        const result=read();
        oldImage=renderer.domElement.toDataURL();
        return result;
      });
      function repetition(pixels){
        const diff=[];
        let power=0,peak=0;
        for(let y=450;y<520;y++)for(let x=1000;x<1236;x++){
          const i=4*((719-y)*1280+x)+1;
          const delta=pixels[i+16]-pixels[i];
          diff.push(delta);
          power+=delta*delta;
        }
        for(let lag=12;lag<=55;lag++){
          let sum=0;
          for(let i=0;i<diff.length;i++)
            if(i%236<236-lag)sum+=diff[i]*diff[i+lag];
          peak=Math.max(peak,Math.abs(sum)*236/((236-lag)*power));
        }
        return {peak,rms:Math.sqrt(power/diff.length)};
      }
      const baseline=repetition(analytic),current=repetition(pixels);
      island.material.shadowSide=null;
      const original=refresh();
      island.material.shadowSide=side;
      island.castShadow=false;
      const reference=refresh();
      for(const tree of trees)tree.castShadow=false;
      const clear=refresh();
      let before=0,after=0,control=0,retained=0;
      for(let y=475;y<510;y++)for(let x=770;x<830;x++){
        const i=4*((719-y)*1280+x)+1;
        before+=Math.abs(reference[i]-original[i]);
        after+=Math.abs(reference[i]-pixels[i]);
      }
      for(let y=396;y<472;y++)for(let x=614;x<668;x++){
        const i=4*((719-y)*1280+x)+1;
        if(clear[i]-reference[i]>12){
          control++;
          if(clear[i]-pixels[i]>12)retained++;
        }
      }
      shadow={baseline,current,waterBefore:oldError/16800,waterAfter:newError/16800,before:before/2100,after:after/2100,control,retained};
    } finally {
      water.castShadow=false;
      water.receiveShadow=true;
      island.material.shadowSide=side;
      island.castShadow=true;
      for(const tree of trees)tree.castShadow=true;
      refresh();
    }
  }
  return {eye,target,condition,changed,calls,base,triangles,trees:trees.length,shadow,oldImage,image};
}

function accessView(eye,target){
  const menu=document.querySelector('#visit-condition');
  menu.value='sunset';
  menu.dispatchEvent(new Event('change'));
  routeAudit.setView(eye,target);
  const {scene,renderer}=window.districtLens;
  const meshes=scene.getObjectsByProperty('isMesh',true);
  const water=meshes.find(n=>n.material.userData?.seine);
  water.material.userData.seine.time.value=0;
  routeAudit.renderView();
  const gl=renderer.getContext();
  function sample(){
    routeAudit.renderView();
    const pixels=new Uint8Array(1280*720*4);
    gl.readPixels(0,0,1280,720,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return pixels;
  }
  const pixels=sample(),calls=renderer.info.render.calls,image=renderer.domElement.toDataURL(),coverage={};
  for(const name of ['collider/cygnes','collider/cygnes-wall']){
    const mesh=meshes.find(n=>n.userData.name===name);
    try {
      mesh.visible=false;
      const hidden=sample();
      let count=0;
      for(let i=0;i<hidden.length;i+=4)
        if(Math.abs(hidden[i+1]-pixels[i+1])>5)count++;
      coverage[name]=count;
    } finally {mesh.visible=true;}
  }
  const stone=meshes.filter(n=>n.material.map?.name==='Cygnes limestone');
  let finish,verge;
  const grass=scene.getObjectByName('Cygnes grass');
  const ground=meshes.find(n=>n.material.map?.name==='Cygnes verge');
  if(stone.length){
    if(!grass?.visible || !ground)throw Error('missing planted verge');
    const planted=[ground.geometry,ground.material];
    const map=stone[0].material.map;
    if(stone.length!==2 || !stone.every(n=>n.material.map===map && n.material.bumpMap===map))
      throw Error('expected one shared Cygnes tile');
    const before=stone.map(n=>[n.geometry,n.material]);
    menu.value='day';
    menu.dispatchEvent(new Event('change'));
    if(stone.some(n=>n.material.map===map || n.material.bumpMap===map))
      throw Error('Cygnes tile retained during daylight');
    if(grass.visible || ground.material===planted[1])throw Error('verge active in day mode');
    const plainGround=[ground.geometry,ground.material];
    const plain=stone.map(n=>[n.geometry,n.material]);
    menu.value='sunset';
    menu.dispatchEvent(new Event('change'));
    water.material.userData.seine.time.value=0;
    for(const [i,n] of stone.entries()){
      if(n.geometry!==before[i][0] || n.material!==before[i][1])throw Error('sunset did not restore');
      [n.geometry,n.material]=plain[i];
    }
    routeAudit.renderView(); // Refresh shadow and reflection caches after switching conditions.
    const control=sample(),plainCalls=renderer.info.render.calls;
    for(const [i,n] of stone.entries())[n.geometry,n.material]=before[i];
    let changed=0;
    for(let i=1;i<control.length;i+=4)if(Math.abs(control[i]-pixels[i])>5)changed++;
    finish={changed,calls,plainCalls,bytes:map.image.data.byteLength};
    if(!grass.visible || ground.material!==planted[1])throw Error('verge did not return');
    const countChanges=other=>{
      let count=0;
      for(let i=1;i<other.length;i+=4)if(Math.abs(other[i]-pixels[i])>5)count++;
      return count;
    };
    grass.visible=false;
    try {
      const blades=countChanges(sample());
      [ground.geometry,ground.material]=plainGround;
      const previousSide=ground.material.shadowSide;
      ground.material.shadowSide=planted[1].shadowSide;
      try {
        verge={blades,changed:countChanges(sample()),base:renderer.info.render.calls,calls,
          triangles:grass.geometry.attributes.position.count/3,bytes:planted[1].map.image.data.byteLength};
      } finally {ground.material.shadowSide=previousSide;}
    } finally {
      [ground.geometry,ground.material]=planted;
      grass.visible=true;
    }
  }
  return {eye,target,coverage,image,finish,verge};
}

function groveView(eye,target){
  const menu=document.querySelector('#visit-condition');
  menu.value='sunset';
  menu.dispatchEvent(new Event('change'));
  routeAudit.setView(eye,target);
  const {scene,renderer}=window.districtLens;
  const water=scene.getObjectsByProperty('isMesh',true).find(n=>n.material.userData?.seine);
  water.material.userData.seine.time.value=0;
  routeAudit.renderView();
  routeAudit.renderView();
  const trees=scene.getObjectByName('Cygnes grove');
  const report={eye,target,instances:trees.count,calls:renderer.info.render.calls,
    triangles:renderer.info.render.triangles,image:renderer.domElement.toDataURL()};
  const gl=renderer.getContext();
  function read(){
    const pixels=new Uint8Array(1280*720*4);
    gl.readPixels(0,0,1280,720,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return pixels;
  }
  const detailed=read();
  // Reset the selection, then render the same sun without advancing
  // the camera-dependent update. Keep the same detailed sun casters.
  for(const value of ['day','sunset']){
    menu.value=value;
    menu.dispatchEvent(new Event('change'));
  }
  if(trees.visible || trees.count)throw Error('tree selection was not cleared');
  water.material.userData.seine.time.value=0;
  routeAudit.renderView();
  routeAudit.renderView();
  const proxy=read();
  report.control=renderer.domElement.toDataURL();
  report.baseCalls=renderer.info.render.calls;
  report.baseTriangles=renderer.info.render.triangles;
  report.changed=0;
  for(let i=1;i<proxy.length;i+=4)if(Math.abs(proxy[i]-detailed[i])>5)report.changed++;
  return report;
}

// Diagnostics only. The one-pixel fences intentionally serialize
// submission, and must run after restoration of the main framebuffer.
function measureSun(renderer,river,render){
  const gl=renderer.getContext(),pixel=new Uint8Array(4);
  const stats={};
  for(const name of ['main','shadow','mirror'])stats[name]={ms:0,calls:0,triangles:0,meshes:{}};
  const direct=renderer.renderBufferDirect,shadow=renderer.shadowMap.render,mirror=river.onBeforeRender;
  let pass='main';
  function timed(name,fn,context,args){
    if(pass!=='main')return fn.apply(context,args);
    function fence(){
      if(renderer.getRenderTarget())throw Error('unexpected offscreen target');
      gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    }
    fence();
    const start=performance.now();
    pass=name;
    try{return fn.apply(context,args);}
    finally{
      pass='main';
      fence();
      stats[name].ms+=performance.now()-start;
    }
  }
  renderer.shadowMap.render=function(...args){return timed('shadow',shadow,this,args);};
  river.onBeforeRender=function(...args){return timed('mirror',mirror,this,args);};
  renderer.renderBufferDirect=function(...args){
    const row=stats[pass],node=args[4],info=renderer.info.render;
    const n=info.triangles,c=info.calls;
    const result=direct.apply(this,args);
    const tag=node.userData.name||node.name||node.material.name||'other';
    row.calls+=info.calls-c;
    row.triangles+=info.triangles-n;
    row.meshes[tag]=(row.meshes[tag]??0)+info.triangles-n;
    return result;
  };
  const start=performance.now();
  try{
    render();
    stats.main.ms=performance.now()-start-stats.shadow.ms-stats.mirror.ms;
    return stats;
  }finally{
    renderer.renderBufferDirect=direct;
    renderer.shadowMap.render=shadow;
    river.onBeforeRender=mirror;
  }
}

async function crownStart(){
  const result=await evaluate(`(async()=>{
    const menu=document.querySelector('#visit-condition');
    const {scene,renderer}=window.districtLens;
    const gl=renderer.getContext();
    if(menu.value==='sunset' || scene.getObjectByName('Cygnes grove'))throw Error('warm scene');
    routeAudit.setView([-32.45868474492279,-3.077,51.89180303743566],[-64,-1.92,85.57]);
    routeAudit.renderView();
    const pixels=new Uint8Array(1280*720*4);
    gl.readPixels(0,0,1280,720,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    let launch,lead,workers=0;
    if(${mode==='crown-ready'}){
      const Native=window.Worker;
      const ready=Promise.withResolvers();
      window.Worker=class extends Native{
        constructor(url,options){
          super(url,options);
          if(!String(url).endsWith('/cygnes-card-worker.js'))return;
          workers++;
          this.addEventListener('message',()=>ready.resolve());
          this.addEventListener('error',()=>ready.reject(Error('crown worker error')));
        }
      };
      const start=performance.now();
      try{
        menu.dispatchEvent(new Event('pointerenter'));
        menu.dispatchEvent(new Event('focus'));
        launch=performance.now()-start;
        const mapped=scene.getObjectsByProperty('isMesh',true).some(n=>n.userData.name==='visual/Eiffel-bank');
        if(mapped){
          if(workers)throw Error('duplicate bank worker');
          while(!scene.getObjectByName('Eiffel bank trees')){
            if(performance.now()-start>15000)throw Error('bank worker timed out');
            await new Promise(resolve=>setTimeout(resolve,10));
          }
        }else{
          if(workers!==1)throw Error('expected exactly one worker, got '+workers);
          await ready.promise;
        }
        // Let the production message callback consume the transfer.
        await new Promise(resolve=>setTimeout(resolve,0));
        lead=performance.now()-start;
      }finally{window.Worker=Native;}
    }
    const begin=performance.now();
    menu.value='sunset';
    menu.dispatchEvent(new Event('change'));
    const setup=performance.now()-begin;
    if(!scene.getObjectByName('Cygnes grove'))throw Error('missing grove');
    const river=scene.getObjectsByProperty('isMesh',true).find(n=>n.material.userData?.seine).material;
    river.userData.seine.time.value=0;
    const passes=[];
    const render=()=>{
      routeAudit.renderView();
      gl.readPixels(0,0,1280,720,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    };
    if(${mode==='crown-passes'}){
      const measure=${measureSun.toString()};
      const frame=()=>measure(renderer,river,render);
      passes.push(frame());
    }else render();
    const first=performance.now()-begin;
    const hash=await crypto.subtle.digest('SHA-256',pixels);
    if(passes.length){
      const measure=${measureSun.toString()};
      passes.push(measure(renderer,river,render));
    }
    const model=scene.getObjectByName('Cygnes grove').geometry;
    const {crownViews}=await import('/route/cygnes-cards.js');
    const repeats=[];
    for(let i=0;i<5;i++){
      const at=performance.now(),{map}=crownViews(model);
      repeats.push(performance.now()-at);
      map.dispose();
    }
    return {workers,launch,lead,setup,first,passes,repeats,image:Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')};
  })()`);
  console.log(JSON.stringify({digest,...result},null,2));
  assert(result.first>=result.setup && result.setup>0);
  if(mode==='crown-passes'){
    const [initial,repeat]=result.passes;
    for(const pass of ['shadow','mirror']){
      assert(initial[pass].calls>0 && initial[pass].triangles>0);
      assert.equal(repeat[pass].calls,0);
    }
    assert.equal(initial.main.calls,repeat.main.calls);
    assert.equal(initial.main.triangles,repeat.main.triangles);
  }
}

function motionFrame(eye,target,preset,walk){
  const menu=document.querySelector('#visit-condition');
  const {scene,renderer}=window.districtLens;
  menu.value=preset;
  menu.dispatchEvent(new Event('change'));
  routeAudit.setView(eye,target);
  const water=scene.getObjectsByProperty('isMesh',true).find(n=>n.material.userData?.seine);
  const state=water.material.userData.seine;
  if(state.time.value!==0)throw Error('moving wave phase');
  // Direct probe draws replace the observed camera. Use the actual visit
  // camera only after setView has rendered this particular eye.
  const view=window.districtLens.camera.clone(),gl=renderer.getContext();
  if(view.position.distanceTo(view.position.clone().fromArray(eye))>1e-6)throw Error('wrong motion eye');
  const measuredEye=view.position.toArray();
  const origin=view.position.clone(),step=1.4/60;
  const mode=state.motion;
  function draw(distance,read=false,lateral=false){
    view.position.copy(origin);
    view.position.x+=distance*(lateral ? .84040900428 : .54195267831);
    view.position.z+=distance*(lateral ? -.54195267831 : .84040900428);
    const before=state.refreshes;
    renderer.render(scene,view);
    const pixels=read?new Uint8Array(1280*720*4):null;
    if(read)gl.readPixels(0,0,1280,720,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return {pixels,fresh:state.refreshes-before,calls:renderer.info.render.calls};
  }
  function delta(a,b){
    let n=0,sum=0,peak=0;
    for(let i=0;i<a.length;i+=4){
      const r=Math.abs(a[i]-b[i]),g=Math.abs(a[i+1]-b[i+1]),z=Math.abs(a[i+2]-b[i+2]);
      const largest=Math.max(r,g,z);
      if(largest>5)n++;
      sum+=r+g+z;
      peak=Math.max(peak,largest);
    }
    return {n,peak,mean:sum/(1280*720*3)};
  }
  const tests=[];
  for(const [distance,lateral] of [[step,false],[-step,false],[.0249,false],[-.0249,true],[.0249,true]]){
    const variants=[];
    for(const method of ['anchor','ray']){
      state.motion=method;
      state.dirty=true;
      draw(0);
      variants.push(draw(distance,true,lateral));
    }
    state.dirty=true;
    const exact=draw(distance,true,lateral);
    tests.push(variants.map(v=>({...delta(v.pixels,exact.pixels),fresh:v.fresh})));
  }
  state.motion=mode;
  let frames,guards;
  if(walk){
    frames=[];
    state.motion='full';
    state.dirty=true;
    const reference=Array.from({length:8},(_,i)=>draw(step*i,true));
    state.motion=mode;
    state.dirty=true;
    for(let i=0;i<8;i++){
      const {fresh,calls,pixels}=draw(step*i,true);
      frames.push({fresh,calls,baseline:reference[i].calls,...delta(pixels,reference[i].pixels)});
    }
    guards={stop:draw(step*7).fresh};
    state.dirty=true;
    draw(0);
    guards.distance=draw(.039,false,true).fresh;
    state.motion='full';
    draw(0);
    guards.full=draw(.001,false,true).fresh;
    state.motion=mode;
    view.rotateY(.001);
    guards.yaw=draw(.002).fresh;
    view.zoom=1.01;
    view.updateProjectionMatrix();
    guards.zoom=draw(.003).fresh;
    origin.y+=.001;
    guards.height=draw(.004).fresh;
    state.time.value=.25;
    guards.expired=draw(.005).fresh;
    state.time.value=0;
  }
  return {mode,eye:measuredEye,tests,frames,guards};
}

async function riverMotion(){
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  const views={},centre=[507.688,0,-286.7];
  for(const [name,eye,target,preset='night'] of [
    ['spawn',[52.63806,.788,66.06312],centre],
    ['deck',[26.62,1,20.52],centre],
    ['rain',[26.62,1,20.52],centre,'night-rain'],
    ['land',[-109.825,1.05,-87.966],[-110.2,5,-100.43]],
    ['low',[48,-3.6,20],centre],
  ]){
    const args=JSON.stringify([eye,target,preset,name==='deck']);
    views[name]=await evaluate('('+motionFrame.toString()+')(...'+args+')');
  }
  console.log(JSON.stringify({digest,views},null,2));
  for(const v of Object.values(views))for(const pair of v.tests){
    for(const sample of pair)assert.equal(sample.fresh,v===views.low?1:0);
    const selected=pair[v.mode==='ray'?1:0];
    assert(selected.mean<.1&&selected.n<=.003*1280*720);
  }
  const {frames,guards}=views.deck;
  assert(Object.values(guards).every(v=>v===1));
  assert(frames.every(f=>f.mean<.1&&f.n<=.003*1280*720));
  assert(frames.reduce((sum,f)=>sum+f.calls,0)<=.8*frames.reduce((sum,f)=>sum+f.baseline,0));
}

function waterFrame(eye,target,preset){
  const menu=document.querySelector('#visit-condition');
  const {scene,renderer}=window.districtLens;
  const meshes=scene.getObjectsByProperty('isMesh',true);
  const tower=meshes.find(n=>n.userData.sourceId==='Q243');
  const water=meshes.find(n=>n.userData.sourceId==='SURF_EAU0000000000144775');
  const gl=renderer.getContext();
  function select(value){
    menu.value=value;
    menu.dispatchEvent(new Event('change'));
  }
  function capture(){
    routeAudit.renderView();
    const pixels=new Uint8Array(1280*720*4);
    gl.readPixels(0,0,1280,720,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return {pixels,image:renderer.domElement.toDataURL(),calls:renderer.info.render.calls};
  }
  function count(a,b){
    let n=0;
    for(let i=0;i<a.pixels.length;i+=4)
      if([0,1,2].some(k=>Math.abs(a.pixels[i+k]-b.pixels[i+k])>5))n++;
    return n;
  }
  select('day');
  routeAudit.setView(eye,target);
  const day=capture(),plain=water.material,order=water.renderOrder;
  select(preset);
  routeAudit.setView(eye,target);
  const rain=scene.getObjectByName('visit-rain');
  const columns=rain?.visible?rain.userData.rainColumns:0;
  const mirror=water.material,state=mirror.userData.seine;
  if(!state||state.time.value!==0)throw Error('missing fixed water phase');
  const before=state.refreshes;
  state.dirty=true;
  const fresh=capture(),warm=capture();
  const refreshes=state.refreshes-before;
  // Regenerate the mirror with the landmark hidden. Show the landmark
  // in the main view again, retaining the modified mirror for one frame.
  tower.visible=false;
  state.dirty=true;
  try {routeAudit.renderView();} finally {tower.visible=true;}
  const blank=capture();
  water.material=plain;
  water.renderOrder=order;
  const flat=capture();
  water.material=mirror;
  water.renderOrder=1;
  select(preset==='night'?'night-rain':'night');
  const dirty=state.dirty;
  routeAudit.setView([eye[0]+1,eye[1],eye[2]],target);
  const moved=state.refreshes;
  routeAudit.setView(eye,target);
  const motion=state.refreshes-moved;
  select('day');
  routeAudit.setView(eye,target);
  const restored=capture();
  return {image:warm.image,control:flat.image,omitted:blank.image,columns,changed:count(warm,flat),
    landmark:count(warm,blank),refreshes,motion,dirty,cached:fresh.image===warm.image,
    calls:[flat.calls,fresh.calls,warm.calls],restored:day.image===restored.image&&
      water.material===plain&&water.renderOrder===order};
}

async function nightWater(){
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  const views={},centre=[507.688,0,-286.7];
  for(const [name,eye,target,preset='night'] of [
    ['spawn',[52.63806,.788,66.06312],centre],
    ['deck',[26.62,1,20.52],centre],
    ['low',[48,-3.6,20],centre],
    ['rain',[26.62,1,20.52],centre,'night-rain'],
    ['land',[-109.825,1.05,-87.966],[-110.2,5,-100.43]],
  ]){
    const row=await evaluate('('+waterFrame.toString()+')(...'+JSON.stringify([eye,target,preset])+')');
    for(const kind of ['image','control','omitted']){
      const bytes=Buffer.from(row[kind].split(',')[1],'base64');
      await writeFile(join(output,name+'-'+kind+'.png'),bytes);
      row[kind]=createHash('sha256').update(bytes).digest('hex');
    }
    views[name]=row;
  }
  console.log(JSON.stringify({digest,views},null,2));
  for(const row of Object.values(views)){
    assert(row.restored&&row.cached&&row.dirty&&row.calls[0]===row.calls[2]);
    if(row.changed>0)assert(row.refreshes===1&&row.motion===1);
  }
  assert.equal(views.land.landmark,0);
  assert(views.rain.columns>0&&views.deck.image!==views.rain.image);
  assert(Math.max(views.spawn.landmark,views.deck.landmark,views.low.landmark)>250);
}

function beaconFrame(eye,target,preset){
  const menu=document.querySelector('#visit-condition');
  const {scene,renderer}=window.districtLens;
  const tower=scene.getObjectsByProperty('isMesh',true).find(n=>n.userData.sourceId==='Q243');
  const gl=renderer.getContext();
  function select(value){
    menu.value=value;
    menu.dispatchEvent(new Event('change'));
    routeAudit.setView(eye,target);
  }
  function capture(){
    routeAudit.renderView();
    const pixels=new Uint8Array(1280*720*4);
    gl.readPixels(0,0,1280,720,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return {pixels,image:renderer.domElement.toDataURL(),calls:renderer.info.render.calls,
      points:scene.getObjectsByProperty('isPointLight',true).filter(n=>n.visible).length};
  }
  select('day');
  const original=tower.material,day=capture();
  select(preset);
  const lit=tower.material;
  const bytes=tower.geometry.attributes.uv1.array.byteLength+lit.emissiveMap.image.data.byteLength;
  const full=capture();
  const amber=original.clone();
  amber.emissive.setRGB(.28,.11,.025);
  tower.material=amber;
  const flat=capture();
  tower.material=original;
  const off=capture();
  tower.visible=false;
  const sky=capture();
  tower.visible=true;
  amber.dispose();
  tower.material=lit;
  select('day');
  const restored=tower.material===original&&day.image===capture().image;
  const samples=[off,flat,full].map(()=>({sum:0,squares:0,contrast:0,clipped:0}));
  let count=0,outside=0;
  for(let i=0;i<sky.pixels.length;i+=4){
    const luma=frame=>.2126*frame.pixels[i]+.7152*frame.pixels[i+1]+.0722*frame.pixels[i+2];
    const background=luma(sky);
    if(luma(flat)===background&&luma(off)===background&&luma(full)!==background)outside++;
    if(Math.abs(flat.pixels[i]-sky.pixels[i])<20)continue;
    count++;
    [off,flat,full].forEach((frame,k)=>{
      const y=luma(frame),s=samples[k];
      s.sum+=y;s.squares+=y*y;s.contrast+=Math.abs(y-background);
      if(frame.pixels[i]===255)s.clipped++;
    });
  }
  const metrics=samples.map(s=>({mean:s.sum/count,contrast:s.contrast/count,
    spread:Math.sqrt(s.squares/count-(s.sum/count)**2),clipped:s.clipped}));
  return {count,metrics,outside,bytes,restored,calls:[sky.calls,off.calls,flat.calls,full.calls],
    points:[off.points,full.points],unlit:off.image,uniform:flat.image,lit:full.image};
}

async function beacon(){
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  const views={},centre=[507.688,150,-286.7];
  for(const [key,eye,target,preset='night'] of [
    ['bridge',[52.63806,.788,66.06312],centre],
    ['avenue',[-109.825,1.05,-87.966],[-86.65,.1,-114.213]],
    ['above',[0,600,0],centre],
    ['rain',[-109.825,1.05,-87.966],[-86.65,-1.7,-114.213],'night-rain'],
  ]){
    const row=await evaluate('('+beaconFrame.toString()+')(...'+JSON.stringify([eye,target,preset])+')');
    for(const kind of ['unlit','uniform','lit']){
      const bytes=Buffer.from(row[kind].split(',')[1],'base64');
      await writeFile(join(output,key+'-'+kind+'.png'),bytes);
      row[kind]=createHash('sha256').update(bytes).digest('hex');
    }
    views[key]=row;
  }
  console.log(JSON.stringify({digest,views},null,2));
  for(const row of Object.values(views)){
    const [off,flat,lit]=row.metrics;
    assert(row.restored&&row.count>1000&&row.outside===0&&row.bytes<96*1024);
    assert(row.calls.slice(1).every(n=>n===row.calls[0]+1)&&row.points[0]===row.points[1]);
    assert(lit.contrast>off.contrast+25&&lit.spread>flat.spread+10&&lit.clipped<row.count*.01);
  }
}

function highlightFrame(eye,target){
  const menu=document.querySelector('#visit-condition');
  const {scene,renderer,camera}=window.districtLens;
  const gl=renderer.getContext();
  renderer.debug.onShaderError=(ctx,program,vertex,fragment)=>{
    throw Error(ctx.getShaderInfoLog(fragment)||ctx.getShaderInfoLog(vertex)||ctx.getProgramInfoLog(program));
  };
  function select(preset){
    menu.value=preset;
    menu.dispatchEvent(new Event('change'));
    routeAudit.setView(eye,target);
  }
  function capture(){
    routeAudit.renderView();
    const pixels=new Uint8Array(1280*720*4);
    gl.readPixels(0,0,1280,720,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return {pixels,image:renderer.domElement.toDataURL(),calls:renderer.info.render.calls,
      lights:scene.getObjectsByProperty('isPointLight',true).filter(n=>n.visible).length};
  }
  select('day');
  const original=capture();
  select('night-rain');
  const road=scene.getObjectsByProperty('isMesh',true).find(n=>n.userData.name==='visual/Passy-avenue');
  const {strength,lamps,variation}=road.material.userData.passyHighlights;
  if(!scene.getObjectByName('visit-rain').visible)throw Error('missing rain');
  strength.value=0;
  const baseline=capture();
  strength.value=1;
  variation.value=0;
  const smooth=capture();
  variation.value=1;
  const lit=capture();
  function textureStats(frame){
    let clipped=0,gradient=0,count=0;
    for(let i=4;i<frame.pixels.length;i+=4){
      if(smooth.pixels[i]-baseline.pixels[i]<=25||i%5120===0)continue;
      if(frame.pixels[i]===255)clipped++;
      gradient+=Math.abs((frame.pixels[i]-baseline.pixels[i])-(frame.pixels[i-4]-baseline.pixels[i-4]));
      count++;
    }
    return {clipped,gradient:gradient/count,count};
  }
  const probes=[];
  for(const [id,p] of lamps.entries()){
    const virtual=p.clone();
    virtual.y=-1.3-p.y;
    virtual.project(camera);
    if(Math.max(Math.abs(virtual.x),Math.abs(virtual.y),Math.abs(virtual.z))>=1)continue;
    probes.push({id,x:Math.floor((1+virtual.x)*640),y:Math.floor((1+virtual.y)*360),gain:0});
  }
  let changed=0,energy=0,moment=0;
  for(let i=0;i<lit.pixels.length;i+=4){
    const gain=lit.pixels[i]-baseline.pixels[i];
    if(gain<=5)continue;
    const x=(i/4)%1280,y=Math.floor(i/5120);
    changed++;
    moment+=x*gain;
    energy+=gain;
    for(const p of probes)if((x-p.x)**2+(y-p.y)**2<=64)p.gain=Math.max(p.gain,gain);
  }
  select('day');
  return {image:lit.image,control:baseline.image,smooth:smooth.image,
    flat:textureStats(smooth),grain:textureStats(lit),changed,centre:moment/energy,probes,
    calls:[baseline.calls,lit.calls],lights:[baseline.lights,lit.lights],
    restored:original.image===capture().image};
}

async function highlights(){
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  const views={};
  for(const [key,eye,target] of [
    ['west',[-109.825,1.05,-87.966],[-86.65,-1.7,-114.213]],
    ['east',[-108.289,1.05,-86.685],[-85.114,-1.7,-112.932]],
    ['above',[-70.72,40,-78.677],[-96.26,0,-102.696]],
  ]){
    const row=await evaluate('('+highlightFrame.toString()+')(...'+JSON.stringify([eye,target])+')');
    for(const kind of ['image','control','smooth']){
      const bytes=Buffer.from(row[kind].split(',')[1],'base64');
      await writeFile(join(output,key+'-'+kind+'.png'),bytes);
      row[kind]=createHash('sha256').update(bytes).digest('hex');
    }
    views[key]=row;
  }
  console.log(JSON.stringify({digest,views},null,2));
  for(const [key,row] of Object.entries(views)){
    assert(row.restored&&row.calls[0]===row.calls[1]&&row.lights[0]===row.lights[1]);
    if(key!=='above')assert(row.changed>1000&&row.probes.some(p=>p.gain>10));
  }
  assert(Math.abs(views.west.centre-views.east.centre)>10);
}

function weatherFrame(eye,target,preset){
  const menu=document.querySelector('#visit-condition');
  const {scene,renderer}=window.districtLens;
  menu.value=preset;
  menu.dispatchEvent(new Event('change'));
  routeAudit.setView(eye,target);
  const meshes=scene.getObjectsByProperty('isMesh',true);
  const street=meshes.find(n=>n.userData.name==='visual/Passy-avenue');
  const blocks=meshes.find(n=>n.userData.name==='visual/Passy-blocks');
  const rain=scene.getObjectByName('visit-rain');
  const gl=renderer.getContext();
  routeAudit.renderView();
  const pixels=new Uint8Array(1280*720*4);
  gl.readPixels(0,0,1280,720,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  let dark=0,bright=0;
  for(let i=0;i<pixels.length;i+=4){
    const luma=.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2];
    if(luma<15)dark++;
    if(luma>150)bright++;
  }
  return {image:renderer.domElement.toDataURL(),calls:renderer.info.render.calls,
    lamps:scene.getObjectsByProperty('isPointLight',true).filter(n=>n.visible).length,
    columns:rain?.visible?rain.userData.rainColumns:0,roughness:street?.material.roughness,
    street:street?.material.userData.passy,blocks:blocks?.material.userData.passy,dark,bright};
}

function sunFrame(eye,target,preset){
  const menu=document.querySelector('#visit-condition');
  const {scene,renderer}=window.districtLens;
  menu.value=preset;
  menu.dispatchEvent(new Event('change'));
  routeAudit.setView(eye,target);
  const shadow=scene.children.find(n=>n.isDirectionalLight).shadow;
  const gl=renderer.getContext();
  const read=()=>{
    const pixels=new Uint8Array(1280*720*4);
    gl.readPixels(0,0,1280,720,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return pixels;
  };
  const water=scene.getObjectsByProperty('isMesh',true).find(n=>n.material.userData?.seine);
  const draw=()=>routeAudit.renderView();
  function strength(value){
    shadow.intensity=value;
    if(water)water.material.userData.seine.dirty=true;
  }
  draw();
  const result={image:renderer.domElement.toDataURL(),calls:renderer.info.render.calls};
  if(preset!=='sun')return result;
  if(!water)throw Error('missing S6 mirror');
  const lit=read();
  window.s6SunMap??=shadow.map;
  result.sameMap=shadow.map===window.s6SunMap;
  const mirror=water.material.userData.seine;
  result.map=[shadow.map.width,shadow.map.height];
  let depthPasses=0;
  const original=shadow.updateMatrices;
  shadow.updateMatrices=function(...args){depthPasses++;return original.apply(this,args);};
  try{
    const previous=mirror.refreshes;
    draw();
    result.steadyRefreshes=mirror.refreshes-previous;
    strength(0);
    draw();
    result.controlRefreshCalls=renderer.info.render.calls;
    draw();
    const flat=read();
    result.control=renderer.domElement.toDataURL();
    result.controlCalls=renderer.info.render.calls;
    let darker=0,black=0;
    for(let i=0;i<lit.length;i+=4){
      if(Math.max(flat[i]-lit[i],flat[i+1]-lit[i+1],flat[i+2]-lit[i+2])>5)darker++;
      if(.2126*lit[i]+.7152*lit[i+1]+.0722*lit[i+2]<15)black++;
    }
    result.darker=darker;
    result.black=black;
    strength(1);
    draw();
    result.sunRefreshCalls=renderer.info.render.calls;
    draw();
    result.repeat=renderer.domElement.toDataURL()===result.image;
    result.depthPasses=depthPasses;
  }finally{shadow.intensity=1;shadow.updateMatrices=original;}
  return result;
}

async function weather(s6=false){
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  const views={};
  const poses=s6?[
    ['close',[132.918,1.772,142.153],[123.409,1.772,152.932]],
    ['mid',[-55.752,.512,-102.019],[-110.2,5,-100.43]],
    ['above',[81,120,61],[-76,0,-94]],
  ]:[
    ['close',[-109.825,1.05,-87.966],[-110.2,5,-100.43]],
    ['mid',[-109.825,1.05,-87.966],[-86.65,.1,-114.213]],
    ['above',[-70.72,40,-78.677],[-96.26,0,-102.696]],
  ];
  for(const [name,eye,target] of poses){
    const rows=views[name]={};
    const sun=mode==='s6-sun';
    for(const preset of sun?['day','sun','sunset','again','restore']:['day','rain','night','restore']){
      const args=[eye,target,preset==='restore'?'day':preset==='again'?'sun':preset];
      const row=await evaluate('('+(sun?sunFrame:weatherFrame).toString()+')(...'+JSON.stringify(args)+')');
      if(row.control){
        const bytes=Buffer.from(row.control.split(',')[1],'base64');
        if(preset==='sun')await writeFile(join(output,name+'-control.png'),bytes);
        row.control=createHash('sha256').update(bytes).digest('hex');
      }
      const bytes=Buffer.from(row.image.split(',')[1],'base64');
      row.image=createHash('sha256').update(bytes).digest('hex');
      if(preset!=='restore')await writeFile(join(output,name+'-'+preset+'.png'),bytes);
      rows[preset]=row;
    }
  }
  console.log(JSON.stringify({digest,views},null,2));
  for(const [name,row] of Object.entries(views)){
    assert.deepEqual(row.day,row.restore);
    if(!row.sun)continue;
    assert.deepEqual(row.sun,row.again);
    assert.deepEqual(row.sun.map,[2048,2048]);
    assert.equal(row.sun.depthPasses,0);
    assert.equal(row.sun.steadyRefreshes,0);
    assert(row.sun.sameMap);
    assert.equal(row.sun.calls,row.sun.controlCalls);
    assert.equal(row.sun.sunRefreshCalls,row.sun.controlRefreshCalls);
    assert(row.sun.repeat);
    if(name!=='above')assert(row.sun.darker>=10000&&row.sun.black<=9216,name);
  }
}

function passyView(eye,target,condition,layer){
  const menu=document.querySelector('#visit-condition');
  menu.value=condition;
  menu.dispatchEvent(new Event('change'));
  routeAudit.setView(eye,target);
  const {scene,renderer}=window.districtLens;
  const meshes=scene.getObjectsByProperty('isMesh',true);
  const avenue=meshes.find(n=>n.userData.name===layer);
  const water=meshes.find(n=>n.material.userData?.seine)?.material.userData.seine;
  const gl=renderer.getContext();
  function capture(visible){
    avenue.visible=visible;
    scene.children.find(n=>n.isDirectionalLight).shadow.needsUpdate=true;
    if(water){water.time.value=0;water.dirty=true;}
    routeAudit.renderView();
    routeAudit.renderView();
    const pixels=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
    gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return {pixels,image:renderer.domElement.toDataURL(),calls:renderer.info.render.calls};
  }
  const a=capture(false),b=capture(true);
  let changed=0;
  for(let i=0;i<a.pixels.length;i+=4){
    for(let k=i;k<i+3;k++)if(Math.abs(a.pixels[k]-b.pixels[k])>5){changed++;break;}
  }
  return {changed,calls:b.calls,baseCalls:a.calls,control:a.image,image:b.image};
}

async function passy(){
  const views={};
  for(const [name,eye,target,condition='day'] of [
    ['street',[-109.825,1.05,-87.966],[-86.65,.1,-114.213]],
    ['sunset',[-109.825,1.05,-87.966],[-86.65,.1,-114.213],'sunset'],
    ['above',[-70.72,40,-78.677],[-96.26,0,-102.696]],
    ['bridge',[-34.117,1,-52.988],[-96.26,0,-102.696]],
    ...(mode==='blocks'?[
      ['eaux',[-99.58,1.05,-92.47],[-123.33,-.55,-112.23],'sunset'],
      ['shops',[-109.825,1.05,-87.966],[-110.2,5,-100.43],'sunset']]:[]),
  ]){
    const row=await evaluate('('+passyView.toString()+')(...'+JSON.stringify([eye,target,condition,'visual/Passy-'+(mode==='blocks'?'blocks':'avenue')])+')');
    for(const key of ['image','control']){
      const bytes=Buffer.from(row[key].split(',')[1],'base64');
      await writeFile(join(output,'passy-'+name+(key==='control'?'-control':'')+'.png'),bytes);
      row[key]=createHash('sha256').update(bytes).digest('hex');
    }
    views[name]=row;
  }
  console.log(JSON.stringify({digest,views},null,2));
  for(const row of Object.values(views)){
    assert.equal(row.calls,row.baseCalls+1);
    assert(row.changed>0);
  }
}

function sunOrderView(eye,target){
  const menu=document.querySelector('#visit-condition');
  const {scene,renderer}=window.districtLens;
  const water=scene.getObjectsByProperty('isMesh',true).find(n=>n.userData.sourceId==='SURF_EAU0000000000144775');
  function select(value){
    menu.value=value;
    menu.dispatchEvent(new Event('change'));
  }
  select('day');
  const order=water.renderOrder;
  select('sunset');
  if(eye)routeAudit.setView(eye,target);
  const sky=scene.getObjectByName('bridge-sky'),state=water.material.userData.seine;
  const waterOrder=water.renderOrder;
  const direct=renderer.renderBufferDirect,gl=renderer.getContext();
  function read(){
    const pixels=new Uint8Array(1280*720*4);
    gl.readPixels(0,0,1280,720,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return pixels;
  }
  function delta(a,b){
    let n=0;
    for(let i=0;i<a.length;i+=4)if(a[i]!==b[i] || a[i+1]!==b[i+1] || a[i+2]!==b[i+2])n++;
    return n;
  }
  function capture(original){
    water.renderOrder=original?order:waterOrder;
    const counts={sky:0,water:0};
    renderer.renderBufferDirect=function(...args){
      const key=args[4]===water?'water':args[4]===sky?'sky':null;
      if(!key || renderer.getRenderTarget())return direct.apply(this,args);
      const before=read();
      const result=direct.apply(this,args);
      counts[key]+=delta(before,read());
      return result;
    };
    state.time.value=0;
    state.dirty=true;
    routeAudit.renderView();
    counts.calls=renderer.info.render.calls;
    counts.triangles=renderer.info.render.triangles;
    return {counts,pixels:read()};
  }
  try{
    // Warm the fixed map once. Both measured draws still refresh the mirror.
    routeAudit.renderView();
    const before=capture(true),after=capture(false);
    const changed=delta(before.pixels,after.pixels);
    const access=scene.getObjectsByProperty('isMesh',true).some(n=>n.userData.name==='collider/cygnes');
    return {eye,target,access,before:before.counts,after:after.counts,changed};
  }finally{
    renderer.renderBufferDirect=direct;
    water.renderOrder=waterOrder;
    select('day');
    if(water.renderOrder!==order)throw Error('water order retained');
  }
}

async function sunOrder(){
  const views={};
  for(const [name,eye,target] of [
    ['admission',null,null],
    ['path',[-32.45868474492279,-3.077,51.89180303743566],[-64,-1.92,85.57]],
    ['river',[58.6,12,30],[91,-2,82]],
    ['low',[58.6,-3.2,30],[91,-2,82]],
    ['skyline',[81,68,61],[136,16,143]],
    ['bridge',[-.7,.518,17.2],[-12.7,-4.1,30.9]],
  ]){
    views[name]=await evaluate('('+sunOrderView.toString()+')(...'+JSON.stringify([eye,target])+')');
  }
  console.log(JSON.stringify({digest,views},null,2));
  for(const {before,after,changed} of Object.values(views)){
    assert.equal(before.calls,after.calls);
    assert.equal(before.triangles,after.triangles);
    assert.equal(changed,0);
    assert.equal(before.sky,after.sky);
    assert(after.water<=before.water);
  }
  assert(views.river.after.water<views.river.before.water);
  assert(views.bridge.after.water<views.bridge.before.water);
  if(views.path.access)assert(views.path.after.water<views.path.before.water);
  else assert.equal(views.path.after.water,views.path.before.water);
}

function crownFrame(eye,target){
  const menu=document.querySelector('#visit-condition');
  const {scene,renderer}=window.districtLens;
  const ground=scene.getObjectsByProperty('isMesh',true).find(n=>n.userData.name==='visual/Cygnes');
  function select(value){
    menu.value=value;
    menu.dispatchEvent(new Event('change'));
  }
  select('day');
  const solid=ground.geometry.clone();
  routeAudit.setView(eye,target);
  select('sunset');
  const cards=ground.geometry,first=ground.userData.treesFirst*3;
  const water=scene.getObjectsByProperty('isMesh',true).find(n=>n.material.userData?.seine);
  water.material.userData.seine.time.value=0;
  const casters=scene.getObjectByName('Cygnes tree shadows');
  const count=casters.count,mask=casters.layers.mask,receive=casters.receiveShadow;
  const drawRange={...cards.drawRange};
  for(const key of ['groveSlot','crownLayer','uv']){
    const attr=cards.attributes[key].clone();
    for(let i=first;i<solid.index.count;i++){
      const id=solid.index.getX(i);
      if(key==='uv')attr.setXY(id,0,0);
      else attr.setX(id,0);
    }
    solid.setAttribute(key,attr);
  }
  const images={},draws={},gl=renderer.getContext();
  function read(name){
    routeAudit.renderView();
    const pixels=new Uint8Array(1280*720*4);
    gl.readPixels(0,0,1280,720,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    if(name){
      images[name]=renderer.domElement.toDataURL();
      draws[name]=[renderer.info.render.calls,renderer.info.render.triangles];
    }
    return pixels;
  }
  try{
    cards.setDrawRange(0,first);
    // Warm both caches without the eight test roots in the reflection.
    // Keep the 41 fixed shadow casters for every view.
    water.material.userData.seine.dirty=true;
    routeAudit.renderView();
    if(count!==41)throw Error('unexpected caster count');
    const empty=read();
    solid.setDrawRange(0,first+8*92*3);
    ground.geometry=solid;
    const old=read('solid');
    ground.geometry=cards;
    cards.setDrawRange(0,first+8*18);
    const next=read('cards');
    cards.setDrawRange(0,first);
    casters.layers.enable(0);
    casters.count=8;
    casters.receiveShadow=true;
    const reference=read('reference');
    function score(pixels){
      let error=0,intersection=0,union=0,missing=0,extra=0;
      for(let i=0;i<empty.length;i+=4){
        let ref=false,hit=false;
        for(let j=i;j<i+3;j++){
          ref ||= Math.abs(reference[j]-empty[j])>5;
          hit ||= Math.abs(pixels[j]-empty[j])>5;
          error+=Math.abs(pixels[j]-reference[j]);
        }
        intersection+=Number(ref && hit);
        union+=Number(ref || hit);
        missing+=Number(ref && !hit);
        extra+=Number(hit && !ref);
      }
      return {mean:error/(1280*720*3),iou:intersection/union,missing,extra};
    }
    return {eye,target,draws,solid:score(old),cards:score(next),images};
  }finally{
    ground.geometry=cards;
    water.material.userData.seine.dirty=true;
    cards.setDrawRange(drawRange.start,drawRange.count);
    casters.count=count;
    casters.layers.mask=mask;
    casters.receiveShadow=receive;
    solid.dispose();
  }
}

async function crowns(){
  const views={};
  for(const [name,eye,target] of [
    ['axial',[-32.45868474492279,-3.077,51.89180303743566],[-64,-1.92,85.57]],
    ['oblique',[-24,2.4,78],[-61,1,80]],
  ]){
    const row=await evaluate('('+crownFrame.toString()+')(...'+JSON.stringify([eye,target])+')');
    for(const [kind,image] of Object.entries(row.images)){
      const bytes=Buffer.from(image.split(',')[1],'base64');
      await writeFile(join(output,name+'-'+kind+'.png'),bytes);
      row.images[kind]=createHash('sha256').update(bytes).digest('hex');
    }
    views[name]=row;
  }
  console.log(JSON.stringify({digest,views},null,2));
  for(const {draws} of Object.values(views)){
    assert.equal(draws.cards[0],draws.solid[0]);
    assert.equal(draws.solid[1]-draws.cards[1],8*(92-6));
    assert.equal(draws.reference[1]-draws.cards[1],8*(20143-6));
  }
  for(const {cards,solid} of Object.values(views)){
    assert(cards.mean<solid.mean);
    assert(cards.iou>solid.iou);
  }
}

function thresholdFrame(distance){
  const menu=document.querySelector('#visit-condition');
  if(menu.value!=='sunset'){
    menu.value='sunset';
    menu.dispatchEvent(new Event('change'));
  }
  // Root 8 and tangent of the mapped straight. Keep a fixed view direction.
  const length=Math.hypot(-102.029399,108.93832);
  const u=-102.029399/length,v=108.93832/length;
  const along=Math.sqrt(distance**2-5.35**2-1.693**2);
  const eye=[-49.5002556+5.35*v-along*u,-3.077,62.2609406-5.35*u-along*v];
  const target=[eye[0]+u,eye[1]+.025,eye[2]+v];
  const {scene,renderer}=window.districtLens;
  const trees=scene.getObjectByName('Cygnes grove');
  let shadowDraws=0;
  const casters=scene.getObjectByName('Cygnes tree shadows');
  const banks=scene.getObjectByName('Cygnes bank shadow');
  const ground=scene.getObjectsByProperty('isMesh',true).find(n=>n.userData.name==='visual/Cygnes');
  if(ground.castShadow || trees.castShadow)throw Error('double casting');
  let bankDraws=0;
  banks.onBeforeShadow=()=>bankDraws++;
  casters.onBeforeShadow=()=>shadowDraws++;
  if(!window.lastGrove)scene.children.find(n=>n.isDirectionalLight).shadow.needsUpdate=true;
  routeAudit.setView(eye,target);
  const water=scene.getObjectsByProperty('isMesh',true).find(n=>n.material.userData?.seine);
  water.material.userData.seine.time.value=0;
  routeAudit.renderView();
  routeAudit.renderView();
  const gl=renderer.getContext(),pixels=new Uint8Array(1280*720*4);
  gl.readPixels(0,0,1280,720,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  let changed=0;
  if(window.lastGrove)for(let i=1;i<pixels.length;i+=4)
    if(Math.abs(window.lastGrove[i]-pixels[i])>5)changed++;
  window.lastGrove=pixels;
  let contrast;
  if(distance===19.98){
    let sum=0,squares=0;
    const count=1280*240;
    for(let i=1;i<count*4;i+=4){
      sum+=pixels[i];
      squares+=pixels[i]*pixels[i];
    }
    contrast=Math.sqrt(squares/count-(sum/count)**2);
  }
  return {distance,eye,contrast,instances:trees.count,changed,shadowDraws,bankDraws,casters:casters.count,calls:renderer.info.render.calls,
    triangles:renderer.info.render.triangles,image:renderer.domElement.toDataURL()};
}

async function transition(){
  const samples=[];
  for(const distance of [20.02,19.98,19.89,19.85,19.64,19.60,19.14,19.10,18.64,18.60,18.14,18.10,18.02,17.98,17.64,17.60,17.14,17.10,16.64,16.60,16.39,16.35,16.14,16.10,16.02,15.98]){
    const row=await evaluate('('+thresholdFrame.toString()+')('+distance+')');
    const bytes=Buffer.from(row.image.split(',')[1],'base64');
    await writeFile(join(output,'tree-'+distance+'.png'),bytes);
    row.image=createHash('sha256').update(bytes).digest('hex');
    samples.push(row);
  }
  console.log(JSON.stringify({digest,samples},null,2));
  assert.equal(samples[0].instances,0);
  assert(samples.slice(1).every(row=>row.instances===2));
  // Original abrupt 20.02 -> 19.98 m reference, pinned camera and GLB.
  assert(samples[1].changed<348524/2);
  assert(samples[1].contrast>=30.588*.95);
  assert.equal(samples[0].casters,41);
  const crossings=[3,5,7,9,11,15,17,19,21];
  assert(crossings.reduce((sum,i)=>sum+samples[i].changed,0)<1866071);
  for(const [i,row] of samples.entries()){
    assert.equal(row.casters,samples[0].casters);
    assert.equal(row.shadowDraws,Number(i===0));
    assert.equal(row.bankDraws,Number(i===0));
  }
  for(let i=1;i<samples.length;i+=2){
    const row=samples[i];
    assert(row.changed<263000);
  }
}

async function grove(){
  const views={};
  for(const [name,eye,target] of [
    ['walk',[-66,-3.077,87.7],[-110,-2.1,134.7]],
    ['reach',[-336.72,-3.077,376.67],[-465,-1,513.5]],
    ['back',[-171,-3.077,200.2],[-121,-2,146]],
    ['start',[-.7,.518,17.2],[-12.7,-4.1,30.9]],
  ]){
    const row=await evaluate('('+groveView.toString()+')(...'+JSON.stringify([eye,target])+')');
    for(const key of ['image','control']){
      const bytes=Buffer.from(row[key].split(',')[1],'base64');
      await writeFile(join(output,'grove-'+name+(key==='control'?'-control':'')+'.png'),bytes);
      row[key]=createHash('sha256').update(bytes).digest('hex');
    }
    views[name]=row;
  }
  console.log(JSON.stringify({digest,views},null,2));
  assert.equal(views.start.instances,0);
  assert.equal(views.start.image,views.start.control);
  for(const row of [views.walk,views.reach,views.back]){
    assert(row.instances>0 && row.instances<=8 && row.changed>10000);
    assert.equal(row.calls,row.baseCalls+1);
    // A transitioning tree retains both meshes until its last screen cell switches.
    const removed=row.baseTriangles+row.instances*20143-row.triangles;
    assert(removed>=0 && removed<=row.instances*6 && removed%6===0);
    assert(row.triangles-row.baseTriangles<=162000);
  }
}

async function access(){
  const views={};
  for(const [name,eye,target] of [
    ['start',[-.7,.518,17.2],[-12.7,-4.1,30.9]],
    ['return',[-15.1,-3.077,33.4],[.4,.15,16.3]],
    ['side',[14,9,38],[-7,-2.8,25]],
  ]){
    const row=await evaluate('('+accessView.toString()+')(...'+JSON.stringify([eye,target])+')');
    const bytes=Buffer.from(row.image.split(',')[1],'base64');
    await writeFile(join(output,'access-'+name+'.png'),bytes);
    row.image=createHash('sha256').update(bytes).digest('hex');
    views[name]=row;
  }
  console.log(JSON.stringify({digest,views},null,2));
  for(const [name,row] of Object.entries(views)){
    for(const count of Object.values(row.coverage))assert(count>500);
    assert(row.finish && row.finish.calls===row.finish.plainCalls && row.finish.calls>0);
    assert(row.finish.bytes===512*512*4);
    if(name!=='side')assert(row.finish.changed>10000);
    assert(row.verge.calls===row.verge.base+1 && row.verge.triangles<=40000);
    assert(row.verge.bytes===512*1024*4);
    if(name==='return')assert(row.verge.changed>5000 && row.verge.blades>500);
  }
}

async function island(){
  const views={};
  for(const [name,eye,target,condition] of [
    ['air',[60,220,210],[-27,-3,26],'day'],
    ['reach',[-350,365,45],[-98,-3,125],'sunset'],
    ['deck',[-1,.518,16],[-115,-4,140],'day'],
    ['golden',[-1,.518,16],[-115,-4,140],'sunset'],
  ]){
    const row=await evaluate('('+islandView.toString()+')('+analyticWater.toString()+',...'+JSON.stringify([eye,target,condition])+')');
    const bytes=Buffer.from(row.image.split(',')[1],'base64');
    if(row.oldImage){
      await writeFile(join(output,'island-old.png'),Buffer.from(row.oldImage.split(',')[1],'base64'));
      delete row.oldImage;
    }
    await writeFile(join(output,'island-'+name+'.png'),bytes);
    row.image=createHash('sha256').update(bytes).digest('hex');
    views[name]=row;
  }
  console.log(JSON.stringify({digest,views},null,2));
  for(const row of Object.values(views)){
    if(row===views.golden && row.trees===8){
      const {before,after,control,retained}=row.shadow;
      assert(row.shadow.waterAfter===0);
      const {baseline,current}=row.shadow;
      assert(current.peak<baseline.peak*.7 && current.rms>=baseline.rms*.6,JSON.stringify(row.shadow));
      // Limit the contrast gain over the original filtered slope field.
      assert(current.rms<=3.6414*1.35,JSON.stringify(row.shadow));
      assert(before>1 && after<=before*.1);
      assert(control>100 && retained>=control*.95);
    }
    assert.equal(row.calls,row.base+1+row.trees);
    assert(row.changed>1000);
  }
}

function lensTrip(compare) {
  const {camera,scene}=window.districtLens, original=camera.fov;
  const rows=()=>window.routeAudit.district();
  const first=rows().filter(r=>r.lodReady && r.errorPx>0 && r.lod==='coarse').sort((a,b)=>b.errorPx-a.errorPx)[0];
  if(!first)throw Error('No reduced actor in calibrated view');
  const root=scene.getObjectByName('district-passer/'+first.id), bone=root.getObjectByName('calf_l');
  const checkpoints=[];
  let edge;
  try {
    for(const wanted of [.75,1.25,1.75,1.25,.75]){
      camera.fov=2*Math.atan(Math.tan(original*Math.PI/360)*first.errorPx/wanted)*180/Math.PI;
      camera.updateProjectionMatrix();
      const row=rows().find(r=>r.id===first.id);
      checkpoints.push({wanted,fov:camera.fov,lod:row.lod,errorPx:row.errorPx,tick:row.tick,
        actionTime:row.actionTime,look:row.look,clip:row.clip,feet:row.feet,
        sameRoot:scene.getObjectByName(root.name)===root,sameBone:root.getObjectByName('calf_l')===bone});
      if(wanted===1.25 && row.lod==='coarse')edge=compare('switch-band');
    }
    return {id:first.id,checkpoints,edge};
  } finally {
    camera.fov=original;camera.updateProjectionMatrix();rows();
  }
}

async function matched(label){
  const row=await evaluate('('+comparePixels.toString()+')('+JSON.stringify(label)+')');
  return saveView(row);
}

async function saveView(row){
  const {label}=row;
  row.pngSha256={};
  for(const [variant,data] of Object.entries(row.images)){
    const png=Buffer.from(data.split(',')[1],'base64');
    assert.equal(png.readUInt32BE(16),1280);assert.equal(png.readUInt32BE(20),720);
    await writeFile(join(output,label+'-'+variant+'.png'),png);
    row.pngSha256[variant]=createHash('sha256').update(png).digest('hex');
  }
  delete row.images;
  assert(row.reference>50 && row.fullTriangles>row.selectedTriangles && row.w===1280 && row.h===720);
  return row;
}

try {
  await call('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
  const url=new URL('/route.html',site);url.search=new URLSearchParams({audit:['grove','transition','crowns','crown-start','crown-ready','crown-passes','sun-order','passy','blocks','weather','s6-views','s6-sun','highlights','beacon','night-water','river-motion'].includes(mode)?'access':['sampling','landmark','island','access'].includes(mode)?mode:'1',transport:'websocket',world:gateway});
  await call('Page.navigate',{url:url.href});
  await waitFor("document.querySelector('#join-visit')?.hidden===false");
  await evaluate('('+install.toString()+')()');
  await evaluate("document.querySelector('#join-visit').requestSubmit()");
  await waitFor('window.routeAudit?.loaded()');
  await evaluate("document.querySelector('#walk').style.cssText='position:fixed;inset:0;width:1280px;height:720px;max-width:none;z-index:1000';true");
  await waitFor(`routeAudit.district().filter(r=>r.lodReady).length===${Number(expected)} && districtLens.renderer.getContext().drawingBufferWidth===1280`);
  if(mode==='transition')await transition();
  else if(mode==='crowns')await crowns();
  else if(mode==='crown-start' || mode==='crown-ready' || mode==='crown-passes')await crownStart();
  else if(mode==='passy'||mode==='blocks')await passy();
  else if(mode==='river-motion')await riverMotion();
  else if(mode==='night-water')await nightWater();
  else if(mode==='beacon')await beacon();
  else if(mode==='highlights')await highlights();
  else if(['weather','s6-views','s6-sun'].includes(mode))await weather(mode!=='weather');
  else if(mode==='sun-order')await sunOrder();
  else if(mode==='grove')await grove();
  else if(mode==='access')await access();
  else if(mode==='island')await island();
  else if(mode==='landmark')await landmark();
  else if(mode==='sampling')await sampling();
  else {
  const lighting=mode==='daylight' ? await daylight() : undefined;
  const a=await matched('bridge');
  const trip=await evaluate('('+lensTrip.toString()+')('+comparePixels.toString()+')');
  const edge=await saveView(trip.edge);delete trip.edge;
  assert.deepEqual(trip.checkpoints.map(c=>c.lod),['coarse','coarse','full','full','coarse']);
  assert(trip.checkpoints.every(c=>c.sameRoot && c.sameBone && Math.abs(c.errorPx-c.wanted)<.05));
  const snapshots=trip.checkpoints;
  assert(snapshots.every(c=>c.tick===snapshots[0].tick && c.look===snapshots[0].look &&
                            c.feet.every((v,i)=>v===snapshots[0].feet[i])));
  const b=await matched('bridge-next-pose');
  const advance=await evaluate('routeAudit.advance(15)');
  await evaluate('routeAudit.district()');
  const approach=await matched('approach');
  assert(Math.hypot(...a.camera.map((v,i)=>v-approach.camera[i]))>10);
  const result={digest,lighting,views:[a,edge,b,approach],trip,advance};
  console.log(JSON.stringify(result,null,2));
  for(const v of result.views){
    assert(v.iou>=.90,'silhouettes at '+v.label);
    assert((v.missingBeyondOnePx+v.extraBeyondOnePx)/v.union<=.005,'contour deviations at '+v.label);
    assert(v.meanAbsoluteRgb<=8,'foreground RGB error at '+v.label);
  }
  }
} finally {await tab.close();}
