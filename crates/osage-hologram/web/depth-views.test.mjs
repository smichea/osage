// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {captureTexelSpan, depthViews, viewDrift} from './depth-views.mjs';

function fixture(count = 1, aa = true, options) {
  const renderer = {
    capabilities: {}, xr: {}, shadowMap: {}, toneMapping: T.NoToneMapping,
    domElement: new EventTarget(), autoClear: true, colour: new T.Color(0x447744), alpha: .75,
    getContextAttributes() { return aa===null?null:{antialias:aa}; },
    target: null, getRenderTarget() { return this.target; },
    setRenderTarget(target) { this.target = target; },
    getClearAlpha() { return this.alpha; },
    getClearColor(dst) { return dst.copy(this.colour); },
    setClearColor(c, a) { this.colour.set(c); this.alpha = a; },
    clear() { assert.equal(this.alpha, 0); },
    render(scene, camera) {
      assert(this.target.depthTexture?.isDepthTexture);
      assert(camera.near > 0 && camera.near < camera.far);
      assert.equal(scene.children.filter(m => m.isMesh).length, 1);
    },
  };
  const root = new T.Group(), group = new T.Group();
  root.add(group);
  group.position.set(1, 0, -100);
  group.rotation.y = Math.PI / 3;
  const geometry = new T.BoxGeometry(4, 4, 4), material = new T.MeshStandardMaterial();
  const sources = Array.from({length: count}, (_, i) => {
    const m = new T.Mesh(geometry, material);
    m.name = 'box-' + i;
    m.position.x = 2 * i;
    group.add(m);
    return m;
  });
  const camera = new T.PerspectiveCamera(60, 16 / 9, .1, 500);
  const sun = new T.DirectionalLight();
  const views = depthViews(renderer, sources, [sun, new T.HemisphereLight()], options);
  const proxy = group.getObjectByName('depth-view/box-0');
  return {renderer, root, group, camera, views, sources, proxy, sun};
}

test('loss before or after capture keeps meshes visible until a usable canvas returns',()=>{
  const {renderer,camera,views,sources:[source],proxy}=fixture(1,null);
  const event=name=>renderer.domElement.dispatchEvent(new Event('webglcontext'+name));
  const draw=(captured,visible)=>{
    views.draw(camera,720);
    assert.equal(views.captures,captured);
    assert.equal(proxy.visible,visible);
    assert.equal(source.visible,!visible);
  };
  draw(0,false);
  event('restored');
  draw(0,false);
  for(const [i,antialias] of [true,false,true].entries()){
    renderer.getContextAttributes=()=>({antialias});
    event('restored');
    draw(i+1,true);
    assert.equal(proxy.material.alphaToCoverage,antialias);
    assert.equal(!!proxy.material.defines.COVERAGE,antialias);
    assert.equal(proxy.material.blending,antialias?T.CustomBlending:T.NormalBlending);
    renderer.target={samples:0};
    draw(i+1,false);
    renderer.target=null;
    draw(i+1,true);
    renderer.getContextAttributes=()=>null;
    event('lost');
    assert(source.visible && !proxy.visible);
    draw(i+1,false);
  }
  views.dispose();
  renderer.getContextAttributes=()=>assert.fail('restoration listener still present');
  event('restored');
});

