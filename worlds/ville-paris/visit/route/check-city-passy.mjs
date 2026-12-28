// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {inflateSync} from 'node:zlib';
import * as T from 'three';
import {loadCityAtlas} from './city-skyline.mjs';

const path=process.argv[2], report=JSON.parse(await readFile(path));
const {passy_walk:walk}=report;
const material=new T.MeshBasicMaterial(),crossingMaterial=new T.MeshBasicMaterial({vertexColors:true});
const outside=[1e5,1e5,1e5,1e5],near=[925,-1100,925,-1100];
let corrupt;
const read=(layer,name)=>readFile(join(dirname(path),layer,name));
async function open(passy_walk,passyFinish) {
  const raw=Buffer.from(JSON.stringify({...report,passy_walk}));
  return loadCityAtlas({inventory:createHash('sha256').update(raw).digest('hex'),
    material,crossingMaterial,passyFinish,windowXZ:outside,read:async(layer,name)=>{
      if(!layer) return raw;
      const data=await read(layer,name);
      if(name===corrupt) data[0]^=1;
      return data;
    }});
}
await assert.rejects(open({...walk,visit:'other'}),/invalid Passy walk/);
await assert.rejects(open({...walk,pages:[...walk.pages].reverse()}),/invalid Passy page/);
const atlas=await open(walk);
const street=()=>atlas.group.children.filter(m=>m.userData.crossing?.kind==='passy');
corrupt=walk.pages[1].sha256+'.z';
await assert.rejects(atlas.update(near),/digest/);
assert.equal(atlas.snapshot().buffers,0);
assert.equal(street().length,0);
corrupt=undefined;
let disposed=0,triangles=0,maxError=0;
await atlas.update(near);
assert.equal(street().length,2);
for(const page of walk.pages) {
  const mesh=street().find(m=>m.userData.crossing.digest===page.sha256);
  const rows=JSON.parse(inflateSync(await read('crossing',page.sha256+'.z')));
  const {geometry}=mesh,{position,color}=geometry.attributes;
  mesh.geometry.addEventListener('dispose',()=>++disposed);
  let offset=0,index=0;
  for(const [name,palette,points,indices,codes] of rows) {
    assert.equal(name,page.object);
    for(const k of indices) assert.equal(geometry.index.getX(index++),offset+k);
    for(const [k,p] of points.entries()) {
      const actual=new T.Vector3().fromBufferAttribute(position,offset+k).add(mesh.position);
      maxError=Math.max(maxError,actual.distanceTo(new T.Vector3(...p)));
      const rgb=new T.Vector3().fromBufferAttribute(color,offset+k);
      assert.deepEqual(rgb.toArray(),palette[codes[k]].map(Math.fround));
    }
    offset+=points.length;
  }
  assert.equal(geometry.index.count,page.triangles*3);
  assert.equal(geometry.index.count,index);
  triangles+=page.triangles;
}
assert.ok(maxError<.001);
await atlas.update(outside);
assert.equal(street().length,0);
assert.equal(disposed,2);
assert.equal(atlas.snapshot().buffers,0);
await atlas.update(near);
assert.equal(street().length,2);
if(Number.isFinite(walk.height)) {
  // Only the browser trial measures the actual canvas lettering and shading.
  globalThis.OffscreenCanvas=class {
    constructor(width,height){this.width=width;this.height=height;}
    getContext(){return {fillText(){},getImageData:(x,y,w,h)=>{
      const data=new Uint8Array(w*h*4);
      for(let i=0;i<w*h;i++)data[4*i+3]=(i+Math.floor(i/w))%256;
      return {data};
    }};}
  };
  const {cityPassyFinish}=await import('./passy-weather.js');
  const decorated=await open(walk,(mesh,height,id)=>cityPassyFinish(mesh,height,id));
  await decorated.update(near);
  const old=street().find(m=>m.userData.crossing.ranges[0].id==='visual/Passy-blocks');
  const mesh=decorated.group.children.find(m=>m.material?.userData.shopWindows);
  const {count,doors,bytes}=mesh.material.userData.shopWindows;
  assert.equal(mesh.material.userData.shopWindows.panes,376);
  assert.deepEqual([count,doors,bytes],[59,12,217992]);
  const shader={uniforms:{},vertexShader:'',fragmentShader:''};
  mesh.material.onBeforeCompile(shader);
  const sign=shader.uniforms.shopSign.value;
  assert.equal(mesh.material.defines.SHOP_MASK_RED,1);
  assert.equal(sign.format,T.RedFormat);
  assert.equal(sign.magFilter,T.LinearFilter);
  assert.equal(sign.minFilter,T.LinearMipmapLinearFilter);
  assert.ok(sign.generateMipmaps && sign.flipY);
  assert.deepEqual([sign.image.width,sign.image.height,sign.image.data.byteLength],[512,256,512*256]);
  assert.ok(sign.image.data.every((v,i)=>v===(i+Math.floor(i/512))%256));
  const a=old.geometry,b=mesh.geometry;
  assert.ok(b.attributes.color.normalized && b.attributes.color.array instanceof Uint8Array);
  assert.equal(a.index.count,b.index.count);
  let error=0;
  for(let i=0;i<a.index.count;i++) {
    const u=a.index.getX(i),v=b.index.getX(i);
    const x=new T.Vector3().fromBufferAttribute(a.attributes.position,u).add(old.position);
    const y=new T.Vector3().fromBufferAttribute(b.attributes.position,v).add(mesh.position);
    error=Math.max(error,x.distanceTo(y));
    for(let c=0;c<3;c++)
      assert.equal(a.attributes.color.getComponent(u,c),Math.fround(b.attributes.color.getComponent(v,c)));
  }
  assert.ok(error<.001);
  const avenue=group=>group.children.find(m=>m.userData.crossing?.ranges[0].id==='visual/Passy-avenue');
  const raw=avenue(atlas.group).geometry,lit=avenue(decorated.group),road=lit.geometry;
  assert.equal(road.index.count,raw.index.count);
  assert.equal(road.attributes.position.count,raw.attributes.position.count+16);
  for(let i=0;i<raw.index.count;i++){
    for(const key of ['position','color'])
      for(let c=0;c<3;c++)
        assert.equal(road.attributes[key].getComponent(road.index.getX(i),c),
          raw.attributes[key].getComponent(raw.index.getX(i),c));
  }
  const face=road.attributes.stopFace;
  assert.equal(Array.from(face.array).filter((v,i)=>i%2 && v===-127).length,16);
  const redRim=Array.from(road.index.array).filter(i=>face.getY(i)===-1);
  assert.equal(redRim.length,60);
  assert.equal(Array.from(road.index.array).filter(i=>face.getY(i)>0).length,12);
  assert.equal(Array.from(road.index.array).filter(i=>face.getY(i)<0 && face.getY(i)>-1).length,12);
  const fronts=mesh.userData.finish.fronts;
  assert.equal(fronts?.length,144);
  assert(fronts.every(Number.isFinite));
  for(let i=0;i<12;i++){
    const [,,u,v,width,base,height,pitch]=fronts.slice(i*12);
    assert(Math.abs(base-35.96)<.001 && Math.abs(Math.hypot(u,v)-1)<1e-5);
    assert(Math.abs(height-3.2*[6,5,6,7,5][i%5])<.001);
    assert(Math.abs(width/pitch-Math.round(width/pitch))<.001);
  }
  // Verify the fitted planes against every authored ground-floor wall
  // strip, independently of the ray test using those same planes.
  const {shopLocal,position}=b.attributes;
  let upper=0,walls=0;
  for(let i=0;i<position.count;i+=4){
    const tag=shopLocal.getZ(i);
    if(tag>-20)continue;
    assert.ok(position.getY(i)>2);
    for(let k=1;k<4;k++)assert.equal(shopLocal.getZ(i+k),tag);
    if(tag< -1999){walls++;continue;}
    assert.equal(tag,-20-upper++);
    assert.equal(shopLocal.getY(i+2),2720);
    assert.equal(shopLocal.getX(i),-shopLocal.getX(i+1));
  }
  assert.deepEqual([upper,walls],[376,1504]);
  let lot=-1,corners=0,planeError=0;
  for(let i=0;i<position.count;i++){
    if(shopLocal.getZ(i)!==-1)continue;
    if(shopLocal.getX(i)===0 && shopLocal.getY(i)===0)lot++;
    const [x,z,u,v,,base]=fronts.subarray(12*lot);
    const along=shopLocal.getX(i)*.001;
    planeError=Math.max(planeError,Math.hypot(
      position.getX(i)+mesh.position.x-x-u*along,
      position.getY(i)+mesh.position.y-base-shopLocal.getY(i)*.001,
      position.getZ(i)+mesh.position.z-z-v*along));
    corners++;
  }
  console.log({lots:lot+1,corners,planeError});
  assert.equal(lot+1,12);
  assert.equal(corners,71*16);
  assert(planeError<.002);
  if(process.argv[3]){
    const {withReplayBrowser}=await import('./recovery-browser.mjs');
    const pavement=await withReplayBrowser(process.argv[3],(tab,pin)=>
      tab.evaluate('('+pavingRead.toString()+')('+JSON.stringify(pin)+')'));
    console.log({pavement});
    let jpeg;
    if(report.asphalt){
      const item=report.asphalt.roadAlbedo;
      assert.match(item.sha256,/^[a-f0-9]{64}$/);
      const data=await read('objects',item.sha256+'.bin');
      assert.equal(createHash('sha256').update(data).digest('hex'),item.sha256);
      jpeg=data.toString('base64');
    }
    const data=JSON.stringify([Array.from(raw.attributes.position.array),Array.from(raw.attributes.color.array),
      Array.from(raw.index.array),lit.position.toArray(),walk.height,[...fronts],jpeg]);
    const blocks=JSON.stringify([Buffer.from(position.array.buffer).toString('base64'),
      mesh.position.toArray(),[...fronts],report.daylight?.sun[1]]);
    const sunlight=await withReplayBrowser(process.argv[3],tab=>tab.evaluate('('+sunTrial.toString()+')('+blocks+')'));
    console.log({sunlight});
    for(const trial of sunlight){
      assert.ok(trial.clear>100 && trial.both>100);
      assert.ok(trial.both/(trial.both+trial.miss+trial.extra)>.9);
    }
    const sample=JSON.stringify([Buffer.from(position.array.buffer).toString('base64'),
      Buffer.from(b.attributes.color.array.buffer).toString('base64')]);
    const rooms=await withReplayBrowser(process.argv[3],tab=>tab.evaluate('('+upperTrial.toString()+')('+sample+')'));
    console.log(JSON.stringify({rooms}));
    for(const crop of rooms.crops){
      if(crop.feature==='edge'){
        assert.ok(crop.iou>.95 && crop.covered>500 && crop.covered<128*128*.85);
        continue;
      }
      assert.ok(crop.flat>1 && crop.current<crop.flat*.5);
      if(crop.feature==='awning')assert.ok(crop.iou>.95 && crop.covered>500 && crop.clothNew<crop.clothOld*.5);
    }
    assert.ok(rooms.seen===6 && rooms.parallax>1000 && rooms.flat<10 && rooms.shop>1000);
    const {figures,films}=await withReplayBrowser(process.argv[3],tab=>tab.evaluate('('+signals.toString()+')('+data+')'));
    const rays=await withReplayBrowser(process.argv[3],tab=>tab.evaluate('('+probeFronts.toString()+')('+JSON.stringify([...fronts])+')'));
    console.log(JSON.stringify({figures,rays,films}));
    assert.equal(films.length,jpeg?4:2);
    for(const result of films){
      assert.equal(result.outside,0);
      assert.equal(result.dryError,0);
      assert.ok(result.aggregate>1000 && result.stripes>100);
      assert.ok(result.iou.length===4 && result.iou.every(x=>x>.9));
      for(const pairs of [result.mirrorProfiles,result.sunProfiles]){
        assert.equal(pairs.length,8);
        assert.ok(pairs.every(([old,current])=>old>0 && current>.9));
        assert.ok(pairs.reduce((sum,[old,current])=>sum+current-old,0)>0);
      }
      assert.ok(result.wetShadow>5000);
      assert.ok(result.sun.length===4 && result.sun.every(x=>x>.9));
      assert.ok(result.car>100 && result.motion>100 && result.brake>0);
      assert.ok(result.changed>1000 && result.paint>100 && result.fronts>100);
      assert.ok(result.half>0 && result.half<result.full);
      assert.equal(result.draws,1);
      assert.equal(result.disposed,1);
    }
    assert(rays.hits>=48 && rays.misses>=24 && rays.maxError<.002);
    assert.equal(figures.length,2);
    for(const {on,off,draws} of figures){
      assert.equal(draws,1);
      assert.ok(Math.min(...on)>100 && Math.max(...off)<30);
    }
  }
  const geometryBytes=g=>g.index.array.byteLength+Object.values(g.attributes).reduce((sum,a)=>sum+a.array.byteLength,0);
  const signalBytes=geometryBytes(road)-geometryBytes(raw);
  assert.ok(signalBytes>0 && signalBytes<10240);
  const delta=decorated.snapshot().buffers-atlas.snapshot().buffers-signalBytes;
  const seeds=mesh.userData.finish.seeds;
  assert.equal(seeds.byteLength,96);
  assert.equal(delta,geometryBytes(b)-geometryBytes(a)+512*256+fronts.byteLength+seeds.byteLength);
  assert.ok(delta<=1494296*.6);
  let released=0,masks=0;
  sign.addEventListener('dispose',()=>++masks);
  mesh.material.addEventListener('dispose',()=>++released);
  await decorated.update(outside);
  assert.equal(released,1);
  assert.equal(masks,1);
  assert.equal(decorated.snapshot().buffers,0);
  assert.equal(b.attributes.shopLocal,undefined);
  assert.equal(road.attributes.stopFace,undefined);
  decorated.dispose();
  const sky=new T.Color(0xb9d7e8);
  const live=await open(walk,(m,h,id)=>cityPassyFinish(m,h,id,sky));
  let prior;
  for(let load=1;load<=2;load++){
    await live.update(near);
    const page=avenue(live.group),film=page.userData.finish.film;
    assert.notEqual(film,prior);
    assert.equal(film.wet.value,0);
    assert.equal(live.snapshot().buffers-atlas.snapshot().buffers,delta+signalBytes+65536);
    assert.ok(film.bind(.75,live.group.children));
    assert.equal(film.count.value,12);
    const block=live.group.children.find(m=>m.userData.finish?.fronts);
    assert.ok(block.userData.finish.sign?.isTexture);
    assert.equal(film.awning.sign.value,block.userData.finish.sign);
    assert.equal(film.bind(.75,live.group.children),false);
    assert.ok(film.bind(.75,[]));
    assert.equal(film.count.value,0);
    assert.equal(film.awning.sign.value,null);
    let freed=0;
    film.grain.addEventListener('dispose',()=>freed++);
    await live.update(outside);
    assert.equal(freed,1);
    assert.equal(page.geometry.attributes.stopFace,undefined);
    assert.equal(live.snapshot().buffers,0);
    prior=film;
  }
  live.dispose();
  console.log({count,doors,bytes,error,delta,signalBytes});
}
atlas.dispose();
material.dispose();
crossingMaterial.dispose();
console.log({triangles,maxError,disposed});

