// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {spatialFilter, spatialResolve} from './spatial-resolve.mjs';
import {turnHistory} from './turn-resolve.mjs';
import {stripCoverage,measureStrips} from './check-oblique-switch.mjs';
import {flatCells,resolutionErrors} from './check-resolve-grids.mjs';

test('flat cells count clamped borders and only completely constant groups',()=>{
  const rgba=new Uint8Array(4+3*2*4).fill(255).subarray(4);
  assert.deepEqual(flatCells(rgba,3,2,6,4),{pixels:24,quads:6});
  for(const channel of [0,1,2,3]){
    rgba.fill(255);
    rgba[8+channel]=rgba[20+channel]=254;
    // The four outer columns are constant but the two central cells
    // of the right-hand groups straddle the one-code step.
    assert.deepEqual(flatCells(rgba,3,2,6,4),{pixels:16,quads:2});
  }
  assert.throws(()=>flatCells(rgba,3,2,5,4),RangeError);
});

test('a change can either reveal or cancel a display error at the same pixel',()=>{
  const pixels=values=>new Uint8Array(values.flatMap(r=>[r,0,0,255]));
  const ref=pixels([0,24,0,24]);
  // Rows repeat. Wrapping the right edge into the next row would count
  // an extra edge. Only the second column reaches the 24-code threshold.
  const m=resolutionErrors(2,ref,pixels([16,44,0,24]),pixels([18,24,0,7]));
  assert.equal(m.edges,2);
  assert.deepEqual(m.size,{energy:656,edgeEnergy:400,over16:1});
  assert.deepEqual(m.geometry,{energy:693,edgeEnergy:689,over16:2});
  assert.deepEqual(m.total,{energy:613,edgeEnergy:289,over16:2});
  assert.equal(m.cross,64-800);
  assert.equal(m.added,2);
  assert.equal(m.cleared,1);
  assert.equal(m.changed,3);
  assert.equal(m.localSize,656);
});

test('the common-grid control rejects invalid shapes and non-opaque pixels',()=>{
  const p=new Uint8Array([0,0,0,255,1,2,3,255]);
  for(const w of [0,1.5,3])assert.throws(()=>resolutionErrors(w,p,p,p),RangeError);
  assert.throws(()=>resolutionErrors(1,p,p,p.slice(4)),RangeError);
  const control=resolutionErrors(1,p,p,p);
  assert.equal(control.total.energy,0);
  assert.equal(control.total.over16,0);
  const blue=p.slice();
  blue[6]=27;
  assert.equal(resolutionErrors(1,blue,p,p).edges,1);
  assert.equal(resolutionErrors(1,p,blue,blue).size.over16,1);
  p[7]=254;
  assert.throws(()=>resolutionErrors(1,p,p,p),/opaque/);
});

test('a systematic subpixel shift fails even when every row is within the coarse tolerance',()=>{
  const w=160,h=120,slope=-.375;
  for(const [x,y] of [[0,0],[1/16,0],[0,.5]]){
    const scores=measureStrips(),data=new Uint8Array(4*w*h).fill(255);
    for(let n=0;n<=16;n++){
      const phase=n/16-.5;
      for(let j=0;j<h;j++)for(let i=0;i<w;i++){
        const k=4*(j*w+i);
        const truth=stripCoverage(i-w/2+x,j-h/2+y,1,1,slope,phase);
        data.fill(Math.round(255*truth),k,k+3);
      }
      scores.sample([data,data],[255,255],1,slope,phase);
    }
    if(x||y)assert.throws(()=>scores.result(),/Systematic strip displacement/);
    else assert(Math.abs(scores.result().position[0].bias)<1/256);
  }
});

test('strip coverage matches independent row quadrature in both directions',()=>{
  const N=2048;
  for(const s of [-.875,-.375,0,.125,.875])for(const phase of [-.5,0,.1875,.5])
    for(const [dx,dy] of [[1,1],[1/.65,1/.65],[.5/.8,.5/.8],[.9,1.4]])
      for(const [x,y] of [[-.5,-.5],[-1.2,.42],[.13,-1.7],[1.2,0],[4,-1]]){
        const half=Math.hypot(1,s)/2;
        let area=0;
        for(let j=0;j<N;j++){
          const centre=phase-s*(y+(j+.5)*dy/N);
          area+=Math.max(0,Math.min(x+dx,centre+half)-Math.max(x,centre-half));
        }
        const actual=stripCoverage(x,y,dx,dy,s,phase);
        // The clipped horizontal length is |s|-Lipschitz in y.
        assert(Math.abs(actual-area/(dx*N))<=Math.abs(s)*dy/(4*dx*N)+1e-11);
        assert(actual>=-1e-12 && actual<=1+1e-12);
      }
});

