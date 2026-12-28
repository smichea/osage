// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {instanceDetail,presentationDensity} from './instance-detail.mjs';

const origin = new T.Matrix4();
const material = new T.MeshStandardMaterial();
const levels = [0,.02,.1].map((feature,i) => ({
  feature, geometry: new T.BoxGeometry(1,1,1,3-i,3-i,3-i),
}));
const camera = () => new T.PerspectiveCamera(90,1,.1,1000);
const renderer = {
  extensions: {has: name => name==='WEBGL_multi_draw'},
  getCurrentViewport(target) { return target.set(0,0,this.width,this.height); },
};
function draw(mesh, eye, z, height=1000, width=height) {
  eye.position.z=z;
  eye.updateMatrixWorld();
  mesh.updateMatrixWorld();
  renderer.width=width;
  renderer.height=height;
  mesh.onBeforeRender(renderer,null,eye,mesh.geometry,material);
  return Array.from({length:mesh.instanceCount},(_,i)=>mesh.getGeometryIdAt(i));
}

test('retreat and approach keep a band at both detail boundaries', () => {
  const mesh=instanceDetail(renderer,levels,[origin],material,{shadow:1});
  const eye=camera();
  const steps=[.1,10,12,10,9,10,12,50,53,50,43,50,54];
  assert.deepEqual(steps.map(z=>draw(mesh,eye,z)[0]),[0,0,1,1,0,0,1,1,2,2,1,1,2]);
  mesh.dispose();
});

test('one low submission postpones a simplification without relaxing the high-resolution limit',()=>{
  const placements=[5,7.6,20,34.5,60].map(z=>new T.Matrix4().makeTranslation(0,0,-z));
  const fine='00112',low='01122';
  for(const [options,expected] of [
    [{},[fine,low,fine,low,low,fine]],
    [{retention:1.25},[fine,low,low,low,low,low]],
    [{holdOnResize:true},[fine,fine,fine,fine,low,fine]],
  ]){
    const mesh=instanceDetail(renderer,levels,placements,material,options);
    const eye=camera(),mirror=camera();
    const actual=[800,650,800,650,650,800].map(h=>{
      const selected=draw(mesh,eye,0,h).join('');
      assert.deepEqual(draw(mesh,mirror,0,256),[1,1,2,2,2]);
      return selected;
    });
    assert.deepEqual(actual,expected);
    mesh.dispose();
  }
});

// A projected size of q pixels for the first omission at a 500 px focal length.
const atSize=q=>new T.Matrix4().makeTranslation(0,0,-Math.sqrt(3)/2-10/q);

test('pose retention gives the same detail on direct, stepped and partial recoveries',()=>{
  const placements=[1.49,1.59,1.65,1.69,1.83].map(atSize);
  for(const [options,abrupt,gradual] of [
    [{},'11110','11110'],
    [{refreshOnGrowth:true},'10000','11100'],
    [{poseRetention:true},'10000','10000'],
  ]){
    const mesh=instanceDetail(renderer,levels,placements,material,{projection:'radial',...options});
    const run=path=>{
      const eye=camera();
      return [...path,650,650,650].map(h=>draw(mesh,eye,0,h).join('')).slice(-3);
    };
    assert.deepEqual(run([1000]),Array(3).fill('10000'));
    assert.deepEqual(run([1000,500]),Array(3).fill(abrupt));
    assert.deepEqual(run([1000,500,540,580,620]),Array(3).fill(gradual));
    mesh.dispose();
  }
});

test('each density sees the entire approach even when it misses the threshold crossing',()=>{
  // At 650 the initial omission is too large. A retreat crosses the
  // entry threshold only while another grid is in use, then reverses.
  const mesh=instanceDetail(renderer,levels,[atSize(1.65)],material,
    {projection:'radial',poseRetention:true});
  const eye=camera(),mirror=camera();
  assert.equal(draw(mesh,eye,0,650)[0],0);
  assert.equal(draw(mesh,eye,2,1000)[0],0);
  assert.equal(draw(mesh,eye,0,500)[0],1);
  for(let i=0;i<10;i++){
    assert.equal(draw(mesh,mirror,0,650)[0],0);
    mesh.onBeforeShadow(renderer,mesh,eye,mirror,mesh.geometry,material);
    assert.equal(mesh.getGeometryIdAt(0),0);
    assert.equal(draw(mesh,eye,i%2 ? -.02 : .02,650)[0],1);
    assert.equal(draw(mesh,eye,0,1000)[0],0);
  }
  assert.equal(draw(mesh,eye,-1,500)[0],1);
  assert.equal(draw(mesh,eye,0,650)[0],0);
  mesh.dispose();
});