// Match the D-413 head, torso, feet and negative-space probes.
async function signals([positions,colours,indices,offset,height,fronts,jpeg]){
  const imports=document.createElement('script');
  imports.type='importmap';
  imports.textContent=JSON.stringify({imports:{three:'/three/build/three.module.js'}});
  document.head.append(imports);
  const T=await import('three'),{cityPassyFinish}=await import('/route/passy-weather.js');
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  g.setAttribute('color',new T.Float32BufferAttribute(colours,3));
  g.setIndex(indices);
  const original=g.clone();
  const base=new T.MeshLambertMaterial({vertexColors:true,flatShading:true,side:T.DoubleSide});
  const street=new T.Mesh(g,base),scene=new T.Scene();
  scene.add(street,new T.AmbientLight(0xffffff,1));
  const finish=cityPassyFinish(street,0,'visual/Passy-avenue');
  const {position,stopFace}=g.attributes;
  const point=i=>new T.Vector3().fromBufferAttribute(position,i);
  const faces=[];
  for(let i=0;i<position.count;i++){
    const y=stopFace.getY(i);
    if(y<=0 || y>.1 || stopFace.getX(i)>=0)continue;
    const center=point(i).lerp(point(i+2),.5);
    const normal=point(i+1).sub(point(i)).cross(point(i+2).sub(point(i))).normalize();
    faces.push({center,normal});
  }
  const renderer=new T.WebGLRenderer(),camera=new T.PerspectiveCamera(2.1,1,.05,30);
  renderer.setSize(256,256);
  const gl=renderer.getContext();
  if(!gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL).includes('SwiftShader'))
    throw Error('software renderer required');
  const rows=faces.map(({center,normal},k)=>{
    if(normal.dot(faces[1-k].center.clone().sub(center))<7)throw Error('Outward signal');
    camera.position.copy(center).addScaledVector(normal,7.7).setY(center.y-.24);
    camera.lookAt(center);
    renderer.render(scene,camera);
    const data=new Uint8Array(256*256*4);
    gl.readPixels(0,0,256,256,gl.RGBA,gl.UNSIGNED_BYTE,data);
    const red=(x,y)=>data[(y*256+x)*4]-data[(y*256+x)*4+1];
    return {on:[red(128,198),red(128,148),red(114,65),red(142,65)],
      off:[red(128,178),red(128,65),red(57,198),red(199,55)],draws:renderer.info.render.calls};
  });
  // An independent triangle mask excludes the kerbs, slab sides and lights.
  const mask=original.toNonIndexed(),{position:p,color:c}=mask.attributes;
  for(let i=0;i<p.count;i+=3){
    const deck=[i,i+1,i+2].every(j=>Math.abs(p.getY(j)+offset[1]-height+.65)<.001);
    const code=Math.round(c.getX(i)*255);
    for(let j=i;j<i+3;j++)c.setXYZ(j,Number(deck && code===30),Number(deck && code===214),0);
  }
  const cover=new T.MeshBasicMaterial({side:T.DoubleSide,vertexColors:true});
  const w=512,h=288;
  renderer.setSize(w,h);
  camera.aspect=w/h;
  camera.fov=65;
  camera.far=240;
  camera.updateProjectionMatrix();
  street.position.fromArray(offset);
  const mid=faces[0].center.clone().lerp(faces[1].center,.5).add(street.position);
  mid.y=height-.65;
  const frame=(eye=camera)=>{
    renderer.render(scene,eye);
    const data=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
    if(gl.getError()!==gl.NO_ERROR || renderer.info.render.calls!==1)throw Error('Street draw failed');
    return data;
  };
  const page={visible:true,userData:{finish:{fronts:new Float32Array(fronts)}}};
  const map=new T.DataTexture(new Uint8Array([105,160,230,255]),1,1);
  map.needsUpdate=true;
  const dome=new T.Object3D();
  dome.material={map};
  const {roadBody}=await import('/route/road-body.js');
  const mirror=new T.Scene(),{car,cabin}=roadBody(undefined,undefined,true);
  function silhouette(eye,profile){
    for(const part of cabin.children){
      part.morphTargetInfluences[0]=Number(profile===1);
      part.morphTargetInfluences[1]=Number(profile===2);
    }
    renderer.render(mirror,eye);
    const mesh=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,mesh);
    return mesh;
  }
  function overlap(mesh,mask,allowed){
    let both=0,either=0;
    for(let i=0;i<mesh.length;i+=4){
      if(allowed && !allowed[i] && !allowed[i+1])continue;
      const hit=mesh[i]>127,seen=mask(i);
      if(hit || seen)either++;
      if(hit && seen)both++;
    }
    if(!allowed && either<5000)throw Error('Sparse sun projection');
    return both/either;
  }
  mirror.overrideMaterial=new T.MeshBasicMaterial({side:T.DoubleSide});
  mirror.add(car);
  car.visible=true;
  car.scale.y=-1;
  const films=[];
  let colour;
  if(jpeg){
    const data=Uint8Array.from(atob(jpeg),c=>c.charCodeAt(0));
    const image=await createImageBitmap(new Blob([data],{type:'image/jpeg'}),
      {imageOrientation:'flipY',colorSpaceConversion:'none'});
    colour=new T.Texture(image);
    colour.colorSpace=T.SRGBColorSpace;
    colour.wrapS=colour.wrapT=T.RepeatWrapping;
    colour.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
    colour.needsUpdate=true;
  }
  for(const asphalt of colour?[undefined,colour]:[undefined])
  for(const sky of [new T.Color(0xb9d7e8),dome]){
    const filmStreet=new T.Mesh(original.clone(),base);
    filmStreet.position.copy(street.position);
    const surface=cityPassyFinish(filmStreet,height,'visual/Passy-avenue',sky,asphalt);
    const film=surface.film,day=street.material;
    const debug={value:false},compile=filmStreet.material.onBeforeCompile;
    filmStreet.material.onBeforeCompile=function(shader,renderer){
      compile.call(this,shader,renderer);
      shader.uniforms.showHit=debug;
      shader.fragmentShader='uniform bool showHit;\n'+shader.fragmentShader
        .replace('vec3 up=normalize(vec3(tilt.x,1.,tilt.y));',
          'vec3 up=showHit?vec3(0.,1.,0.):normalize(vec3(tilt.x,1.,tilt.y));')
        .replace('if(reflectTraffic(roadPoint,ray,hit.w,light))coverage=1.;',
          'bool carSeen=reflectTraffic(roadPoint,ray,hit.w,light); if(carSeen)coverage=1.;')
        .replace('light,film*f*coverage);','light,film*f*coverage); if(showHit)outgoingLight=vec3(carSeen?1.:0.);');
    };
    const result={mirrorProfiles:[],sunProfiles:[],aggregate:0,stripes:0,iou:[],car:0,motion:0,brake:0,outside:0,dryError:0,changed:0,paint:0,fronts:0,half:0,full:0,disposed:0};
    film.grain.addEventListener('dispose',()=>result.disposed++);
    for(const {normal} of faces){
      camera.position.copy(mid).addScaledVector(normal,-5.7);
      camera.position.y+=1.65;
      camera.lookAt(mid);
      street.geometry=mask;
      street.material=cover;
      const allowed=frame();
      street.geometry=g;
      street.material=day;
      const control=frame();
      street.geometry=filmStreet.geometry;
      street.material=filmStreet.material;
      film.bind(0,[page]);
      film.aggregate.value=0;
      const plain=frame();
      film.aggregate.value=asphalt?2:1;
      const dry=frame();
      film.bind(1,[page]);
      const wet=frame();
      const model=new T.Object3D(),tint=new T.Color(0x186c76);
      model.position.copy(mid).addScaledVector(normal,2).setY(mid.y+.658);
      model.rotation.y=Math.atan2(normal.x,normal.z);
      function traffic(brake,profile=0){
        film.resetCars();
        // Exercise the final slot with seven deliberately distant poses.
        const far=model.clone();
        far.position.y-=100;
        for(let i=0;i<7;i++)film.placeCar(far,tint,false);
        film.placeCar(model,tint,brake,profile);
        return frame();
      }
      // Compare a flat water surface to the actual mesh reflected below the road.
      debug.value=true;
      const yaw=model.rotation.y;
      for(const angle of [yaw,yaw+1.15]){
        model.rotation.y=angle;
        const proxy=traffic(false);
        car.position.copy(model.position).setY(2*mid.y-model.position.y);
        car.rotation.y=angle;
        for(const profile of [0,1,2]){
          const mesh=silhouette(camera,profile);
          const score=image=>overlap(mesh,i=>image[i]>127,allowed);
          if(profile===0)result.iou.push(score(proxy));
          else result.mirrorProfiles.push([score(proxy),score(traffic(false,profile))]);
        }
      }
      debug.value=false;
      model.rotation.y=yaw;
      const idle=traffic(false),braked=traffic(true);
      model.position.addScaledVector(new T.Vector3(normal.z,0,-normal.x),3);
      const moved=traffic(false);
      film.resetCars();
      const gone=frame();
      for(let i=0;i<wet.length;i+=4){
        if(Math.abs(wet[i+1]-idle[i+1])>=2)result.car++;
        if(Math.abs(idle[i+1]-moved[i+1])>=2)result.motion++;
        if(braked[i]-idle[i]>=2)result.brake++;
        for(let j=i;j<i+3;j++){
          if(gone[j]!==wet[j])throw Error('Stale car after removal');
          if(!allowed[i] && !allowed[i+1] && (idle[j]!==wet[j] || moved[j]!==wet[j]))
            throw Error('Reflection outside road');
        }
      }
      page.visible=false;
      film.bind(1,[page]);
      const open=frame();
      page.visible=true;
      film.bind(.5,[page]);
      const half=frame();
      film.bind(0,[page]);
      const restored=frame();
      for(let i=0;i<dry.length;i+=4){
        let diff=0,front=0;
        for(let j=i;j<i+3;j++){
          if(control[j]!==plain[j] || dry[j]!==restored[j])result.dryError++;
          if(plain[j]!==dry[j] && !allowed[i] && !allowed[i+1])result.outside++;
          diff=Math.max(diff,Math.abs(wet[j]-dry[j]));
          front=Math.max(front,Math.abs(wet[j]-open[j]));
          result.half+=Math.abs(half[j]-dry[j]);
          result.full+=Math.abs(wet[j]-dry[j]);
        }
        if(Math.abs(dry[i+1]-plain[i+1])>=2){
          if(allowed[i])result.aggregate++;
          if(allowed[i+1])result.stripes++;
        }
        if(diff && !(allowed[i] || allowed[i+1]))result.outside++;
        if(diff>=2){result.changed++;if(allowed[i+1])result.paint++;}
        if(front>=2)result.fronts++;
      }
      result.draws=renderer.info.render.calls;
    }
    // Along the sunlight axis a mesh and its cast shadow have identical projections.
    const eye=new T.OrthographicCamera(-4,4,2.25,-2.25,.1,40);
    const sun=new T.DirectionalLight(0xffffff,2.1);
    sun.position.set(-5,8,3);
    scene.add(sun);
    eye.position.copy(mid).add(sun.position);
    eye.lookAt(mid);
    film.bind(0,[]);
    film.resetCars();
    const lit=frame(eye);
    const world=new T.Matrix4().makeRotationY(.42).scale(new T.Vector3(.97,1,.97)).setPosition(mid);
    mirror.matrixAutoUpdate=false;
    mirror.matrix.copy(world);
    mirror.matrixWorldNeedsUpdate=true;
    car.scale.y=1;
    result.sun=[];
    for(const angle of [0,.7,1.4,2.5]){
      car.rotation.y=angle;
      car.position.set(.3*Math.cos(angle),.658,0);
      const shadow=profile=>{
        film.resetCars(world);
        film.placeCar(car,new T.Color(),false,profile);
        return frame(eye);
      };
      const cast=shadow(0);
      for(const profile of [0,1,2]){
        const mesh=silhouette(eye,profile);
        const score=image=>overlap(mesh,i=>lit[i+1]-image[i+1]>=5);
        if(profile===0)result.sun.push(score(cast));
        else result.sunProfiles.push([score(cast),score(shadow(profile))]);
      }
    }
    film.bind(1,[page]);
    const rain=frame(eye);
    film.carSun.value=false;
    const unshaded=frame(eye);
    film.carSun.value=true;
    result.wetShadow=0;
    for(let i=1;i<rain.length;i+=4){
      if(unshaded[i]-rain[i]>=2)result.wetShadow++;
      if(rain[i]>unshaded[i])throw Error('Shadow brightened wet street');
    }
    if(!frame(eye).every((v,i)=>v===rain[i]))throw Error('Wet shadow drift');
    film.bind(0,[]);
    sun.intensity=0;
    const ambient=frame(eye);
    film.resetCars(new T.Matrix4());
    if(!frame(eye).every((v,i)=>v===ambient[i]))throw Error('Ambient changed');
    sun.intensity=2.1;
    if(!frame(eye).every((v,i)=>v===lit[i]))throw Error('Stale shadow');
    scene.remove(sun);
    mirror.matrixAutoUpdate=true;
    car.scale.y=-1;
    films.push(result);
    street.geometry=g;
    street.material=day;
    surface.dispose();
    filmStreet.geometry.dispose();
  }
  colour?.dispose();
  colour?.image.close();
  car.traverse(part=>{if(part.isMesh){part.geometry.dispose();part.material.dispose();}});
  mirror.overrideMaterial.dispose();
  mask.dispose();
  cover.dispose();
  original.dispose();
  map.dispose();
  finish.dispose();
  base.dispose();
  g.dispose();
  renderer.dispose();
  return {figures:rows,films};
}

