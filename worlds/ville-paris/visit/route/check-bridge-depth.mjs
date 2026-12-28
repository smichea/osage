// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {MeshoptSimplifier} from 'meshoptimizer/simplifier';
import {openTab} from './browser-tab.mjs';

// Count offscreen work separately. Three resets its counters for the
// main view, hiding exactly the frames on which a capture is expensive.
function install(){
  const events=window.__THREE_DEVTOOLS__=new EventTarget();
  events.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    const state=window.depthTest={r,captures:0,triangles:0};
    const render=r.render;
    r.render=function(scene,camera){
      const target=r.getRenderTarget();
      const result=render.apply(this,arguments);
      if(!target && camera.isPerspectiveCamera)Object.assign(state,{scene,camera});
      if(target?.depthTexture){
        state.captures++;
        state.triangles+=r.info.render.triangles;
      }
      return result;
    };
    r.debug.onShaderError=(gl,program,vertex,fragment)=>{
      throw Error([gl.getProgramInfoLog(program),gl.getShaderInfoLog(vertex),gl.getShaderInfoLog(fragment)].join(' '));
    };
  });
}

// Read the exact attribute buffers seen by the renderer. The reference
// simplifier runs once in Node, outside timed samples and the client.
async function simplify(tab){
  const [indices,positions,colours]=await tab.evaluate(`(()=>{
    const source=depthTest.scene.getObjectByName('visualCygnes-tree-0').geometry;
    return [source.index,source.attributes.position,source.attributes.color].map(a=>Array.from(a.array));
  })()`);
  assert.equal(indices.length,20143*3);
  assert.equal(positions.length,colours.length);
  await MeshoptSimplifier.ready;
  const [index,error]=MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(indices),
    new Float32Array(positions),3,new Float32Array(colours),3,[.5,.5,.5],null,
    6000,.01,['Prune','Permissive']);
  assert(index.length>0 && index.length<indices.length && error<=.01);
  await tab.evaluate('window.treeIndex='+JSON.stringify(Array.from(index))+'; true');
  return {triangles:index.length/3,error};
}