test('one pose history agrees with parallel selectors advancing at every fixed grid',()=>{
  const placements=Array.from({length:37},(_,i)=>
    new T.Matrix4().makeScale(1,.7+i/40,1).setPosition(i%5-2,i%7-3,-3-i*1.73));
  const sizes=[500,540,580,620,650,800,1000];
  for(const projection of ['view','radial','mean'])for(const retention of [1,1.15,1.25]){
    const options={projection,retention};
    const single=instanceDetail(renderer,levels,placements,material,{...options,poseRetention:true});
    const ordinary=instanceDetail(renderer,levels,placements,material,options);
    const eyes=sizes.map(camera),eye=camera();
    for(let i=0;i<153;i++){
      const z=5+11*Math.cos(i*.104);
      single.scale.setScalar(1+.15*Math.sin(i*.05));
      ordinary.scale.copy(single.scale);
      eye.rotation.y=.53*Math.sin(i*.159);
      const which=(i*17+Math.floor(i/11))%sizes.length;
      const reference=eyes.map((other,j)=>{
        other.rotation.copy(eye.rotation);
        return draw(ordinary,other,z,sizes[j]);
      });
      assert.deepEqual(draw(single,eye,z,sizes[which]),reference[which],projection+' '+i);
    }
    ordinary.dispose();
    single.dispose();
  }
});

test('pose history follows unequal tiles, resets on invalid views and never delays a resize',()=>{
  const mesh=instanceDetail(renderer,levels,[origin],material,{projection:'mean',poseRetention:true});
  const eye=camera();
  const tile=(z,start,w)=>{
    eye.setViewOffset(1000,1000,start,start,w,w);
    return draw(mesh,eye,z,w)[0];
  };
  assert.deepEqual([tile(15,0,600),tile(12.6,600,400),tile(12.6,0,600)],[1,1,1]);
  assert.equal(draw(mesh,eye,12.6,0)[0],0);
  assert.equal(tile(12.6,0,600),0);
  assert.equal(tile(15,0,600),1);
  assert.equal(tile(.1,0,600),0);
  assert.equal(tile(12.6,600,400),0);
  const ortho=new T.OrthographicCamera(-6,6,6,-6,.1,1000);
  assert.deepEqual([500,650,500,650].map(h=>draw(mesh,ortho,10,h)[0]),[1,0,1,0]);
  const eyes=new T.ArrayCamera([camera(),camera()]);
  assert.deepEqual(draw(mesh,eyes,80),[0]);
  mesh.dispose();
  for(const options of [{poseRetention:'yes'},{holdOnResize:true},{refreshOnGrowth:true}])
    assert.throws(()=>instanceDetail(renderer,levels,[origin],material,{poseRetention:true,...options}),RangeError);
});

test('a moving 100–50–65% path crosses both thresholds only at the reference poses',()=>{
  const placements=[5.8,6.1,31,32].map(d=>
    new T.Matrix4().makeTranslation(0,0,-Math.sqrt(3)/2-d));
  for(const projection of ['radial','mean','view']){
    const tracking=instanceDetail(renderer,levels,placements,material,{projection,poseRetention:true});
    const ordinary=instanceDetail(renderer,levels,placements,material,{projection});
    function approach(mesh,sizes){
      const eye=camera();
      return [.6,.3,0].map((z,i)=>draw(mesh,eye,z,sizes[i]).join('')).at(-1);
    }
    const direct=[1000,650,650],dipped=[1000,500,650];
    const reference=approach(ordinary,[650,650,650]);
    assert.equal(approach(tracking,dipped),reference);
    assert.equal(approach(tracking,direct),reference);
    if(projection==='radial'){
      assert.equal(reference,'0112');
      assert.equal(approach(ordinary,direct),'0011');
      assert.equal(approach(ordinary,dipped),'1122');
    }
    tracking.dispose();
    ordinary.dispose();
  }
});

test('a retained boundary stays crossed at exactly ten metres',()=>{
  // An exact three-metre bounding radius and a 500-pixel focal length.
  const box=new T.BoxGeometry(2,4,4);
  const profiles=[0,.02].map(feature=>({feature,geometry:box}));
  function run(poseRetention,placement,path){
    const mesh=instanceDetail(renderer,profiles,[placement],material,{projection:'radial',poseRetention});
    const eye=camera();
    eye.projectionMatrix.elements[0]=eye.projectionMatrix.elements[5]=1;
    const result=path.map(([scale,z])=>{
      mesh.scale.setScalar(scale);
      return draw(mesh,eye,z+3)[0];
    });
    mesh.dispose();
    return result;
  }
  for(const poseRetention of [false,true]){
    assert.deepEqual(run(poseRetention,origin,[[1,10],[1,9.75],[1,9.5],[1,8]]),[1,1,1,0]);
    assert.deepEqual(run(poseRetention,origin,[[0,9.5],[1,9.5],[1,8]]),[1,1,0]);
    assert.deepEqual(run(poseRetention,new T.Matrix4().makeScale(0,0,0),[[1,9.5]]),[1]);
  }
  box.dispose();
});

