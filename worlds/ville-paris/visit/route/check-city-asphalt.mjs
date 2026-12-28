// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';

async function measure({reference,candidate,mime}) {
  const T=await import('/three/build/three.module.js');
  const {scene,renderer,camera}=window.liveEye;
  const gl=renderer.getContext();
  if(!gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL).includes('SwiftShader'))
    throw Error('software renderer required');
  let bridge;
  scene.traverseVisible(mesh=>{if(mesh.userData.crossing?.kind==='bridge') bridge=mesh;});
  const road=bridge.material[1], control=road.map;
  const {drawingBufferWidth:w,drawingBufferHeight:h}=gl;
  const textures=[];
  async function decode(data,type) {
    const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
    const image=await createImageBitmap(new Blob([bytes],{type}),
      {imageOrientation:'flipY',colorSpaceConversion:'none'});
    const map=control.clone();
    map.source=new T.Source(image);
    map.needsUpdate=true;
    textures.push(map);
    if(image.width!==1024 || image.height!==1024) throw Error('unexpected road map dimensions');
    return map;
  }
  const mask=new T.ShaderMaterial({
    side:road.side, uniforms:{invert:{value:false}},
    vertexShader:`varying vec3 eye;
      void main() {
        eye=(modelViewMatrix*vec4(position,1.)).xyz;
        gl_Position=projectionMatrix*vec4(eye,1.);
      }`,
    fragmentShader:`varying vec3 eye;
      uniform bool invert;
      void main() {
        float d=length(eye);
        vec3 band=d<4.?vec3(1,0,0):d<12.?vec3(0,1,0):vec3(0,0,1);
        gl_FragColor=vec4(invert?1.-band:band,1.);
      }`
  });
  const eye=camera.clone();
  eye.rotateX(-Math.PI/12);
  function frame() {
    renderer.render(scene,eye);
    const pixels=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    if(gl.getError()!==gl.NO_ERROR) throw Error('bridge readback failed');
    return pixels;
  }
  try {
    const truth=await decode(reference,'image/png'),trial=await decode(candidate,mime);
    const original=frame();
    road.map=truth;
    const target=frame();
    road.map=trial;
    const edited=frame();
    road.map=control;
    if(!frame().every((value,i)=>value===original[i])) throw Error('unstable bridge control');
    bridge.material[1]=mask;
    const a=frame();
    mask.uniforms.invert.value=true;
    const b=frame();
    const sums=Array.from({length:3},()=>({pixels:0,loss:[0,0],max:[0,0],changed:0}));
    for(let i=0;i<a.length;i+=4) {
      // Ignore background and partial coverage at both depth and silhouette edges.
      const r=a[i]-b[i],g=a[i+1]-b[i+1],blue=a[i+2]-b[i+2];
      if(Math.abs(r)!==255 || Math.abs(g)!==255 || Math.abs(blue)!==255 || r+g+blue!==-255) continue;
      const row=sums[r>0?0:g>0?1:2];
      row.pixels++;
      if(original[i]!==edited[i] || original[i+1]!==edited[i+1] || original[i+2]!==edited[i+2]) row.changed++;
      for(let j=0;j<3;j++) {
        const k=i+j;
        const u=Math.abs(original[k]-target[k]),v=Math.abs(edited[k]-target[k]);
        row.loss[0]+=u*u;
        row.loss[1]+=v*v;
        row.max[0]=Math.max(row.max[0],u);
        row.max[1]=Math.max(row.max[1],v);
      }
    }
    return {w,h,full:!!road.normalMap && !!road.roughnessMap,sums};
  } finally {
    road.map=control;
    bridge.material[1]=road;
    mask.dispose();
    for(const map of textures) {map.dispose();map.image.close();}
  }
}

export async function compareAsphalt(tab,input,albedoOnly) {
  const {sizes,...images}=input;
  const {w,h,full,sums}=await tab.evaluate('('+measure.toString()+')('+JSON.stringify(images)+')');
  assert.equal(full,!albedoOnly);
  const bands=sums.map(({pixels,changed,loss,max},i)=>{
    assert.ok(pixels>=256 && loss.every(n=>n>0),JSON.stringify(sums));
    const psnr=loss.map(error=>10*Math.log10(3*pixels*255**2/error));
    return {metres:['0-4','4-12','12+'][i],pixels,changed,psnr,max,delta:psnr[1]-psnr[0]};
  });
  return {w,h,full,mime:images.mime,sizes,bands,passes:sizes[1]<=.8*sizes[0] && bands.every(r=>r.delta>=-.5)};
}