// A single box crosses a solid occluder. Drawing the box on its
// centre plane hides the front face. Restoring depth must reveal it.
async function occlusion(){
  const T=await import('three');
  const {depthViews}=await import('/crates/osage-hologram/web/depth-views.mjs');
  const {r}=window.depthTest, gl=r.getContext();
  const camera=new T.PerspectiveCamera(55,1,.1,100);
  camera.position.z=12;
  r.setSize(256,256,false);
  const scene=new T.Scene();
  const box=new T.Mesh(new T.BoxGeometry(2,2,2),new T.MeshBasicMaterial({color:0xff0000}));
  const wall=new T.Mesh(new T.PlaneGeometry(6,6),new T.MeshBasicMaterial({color:0x0000ff}));
  scene.add(box,wall);
  const rgba=new Uint8Array(4);
  function centre(z){
    wall.position.z=z;
    r.render(scene,camera);
    gl.readPixels(128,128,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    if(gl.getError()!==gl.NO_ERROR)throw Error('Failed centre sample');
    return Array.from(rgba);
  }
  const pixels=[centre(.5),centre(1.5)];
  for(const warp of [false,true]){
    const views=depthViews(r,[box],[],{warp});
    views.draw(camera,256);
    if(box.visible || views.captures!==1)throw Error('Missing test proxy');
    pixels.push(centre(.5),centre(1.5));
    views.dispose();
    if(!box.visible || scene.children.length!==2)throw Error('Failed to restore source');
  }
  // Fractional source coverage must travel through the original MSAA
  // draw. The single-sample proxy would divide unscaled RGB by alpha.
  box.material.alphaToCoverage=true;
  box.material.opacity=.5;
  box.material.needsUpdate=true;
  const expected=centre(.5),guard=depthViews(r,[box],[]);
  guard.draw(camera,256);
  if(guard.captures || !box.visible || centre(.5).some((v,i)=>v!==expected[i]))
    throw Error('Changed coverage of a multisampled source');
  guard.dispose();
  for(const m of scene.children){m.geometry.dispose();m.material.dispose();}
  return pixels;
}

async function setup(mode,height){
  const THREE=await import('three');
  const state=window.depthTest,{r,scene,camera}=state,gl=r.getContext();
  const width=height*16/9;
  routeAudit.freezeWalkers(true);
  r.setPixelRatio(1);
  r.setSize(width,height,false);
  camera.aspect=width/height;
  camera.updateProjectionMatrix();
  if(gl.drawingBufferHeight!==height || gl.drawingBufferWidth!==width || !gl.getContextAttributes().antialias)
    throw Error('Expected native-size MSAA drawing buffer');
  const meshes=scene.getObjectsByProperty('isMesh',true);
  const trees=meshes.filter(m=>/^visual\/(Cygnes|Grenelle)-tree-\d+$/.test(m.userData.name));
  const images=meshes.filter(m=>m.name.startsWith('depth-view/'));
  const cards=meshes.filter(m=>m.name.startsWith('bridge-cards/'));
  const model=trees[0].geometry;
  const source=trees.map(m=>m.material);
  if(trees.length!==14 || trees.some(m=>m.geometry!==model))throw Error('Different tree population');
  if(['flat','hologram'].includes(mode) && images.length!==14)throw Error('Missing capture sources');
  if(!model.boundingSphere)model.computeBoundingSphere();
  const bounds=trees.map(m=>model.boundingSphere.clone().applyMatrix4(m.matrixWorld));
  let lod;
  if(mode==='meshopt'){
    lod=new THREE.BufferGeometry();
    for(const [name,attribute] of Object.entries(model.attributes))lod.setAttribute(name,attribute);
    lod.setIndex(window.treeIndex);
    lod.boundingSphere=model.boundingSphere.clone();
  }
  const pixels=new Uint8Array(width*height*4);
  const rot=new THREE.Quaternion(),direction=new THREE.Vector3(),position=new THREE.Vector3();
  const reference=new Uint8Array(pixels.length);
  const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),
    x=>x.toString(16).padStart(2,'0')).join('');
  state.sample=async(eye,aim,yaw,repeat,paired)=>{
    position.fromArray(eye);
    const target=direction.set(0,0,-1).applyQuaternion(rot.fromArray(aim))
      .applyAxisAngle(THREE.Object3D.DEFAULT_UP,yaw).add(position).toArray();
    const frames=[];
    function render(){
      const start=performance.now();
      state.captures=state.triangles=0;
      if(lod)for(const [i,sphere] of bounds.entries()){
        const d=position.distanceTo(sphere.center),radius=sphere.radius;
        const diameter=radius*height*camera.projectionMatrix.elements[5]/(d-radius);
        trees[i].geometry=d>70 && d>2*radius && diameter<=144?lod:model;
      }
      routeAudit.setView(eye,target);
      const submitted=performance.now();
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      const ms=performance.now()-start;
      if(gl.isContextLost() || gl.getError()!==gl.NO_ERROR ||
          camera.position.distanceTo(position)>1e-5 || camera.aspect!==width/height)
        throw Error('Invalid capture');
      if(state.captures>1)throw Error('Exceeded capture budget');
      const {triangles,calls}=r.info.render;
      frames.push({ms,submit:submitted-start,triangles,calls,refresh:state.captures,extra:state.triangles});
    }
    render();
    if(repeat){
      while(state.captures && frames.length<=trees.length)render();
      if(state.captures)throw Error('Capture never settled');
      for(let n=0;n<repeat;n++)render();
    }
    // Draw the same frozen scene once more, with only the source trees.
    const all=[...trees,...images,...cards];
    const held=all.map(m=>[m,m.visible,m.material,m.geometry]);
    function select(full){
      if(full){
        for(const [i,m] of trees.entries()){
          m.visible=true;
          m.geometry=model;
          m.material=source[i];
        }
        for(const m of [...images,...cards])m.visible=false;
      }else{
        for(const [m,visible,material,geometry] of held)Object.assign(m,{visible,material,geometry});
      }
    }
    function pass(full){
      select(full);
      const start=performance.now();
      r.render(scene,camera);
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,full?reference:pixels);
      return performance.now()-start;
    }
    const pairs=[];
    pass(true);
    if(paired)for(let k=0;k<8;k++){
      const pair={};
      for(const full of [k%2===0,k%2!==0])pair[full?'source':'candidate']=pass(full);
      pairs.push(pair);
    }
    select(false);
    if(gl.getError()!==gl.NO_ERROR || !reference.some(x=>x))throw Error('Missing reference');
    let changed=0,over16=0,total=0,alpha=0;
    for(let i=0;i<pixels.length;i+=4){
      const d=Math.max(Math.abs(pixels[i]-reference[i]),Math.abs(pixels[i+1]-reference[i+1]),
        Math.abs(pixels[i+2]-reference[i+2]));
      if(d>0)changed++;
      if(d>16)over16++;
      if(pixels[i+3]!==reference[i+3])alpha++;
      total+=d;
    }
    const bytes=images.reduce((sum,m)=>{
      const size=m.material.uniforms.radiance.value?.image.width??0;
      return size?sum+4*size*size+4*(4*size*size-1)/3:sum;
    },0);
    return {frames,pairs,bytes,visible:images.filter(m=>m.visible).length,changed,over16,alpha,total,
      original:await digest(reference),sha:await digest(pixels)};
  };
  return {width,height};
}