test('a density step spreads omissions across draws without borrowing a mirror history',()=>{
  for(const options of [{refreshOnGrowth:true},{poseRetention:true}]){
    const mesh=instanceDetail(renderer,levels,[1.1,1.25,1.4,1.53,1.6].map(atSize),material,
      {densityStep:1.15,projection:'radial',...options});
    const eye=camera(),mirror=camera();
    const actual=[1000,650,650,650,650,650,1000].map(h=>{
      const selected=draw(mesh,eye,0,h).join('');
      assert.equal(draw(mesh,mirror,0,500).join(''),'11111');
      return selected;
    });
    assert.deepEqual(actual,['00000','10000','11000','11100','11110','11110','00000']);
    mesh.dispose();
  }
});

test('a stepped pose reads the actual grid on partial growth and small dips',()=>{
  const mesh=instanceDetail(renderer,levels,[1.01,1.3,1.51,1.54].map(atSize),material,
    {densityStep:1.15,poseRetention:true,projection:'radial'});
  const eye=camera();
  // The direct 65% read still has a pending step. A rebound cancels it.
  assert.deepEqual([1000,650,1000,500,650,1000,990].map(h=>draw(mesh,eye,0,h).join('')),
    ['0000','1000','0000','1000','1110','0000','1000']);
  for(const invalid of [0,NaN,Infinity]){
    assert.deepEqual([1000,invalid,650].map(h=>draw(mesh,eye,0,h).join('')),
      ['0000','0000','1110']);
  }
  mesh.dispose();
});

test('a stepped grid never loses pose detail and converges during camera motion',()=>{
  const placements=Array.from({length:45},(_,i)=>
    new T.Matrix4().makeTranslation(i%5-2,i%7-3,-4-i*1.4));
  // Four draws from 100% to 65%, five to 50%. The last two increases
  // reverse unfinished declines, including a one-point rebound.
  const heights=[1000,650,650,650,650,1000,500,500,500,500,500,1000,500,650,500,510];
  for(const projection of ['view','radial','mean']){
    const make=densityStep=>instanceDetail(renderer,levels,placements,material,
      {projection,poseRetention:true,densityStep});
    const control=make(Infinity),stepped=make(1.15),eye=camera();
    let delayed=0;
    for(const [i,h] of heights.entries()){
      const z=4*Math.cos(i*.43);
      eye.rotation.y=.4*Math.sin(i*.27);
      const reference=draw(control,eye,z,h),actual=draw(stepped,eye,z,h);
      assert(actual.every((level,j)=>level<=reference[j]));
      if(i===0 || i===4 || i===10 || h>heights[i-1])assert.deepEqual(actual,reference);
      delayed+=actual.filter((level,j)=>level<reference[j]).length;
    }
    assert(delayed>0);
    control.dispose();
    stepped.dispose();
  }
});

test('equal distances still switch together at the exact stepped boundary',()=>{
  const geometry=new T.BoxGeometry(2,4,4); // radius 3
  const profiles=[0,.02].map(feature=>({feature,geometry}));
  const placements=[...Array(8).fill(origin),new T.Matrix4().makeTranslation(0,0,.125)];
  const mesh=instanceDetail(renderer,profiles,placements,material,
    {densityStep:2,poseRetention:true,projection:'radial'});
  const eye=camera();
  eye.projectionMatrix.elements[0]=eye.projectionMatrix.elements[5]=1;
  // At the intermediate 250 px focal length the boundary is exactly 5 m.
  assert.deepEqual([1000,250,250].map(h=>draw(mesh,eye,8,h).join('')),
    ['000000000','111111110','111111111']);
  mesh.dispose();
  geometry.dispose();
});

test('one presentation matches one stepped draw for a shifted lens and either tile order',()=>{
  const placements=Array.from({length:45},(_,i)=>atSize(.25+i*.08));
  for(const projection of ['view','radial','mean']){
    const presentation=presentationDensity(1.15,projection);
    const make=extra=>instanceDetail(renderer,levels,placements,material,
      {projection,poseRetention:true,...extra});
    const mesh=make({presentation}),control=make({densityStep:1.15});
    // Supersampling, a partial recovery and a change of zoom on the same grid.
    const sizes=[[1434,840,1],[358,210,1],[466,273,1],[717,420,1],[466,273,1],
      [466,273,1],[466,273,1],[466,273,1],[466,273,1.4],[466,273,1]];
    for(const order of ['single','left','right']){
      const eye=camera();
      eye.filmOffset=11;
      for(const [w,h,zoom] of sizes){
        eye.aspect=w/h;
        eye.zoom=zoom;
        eye.updateProjectionMatrix();
        const expected=draw(control,eye,0,h,w);
        const actual=presentation.draw(eye,w,h,()=>{
          if(order==='single')return draw(mesh,eye,0,h,w);
          const cut=Math.floor(w*.4),tiles=[[0,cut],[cut,w-cut]];
          if(order==='right')tiles.reverse();
          for(const [x,width] of tiles){
            eye.setViewOffset(w,h,x,0,width,h);
            assert.deepEqual(draw(mesh,eye,0,h,width),expected);
          }
          eye.clearViewOffset();
          return draw(mesh,eye,0,h,w);
        });
        assert.deepEqual(actual,expected);
      }
    }
    mesh.dispose();
    control.dispose();
  }
});