function fixture(ratio=1.25,width=809,height=501,method) {
  const view=new T.PerspectiveCamera(), scene=new T.Scene();
  const viewport=new T.Vector4(0,0,width,height), frames=[], calls=[];
  const physical=viewport.clone().multiplyScalar(ratio).round();
  const r={
    info:{autoReset:true}, xr:{isPresenting:false}, isWebGLRenderer:true,
    autoClear:true, autoClearColor:true, autoClearDepth:true, outputColorSpace:T.SRGBColorSpace,
    capabilities:{maxTextureSize:2048}, getPixelRatio:()=>ratio,
    getRenderTarget:()=>null, getScissorTest:()=>false,
    getViewport:out=>out.copy(viewport),
    getCurrentViewport:out=>out.copy(physical),
    getDrawingBufferSize:out=>out.set(Math.floor(width*ratio),Math.floor(height*ratio)),
    setViewport(...args){
      if(args.length===1) viewport.copy(args[0]);else viewport.set(...args);
      physical.copy(viewport).multiplyScalar(ratio).round();
    },
    setRenderTarget(target){
      assert.equal(target,null);
      physical.copy(viewport).multiplyScalar(ratio).floor();
    },
    copyFramebufferToTexture(frame){frames.push(frame);},
    render(root,camera){
      calls.push({root,camera,viewport:viewport.clone().multiplyScalar(ratio),auto:this.info.autoReset,clear:this.autoClear});
    },
  };
  const pass=spatialResolve(r,method);
  return {r,scene,view,viewport,frames,calls,pass,draw:(scale=.65)=>pass.draw(scene,view,scale)};
}

test('preserves both full viewport paths when a copy succeeds or throws',()=>{
  for(const [w,h] of [[543,547],[543,544],[544,547],[544,544],[549,545]]){
    for(const floor of [false,true]){
      const {r,draw,pass,viewport}=fixture(1.25,w,h);
      const logical=viewport.clone(),read=()=>r.getCurrentViewport(new T.Vector4());
      const rounded=read();
      if(floor)r.setRenderTarget(null);
      const before=read();
      const bind=r.setRenderTarget,copy=r.copyFramebufferToTexture;
      let binds=0;
      r.setRenderTarget=target=>{binds++;bind(target);};
      try{
        r.copyFramebufferToTexture=()=>{throw Error('interrupted');};
        assert.throws(()=>draw(),/interrupted/);
        assert.deepEqual(read(),before);
        assert.deepEqual(viewport,logical);
        r.copyFramebufferToTexture=copy;
        assert(draw());
        assert.deepEqual(read(),before);
        assert.deepEqual(viewport,logical);
        assert.equal(binds,before.equals(rounded) ? 0 : 2);
      }finally{pass.dispose();}
    }
  }
});

test('reuses one display texture and preserves a fractional viewport through nested renders',()=>{
  for(const ratio of [1,1.1,1.25,1.5]){
    const {scene,view,viewport,frames,calls,pass,draw}=fixture(ratio);
    const original=viewport.clone();
    assert(draw() && draw());
    assert.equal(calls.length,4);
    assert.equal(frames[0],frames[1]);
    const [main,resolve]=calls;
    const {width,height}=frames[0].image;
    assert.equal(width,Math.floor(Math.floor(809*ratio)*.65));
    assert.equal(height,Math.floor(Math.floor(501*ratio)*.65));
    assert.equal(main.root,scene);
    assert.equal(main.camera,view);
    assert.deepEqual(main.viewport.clone().floor().toArray(),[0,0,width,height]);
    assert.deepEqual(main.viewport.clone().round().toArray(),[0,0,width,height]);
    assert.equal(resolve.auto,false);
    assert.equal(resolve.clear,false);
    assert.deepEqual(resolve.viewport,original.clone().multiplyScalar(ratio));
    assert.deepEqual(viewport,original);
    assert(!resolve.root.material.depthTest && !resolve.root.material.toneMapped);
    assert.equal(resolve.root.material.uniforms.image.value,null);
    let freed=0;
    for(const obj of [frames[0],resolve.root.geometry,resolve.root.material])
      obj.addEventListener('dispose',()=>++freed);
    assert(draw(.5));
    assert.notEqual(frames[2],frames[0]);
    assert.equal(freed,1);
    frames[2].addEventListener('dispose',()=>++freed);
    pass.dispose();
    pass.dispose();
    assert.equal(freed,4);
    assert.equal(draw(),false);
  }
});

