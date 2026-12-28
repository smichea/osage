// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {withReplayBrowser} from './recovery-browser.mjs';

async function measure(jpeg,solar){
  const imports=document.createElement('script');
  imports.type='importmap';
  imports.textContent=JSON.stringify({imports:{three:'/three/build/three.module.js'}});
  document.head.append(imports);
  const T=await import('three');
  const {roadBody,reflectGlazing}=await import('/route/road-body.js');
  const r=new T.WebGLRenderer({preserveDrawingBuffer:true,antialias:true});
  r.setSize(129,129);
  const scene=new T.Scene(),eye=new T.PerspectiveCamera(12,1,.05,30);
  const sky=new T.Object3D();
  const data=new Uint8Array(256*128*4);
  // Paint local unit directions into a texture via the dome's sphere UVs.
  for(let j=0;j<128;j++)for(let i=0;i<256;i++){
    const p=(i+.5)*2*Math.PI/256,t=Math.PI*(1-(j+.5)/128);
    const v=[-Math.cos(p)*Math.sin(t),Math.cos(t),Math.sin(p)*Math.sin(t)];
    data.set([...v.map(x=>Math.round((1+x)*127.5)),255],4*(256*j+i));
  }
  const map=new T.DataTexture(data,256,128);
  map.wrapS=T.RepeatWrapping;
  map.generateMipmaps=true;
  map.magFilter=T.LinearFilter;
  map.minFilter=T.LinearMipmapLinearFilter;
  map.needsUpdate=true;
  sky.material={map};
  sky.rotation.y=.73;
  const glass=new T.MeshStandardMaterial({color:0});
  const fronts={glassLots:{value:new Float32Array(144)},glassCount:{value:0}};
  fronts.glassLots.value.set([4,3,-1,0,8,-1,12,4,.7,.5,.3,1.6]);
  const strength=reflectGlazing(glass,sky,fronts);
  const pane=new T.InstancedMesh(new T.PlaneGeometry(2,2),glass,1);
  pane.frustumCulled=false;
  scene.add(pane);
  const gl=r.getContext();
  const read=()=>{
    r.render(scene,eye);
    const pixel=new Uint8Array(4);
    gl.readPixels(64,64,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    if(gl.getError()!==gl.NO_ERROR)throw Error('Glazing readback failed');
    return [...pixel.slice(0,3)];
  };
  const errors=[];
  for(const [angle,yaw] of [[30,0],[60,.5],[80,1.1],[80,.73-Math.PI/2],[80,.73+Math.PI/2],[-30,1]]){
    const a=angle*Math.PI/180;
    const look=new T.Vector3(Math.sin(yaw),0,Math.cos(yaw));
    eye.position.copy(look).multiplyScalar(3);
    eye.lookAt(0,0,0);
    const normal=look.clone().multiplyScalar(Math.cos(a));
    normal.y=Math.sin(a);
    const q=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,0,1),normal);
    pane.setMatrixAt(0,new T.Matrix4().makeRotationFromQuaternion(q));
    pane.instanceMatrix.needsUpdate=true;
    const ray=look.clone().multiplyScalar(Math.cos(2*a));
    ray.y=Math.sin(2*a);
    ray.applyQuaternion(sky.quaternion.clone().invert());
    const f=angle<0?0:.04+.96*(1-Math.cos(a))**5;
    const srgb=v=>v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055;
    const expected=ray.toArray().map(x=>Math.round(255*srgb((1+x)*.5*f)));
    const actual=read();
    if(angle===30){
      fronts.glassCount.value=1;
      const fill=new T.AmbientLight(0xffffff,Math.PI*.35);
      scene.add(fill);
      const wall=read();
      scene.remove(fill);
      if(read().some(x=>x))throw Error('Unlit wall reflected light');
      fronts.glassCount.value=0;
      const colour=[.7,.5,.3].map(x=>Math.round(255*srgb(.35*x*f)));
      if(wall.some((x,i)=>Math.abs(x-colour[i])>2))throw Error('World-space facade mismatch '+wall+' vs '+colour);
      if(read().some((x,i)=>x!==actual[i]))throw Error('Eviction failed to restore sky');
    }
    strength.value=0;
    const flat=read();
    strength.value=1;
    if(flat.some(x=>x))throw Error('Flat pane is not black');
    errors.push({angle,yaw,expected,actual,peak:Math.max(...actual.map((x,i)=>Math.abs(x-expected[i])))});
  }
  scene.remove(pane);
  pane.dispose();pane.geometry.dispose();glass.dispose();map.dispose();
  const image=await createImageBitmap(await (await fetch(jpeg)).blob(),{imageOrientation:'flipY',colorSpaceConversion:'none'});
  const daylight=new T.Texture(image);
  daylight.colorSpace=T.SRGBColorSpace;
  daylight.wrapS=T.RepeatWrapping;
  daylight.needsUpdate=true;
  sky.material.map=daylight;
  sky.rotation.y=Math.atan2(solar[2],solar[0])-Math.atan2(3,-5);
  // Start with the same texture already uploaded by the daylight dome.
  r.initTexture(daylight);
  const textureCount=r.info.memory.textures;
  const {car,reflection,coat,paint}=roadBody(sky,undefined,true);
  const panes=car.getObjectByName('Glazing'),reflective=panes.material;
  const plain=reflective.clone();
  const marker=new T.MeshBasicMaterial({color:0xff00ff,transparent:true});
  car.visible=true;
  const key=new T.DirectionalLight(0xffedcd,2.1);
  key.position.fromArray(solar).applyQuaternion(sky.quaternion);
  scene.add(car,key,new T.HemisphereLight(0xfff8ea,0x82929a,1.9));
  scene.background=new T.Color(0xb9d7e8);
  eye.aspect=1.8;eye.fov=26;eye.updateProjectionMatrix();
  r.setSize(900,500);
  const views=[];
  function render(){
    r.render(scene,eye);
    const pixels=new Uint8Array(900*500*4);
    gl.readPixels(0,0,900,500,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    const {calls,triangles}=r.info.render;
    return {pixels,calls,triangles,png:r.domElement.toDataURL()};
  }
  for(const [name,x,y,z] of [['front',4.2,1.65,4.7],['side',6.3,.35,0],['rear',-4.2,1.45,-4.7]]){
    eye.position.set(x,y,z);
    eye.lookAt(0,.1,0);
    panes.material=plain;
    const flat=render();
    panes.material=reflective;
    reflection.value=0;
    const disabled=render();
    if(!disabled.pixels.every((x,i)=>x===flat.pixels[i]))throw Error('Disabled reflection differs from unmodified glass');
    reflection.value=1;
    const lit=render();
    reflective.opacity=1;
    const opaque=render();
    reflective.opacity=.5;
    coat.value=0;
    const uncoated=render();
    const sheet=car.getObjectsByProperty('isMesh',true).filter(m=>m.material===paint);
    const normals=sheet.map(m=>m.geometry.attributes.normal.clone());
    for(const m of sheet)m.geometry.computeVertexNormals();
    const faceted=render();
    sheet.forEach((m,i)=>{
      m.geometry.attributes.normal.copyArray(normals[i].array);
      m.geometry.attributes.normal.needsUpdate=true;
    });
    coat.value=1;
    const restored=render();
    if(!restored.pixels.every((x,i)=>x===lit.pixels[i]))throw Error('Paint did not restore');
    if(faceted.calls!==lit.calls || faceted.triangles!==lit.triangles)throw Error('Paint geometry changed');
    function difference(a,b){
      let pixels=0;
      for(let i=0;i<a.length;i+=4)
        if([0,1,2].some(c=>Math.abs(a[i+c]-b[i+c])>=2))pixels++;
      return pixels;
    }
    const trim=car.getObjectByName('Window surrounds').geometry;
    trim.setDrawRange(0,trim.userData.driverStart);
    const empty=render();
    reflective.opacity=1;
    const concealed=render();
    reflective.opacity=.5;
    const exposed=difference(concealed.pixels,opaque.pixels);
    trim.setDrawRange(0,Infinity);
    if(empty.calls!==lit.calls || empty.triangles!==3752)throw Error('Empty seat baseline changed');
    const driver=difference(lit.pixels,empty.pixels);
    const interior=difference(opaque.pixels,lit.pixels);
    const smoothed=difference(uncoated.pixels,faceted.pixels);
    const coating=difference(lit.pixels,uncoated.pixels);
    if(r.info.memory.textures!==textureCount+3)throw Error('Extra texture allocation');
    if(flat.calls!==lit.calls || flat.triangles!==lit.triangles)throw Error('Geometry changed');
    panes.visible=false;
    const absent=render();
    panes.visible=true;
    // At half opacity the pane can round to the same RGB as the cabin.
    // Mark all covered samples independently of the actual glass colour.
    panes.material=marker;
    const mask=render();
    panes.material=reflective;
    let changed=0,leak=0,coincidence=0;
    for(let i=0;i<lit.pixels.length;i+=4){
      if([0,1,2].some(c=>Math.abs(lit.pixels[i+c]-flat.pixels[i+c])>=2)){
        changed++;
        if([0,1,2].every(c=>absent.pixels[i+c]===flat.pixels[i+c]))coincidence++;
        if([0,1,2].every(c=>absent.pixels[i+c]===mask.pixels[i+c]))leak++;
      }
    }
    if(name==='side'){
      for(const [profile,weights] of [['estate',[1,0]],['fastback',[0,1]]]){
        for(const m of panes.parent.children)m.morphTargetInfluences.splice(0,2,...weights);
        const variant=render();
        if(variant.calls!==lit.calls || variant.triangles!==lit.triangles)throw Error('Profile cost changed');
        views.push({name:profile,lit:variant.png,base:lit.png});
      }
      for(const m of panes.parent.children)m.morphTargetInfluences.fill(0);
    }
    views.push({name,changed,leak,coincidence,interior,driver,exposed,smoothed,coating,calls:lit.calls,triangles:lit.triangles,flat:flat.png,lit:lit.png,faceted:faceted.png});
  }
  // Place a second car behind the first, then reverse both packed
  // transforms for every part. The panes share one transparent batch.
  car.visible=false;
  car.updateMatrixWorld(true);
  eye.position.set(0,.52,6);
  eye.lookAt(0,.52,0);
  const stack=car.getObjectsByProperty('isMesh',true).map(part=>{
    const mesh=new T.InstancedMesh(part.geometry,part.material,2);
    scene.add(mesh);
    return {mesh,near:part.matrixWorld,far:new T.Matrix4().makeTranslation(.25,.06,-5).multiply(part.matrixWorld)};
  });
  function order(reverse){
    for(const {mesh,near,far} of stack){
      mesh.setMatrixAt(reverse?1:0,near);
      mesh.setMatrixAt(reverse?0:1,far);
      if(mesh.geometry.morphAttributes.position){
        mesh.setMorphAt(reverse?1:0,{morphTargetInfluences:[1,0]});
        mesh.setMorphAt(reverse?0:1,{morphTargetInfluences:[0,1]});
        mesh.morphTexture.needsUpdate=true;
      }
      mesh.instanceMatrix.needsUpdate=true;
    }
    return render();
  }
  const first=order(false),second=order(true);
  if(r.info.memory.textures!==textureCount+6)throw Error('Profile texture count');
  function orderDifference(a,b){
    let changed=0;
    for(let i=0;i<a.pixels.length;i+=4)
      if([0,1,2].some(c=>a.pixels[i+c]!==b.pixels[i+c]))changed++;
    return changed;
  }
  const reordered=orderDifference(first,second);
  // Remove only the 144 opaque cabin triangles as a negative control.
  const lining=car.getObjectByName('Window surrounds').geometry;
  lining.setDrawRange(144*3,lining.attributes.position.count-144*3);
  const uncovered=orderDifference(order(false),order(true));
  for(const {mesh} of stack)mesh.dispose();
  marker.dispose();plain.dispose();daylight.dispose();image.close();r.dispose();
  return {errors,views,reordered,uncovered};
}