test('a tile uses the full lens even at the exact omission boundary',()=>{
  const geometry=new T.BoxGeometry(2,4,4),profiles=[0,.02].map(feature=>({feature,geometry}));
  const eye=new T.PerspectiveCamera(64,466/273,.1,1000);
  eye.filmOffset=11;
  eye.updateProjectionMatrix();
  // The right tile alone can round up by one ULP. At a 1 m near-side
  // distance the full lens puts this omission exactly on the budget.
  const p=eye.projectionMatrix.elements,pixels=.01*Math.max(466*p[0],273*p[5]);
  const presentation=presentationDensity(1.15,'radial');
  const mesh=instanceDetail(renderer,profiles,[origin],material,
    {pixels,projection:'radial',poseRetention:true,presentation});
  eye.position.z=4;
  presentation.draw(eye,466,273,()=>{
    for(const [x,w] of [[192,274],[0,192]]){
      eye.setViewOffset(466,273,x,0,w,273);
      assert.deepEqual(draw(mesh,eye,4,273,w),[1]);
    }
    eye.clearViewOffset();
  });
  mesh.dispose();
  geometry.dispose();
});

test('probes, repeated batches, mirror and shadow draws leave the presentation step alone',()=>{
  const presentation=presentationDensity(1.15,'radial'),eye=camera(),mirror=camera();
  const make=()=>instanceDetail(renderer,levels,[1.1,1.25,1.4,1.53,1.6].map(atSize),material,
    {projection:'radial',poseRetention:true,presentation,shadow:2});
  const mesh=make(),other=make();
  const read=h=>draw(mesh,eye,0,h).join('');
  presentation.draw(eye,1000,1000,()=>read(1000));
  presentation.draw(mirror,500,500,()=>draw(mesh,mirror,0,500));
  for(const expected of ['10000','11000','11100','11110']){
    assert.deepEqual([650,500,650,1000].map(read),['11110','11111','11110','00000']);
    const selection=presentation.draw(eye,650,650,(...args)=>{
      assert.equal(args.length,0);
      assert.equal(read(650),expected);
      assert.equal(draw(other,eye,0,650).join(''),expected);
      assert.deepEqual([500,1000].map(read),['11111','00000']);
      assert.equal(draw(mesh,mirror,0,650).join(''),'11110');
      mesh.onBeforeShadow(renderer,mesh,eye,mirror,mesh.geometry,material);
      assert.equal(mesh.getGeometryIdAt(0),2);
      return read(650);
    });
    assert.equal(selection,expected);
  }
  mesh.dispose();
  other.dispose();
});

test('a display resize clears one density and preserves the observed pose',()=>{
  const presentation=presentationDensity(1.15,'radial'),eye=camera(),mirror=camera();
  const mesh=instanceDetail(renderer,levels,[origin],material,
    {projection:'radial',poseRetention:true,presentation});
  const present=(cam,h,d)=>presentation.draw(cam,h,h,()=>draw(mesh,cam,d+Math.sqrt(3)/2,h)[0]);
  for(const cam of [eye,mirror])assert.equal(present(cam,1000,11),1);
  presentation.draw(eye,650,650,()=>{
    for(const cam of [eye,mirror])assert.throws(()=>presentation.reset(cam),/active/);
    return false;
  });
  presentation.reset(eye);
  // At 650 px a 6 m distance is inside the retention band of the
  // 6.5 m boundary. The first step down from 1000 px still needs 8.7 m.
  assert.equal(present(eye,650,6),1);
  assert.equal(present(camera(),650,6),0);
  assert.equal(present(mirror,650,6),0);
  mesh.dispose();
});

test('a rejected asynchronous result neither escapes nor advances density',async()=>{
  const presentation=presentationDensity(1.15),eye=camera();
  const present=h=>presentation.draw(eye,h,h,()=>presentation.read(eye,h,h));
  const initial=present(1000);
  assert.throws(()=>presentation.draw(eye,650,650,()=>Promise.reject(new Error('Draw failed'))),
    /synchronous/);
  // Let node:test catch any unhandled rejection before checking the next step.
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(present(650),initial/1.15);
});

