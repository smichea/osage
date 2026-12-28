// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';
import {depthViews} from './depth-views.mjs';

function read(r,scene,camera,width,height){
  r.render(scene,camera);
  const gl=r.getContext(),data=new Uint8Array(4*width*height);
  gl.readPixels((gl.drawingBufferWidth-width)>>1,(gl.drawingBufferHeight-height)>>1,
    width,height,gl.RGBA,gl.UNSIGNED_BYTE,data);
  return data;
}

function lighting(r){
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(60,1,.1,500);
  camera.position.z=50;
  r.setSize(256,256,false);
  const box=new T.Mesh(new T.BoxGeometry(4,4,4),new T.MeshStandardMaterial());
  box.layers.enable(1);
  const red=new T.AmbientLight(0xff0000,2),green=new T.AmbientLight(0x00ff00,2);
  green.layers.set(1);
  scene.add(box,red);
  red.add(green);
  const masks=[1,3,7,2,1],rows=[];
  function centre(mask){
    camera.layers.mask=mask;
    return [...read(r,scene,camera,1,1).subarray(0,3)];
  }
  const reference=masks.map(centre);
  const views=depthViews(r,[box],[red,green]);
  try{
    for(const [i,mask] of masks.entries()){
      camera.layers.mask=mask;
      views.draw(camera,256);
      const actual=centre(mask),expected=reference[i],captures=views.captures;
      rows.push({mask,actual,expected,captures});
      if(box.visible || captures!==[1,2,2,3,4][i] ||
        (expected[0]>0)!==!!(mask&1) || (expected[1]>0)!==!!(mask&2) ||
        actual.some((v,c)=>Math.abs(v-expected[c])>2))
        throw Error('Light mismatch '+JSON.stringify(rows));
    }
    return rows;
  }finally{views.dispose();box.geometry.dispose();box.material.dispose();}
}

// The front red plate hides a narrow blue stripe on the green rear
// plate. Its outermost vertex is inside the four-unit test sphere.
function plates(){
  const positions=[],colours=[],s=1.3;
  for(const [a,b,z,...rgb] of [
    [-s,0,3.5,1,0,0],[-s,-.2,-3.5,0,1,0],[-.2,-.02,-3.5,0,0,1],[-.02,s,-3.5,0,1,0],
  ])for(const [x,y] of [[a,-s],[b,-s],[b,s],[a,-s],[b,s],[a,s]]){
    positions.push(x,y,z);
    colours.push(...rgb);
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  g.setAttribute('color',new T.Float32BufferAttribute(colours,3));
  g.boundingSphere=new T.Sphere(new T.Vector3(),4);
  return g;
}

function compare(image,control){
  const linear=c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4;
  const rgb=bytes=>linear(bytes/255);
  let squared=0,revealed=0,missed=0,wrongDepth=0,red=0;
  for(let i=0;i<image.frame.length;i+=4){
    for(let c=i;c<i+3;c++)squared+=(rgb(image.frame[c])-rgb(control.frame[c]))**2;
    if(image.frame[i]===255)red++;
    if(control.frame[i+2]===255){
      revealed++;
      if(rgb(image.frame[i+2])<.25)missed++;
      if(control.probe[i+1]!==255 || control.probe[i]!==255)throw Error('Hidden depth witness');
      if(image.probe[i]!==255 || image.probe[i+1]!==255)wrongDepth++;
    }
  }
  if(!red)throw Error('No front plate');
  return {rms:Math.sqrt(squared/(128*32*3)),revealed,missed,wrongDepth};
}

function motion(r,x){
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(2*Math.atan(.5)*T.MathUtils.RAD2DEG,1,.1,500);
  const geometry=plates(),paint=new T.MeshBasicMaterial({vertexColors:true});
  const target=new T.Mesh(geometry,paint),other=new T.Mesh(geometry,paint);
  other.layers.set(1);
  // This white surface must pass behind the red plate and in front
  // of the rear plate. Inspect it without scheduling another capture.
  const probe=new T.Mesh(new T.PlaneGeometry(2.4,2.4),new T.MeshBasicMaterial());
  scene.add(target,other,probe);
  function setup(offset,h){
    r.setSize(256,h,false);
    if(r.getContext().drawingBufferHeight!==h)throw Error('Unexpected image height');
    camera.aspect=256/h;
    camera.updateProjectionMatrix();
    camera.position.set(offset,0,100);
    camera.layers.set(0);
  }
  function shot(){
    probe.visible=false;
    const frame=read(r,scene,camera,128,32);
    probe.visible=true;
    return {frame,probe:read(r,scene,camera,128,32)};
  }
  function trial(reuseOnResize){
    setup(0,720);
    const views=depthViews(r,[other,target],[],{reuseOnResize});
    try{
      views.draw(camera,720);
      if(views.captures!==1 || target.visible)throw Error('Missing first capture');
      setup(x,1440);
      // Another source takes the one capture slot on the resize frame.
      // Exclude its layer from readback to isolate the waiting source.
      camera.layers.enable(1);
      views.draw(camera,1440);
      if(views.captures!==2 || other.visible)throw Error('Resize budget');
      camera.layers.disable(1);
      const held=!target.visible,first=shot();
      views.draw(camera,1440);
      if(views.captures!==3 || target.visible)throw Error('Missing density upgrade');
      return {held,first,fresh:shot()};
    }finally{views.dispose();}
  }
  try{
    setup(x,1440);
    const control=shot(),baseline=trial(false),reuse=trial(true);
    const result={x,held:reuse.held,baseline:compare(baseline.first,control),
      waiting:compare(reuse.first,control),fresh:compare(reuse.fresh,control)};
    const matches=(a,b)=>['frame','probe'].every(key=>a[key].every((v,i)=>v===b[key][i]));
    if(baseline.held || !matches(control,baseline.first) || !matches(baseline.fresh,reuse.fresh) ||
       !matches(control,shot()) || reuse.held!==(x<=1.5) || (!reuse.held && !matches(control,reuse.first)) ||
       (x===0 && result.baseline.revealed) ||
       (x===1.5 && (result.baseline.revealed!==32 || result.fresh.missed || result.fresh.wrongDepth)))
      throw Error('Invalid motion comparison '+JSON.stringify(result));
    return result;
  }finally{geometry.dispose();paint.dispose();probe.geometry.dispose();probe.material.dispose();}
}

export function check(r){
  return {lighting:lighting(r),motion:[0,.8,1.5,1.61].map(x=>motion(r,x))};
}