const [debug,site,digest,out,file]=process.argv.slice(2);
const bytes=await readFile(file),receipt=JSON.parse(bytes);
assert.equal(receipt.manifest_sha256,digest);
assert.equal(receipt.pathMode,'courtyard-passy');
assert.equal(receipt.stations.length,58);
const tab=await openTab(debug);
const report={manifest:digest,receipt:createHash('sha256').update(bytes).digest('hex'),runs:[]};
const hashes=new Map();
try{
  await tab.call('Page.enable');
  await tab.call('Emulation.setDeviceMetricsOverride',{width:480,height:360,deviceScaleFactor:1,mobile:false});
  await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+install+')()'});
  for(const height of [1080,1440])for(const mode of ['original','meshopt','angular','flat','hologram']){
    await tab.call('Page.navigate',{url:site+'/route.html?audit=sampling&bridge-trees='+mode+'&manifest=/manifests/'+digest+'.json'});
    await tab.waitFor("window.routeAudit && document.querySelector('#status')?.textContent.includes('quartier charg')");
    if(mode==='angular')await tab.waitFor("!!window.depthTest?.scene?.getObjectByName('bridge-cards/visualCygnes-tree-0')");
    if(mode==='meshopt')report.meshopt=await simplify(tab);
    const dimensions=await tab.evaluate('('+setup+')('+JSON.stringify(mode)+','+height+')');
    const run={mode,...dimensions,views:[]};
    report.runs.push(run);
    const sample=async(name,eye,aim,yaw=0,repeat=0)=>{
      const result=await tab.evaluate('depthTest.sample(...'+JSON.stringify([eye,aim,yaw,repeat,name==='37-38'])+')');
      const id=height+'-'+name;
      if(mode==='original'){
        assert.equal(result.changed,0);
        hashes.set(id,result.original);
      }
      assert.equal(result.original,hashes.get(id),id+' reference diverged '+mode);
      assert.equal(result.alpha,0);
      if(!['flat','hologram'].includes(mode))assert(result.frames.every(f=>!f.refresh));
      run.views.push({name,eye,aim,yaw,...result});
      return run.views.at(-1);
    };
    const at=i=>receipt.stations[i].camera;
    for(const i of [37,32,27,22]){
      for(const heading of [37,38]){
        const row=await sample(i+'-'+heading,at(i).eye,at(heading).aim,0,5);
        const warm=row.frames.slice(-5);
        assert(warm.every(f=>!f.refresh));
        if(i===37 && heading===38 && ['flat','hologram'].includes(mode)){
          assert(row.visible>0);
          assert(warm[0].triangles<373744);
        }
        console.log(height,mode,row.name,warm[0].triangles,
          warm.map(f=>f.ms).sort((a,b)=>a-b)[2].toFixed(1),row.over16,row.bytes);
      }
    }
    // A continuous return segment, including sub-metre translations.
    // Keep every refresh, even if part of the view still uses geometry.
    const {eye,aim}=at(38),next=at(39).eye;
    await sample('start',eye,aim,0,1);
    for(let step=1;step<=12;step++){
      const point=eye.map((x,j)=>x+(next[j]-x)*step/12);
      await sample('walk-'+step,point,aim);
    }
    const first=await sample('turn-0',next,aim,0,1);
    for(const degrees of [4,8,4,0]){
      const current=await sample('turn-'+run.views.length,next,aim,degrees*Math.PI/180);
      assert(current.frames.every(f=>!f.refresh),'warm turn triggered a new capture');
      if(!degrees)assert.equal(current.sha,first.sha);
    }
    if(mode==='hologram'){
      const red=[255,0,0,255],blue=[0,0,255,255];
      run.occlusion=await tab.evaluate('('+occlusion+')()');
      assert.deepEqual(run.occlusion,[red,blue,blue,blue,red,blue]);
    }
    await writeFile(join(out,'bridge-depth.json'),JSON.stringify(report));
  }
  // Start each resize with a fresh cache. Replaying a second low-resolution
  // view in an existing scene would keep its earlier, denser allocations.
  report.resizes=[];
  for(const [index,height] of [[37,1080],[37,1440],[32,1080],[27,1080]]) {
    await tab.call('Page.navigate',{url:site+'/route.html?audit=sampling&bridge-trees=hologram&manifest=/manifests/'+digest+'.json'});
    await tab.waitFor("window.routeAudit && document.querySelector('#status')?.textContent.includes('quartier charg')");
    const prepare=h=>tab.evaluate('('+setup+')("hologram",'+h+')');
    const sample=repeat=>tab.evaluate('depthTest.sample(...'+JSON.stringify([
      receipt.stations[index].camera.eye,receipt.stations[38].camera.aim,0,repeat,false,
    ])+')');
    await prepare(540);
    const start=await sample(1);
    await prepare(height);
    const rows=[];
    for(let i=0;i<16;i++) {
      const row=await sample(0);
      assert.equal(row.original,hashes.get(height+'-'+index+'-38'));
      assert.equal(row.alpha,0);
      rows.push(row);
      if(!row.frames[0].refresh)break;
    }
    const final=rows.at(-1), [first]=rows[0].frames;
    assert.equal(final.frames[0].refresh,0);
    assert.equal((await sample(0)).sha,final.sha);
    const total=rows.reduce((n,{frames:[f]})=>n+f.triangles+f.extra,0);
    console.log('resize',index,height,'first',first.triangles+first.extra,'sum',total,
      'over16',rows.map(row=>row.over16));
    if(index===37 && height===1080)assert(first.triangles+first.extra<=.75*232759);
    report.resizes.push({index,height,start,rows});
  }
  await writeFile(join(out,'bridge-depth.json'),JSON.stringify(report));
}finally{await tab.close()}