test('invalid, cancelled and failed presentations do not commit a step',()=>{
  const presentation=presentationDensity(1.15,'radial'),eye=camera();
  const make=extra=>instanceDetail(renderer,levels,[atSize(1.25)],material,
    {projection:'radial',poseRetention:true,presentation,...extra});
  for(const step of [1,NaN,Infinity,'1.15'])assert.throws(()=>presentationDensity(step));
  assert.throws(()=>presentationDensity(1.15,'unknown'));
  for(const options of [{projection:'mean'},{densityStep:1.15},{poseRetention:false}])
    assert.throws(()=>make(options));
  for(const [w,h] of [[0,1],[2,1.5],[1,-1],[Infinity,1]])
    assert.throws(()=>presentation.draw(eye,w,h,()=>{}));
  const mesh=make(),failure=new Error('Draw failed');
  const present=h=>presentation.draw(eye,h,h,()=>draw(mesh,eye,0,h)[0]);
  assert.equal(present(1000),0);
  assert.throws(()=>presentation.draw(eye,650,650,()=>Promise.resolve()),/synchronous/);
  assert.equal(presentation.draw(eye,650,650,()=>{
    assert.deepEqual(draw(mesh,eye,0,650),[0]);
    return false;
  }),false);
  assert.throws(()=>presentation.draw(eye,650,650,()=>{
    assert.deepEqual(draw(mesh,eye,0,650),[0]);
    throw failure;
  }),e=>e===failure);
  assert.throws(()=>presentation.draw(eye,650,650,()=>present(650)));
  assert.deepEqual(draw(mesh,eye,0,650),[1]);
  assert.deepEqual([present(650),present(650)],[0,1]);
  mesh.dispose();
});

test('step the effective focal length after axis selection and angular averaging',()=>{
  for(const [projection,q,first,second] of [
    ['radial',1.25,[1000,1000,1],[650,650,1]],
    ['mean',.71,[2000,1000,2],[1000,1000,1]],
  ]){
    const mesh=instanceDetail(renderer,levels,[atSize(q)],material,{densityStep:1.15,projection});
    const eye=camera();
    function select([w,h,aspect]){
      eye.aspect=aspect;
      eye.updateProjectionMatrix();
      return draw(mesh,eye,0,h,w)[0];
    }
    assert.equal(select(first),0);
    if(projection==='radial')assert.equal(select([650,1000,1]),0);
    assert.equal(select(second),0);
    assert.equal(select(second),1);
    mesh.dispose();
  }
});

test('a partial rebound can trigger a full refresh during a slow decline',()=>{
  for(const refreshOnGrowth of [false,true]){
    const mesh=instanceDetail(renderer,levels,[atSize(1.3)],material,
      {densityStep:1.08,refreshOnGrowth,projection:'radial'});
    const eye=camera();
    assert.deepEqual([1000,400,500].map(h=>draw(mesh,eye,0,h)[0]),[0,0,Number(refreshOnGrowth)]);
    mesh.dispose();
  }
});

test('retain an entry margin during a moving resize and release it on a persistent reduction',()=>{
  const walk=[8.6,8.2,7.8,7.6,7.5,7.4,7.2,7.1,7];
  for(const projection of ['view','radial']){
    const mesh=instanceDetail(renderer,levels,[origin],material,{projection,holdOnResize:true});
    for(const distances of [walk,[...walk].reverse().concat(9)]){
      const eye=camera();
      const steps=distances.map((z,i)=>draw(mesh,eye,z,i%2?800:650)[0]);
      assert.equal(steps.filter((v,i)=>i && v!==steps[i-1]).length,1);
    }
    const eye=camera();
    for(let n=0;n<6;n++){
      assert.equal(draw(mesh,eye,7.815,800)[0],0);
      assert.equal(draw(mesh,eye,7.825,650)[0],0);
    }
    assert.equal(draw(mesh,eye,7.825,650)[0],1);
    assert.equal(draw(mesh,eye,7.815,800)[0],0);
    mesh.dispose();
  }
});

test('recover fresh detail after sustained low resolution even after moving',()=>{
  for(const projection of ['view','mean','radial'])for(const refreshOnGrowth of [true,false]){
    const mesh=instanceDetail(renderer,levels,[origin],material,{projection,holdOnResize:true,refreshOnGrowth});
    const eye=camera(),mirror=camera(),z=projection==='mean'?12.6:10;
    assert.deepEqual(draw(mesh,eye,17),[1]);
    for(let i=0;i<30;i++){
      assert.deepEqual(draw(mesh,eye,z,650),[1]);
      assert.deepEqual(draw(mesh,mirror,z,1000),[0]);
    }
    assert.deepEqual(draw(mesh,camera(),z),[0]);
    for(let i=0;i<3;i++)assert.deepEqual(draw(mesh,eye,z),[refreshOnGrowth?0:1]);
    mesh.dispose();
  }
});