test('reuse through rotations, bound updates, retain original geometry near the viewer', () => {
  const {root, camera, views, sources, proxy} = fixture(3);
  const mesh = sources[0], saved = mesh.matrixWorld.clone();
  for (let n = 1; n <= 3; n++) {
    views.draw(camera, 720);
    assert.equal(views.captures, n);
    assert.equal(sources.filter(m => !m.visible).length, n);
  }
  root.updateMatrixWorld(true);
  assert(proxy.getWorldPosition(new T.Vector3()).distanceTo(mesh.getWorldPosition(new T.Vector3())) < 1e-8);
  assert.equal(proxy.material.uniforms.radiance.value.image.width, 128);
  for (const yaw of [.3, -.3, Math.PI, 0]) {
    camera.rotation.y = yaw;
    views.draw(camera, 720);
    assert.equal(views.captures, 3);
    assert.equal(proxy.visible, yaw !== Math.PI);
  }
  camera.position.x = .5;
  views.draw(camera, 720);
  assert.equal(views.captures, 3);
  camera.position.x = 12;
  views.draw(camera, 720);
  assert.equal(views.captures, 4);
  views.draw(camera, 1440);
  assert.equal(proxy.material.uniforms.radiance.value.image.width, 256);
  camera.position.set(0, 0, -93);
  views.draw(camera, 1440);
  assert(sources.every(m => m.visible));
  assert.equal(proxy.visible, false);
  assert(mesh.matrixWorld.equals(saved));
  views.dispose();
});

test('a density upgrade keeps valid views without taking the capture slot of a missing view', () => {
  const {views, camera, sources} = fixture(3, true, {reuseOnResize:true});
  const visible = () => sources.map(m => !m.visible);
  views.draw(camera, 720);
  views.draw(camera, 720);
  assert.deepEqual(visible(), [true, true, false]);
  // Two usable 128² views need upgrades. Only the third has no view at all.
  for (const count of [3, 4, 5, 5]) {
    views.draw(camera, 1440);
    assert.equal(views.captures, count);
    assert.deepEqual(visible(), [true, true, true]);
  }
  views.draw(camera, 720);
  assert.equal(views.captures, 5);
  views.dispose();
});

test('resize priority follows lateral expiry, then upgrades the remaining valid images', () => {
  const baseline=['100','110','111','111'];
  for (const [x, reuse, frames, order] of [
    [2.1,true,['111','111','111','111'],'01201'],
    [2.2,true,['110','111','111','111'],'01021'],
    [2.3,true,baseline,'01012'],
    ...[2.1,2.2,2.3].map(x=>[x,false,baseline,'01012']),
  ]) {
    const {renderer,views,camera,sources}=fixture(3,true,{reuseOnResize:reuse});
    const render=renderer.render;
    let captured='';
    renderer.render=function(scene,eye){
      render.call(this,scene,eye);
      const {matrix}=scene.children.find(m=>m.isMesh);
      captured+=sources.findIndex(m=>m.matrixWorld.equals(matrix));
    };
    views.draw(camera,720);
    views.draw(camera,720);
    camera.position.x=x;
    for (const [i,height] of [1440,1440,1440,720].entries()) {
      views.draw(camera,height);
      assert.equal(views.captures,Math.min(3+i,5));
      assert.equal(sources.map(m=>+!m.visible).join(''),frames[i]);
    }
    assert.equal(captured,order);
    views.dispose();
  }
});

test('camera layers invalidate only images with a different set of active lights', () => {
  const {renderer,views,camera,sources,sun}=fixture(2);
  const render=renderer.render,seen=[];
  renderer.render=function(scene,eye){
    render.call(this,scene,eye);
    const selected=scene.children.filter(m=>m.visible && eye.layers.test(m.layers));
    assert(selected.some(m=>m.isMesh));
    seen.push(selected.filter(m=>m.isLight).length);
  };
  sun.layers.mask=6;
  for(const [mask,count,proxies] of [
    [1,1,'10'],[1,2,'11'],[9,2,'11'], // unrelated layer
    [3,3,'10'],[1,4,'11'], // the second view still matches
    [3,5,'10'],[5,6,'11'],[7,6,'11'], // same light through either bit
  ]) {
    camera.layers.mask=mask;
    views.draw(camera,720);
    assert.equal(views.captures,count);
    assert.equal(sources.map(m=>+!m.visible).join(''),proxies);
  }
  assert.deepEqual(seen,[1,1,2,1,2,2]);
  views.dispose();

  sources[0].layers.set(1);
  camera.layers.set(1);
  sun.layers.set(0);
  const parent=new T.Group();
  parent.add(sun);
  const next=depthViews(renderer,[sources[0]],[sun]);
  next.draw(camera,720);
  assert.equal(seen.at(-1),0);
  camera.layers.enable(0);
  next.draw(camera,720);
  assert.equal(seen.at(-1),1);
  parent.visible=false;
  next.invalidate();
  next.draw(camera,720);
  assert.equal(seen.at(-1),0);
  assert.equal(next.captures,3);
  assert.equal(sun.visible,true);
  assert.equal(sun.layers.mask,1);
  next.dispose();
});