// Compare the production intersection in a floating-point pixel with
// independent triangle intersections, including two overlapping fronts.
async function probeFronts(values){
  const imports=document.createElement('script');
  imports.type='importmap';
  imports.textContent=JSON.stringify({imports:{three:'/three/build/three.module.js'}});
  document.head.append(imports);
  const T=await import('three'),{frontTrace}=await import('/route/road-body.js');
  const renderer=new T.WebGLRenderer(),scene=new T.Scene(),eye=new T.OrthographicCamera();
  const target=new T.WebGLRenderTarget(1,1,{type:T.FloatType,depthBuffer:false});
  const lots=new Float32Array(values),origin=new T.Vector3(),direction=new T.Vector3();
  const uniforms={glassLots:{value:lots},glassCount:{value:12},origin:{value:origin},direction:{value:direction}};
  const material=new T.ShaderMaterial({uniforms,
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:frontTrace+'uniform vec3 origin,direction; void main(){gl_FragColor=frontHit(origin,direction);}'});
  const quad=new T.Mesh(new T.PlaneGeometry(2,2),material);
  quad.frustumCulled=false;
  scene.add(quad);
  renderer.setRenderTarget(target);
  let hits=0,misses=0,maxError=0;
  const pixel=new Float32Array(4),ray=new T.Ray(origin,direction);
  function check(){
    let nearest=Infinity,index=-1;
    for(let i=0;i<uniforms.glassCount.value;i++){
      const [x,z,u,v,width,base,height]=lots.slice(12*i);
      const a=new T.Vector3(x,base,z),b=new T.Vector3(x+width*u,base,z+width*v);
      const c=b.clone().setY(base+height),d=a.clone().setY(base+height);
      for(const tri of [[a,b,c],[a,c,d]]){
        const point=ray.intersectTriangle(...tri,true,new T.Vector3());
        if(point && point.distanceTo(origin)<nearest){nearest=point.distanceTo(origin);index=i;}
      }
    }
    renderer.render(scene,eye);
    renderer.readRenderTargetPixels(target,0,0,1,1,pixel);
    if(pixel[2]!==index)throw Error('Wrong front '+pixel[2]+' expected '+index);
    if(index<0)misses++;
    else {hits++;maxError=Math.max(maxError,Math.abs(pixel[3]-nearest));}
  }
  for(let i=0;i<12;i++){
    const [x,z,u,v,width,base,height]=lots.slice(12*i);
    origin.set(x+u*width*.5-v*8,base+1.6,z+v*width*.5+u*8);
    for(const [along,y] of [[.1,1],[.3,4],[.65,8],[.9,height-.2],[.5,height+8],[.5,-2]]){
      direction.set(x+u*width*along,base+y,z+v*width*along).sub(origin).normalize();
      check();
    }
  }
  lots.set([-3,0,1,0,6,0,12,3,1,1,1,1,-3,3,1,0,6,0,4,3,1,1,1,1]);
  uniforms.glassCount.value=2;
  origin.set(0,1,8);
  direction.set(0,0,-1);check();
  direction.set(0,.8,-1).normalize();check();
  direction.set(1,0,0);check();
  uniforms.glassCount.value=0;
  direction.set(0,0,-1);check();
  target.dispose();material.dispose();quad.geometry.dispose();renderer.dispose();
  return {hits,misses,maxError};
}