// Use the original uncompressed PNG views and exclude antialiased sky
// samples that differ from the background by less than two levels.
async function compare(before,after){
  const ctx=new OffscreenCanvas(900,500).getContext('2d',{willReadFrequently:true});
  async function mask(url){
    const bitmap=await createImageBitmap(await (await fetch(url)).blob());
    if(bitmap.width!==900 || bitmap.height!==500)throw Error('Different camera size');
    ctx.drawImage(bitmap,0,0);
    bitmap.close();
    const data=ctx.getImageData(0,0,900,500).data;
    const pixels=new Uint8Array(900*500);
    for(let i=0;i<pixels.length;i++)
      for(let j=0;j<3;j++)if(Math.abs(data[4*i+j]-data[j])>=2)pixels[i]=1;
    return pixels;
  }
  const a=await mask(before),b=await mask(after);
  let removed=0,added=0;
  for(let i=0;i<a.length;i++){
    if(a[i]>b[i])removed++;
    if(a[i]<b[i])added++;
  }
  return {removed,added};
}

const [manifest,inventory,out,previous]=process.argv.slice(2);
const {daylight}=JSON.parse(await readFile(inventory));
const jpeg='data:image/jpeg;base64,'+(await readFile(join(dirname(inventory),daylight.image.path))).toString('base64');
await withReplayBrowser(manifest,async tab=>{
  const result=await tab.evaluate('('+measure.toString()+')('+JSON.stringify(jpeg)+','+JSON.stringify(daylight.sun)+')');
  console.log(JSON.stringify(result.errors));
  for(const {flat,lit,faceted,...row} of result.views){
    if(row.base){
      const mask=await tab.evaluate('('+compare.toString()+')('+JSON.stringify(row.base)+','+JSON.stringify(lit)+')');
      console.log({profile:row.name,mask});
      await writeFile(join(out,row.name+'-lit.png'),Buffer.from(lit.split(',')[1],'base64'));
      assert(row.name==='estate'?mask.added-mask.removed>500:mask.removed-mask.added>500);
      continue;
    }
    if(previous){
      const before='data:image/png;base64,'+(await readFile(join(previous,row.name+'-lit.png'))).toString('base64');
      row.mask=await tab.evaluate('('+compare.toString()+')('+JSON.stringify(before)+','+JSON.stringify(lit)+')');
      assert(row.mask.removed+row.mask.added>0);
    }
    console.log(JSON.stringify(row));
    for(const [label,png] of Object.entries({flat,lit,faceted}))
      await writeFile(join(out,row.name+'-'+label+'.png'),Buffer.from(png.split(',')[1],'base64'));
    assert.equal(row.calls,14);
    assert.equal(row.triangles,4028);
    assert(row.driver>100);
    assert.equal(row.exposed,0);
    assert(row.interior>100);
    assert.equal(row.leak,0);
    assert(row.changed>100 && row.smoothed>100 && row.coating>100);
  }
  console.log({reordered:result.reordered,uncovered:result.uncovered});
  assert(result.uncovered>100);
  assert.equal(result.reordered,0);
  assert(result.errors.every(row=>row.peak<=2));
});