test('integral percent scales keep both rows and columns on physical pixel boundaries',()=>{
  for(const [w,h,ratio] of [[2560,1440,1.25],[1440,2560,1],[1920,1080,1],[1377,901,1]]){
    const {draw,pass,frames,r}=fixture(ratio,w/ratio,h/ratio);
    r.capabilities.maxTextureSize=4096;
    try{
      for(let i=1;i<100;i++){
        assert(draw(i/100));
        const {width,height}=frames.at(-1).image;
        assert.deepEqual([width,height],[Math.floor(w*i/100),Math.floor(h*i/100)],w+' by '+h+' at '+i+'%');
      }
    }finally{pass.dispose();}
  }
});

test('the scale immediately below an exact ratio still rounds down',()=>{
  const {draw,pass,frames,r}=fixture(1,1440,1440);
  try{
    for(const [scale,n] of [[.7,1008],[.7-Number.EPSILON/2,1007],[.333,479],[1-Number.EPSILON/2,1439]]){
      assert(draw(scale));
      const {width,height}=frames.at(-1).image;
      assert.deepEqual([width,height],[n,n]);
    }
    r.capabilities.maxTextureSize=1007;
    assert.equal(draw(.7),false);
  }finally{pass.dispose();}
});

test('one requested physical pixel is enough even when its reciprocal rounds low',()=>{
  const {draw,pass,frames}=fixture(1,49,98);
  try{
    assert(draw(1/49));
    const {width,height}=frames[0].image;
    assert.deepEqual([width,height],[1,2]);
  }finally{pass.dispose();}
});

test('a size query has no draw effects and tracks the next physical source',()=>{
  const {draw,pass,view,r,viewport,frames,calls}=fixture(1.25,574,336);
  const full=viewport.clone(),size=new T.Vector2();
  const query=scale=>pass.getSourceSize(view,scale,size);
  try{
    assert.equal(query(.65),size);
    assert.deepEqual(size.toArray(),[466,273]);
    assert.deepEqual(query(.5).toArray(),[358,210]);
    assert.deepEqual(viewport,full);
    assert.equal(calls.length+frames.length,0);
    const render=r.render;
    r.render=function(root,camera){
      // Such a query must not replace the saved full viewport with the
      // current temporary one, including during the screen pass.
      assert.equal(query(.65),null);
      assert.deepEqual(size.toArray(),[358,210]);
      render.call(this,root,camera);
    };
    assert(draw(.65));
    assert.deepEqual(viewport,full);
    const {width,height}=frames[0].image;
    assert.deepEqual([width,height],[466,273]);
    assert.deepEqual(query(.65).toArray(),[width,height]);
    r.autoClear=false;
    assert(!draw(.65));
    assert.equal(query(.65),null);
    assert.equal(frames.length,1);
    r.autoClear=true;
    assert.deepEqual(query(.65).toArray(),[width,height]);
  }finally{pass.dispose();}
  assert.equal(query(.65),null);
});

test('projection uses the physical grid before scaling either axis',()=>{
  const {draw,pass,view,frames}=fixture(1.25,543,549);
  try{
    const size=new T.Vector2();
    assert.equal(pass.getSourceSize(view,.65,size),size);
    // A single floor of logical size times combined scale gives 441 × 446.
    assert.deepEqual(size.toArray(),[440,445]);
    assert(draw(.65));
    const {width,height}=frames[0].image;
    assert.deepEqual(size.toArray(),[width,height]);
  }finally{pass.dispose();}
});