// Off-axis frusta keep the sampled glass fixed while the eye moves 2 m.
async function upperTrial([points,colours]){
  const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  const xyz=new Float32Array(decode(points).buffer),rgb=Array.from(decode(colours));
  const imports=document.createElement('script');
  imports.type='importmap';
  imports.textContent=JSON.stringify({imports:{three:'/three/build/three.module.js'}});
  document.head.append(imports);
  const T=await import('three'),{cityPassyFinish}=await import('/route/passy-weather.js');
  const g=new T.BufferGeometry(),indices=[];
  g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  g.setAttribute('color',new T.Float32BufferAttribute(rgb.map(v=>v/255),3));
  for(let i=0;i<xyz.length/3;i+=4)indices.push(i,i+1,i+2,i,i+2,i+3);
  g.setIndex(indices);
  const scene=new T.Scene(),base=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide,flatShading:true});
  const mesh=new T.Mesh(g,base);
  const finish=cityPassyFinish(mesh,0,'visual/Passy-blocks',new T.Color(0xb9d7e8));
  scene.add(mesh,new T.AmbientLight(0xffffff,1));
  const controls=mesh.material.userData.shopWindows;
  const renderer=new T.WebGLRenderer(),gl=renderer.getContext();
  const n=128,distance=4,span=1.2;
  renderer.setSize(n,n);
  const eye=new T.PerspectiveCamera(360/Math.PI*Math.atan(span/(2*distance)),1,.05,30);
  const {position,shopLocal}=g.attributes;
  const point=i=>new T.Vector3().fromBufferAttribute(position,i);
  // Render the same ground shop through the unmodified display material.
  const {shopWindows}=await import('/route/passy-shops.js');
  const original=new T.Mesh(g.clone(),base);
  original.geometry.deleteAttribute('shopLocal');
  const colour=g.attributes.color.array;
  const shops=shopWindows(original,i=>[0x1b2b36,0x111a22,0x2d3c43,0x454d4f].includes(
    colour[3*i]*65536+colour[3*i+1]*256+colour[3*i+2]),true);
  shops.prepare(base,false);
  const old=original.geometry.attributes.shopLocal;
  let display;
  for(let i=0;i<position.count;i++){
    if(position.getY(i)<2 && (old.getX(i)!==shopLocal.getX(i) || old.getY(i)!==shopLocal.getY(i) ||
       old.getZ(i)!==shopLocal.getZ(i)))throw Error('Ground tag changed');
    if(i%4===0 && old.getZ(i)===1)display=i;
  }
  if(display===undefined)throw Error('Missing shop control');
  const mid=point(display).lerp(point(display+2),.5);
  eye.position.copy(mid).addScaledVector(point(display+1).sub(point(display)).normalize().cross(eye.up),distance);
  eye.lookAt(mid);
  const ground=material=>{
    g.setDrawRange(display/4*6,6);
    mesh.material=material;
    renderer.render(scene,eye);
    const bytes=new Uint8Array(n*n*4);
    gl.readPixels(0,0,n,n,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
    return bytes;
  };
  const upper=mesh.material,before=ground(base),after=ground(upper);
  if(!before.every((v,i)=>v===after[i]))throw Error('Shop control changed');
  const shop=before.filter((v,i)=>i%4===1 && v>0).length;
  shops.dispose();
  original.geometry.dispose();
  let parallax=0,flat=0,seen=0;
  for(let i=0;i<position.count && seen<6;i+=4){
    const id=shopLocal.getZ(i);
    if(id> -20 || id< -1999)continue;
    seen++;
    g.setDrawRange(i/4*6,6);
    const mid=point(i).lerp(point(i+2),.5);
    const right=point(i+1).sub(point(i)).normalize();
    const out=right.clone().cross(eye.up);
    function frame(x,depth){
      controls.roomDepth.value=depth;
      eye.position.copy(mid).addScaledVector(out,distance).addScaledVector(right,x);
      eye.lookAt(eye.position.clone().sub(out));
      eye.setViewOffset(n,n,-x*n/span,0,n,n);
      renderer.render(scene,eye);
      const bytes=new Uint8Array(n*n*4);
      gl.readPixels(0,0,n,n,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
      if(gl.getError()!==gl.NO_ERROR || renderer.info.render.calls!==1)throw Error('Upper pane draw failed');
      return bytes;
    }
    function difference(depth){
      const a=frame(-1,depth),b=frame(1,depth);
      let changed=0;
      for(let j=1;j<a.length;j+=4)if(Math.abs(a[j]-b[j])>=2)changed++;
      return changed;
    }
    flat+=difference(0);
    parallax+=difference(1);
  }
  // Sample the incoming radiance before the receiver's Fresnel mix.
  // Aim the same perspective rays at real triangles and at the proxy.
  const {lightFronts}=await import('/route/road-body.js');
  const detail={value:1},proxy=new T.MeshLambertMaterial(),mask={value:0};
  const awning={sign:{value:finish.sign},enabled:{value:1},courses:{value:1}};
  const triangles=new T.ShaderMaterial({side:T.DoubleSide,
    vertexShader:`attribute vec3 shopLocal;
      varying float cloth;
      void main(){
        cloth=shopLocal.z<=-3. && shopLocal.z>=-7.?1.:0.;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:'varying float cloth; void main(){gl_FragColor=vec4(vec3(cloth),1.);}'});
  proxy.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,{glassLots:{value:finish.fronts},glassCount:{value:12}});
    lightFronts(shader,{value:1},detail,{value:finish.seeds},awning);
    shader.uniforms.trialMask=mask;
    shader.fragmentShader='uniform float trialMask;\n'+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 d=normalize(-(vec4(vViewPosition,0.)*viewMatrix).xyz);
      vec4 hit=frontHit(cameraPosition,d);
      float wallDistance=hit.w;
      outgoingLight=hit.z>=0.?reflectedFront(hit,d,.01,vec3(.485,.680,.807)):vec3(0.);
      if(trialMask>0.)outgoingLight=vec3(float(hit.w<wallDistance));
      #include <opaque_fragment>
    `);
  };
  const plane=new T.Mesh(new T.PlaneGeometry(8,8),proxy);
  scene.add(plane);
  g.setDrawRange(0,Infinity);
  const crops=[];
  function render(real,enabled){
    mesh.visible=real;plane.visible=!real;detail.value=enabled;
    renderer.render(scene,eye);
    const bytes=new Uint8Array(n*n*4);
    gl.readPixels(0,0,n,n,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
    if(gl.getError()!==gl.NO_ERROR || renderer.info.render.calls!==1)throw Error('Front trial draw failed');
    return bytes;
  }
  eye.clearViewOffset();
  for(const lot of [0,5,9])for(const feature of ['display','balcony','awning','edge'])for(const side of [-1,1]){
    const [x,z,u,v,,baseY,,pitch]=finish.fronts.slice(12*lot);
    const out=new T.Vector3(-v,0,u),right=new T.Vector3(u,0,v);
    const balcony=feature==='balcony',edge=feature==='edge',cloth=feature==='awning' || edge;
    const centre=new T.Vector3(x,baseY+(balcony?6.58:cloth?2.45:1.55),z).addScaledVector(right,1.5*pitch);
    if(balcony || cloth)centre.addScaledVector(out,.7);
    // Look up from below at the side of the cloth bordering the door.
    if(edge)centre.addScaledVector(right,-finish.fronts[12*lot+11]);
    eye.position.copy(centre).addScaledVector(out,4).addScaledVector(right,side);
    eye.position.y-=balcony?2:edge?3.2:cloth?1.65:.4;
    eye.lookAt(centre);plane.position.copy(centre);plane.quaternion.copy(eye.quaternion);
    const real=render(true,1);
    awning.courses.value=awning.enabled.value=0;
    const original=render(false,cloth?1:0);
    awning.courses.value=awning.enabled.value=1;
    const lit=render(false,1);
    let common=0,covered=0,clothOld=0,clothNew=0;
    if(cloth){
      mesh.material=triangles;
      mask.value=1;
      const direct=render(true,1),reflected=render(false,1);
      mesh.material=upper;
      mask.value=0;
      for(let i=1;i<direct.length;i+=4){
        if(direct[i] && reflected[i]){
          common++;
          for(let k=i-1;k<=i+1;k++){
            clothOld+=Math.abs(real[k]-original[k]);
            clothNew+=Math.abs(real[k]-lit[k]);
          }
        }
        if(direct[i] || reflected[i])covered++;
      }
    }
    let old=0,current=0;
    for(let i=0;i<real.length;i++)if(i%4!==3){
      old+=Math.abs(real[i]-original[i]);
      current+=Math.abs(real[i]-lit[i]);
    }
    crops.push({lot,feature,side,...(cloth?{covered,iou:common/covered,clothOld:clothOld/(3*common),clothNew:clothNew/(3*common)}:{}),flat:old/(3*n*n),current:current/(3*n*n)});
  }
  plane.geometry.dispose();proxy.dispose();triangles.dispose();
  finish.dispose();
  base.dispose();
  g.dispose();
  renderer.dispose();
  return {seen,flat,parallax,shop,crops};
}

// A horizontal receiver covers all twelve lots and the gap at the junction.
async function sunTrial([encoded,offset,fronts,elevation]){
  const imports=document.createElement('script');
  imports.type='importmap';
  imports.textContent=JSON.stringify({imports:{three:'/three/build/three.module.js'}});
  document.head.append(imports);
  const T=await import('three'),{cityPassySun}=await import('/route/passy-weather.js');
  const g=new T.BufferGeometry(),indices=[];
  const xyz=new Float32Array(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer);
  g.setAttribute('position',new T.BufferAttribute(xyz,3));
  for(let i=0;i<xyz.length/3;i+=4)indices.push(i,i+1,i+2,i,i+2,i+3);
  g.setIndex(indices);
  const block=new T.Mesh(g,new T.MeshBasicMaterial({side:T.DoubleSide}));
  block.position.fromArray(offset);
  block.userData.finish={fronts};
  block.updateMatrixWorld();
  const axis=new T.Vector3(fronts[2],0,fronts[3]);
  const outward=new T.Vector3(-axis.z,0,axis.x);
  const centre=new T.Vector3(fronts[0],fronts[5]+.17,fronts[1]).addScaledVector(axis,121).addScaledVector(outward,14);
  const eye=new T.OrthographicCamera(-128,128,16,-16,1,100);
  eye.up.copy(outward).negate();
  eye.position.copy(centre).setY(centre.y+50);
  eye.lookAt(centre);
  const w=1024,h=128,renderer=new T.WebGLRenderer(),gl=renderer.getContext();
  renderer.setSize(w,h);
  const scene=new T.Scene(),plane=new T.PlaneGeometry(300,300).rotateX(-Math.PI/2);
  const receiver=new T.Mesh(plane,new T.MeshLambertMaterial({flatShading:true}));
  receiver.position.copy(centre);
  const light=new T.DirectionalLight(0xffffff,2);
  scene.add(receiver,light);
  const ray=new T.Raycaster(),rows=[];
  for(const height of new Set([8/Math.sqrt(98),elevation].filter(Number.isFinite))){
    const sun=new T.Vector3(-5,0,3).setLength(Math.sqrt(1-height*height)).setY(height);
    light.position.copy(sun);
    const shadow=cityPassySun(renderer,sun);
    const mat=new T.MeshLambertMaterial({flatShading:true});
    receiver.material.dispose();
    receiver.material=mat;
    shadow.install(mat);
    if(!shadow.bind([block]) || renderer.info.render.calls!==1 || renderer.getRenderTarget())throw Error('Block depth capture');
    const data=new Uint8Array(w*h*4);
    renderer.render(scene,eye);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
    if(gl.getError()!==gl.NO_ERROR || renderer.info.render.calls!==1)throw Error('Shadow plane');
    const row={height,both:0,clear:0,extra:0,miss:0};
    for(let y=3;y<h;y+=8)for(let x=3;x<w;x+=8){
      const p=centre.clone().addScaledVector(axis,(x+.5-w/2)*.25).addScaledVector(outward,(h/2-y-.5)*.25);
      ray.set(p,sun);
      const blocked=ray.intersectObject(block,false).length>0;
      const actual=data[4*(y*w+x)]<125;
      if(blocked){if(actual)row.both++;else row.miss++;}
      else if(actual)row.extra++;else row.clear++;
    }
    if(shadow.bind([block]) || shadow.passes!==1)throw Error('Unstable block cache');
    const textures=renderer.info.memory.textures;
    block.visible=false;
    if(!shadow.bind([block]) || shadow.depth.value)throw Error('Invisible shadow retained');
    if(textures-renderer.info.memory.textures!==2)throw Error('Block textures retained');
    block.visible=true;
    shadow.dispose();
    rows.push(row);
  }
  g.dispose();block.material.dispose();plane.dispose();receiver.material.dispose();renderer.dispose();
  return rows;
}

// Dropping one staged page must not cancel the visit or its next admission.
async function pavingRead(pin){
  const {openContent}=await import('/route/content.js');
  const stop=new AbortController(),page=new AbortController();
  const content=await openContent(location.origin+'/',pin,stop.signal);
  if(!content.has('walkAlbedo'))return 0;
  async function cancelled(signal){
    try{await content.file('walkAlbedo',{signal});}
    catch(error){if(error.name==='AbortError')return;throw error;}
    throw Error('Cancelled paving transfer succeeded');
  }
  page.abort();
  await cancelled(page.signal);
  const bytes=await content.file('walkAlbedo',{signal:new AbortController().signal});
  if(!bytes.byteLength)throw Error('Missing pavement');
  stop.abort();
  await cancelled(new AbortController().signal);
  return bytes.byteLength;
}