test('one contribution per light without copying its children during a resize', () => {
  const {renderer,views,camera,sources,sun}=fixture(3);
  views.dispose();
  const second=new T.PointLight(),bulb=new T.Mesh(sources[0].geometry,sources[0].material);
  second.layers.set(1);
  sun.add(second,bulb);
  const batch=depthViews(renderer,sources,[sun,second],{reuseOnResize:true});
  const render=renderer.render,counts=[];
  renderer.render=function(scene,eye){
    render.call(this,scene,eye);
    let lamps=0,meshes=0;
    scene.traverseVisible(node=>{
      if(!eye.layers.test(node.layers))return;
      if(node.isLight)lamps++;
      if(node.isMesh)meshes++;
    });
    counts.push([lamps,meshes]);
  };
  for(const [mask,h,expected] of [
    [1,720,'100'],[1,720,'110'],[1,1440,'111'],[3,1440,'100'],[1,1440,'111'],
  ]){
    camera.layers.mask=mask;
    batch.draw(camera,h);
    assert.equal(sources.map(m=>+!m.visible).join(''),expected);
  }
  assert.deepEqual(counts,[[1,1],[1,1],[1,1],[2,1],[1,1]]);
  batch.dispose();
  assert.equal(second.parent,sun);
  assert.equal(bulb.parent,sun);
});

test('a failed light update cannot publish a partially updated view or reuse an unchecked one', () => {
  const {views, camera, sources, sun} = fixture(2, true, {reuseOnResize:true});
  views.draw(camera, 720);
  views.draw(camera, 720);
  const position = sun.getWorldPosition;
  sun.getWorldPosition = () => { throw Error('light failed'); };
  camera.position.x = 12;
  for (let i=0;i<2;i++) {
    assert.throws(()=>views.draw(camera,1440), /light failed/);
    assert(sources.every(m=>m.visible));
    assert.equal(views.captures,2);
  }
  sun.getWorldPosition = position;
  views.draw(camera,1440);
  assert.equal(views.captures,3);
  assert.deepEqual(sources.map(m=>m.visible),[false,true]);
  views.dispose();
});

test('a waiting depth view must be live, dense enough and within the original drift bound', () => {
  for (const kind of ['zoom', 'off-axis', 'too large', 'translation', 'lighting', 'context', 'control']) {
    const {views, camera, sources, renderer} = fixture(3, true, {reuseOnResize:kind!=='control'});
    for (let i=0;i<3;i++) views.draw(camera, 720);
    if (kind==='off-axis') camera.rotation.y=.7;
    if (kind==='translation') camera.position.x=12;
    if (kind==='lighting') views.invalidate();
    if (kind==='context') renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
    if (kind==='zoom' || kind==='too large') {
      camera.zoom=kind==='zoom'?2:3;
      camera.updateProjectionMatrix();
    }
    views.draw(camera, camera.zoom===1?1440:720);
    assert.equal(views.captures, 4, kind);
    assert.equal(sources.filter(m=>!m.visible).length, kind==='zoom'?3:1, kind);
    views.dispose();
  }
});

