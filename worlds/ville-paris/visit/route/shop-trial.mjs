// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {withReplayBrowser} from './recovery-browser.mjs';

async function measure(pin,trial,initial,start){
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
  const scene=new T.Scene(),stop=new AbortController(),select=document.createElement('select');
  for(const name of ['day','night','rain','night-rain','sun','sunset','late','late-rain'])
    select.add(new Option(name,name));
  const session=start==null?undefined:{weather:{tick:BigInt(start),tickHz:30}};
  scene.add(root);
  await finishRoad(content,root,renderer,stop.signal);
  const conditions=visitConditions(scene,contact,initial,select,stop.signal,renderer,session);
  conditions.visual(root);
  const blocks=root.getObjectsByProperty('isMesh',true).find(n=>n.userData.name==='visual/Passy-blocks');
  const controls=blocks.material.userData.shopWindows;
  if(!controls)throw Error('missing shop windows');
  const pos=blocks.geometry.attributes.position;
  let i=0;
  while(i<pos.count && !(Math.abs(pos.getY(i)-1.56)<.001 && Math.abs(pos.getY(i+2)-2.01)<.001))i+=4;
  if(i>=pos.count)throw Error('missing awning');
  const point=j=>new T.Vector3().fromBufferAttribute(pos,i+j).applyMatrix4(blocks.matrixWorld);
  const wall=point(2).lerp(point(3),.5).setY(-.5);
  const outward=point(0).lerp(point(1),.5).setY(-.5).sub(wall).normalize();
  const along=point(1).sub(point(0)).normalize();
  const pane=wall.clone().addScaledVector(outward,-.18);
  const lamp=pane.clone().addScaledVector(along,.54).addScaledVector(outward,-.94).setY(1.08);
  const project=p=>{
    const v=p.clone().project(camera);
    return [(v.x+1)*480,(v.y+1)*270];
  };
  function render(mode){
    controls.visible.value=mode==='original'?0:1;
    controls.depth.value=mode==='paint'?0:1;
    renderer.render(scene,camera);
    const pixels=new Uint8Array(960*540*4);
    gl.readPixels(0,0,960,540,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return {pixels,calls:renderer.info.render.calls,image:renderer.domElement.toDataURL().split(',')[1]};
  }
  const result=trial({T,root,scene,camera,renderer,conditions,select,session,blocks,controls,
    pos,i,point,wall,outward,along,pane,lamp,project,render});
  stop.abort();
  if(blocks.geometry.attributes.shopLocal)throw Error('shop attribute leak');
  renderer.dispose();
  return result();
}

export async function shopTrial(manifest,trial,initial='day',start=null){
  return withReplayBrowser(manifest,async(tab,pin)=>{
    return tab.evaluate('('+measure.toString()+')('+JSON.stringify(pin)+','+trial.toString()+','+JSON.stringify(initial)+','+JSON.stringify(start)+')');
  });
}