test('unsupported render states leave the caller in control',()=>{
  const {draw,r,pass,view,viewport,frames,calls}=fixture();
  const size=new T.Vector2(17,21);
  for(const scale of [0,1,-1,1.1,NaN,Infinity,.0001]){
    assert.equal(pass.getSourceSize(view,scale,size),null);
    assert.equal(draw(scale),false);
  }
  for(const [obj,key,value] of [
    [r,'getRenderTarget',()=>({})],[r,'getScissorTest',()=>true],[r,'autoClear',false],
    [r,'autoClearColor',false],[r,'autoClearDepth',false],[r.xr,'isPresenting',true],
    [r,'outputColorSpace',T.LinearSRGBColorSpace],[view,'isArrayCamera',true],
    [view,'viewport',new T.Vector4()],[r.capabilities,'maxTextureSize',64],
    [viewport,'x',1],[viewport,'w',120],
  ]){
    const old=obj[key];
    obj[key]=value;
    assert.equal(pass.getSourceSize(view,.65,size),null,key);
    assert.equal(draw(),false,key);
    obj[key]=old;
  }
  assert.deepEqual(size.toArray(),[17,21]);
  assert.equal(frames.length+calls.length,0);
  for(const method of ['invalid','constructor','__proto__',['bounded']])
    assert.throws(()=>spatialFilter(method),RangeError);
  pass.dispose();
});

test('viewport, clear mode and accounting survive exceptions and a nested attempt',()=>{
  for(const failure of ['scene','copy','screen']){
    const {r,draw,scene,viewport,pass}=fixture();
    const before=viewport.clone(),render=r.render,copy=r.copyFramebufferToTexture;
    r.info.autoReset=false;
    r.render=function(root,camera){
      assert.equal(draw(),false);
      if(failure===(root===scene?'scene':'screen'))throw Error('interrupted');
      render.call(this,root,camera);
    };
    if(failure==='copy')r.copyFramebufferToTexture=()=>{throw Error('interrupted');};
    assert.throws(()=>draw(),/interrupted/);
    assert.deepEqual(viewport,before);
    assert(r.autoClear && !r.info.autoReset);
    r.render=render;
    r.copyFramebufferToTexture=copy;
    assert(draw());
    pass.dispose();
  }
});

test('disposal from a drawing callback defers release and aborts unfinished work',()=>{
  for(const phase of ['scene','copy','filter','resize']){
    const {draw,r,scene,pass,calls,frames,viewport}=fixture();
    const before=viewport.clone();
    assert(draw());
    const render=r.render,copy=r.copyFramebufferToTexture;
    let released=0;
    for(const obj of [frames[0],calls[1].root.material,calls[1].root.geometry])
      obj.addEventListener('dispose',()=>released++);
    function cancel(){
      pass.dispose();
      assert.equal(draw(),false);
    }
    if(phase==='resize')frames[0].addEventListener('dispose',cancel);
    r.render=function(root,camera){
      if(phase===(root===scene?'scene':'filter')){
        cancel();
        assert.equal(released,0);
      }
      render.call(this,root,camera);
    };
    r.copyFramebufferToTexture=function(texture){
      assert(texture);
      copy.call(this,texture);
      if(phase==='copy')cancel();
    };
    assert.equal(draw(phase==='resize' ? .5 : .65),phase==='filter');
    assert.equal(frames.length,phase==='scene'||phase==='resize'?1:2);
    assert.deepEqual(viewport,before);
    assert.equal(released,3);
    assert.equal(draw(),false);
    pass.dispose();
    assert.equal(released,3);
  }
});

test('turn maps follow projected rays at every depth, including off-axis and parented views',()=>{
  const rig=new T.Group(),camera=new T.PerspectiveCamera(71,1.8,.05,900);
  rig.position.set(13,17,-23);
  rig.rotation.set(.3,.1,-.2);
  rig.add(camera);
  camera.setViewOffset(1800,1000,90,75,1540,890);
  const scene=new T.Scene(),history=turnHistory();
  rig.updateMatrixWorld(true);
  assert.equal(history.advance(scene,camera,0),undefined);
  const first=camera.clone();
  first.matrixWorldInverse.copy(camera.matrixWorldInverse);
  rig.rotateY(.044);
  camera.rotation.set(-.04,.02,.031);
  rig.updateMatrixWorld(true);
  const maps=history.advance(scene,camera,16);
  for(const z of [-.9,.25,.999])for(const x of [-.93,0,.7])for(const y of [-.72,.1,.97]){
    const world=new T.Vector3(x,y,z).unproject(camera);
    const old=world.project(first);
    const uv=new T.Vector3((x+1)*.5,(y+1)*.5,1);
    const check=uv.clone().applyMatrix3(maps.toPrevious);
    check.divideScalar(check.z);
    assert(Math.abs(2*check.x-1-old.x)<1e-10);
    assert(Math.abs(2*check.y-1-old.y)<1e-10);
    check.applyMatrix3(maps.fromPrevious);
    assert(check.divideScalar(check.z).distanceTo(uv)<1e-10);
  }
});