test('the square bound covers projected texels even when the centre underestimates an edge', () => {
  const camera = new T.PerspectiveCamera(60, 16/9, .1, 500);
  const axis = new T.Vector3(), width = 13, texels = 128, pixel = width/texels;
  const projected = (x,y) => {
    const p = new T.Vector3(x,y,0).project(camera);
    return new T.Vector2(p.x*640,p.y*360);
  };
  let missedByCentre = false;
  for (const x of [0,5,-12]) for (const yaw of [0,.3,-.48]) for (const roll of [0,.7]) {
    camera.position.set(x,-2,100);
    camera.rotation.set(.15,yaw,roll,'YXZ');
    camera.zoom = 1.4;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    camera.getWorldDirection(axis).negate();
    const focal = camera.projectionMatrix.elements[5]*360;
    const bound = captureTexelSpan(camera.position,axis,width,texels,focal);
    const centre = projected(0,0).distanceTo(projected(pixel,0));
    assert(Number.isFinite(bound));
    for (let i=0;i<9;i++) for (let j=0;j<9;j++) {
      const a = i/8*(width-pixel)-width/2, b = j/8*(width-pixel)-width/2;
      const p = projected(a,b);
      const horizontal = p.distanceTo(projected(a+pixel,b));
      const vertical = p.distanceTo(projected(a,b+pixel));
      assert(Math.max(horizontal,vertical)<=bound+1e-10);
      if (centre<=1 && horizontal>1) missedByCentre = true;
    }
  }
  assert(missedByCentre);
  assert.equal(captureTexelSpan(new T.Vector3(0,0,1),new T.Vector3(1,0,0),width,128,600),Infinity);
});

test('a failed deferred capture restores the source before retry', () => {
  const {views, renderer, camera, sources, proxy} = fixture(2, true, {reuseOnResize:true});
  views.draw(camera, 720);
  views.draw(camera, 720);
  const render=renderer.render;
  renderer.render=()=>{throw Error('upgrade failed');};
  assert.throws(()=>views.draw(camera,1440),/upgrade failed/);
  assert(sources[0].visible && !proxy.visible);
  assert(!sources[1].visible);
  renderer.render=render;
  views.draw(camera,1440);
  assert.equal(views.captures,3);
  assert(sources.every(m=>!m.visible));
  views.dispose();
});

test('release private targets and materials while retaining the source and renderer', () => {
  const {renderer, camera, views, sources, proxy, group} = fixture();
  const original = sources[0];
  const saved = [original.geometry, original.material, renderer.colour.clone()];
  views.draw(camera, 720);
  assert(!original.visible && proxy.visible);
  assert.equal(renderer.target, null);
  assert.equal(renderer.alpha, .75);
  assert(renderer.colour.equals(saved[2]));
  assert(renderer.autoClear);
  assert(proxy.material.alphaToCoverage);
  let privateDisposals = 0;
  for (const resource of [proxy.geometry, proxy.material, proxy.material.uniforms.radiance.value.renderTarget])
    resource.addEventListener('dispose', () => privateDisposals++);
  for (const resource of saved.slice(0, 2)) resource.addEventListener('dispose', () => assert.fail('source disposed'));
  renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
  assert(original.visible && !proxy.visible);
  views.draw(camera, 720);
  assert.equal(views.captures, 2);
  views.invalidate();
  views.draw(camera, 720);
  assert.equal(views.captures, 3);
  views.dispose();
  views.dispose();
  views.draw(camera, 720);
  assert.equal(privateDisposals, 3);
  assert.deepEqual(group.children, sources);
  assert(original.visible);
  assert.equal(original.geometry, saved[0]);
  assert.equal(original.material, saved[1]);
});

