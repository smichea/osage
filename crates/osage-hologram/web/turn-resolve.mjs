// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {Matrix3,Matrix4,Vector3} from 'three';

const minTrace=1+2*Math.cos(8*Math.PI/180);

// Record the view actually drawn. A perspective projection maps a
// direction to homogeneous (u*w,v*w,w) with w=-z in camera space.
// The two maps below operate on bottom-up, normalised WebGL UVs.
export function turnHistory(){
  const eye=new Vector3(),previousEye=new Vector3(),lens=new Matrix4(),root=new Matrix4();
  const view=new Matrix3(),previousView=new Matrix3(),rotation=new Matrix3(),project=new Matrix3();
  const toPrevious=new Matrix3(),fromPrevious=new Matrix3();
  const maps={toPrevious,fromPrevious};
  let lastScene,lastCamera,lastTime,layers;

  function reset(){
    lastScene=lastCamera=lastTime=undefined;
  }
  function advance(scene,camera,time){
    if(!camera?.isPerspectiveCamera || !scene?.matrixWorld || !Number.isFinite(time))return reset();
    const projection=camera.projectionMatrix,p=projection.elements;
    const world=camera.matrixWorld.elements,inv=camera.matrixWorldInverse.elements;
    if(!p.every(Number.isFinite) || !world.every(Number.isFinite) || !inv.every(Number.isFinite) ||
        p[3] || p[7] || p[11]!==-1 || p[12] || p[13] || p[15] ||
        !(p[0]>0 && p[5]>0) || p[1] || p[4])return reset();
    eye.setFromMatrixPosition(camera.matrixWorld);
    view.setFromMatrix4(camera.matrixWorldInverse);
    if(Math.abs(view.determinant()-1)>1e-8)return reset();
    let result;
    if(scene===lastScene && camera===lastCamera && time>lastTime && time-lastTime<=100 &&
        layers===camera.layers.mask && root.equals(scene.matrixWorld) &&
        eye.equals(previousEye) && projection.equals(lens) && !view.equals(previousView)){
      // R_previous * inverse(R_current), including a camera's parent.
      rotation.copy(view).invert().premultiply(previousView);
      const r=rotation.elements;
      if(r[0]+r[4]+r[8]>=minTrace){
        project.set(.5*p[0],0,.5*(p[8]-1), 0,.5*p[5],.5*(p[9]-1), 0,0,-1);
        toPrevious.copy(project).invert().premultiply(rotation).premultiply(project);
        fromPrevious.copy(toPrevious).invert();
        result=maps;
      }
    }
    previousEye.copy(eye);
    lens.copy(projection);
    root.copy(scene.matrixWorld);
    layers=camera.layers.mask;
    previousView.copy(view);
    lastScene=scene;
    lastCamera=camera;
    lastTime=time;
    return result;
  }
  return {advance,reset};
}
