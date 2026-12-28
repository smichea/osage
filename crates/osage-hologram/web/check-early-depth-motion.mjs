// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Serialised into the isolated browser. The blue clear colour is visible
// only where an obsolete depth write rejects the newly uncovered wall.
export async function checkEarlyDepthMotion(){
  const T=await import('three');
  const {earlyDepth}=await import('/crates/osage-hologram/web/early-depth.mjs');
  const {r}=window.passes,side=32,previous=r.getRenderTarget();
  const target=new T.WebGLRenderTarget(side,side,{samples:0});
  const scene=new T.Scene();
  scene.background=new T.Color(0x0000ff);
  scene.matrixWorldAutoUpdate=false;
  const camera=new T.OrthographicCamera(-16,16,16,-16,.1,10);
  camera.position.z=5;
  camera.updateMatrixWorld();
  const front=new T.Mesh(new T.BoxGeometry(8,8,1),
    new T.MeshStandardMaterial({color:0,emissive:0xff0000}));
  const wall=new T.Mesh(new T.PlaneGeometry(side,side),new T.MeshBasicMaterial({color:0x00ff00}));
  wall.position.z=-2;
  scene.add(front,wall);
  const pass=earlyDepth(front,r),proxy=front.children[0];
  function render(){
    const pixels=new Uint8Array(4*side*side);
    r.setRenderTarget(target);
    r.render(scene,camera);
    r.readRenderTargetPixels(target,0,0,side,side,pixels);
    return pixels;
  }
  try{
    front.position.x=-8;
    scene.updateMatrixWorld(true);
    const stale=front.matrixWorld.clone();
    front.position.x=8;
    front.updateWorldMatrix(true,false);
    pass.update(false);
    const normal=render();
    pass.update(true);
    if(!proxy.visible)throw Error('Missing depth draw');
    const current=render();
    proxy.matrixWorld.copy(stale);
    const control=render();
    let exposed=0,missed=0;
    for(let i=0;i<side*side;i++){
      const x=i%side,y=Math.floor(i/side);
      const old=x>=4 && x<12 && y>=12 && y<20;
      const blue=control[4*i+2]>0;
      if(old!==blue || (old && !normal[4*i+1]))throw Error('Invalid stale depth control');
      if(blue)exposed++;
      for(let k=4*i;k<4*i+4;k++)if(current[k]!==normal[k])missed++;
    }
    return {exposed,missed};
  }finally{
    r.setRenderTarget(previous);
    pass.dispose();
    for(const mesh of [front,wall]){
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    target.dispose();
  }
}