test('suspension, shadow passes, alternate targets and unsupported projections use the original', () => {
  const {renderer, camera, views, sources, proxy} = fixture(1, false);
  function check(view, visible) {
    views.draw(view, 720);
    assert.equal(proxy.visible, visible);
    assert.equal(sources[0].visible, !visible);
  }
  assert(!proxy.material.alphaToCoverage);
  check(camera, true);
  check(null, false);
  check(new T.OrthographicCamera(), false);
  for (const [object, key, value] of [[renderer.shadowMap, 'enabled', true], [renderer, 'target', {}],
    [renderer.xr, 'isPresenting', true], [renderer.capabilities, 'logarithmicDepthBuffer', true],
    [renderer.capabilities, 'reversedDepthBuffer', true], [renderer, 'toneMapping', T.ACESFilmicToneMapping]]) {
    const before = object[key];
    check(camera, true);
    object[key] = value;
    check(camera, false);
    object[key] = before;
  }
  assert.equal(views.captures, 1);
  views.dispose();
});

test('capture failure restores the clear state and retries with the original visible', () => {
  const {renderer, camera, views, sources, proxy} = fixture();
  const render = renderer.render, colour = renderer.colour.clone();
  renderer.render = () => { throw Error('capture failed'); };
  assert.throws(() => views.draw(camera, 720), /capture failed/);
  assert.equal(renderer.target, null);
  assert.equal(renderer.alpha, .75);
  assert(renderer.autoClear && renderer.colour.equals(colour));
  assert(sources[0].visible && !proxy.visible);
  assert.equal(views.captures, 0);
  renderer.render = render;
  views.draw(camera, 720);
  assert.equal(views.captures, 1);
  views.dispose();
});

test('reject overlapping ownership and oversized budgets, skip incompatible sources', () => {
  const {renderer, sources, views, group} = fixture();
  views.dispose();
  const mesh = sources[0];
  assert.throws(() => depthViews(renderer, [mesh, mesh], []), RangeError);
  assert.throws(() => depthViews(renderer, Array(17).fill(mesh), []), RangeError);
  assert.throws(() => depthViews(renderer, [mesh], [], {maxDrift:NaN}), RangeError);
  for (const [object,key,value] of [[mesh,'visible',false],[mesh,'castShadow',true],
    [mesh.material,'transparent',true],[mesh.material,'depthWrite',false]]) {
    const before = object[key];
    object[key] = value;
    const skip = depthViews(renderer, [mesh], []);
    skip.dispose();
    assert.equal(group.children.length, 1);
    assert.equal(object[key], value);
    object[key] = before;
  }
});

test('drift estimate covers the lateral displacement of the surface at both depth extremes', () => {
  for (const eye of [new T.Vector3(1, 2, 95), new T.Vector3(0, 0, 103), new T.Vector3(-3, 0, 100)]) {
    const range = 100, radius = 4, width = 8.5, scale = 12;
    const bound = viewDrift(eye, range, radius, width, scale);
    for (const x of [-4, 0, 4]) for (const y of [-4, 0, 4]) for (const h of [-4, -2, 0, 2, 4]) {
      const project = (v, e) => (v + (e - v) * h / eye.z) * range / (range - h);
      const shift = Math.hypot(project(x, eye.x) - x, project(y, eye.y) - y);
      assert(shift * scale <= bound + 1e-10);
    }
  }
  assert.equal(viewDrift(new T.Vector3(0, 0, 100), 100, 4, 8.5, 6), 0);
  assert.equal(viewDrift(new T.Vector3(0, 0, 4), 100, 4, 8.5, 6), Infinity);
});

test('single-sample captures require binary source coverage even on an MSAA canvas', () => {
  for (const aa of [false, true]) {
    const {renderer, camera, group, sources, views} = fixture(1, aa);
    views.dispose();
    const [tree] = sources;
    tree.material.alphaTest = .5;
    for (const coverage of [true, false]) {
      tree.material.alphaToCoverage = coverage;
      const batch = depthViews(renderer, sources, []);
      batch.draw(camera, 720);
      assert.equal(batch.captures, coverage ? 0 : 1);
      assert.equal(tree.visible, coverage);
      assert.equal(group.children.length, coverage ? 1 : 2);
      batch.dispose();
      assert.equal(tree.material.alphaToCoverage, coverage);
      assert.equal(tree.material.alphaTest, .5);
    }
  }
});