test('partial growth narrows retention only on a two-axis increase',()=>{
  const mesh=instanceDetail(renderer,levels,[origin],material,{projection:'radial',refreshOnGrowth:true});
  for(const [w,h,coarse] of [[1000,1000,1],[1100,1000,1],[1020,1020,1],[1100,1100,0]]){
    const eye=camera();
    assert.deepEqual(draw(mesh,eye,12),[1]);
    // At the new density the omitted feature would cover 1.08 pixels.
    const distance=levels[0].geometry.boundingSphere.radius+.01*Math.max(w,h)/1.08;
    assert.deepEqual(draw(mesh,eye,distance,h,w),[coarse]);
  }
  mesh.dispose();
  assert.throws(()=>instanceDetail(renderer,levels,[origin],material,{refreshOnGrowth:'yes'}),RangeError);
});

test('resize options distinguish changing density from unequal tiles of the same view',()=>{
  const mesh=instanceDetail(renderer,levels,[origin],material,
    {projection:'radial',holdOnResize:true,refreshOnGrowth:true});
  const eye=camera();
  const tile=(z,start,width)=>{
    eye.setViewOffset(1000,1000,start,start,width,width);
    return draw(mesh,eye,z,width)[0];
  };
  assert.deepEqual([tile(12,0,600),tile(10,600,400),tile(10,0,600)],[1,1,1]);
  const resized=camera();
  const choices=[[1600,800],[1456,650],[1600,800]].map(([w,h])=>{
    resized.aspect=w/h;
    resized.updateProjectionMatrix();
    return draw(mesh,resized,8.14,h,w)[0];
  });
  assert.deepEqual(choices,[0,0,0]);
  mesh.dispose();
});

test('one reduced draw is held, a second permits a change during approach',()=>{
  const mesh=instanceDetail(renderer,levels,[origin],material,
    {projection:'radial',holdOnResize:true,refreshOnGrowth:true});
  for(const make of [camera,()=>new T.OrthographicCamera(-9,9,9,-9,.1,1000)]){
    for(const [sizes,expected] of [[[1000,650],'000000'],[[1000,800,650],'001001'],[[1000,650,650],'001001']]){
      const eye=make();
      const sequence=Array.from({length:6},(_,i)=>draw(mesh,eye,10.8-.1*i,sizes[i%sizes.length])[0]);
      assert.equal(sequence.join(''),expected);
    }
  }
  mesh.dispose();
});

test('a tile crop and zoom use the current density even with a resize hold',()=>{
  const mesh=instanceDetail(renderer,levels,[origin],material,{projection:'radial',holdOnResize:true});
  const eye=camera();
  eye.aspect=2;
  eye.updateProjectionMatrix();
  assert.equal(draw(mesh,eye,7.6,800,1600)[0],0);
  eye.setViewOffset(1600,800,0,0,800,800);
  assert.equal(draw(mesh,eye,9.1,800,800)[0],1);
  eye.zoom=2;
  eye.updateProjectionMatrix();
  assert.equal(draw(mesh,eye,9.1,650,650)[0],0);
  assert.equal(draw(mesh,eye,9.1,0,0)[0],0);
  assert.equal(draw(mesh,eye,70,650,650)[0],2);
  mesh.dispose();
  for(const options of [{retention:.99},{retention:Infinity},{retention:NaN},{holdOnResize:1}])
    assert.throws(()=>instanceDetail(renderer,levels,[origin],material,options),RangeError);
});

test('the mirror and shadow cannot change the main view history', () => {
  const mesh=instanceDetail(renderer,levels,[origin],material,{shadow:1});
  const eye=camera(), mirror=camera();
  assert.deepEqual(draw(mesh,eye,10),[0]);
  assert.deepEqual(draw(mesh,mirror,10,128),[2]);
  const depth=new T.OrthographicCamera(-50,50,50,-50,.01,500);
  mesh.onBeforeShadow(renderer,mesh,eye,depth,mesh.geometry,material);
  assert.equal(mesh.getGeometryIdAt(0),1);
  assert.deepEqual(draw(mesh,eye,10),[0]);
  assert.deepEqual(draw(mesh,mirror,10),[1]);
  assert.deepEqual(draw(mesh,eye,10,2000),[0]);
  assert.deepEqual(draw(mesh,depth,10,512),[2]);
  mesh.dispose();
});

test('a shadow submission never consults the colour viewport',()=>{
  const mesh=instanceDetail(renderer,levels,[origin],material,{projection:'mean',shadow:0});
  const eye=camera();
  assert.deepEqual(draw(mesh,eye,500),[2]);
  const depth={getCurrentViewport(){assert.fail('Unexpected colour selection')}};
  mesh.onBeforeShadow(depth,mesh,eye,eye,mesh.geometry,material);
  assert.equal(mesh.getGeometryIdAt(0),0);
  mesh.dispose();
});