test('rejects translations, cuts, changed lenses, repeated or stale draws and incompatible cameras',()=>{
  const camera=new T.PerspectiveCamera(),scene=new T.Scene(),history=turnHistory();
  function turn(time,c=camera,s=scene){
    c.rotateY(.01);
    c.updateMatrixWorld();
    return !!history.advance(s,c,time);
  }
  assert(!turn(0));
  assert(turn(1));
  assert(!history.advance(scene,camera,2));
  assert(!turn(2));
  assert(!turn(1));
  assert(!turn(102));
  assert(turn(202));
  camera.position.x=1e-9;
  assert(!turn(203));
  camera.fov++;
  camera.updateProjectionMatrix();
  assert(!turn(204));
  camera.rotateZ(.18);
  assert(!turn(205));
  assert(turn(206));
  assert(!turn(207,camera.clone()));
  assert(!turn(208));
  assert(!turn(209,camera,new T.Scene()));
  assert(!turn(210));
  assert(!turn(211,new T.OrthographicCamera()));
  assert(!turn(212));
  assert(!turn(NaN));
  assert(!turn(213));
  camera.projectionMatrix.elements[0]=NaN;
  assert(!turn(214));
  camera.updateProjectionMatrix();
  assert(!turn(215));
  assert(turn(216));
  history.reset();
  assert(!turn(217));
  assert(turn(218));
  scene.position.x=.5;
  scene.updateMatrixWorld(true);
  assert(!turn(219));
  assert(turn(220));
  scene.rotation.y=.02;
  scene.updateMatrixWorld(true);
  assert(!turn(221));
  assert(turn(222));
  camera.layers.enable(2);
  assert(!turn(223));
});

test('one raw copy per draw, two alternating textures, no reuse across an interrupted draw or reset',()=>{
  const {r,scene,view,frames,pass}=fixture(1,800,400,'turn');
  const used=[],saved=[],freed=new Set();
  const render=r.render;
  let time=0,fail;
  function draw(scale=.5){
    view.rotateX(.01);
    time+=16;
    return pass.draw(scene,view,scale,time);
  }
  r.render=function(root,camera){
    if(root===scene)camera.updateMatrixWorld();
    else{
      if(fail)throw Error('interrupted filter');
      const u=root.material.uniforms;
      used.push(u.reuse.value);
      assert.equal(u.image.value,frames.at(-1));
      if(u.reuse.value){
        assert.equal(u.preceding.value,frames.at(-2));
        assert.notEqual(u.preceding.value,u.image.value);
      }
      saved.push(u);
    }
    return render.call(this,root,camera);
  };
  function track(){
    const t=frames.at(-1);
    t.addEventListener('dispose',()=>{assert(!freed.has(t));freed.add(t);});
  }
  try{
    assert(draw());track();
    assert(draw());track();
    assert(draw());
    assert.equal(frames[0],frames[2]);
    assert.deepEqual(used,[false,true,true]);
    pass.reset();
    assert(draw() && !used.at(-1));
    assert(draw() && used.at(-1));
    r.properties={};
    assert(draw() && !used.at(-1));
    assert(draw() && used.at(-1));
    assert(draw(.5001) && !used.at(-1));
    assert(draw(.5001) && used.at(-1));
    fail=true;
    assert.throws(()=>draw(.5001),/interrupted/);
    fail=false;
    assert(draw(.5001) && !used.at(-1));
    assert(draw(.5001) && used.at(-1));
    assert.equal(freed.size,0);
    assert(draw(.65) && !used.at(-1));track();
    assert.equal(freed.size,2);
    assert(draw(.65) && used.at(-1));track();
    const before=frames.length;
    let active=null;
    r.render=()=>{active={};};
    r.getRenderTarget=()=>active;
    r.setRenderTarget=t=>{active=t;};
    assert.equal(draw(.65),false);
    assert.equal(frames.length,before);
    assert.equal(active,null);
    assert(saved.every(u=>!u.image.value && !u.preceding.value));
  }finally{pass.dispose();pass.dispose();}
  assert.equal(freed.size,4);
});
