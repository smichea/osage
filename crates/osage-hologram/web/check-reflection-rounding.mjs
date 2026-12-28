// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Serialised into an isolated Three browser. Red texels are stale:
// only a lookup outside the reflection scissor can return them.
export async function checkReflectionRounding(){
  const T=await import('three');
  const {Reflector}=await import('three/addons/objects/Reflector.js');
  const {reflectionWindow}=await import('/crates/osage-hologram/web/reflection-window.mjs');
  const {r}=window.passes,side=2048,left=1504,bottom=512,span=32;
  const previous=r.getRenderTarget(),data=new Uint8Array(4*span*span);
  const shape=new T.BufferGeometry().setIndex([0,2,1,2,3,1]);
  shape.setAttribute('position',new T.Float32BufferAttribute([
    8176,0,-16, 8192,0,-16, 8176,0,0, 8192,0,0],3));
  const camera=new T.PerspectiveCamera(90,1,.05,200);
  // The lookup translation falls just below half a Float32 step.
  camera.position.set(8192-(2**-5-2**-11+2**-15),2**-5,2**-4);
  camera.updateMatrixWorld();
  const mirror=new Reflector(shape,{textureWidth:side,textureHeight:side,multisample:0});
  mirror.rotation.x=-Math.PI/2;
  mirror.updateMatrixWorld();
  const target=mirror.getRenderTarget();
  const output=new T.WebGLRenderTarget(side,side,{samples:0});
  const material=new T.ShaderMaterial({
    uniforms:{reflection:{value:target.texture},lookup:mirror.material.uniforms.textureMatrix},
    vertexShader:`
      uniform mat4 lookup;
      varying vec4 vLookup;
      void main(){
        vLookup=lookup*vec4(position.x,-position.z,0.,1.);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    // Red measures stale contributions, blue distinguishes coverage.
    fragmentShader:`
      uniform sampler2D reflection;
      varying vec4 vLookup;
      void main(){
        gl_FragColor=vec4(texture2DProj(reflection,vLookup).r,0.,1.,1.);
      }`
  });
  const receiver=new T.Mesh(shape,material);
  receiver.frustumCulled=false;
  receiver.updateMatrixWorld();
  const paint=colour=>{
    const scene=new T.Scene();
    scene.background=new T.Color(colour);
    return scene;
  };
  const stale=paint(0xff0000),fresh=paint(0x00ff00),scene=paint(0);
  scene.add(receiver);
  const draw=reflectionWindow(receiver);

  function run(fixed){
    let box,covered=0,missed=0,centre;
    r.setRenderTarget(target);
    r.render(stale,camera);
    r.setRenderTarget(previous);
    const reflect=()=>{
      if(!target.scissorTest)throw Error('Missing reflection scissor');
      box=target.scissor.toArray();
      mirror.onBeforeRender(r,fresh,camera);
    };
    if(fixed){
      target.scissor.set(...fixed);
      target.scissorTest=true;
      try{reflect();}finally{
        target.scissorTest=false;
        target.scissor.set(0,0,side,side);
      }
    }else draw(camera,target,0,0,reflect);
    r.setRenderTarget(output);
    r.render(scene,camera);
    r.readRenderTargetPixels(output,left,bottom,span,span,data);
    for(let i=0;i<span*span;i++){
      if(!data[4*i+2])continue;
      covered++;
      const red=data[4*i];
      if(red)missed++;
      if(i===(512-bottom)*span+1526-left)centre=red;
    }
    if(centre===undefined)throw Error('Uncovered pixel centre');
    return {box,covered,missed,centre};
  }

  try{
    // Keep the unguarded left edge as a control after the fix.
    const control=run([517,0,side-517,side]);
    if(!control.centre)throw Error('Loss not reproduced');
    return {control,current:run()};
  }finally{
    r.setRenderTarget(previous);
    output.dispose();
    mirror.dispose();
    material.dispose();
    shape.dispose();
  }
}