test('level 256 retains its own hysteresis without wrapping to zero',()=>{
  const geometry=new T.BoxGeometry();
  const chain=Array.from({length:257},(_,i)=>({geometry,feature:i===256 ? .02 : i*.00004}));
  const mesh=instanceDetail(renderer,chain,[origin],material,{projection:'radial'});
  const eye=camera();
  assert.deepEqual([12,10,9,10].map(z=>draw(mesh,eye,z)[0]),[256,256,255,255]);
  mesh.dispose();
  geometry.dispose();
});

test('an array camera keeps full detail for every projection setting',()=>{
  const eyes=new T.ArrayCamera([camera(),camera()]);
  for(const projection of ['view','radial','mean']){
    const mesh=instanceDetail(renderer,levels,[origin],material,{projection});
    assert.deepEqual(draw(mesh,eyes,500),[0]);
    mesh.dispose();
  }
});

test('each placement includes its scale, its parent and its off-axis distance', () => {
  const transforms=[origin,new T.Matrix4().makeScale(2,2,2),new T.Matrix4().makeTranslation(15,0,0)];
  const mesh=instanceDetail(renderer,levels,transforms,material);
  const eye=camera();
  assert.deepEqual(draw(mesh,eye,13),[1,0,0]);
  mesh.scale.setScalar(2);
  assert.deepEqual(draw(mesh,eye,13),[0,0,0]);
  assert.deepEqual(draw(mesh,eye,130),[2,1,2]);
  mesh.dispose();
});

for(const projection of ['radial','mean'])test(projection+' keeps distant and near slots through a full turn',()=>{
  const placements=[.5,13,23,60,75].map(z=>new T.Matrix4().makeTranslation(0,0,-z));
  const mesh=instanceDetail(renderer,levels,placements,material,{projection,shadow:1});
  const eye=camera(),rig=new T.Group();
  rig.position.set(13,17,100);
  rig.add(eye);
  rig.updateMatrixWorld();
  mesh.position.copy(rig.position);
  const expected=projection==='mean'?[0,0,1,1,2]:[0,1,1,2,2];
  for(let i=0;i<=72;i++){
    eye.rotation.set(.3*Math.sin(i),i*Math.PI/36,.2*Math.cos(i));
    assert.deepEqual(draw(mesh,eye,0),expected);
  }
  const mirror=camera();
  mirror.position.copy(rig.position);
  assert.deepEqual(draw(mesh,mirror,100,128),[0,2,2,2,2]);
  const depth=new T.OrthographicCamera(-50,50,50,-50,.01,500);
  mesh.onBeforeShadow(renderer,mesh,eye,depth,mesh.geometry,material);
  assert.deepEqual(draw(mesh,eye,0),expected);
  assert.deepEqual(draw(mesh,depth,100,512),[2,2,2,2,2]);
  assert.deepEqual(draw(mesh,eye,0,2000),[0,0,projection==='mean'?0:1,1,1]);
  eye.zoom=2;
  eye.updateProjectionMatrix();
  assert.deepEqual(draw(mesh,eye,0),[0,0,1,1,1]);
  mesh.scale.setScalar(2);
  assert.deepEqual(draw(mesh,eye,0),[0,0,1,1,1]);
  mesh.dispose();
});

test('mean uses the horizontal field of view, including changes while approaching',()=>{
  const mesh=instanceDetail(renderer,levels,[origin],material,{projection:'mean'});
  const eye=camera();
  const steps=[13,14,13,12,11,12,14,63,65,58,56,60,65];
  assert.deepEqual(steps.map(z=>draw(mesh,eye,z)[0]),[0,1,1,1,0,0,1,1,2,2,1,1,2]);
  eye.aspect=.5;
  eye.updateProjectionMatrix();
  assert.deepEqual(draw(mesh,eye,13,1000,500),[1]);
  mesh.dispose();
});

test('mean detail stays steady across a wide image and its two equal halves',()=>{
  const mesh=instanceDetail(renderer,levels,[origin],material,{projection:'mean'});
  const eye=new T.PerspectiveCamera(90,2,.1,1000);
  const sequence=[];
  for(const x of [null,0,null,1000,null]){
    if(x===null)eye.clearViewOffset();
    else eye.setViewOffset(2000,1000,x,0,1000,1000);
    sequence.push(...draw(mesh,eye,15,1000,x===null?2000:1000));
  }
  assert.deepEqual(sequence,[0,0,0,0,0]);
  mesh.dispose();
});

test('a shifted lens and its unequal tiles follow the same numerical angular average',()=>{
  const mesh=instanceDetail(renderer,levels,[origin],material,{projection:'mean'});
  const radius=levels[0].geometry.boundingSphere.radius;
  for(const offset of [-11,0,8])for(const zoom of [.75,1.7]){
    const lens=new T.PerspectiveCamera(73,3,.1,1000);
    lens.filmOffset=offset;
    lens.zoom=zoom;
    lens.updateProjectionMatrix();
    const edge=x=>{
      const ray=new T.Vector3(x,0,0).unproject(lens);
      return Math.atan2(ray.x,-ray.z);
    };
    const left=edge(-1),right=edge(1),steps=2048;
    let sum=0;
    for(let i=0;i<steps;i++)sum+=1/Math.cos(left+(right-left)*(i+.5)/steps)**2;
    const focal=500*zoom/Math.tan(73*Math.PI/360);
    for(const [x,width] of [[0,3000],[0,700],[700,1300],[2000,1000]])for(const level of [1,2]){
      const tile=lens.clone();
      if(width!==3000)tile.setViewOffset(3000,1000,x,0,width,1000);
      const distance=focal*levels[level].feature*sum/steps;
      // Independent cameras start without retention at either boundary.
      assert.deepEqual(draw(mesh,tile,radius+distance*.999,1000,width),[level-1]);
      assert.deepEqual(draw(mesh,tile.clone(),radius+distance*1.001,1000,width),[level]);
    }
  }
  mesh.dispose();
});

test('without multi-draw a single fixed instanced mesh owns the placements', () => {
  const moved=new T.Matrix4().makeTranslation(-4,0,2);
  const mesh=instanceDetail({extensions:{has:()=>false}},levels,[moved,origin],material,{shadow:1});
  assert.equal(mesh.isInstancedMesh,true);
  assert.equal(mesh.geometry,levels[1].geometry);
  assert.equal(mesh.count,2);
  const actual=new T.Matrix4();
  mesh.getMatrixAt(0,actual);
  assert.deepEqual(actual,moved);
  mesh.dispose();
});

test('reject invalid levels, budgets and empty batches', () => {
  for(const densityStep of [1,0,NaN,null,'1.15',-Infinity])
    assert.throws(()=>instanceDetail(renderer,levels,[origin],material,{densityStep}),RangeError);
  assert.throws(()=>instanceDetail(renderer,levels,[origin],material,
    {densityStep:1.15,holdOnResize:true}),RangeError);
  for(const rows of [[],[levels[1]],levels.slice().reverse(),[levels[0],levels[0]]])
    assert.throws(()=>instanceDetail(renderer,rows,[origin],material),RangeError);
  for(const options of [{pixels:NaN},{pixels:-1},{shadow:3},{shadow:.5},{projection:'unknown'}])
    assert.throws(()=>instanceDetail(renderer,levels,[origin],material,options),RangeError);
  assert.throws(()=>instanceDetail(renderer,levels,[],material),RangeError);
});

test('view detail limits the measured pixel length of features on transformed boxes',()=>{
  const placements=[-20,-6,0,9,24].map((x,i)=>new T.Matrix4().compose(
    new T.Vector3(x,i-2,0),new T.Quaternion().setFromEuler(new T.Euler(.2*i,.8,-.3)),
    new T.Vector3(1+i/3,1.5,.7)));
  // Two equal boxes isolate parent scale and perspective at the edge.
  placements.push(new T.Matrix4(),new T.Matrix4().makeRotationY(.64).setPosition(12,0,0));
  const mesh=instanceDetail(renderer,levels,placements,material);
  mesh.rotation.set(.08,.14,.12);
  mesh.scale.setScalar(1.3);
  const walker=camera(),seen=new Set();
  for(const [width,height] of [[1200,480],[480,1200]])for(const z of [8,14,18,36,160,320,140,64,25,11]){
    for(const eye of [walker,camera()]){
      eye.rotation.set(-.03,.15,-.2);
      const selected=draw(mesh,eye,z,height,width);
      const limit=eye===walker?1.15:1;
      for(const [id,index] of selected.entries()){
        seen.add(index);
        if(!index)continue;
        // Project both ends of a real local feature instead of
        // evaluating the selector's sphere estimate a second time.
        const project=p=>p.applyMatrix4(placements[id]).applyMatrix4(mesh.matrixWorld).project(eye);
        for(const x of [-.5,.5])for(const y of [-.5,.5])for(const depth of [-.5,.5]){
          const corner=new T.Vector3(x,y,depth);
          const start=project(corner.clone());
          for(const axis of ['x','y','z']){
            const end=corner.clone();
            end[axis]-=Math.sign(end[axis])*levels[index].feature;
            project(end).sub(start);
            assert(Math.hypot(width*end.x,height*end.y)/2<=limit+1e-6);
          }
        }
      }
    }
  }
  assert.deepEqual(seen,new Set([0,1,2]));
  mesh.dispose();
});
