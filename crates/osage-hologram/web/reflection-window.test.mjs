// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {Reflector} from 'three/addons/objects/Reflector.js';
import {reflectionWindow} from './reflection-window.mjs';

function fixture(x=3, z=-10, size=2) {
  const mesh = new T.Mesh(new T.PlaneGeometry(size,size).rotateX(-Math.PI/2));
  mesh.position.set(x,-2,z);
  mesh.updateMatrixWorld();
  const camera = new T.PerspectiveCamera(90, 1, .1, 200);
  camera.updateMatrixWorld();
  const target = new T.WebGLRenderTarget(640,360);
  return {mesh,camera,target,draw:reflectionWindow(mesh)};
}

test('a translated, off-axis patch covers the actual reflected UVs including both filter taps', () => {
  const {mesh,camera,target,draw} = fixture();
  const mirror = new Reflector(mesh.geometry);
  mirror.rotation.x = -Math.PI/2;
  mirror.position.copy(mesh.position);
  mirror.updateMatrixWorld();
  const renderer = {getRenderTarget(){},setRenderTarget(){},render(){},autoClear:true,
    xr:{},shadowMap:{},state:{buffers:{depth:{setMask(){}}}}};
  const du=.075, dv=.19;
  for (const roll of [0,.24,-.41]) {
    camera.rotation.z=roll;
    camera.setViewOffset(1200,1200,150,60,1000,1000);
    camera.updateMatrixWorld();
    mirror.onBeforeRender(renderer, new T.Scene(), camera);
    const lookup=mirror.material.uniforms.textureMatrix.value;
    draw(camera,target,du,dv,()=>{
      assert(target.scissorTest);
      const {x,y,z:w,w:h}=target.scissor;
      assert(x+w<target.width*.7 && w*h<.3*target.width*target.height);
      for (const a of [-1,0,1]) for (const b of [-1,0,1]) {
        const uv=new T.Vector4(a,-b,0,1).applyMatrix4(lookup);
        for (const sign of [-1,1]) {
          const u=(uv.x/uv.w+sign*du)*target.width;
          const v=(uv.y/uv.w+sign*dv)*target.height;
          assert(Math.max(0,u-1)>=x && Math.min(target.width,u+1)<=x+w);
          assert(Math.max(0,v-1)>=y && Math.min(target.height,v+1)<=y+h);
        }
      }
    });
  }
  mirror.dispose();
});

test('a plane enclosing the frustum can cross the eye with every vertex outside', () => {
  const {camera,target,draw}=fixture(0,0,1000);
  const f=new T.Frustum();
  const visible=()=>draw.intersectsFrustum(f.setFromProjectionMatrix(
    camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse)));
  assert(visible());
  draw(camera,target,0,0,()=>{
    assert(target.scissorTest);
    const {x,y,z,w}=target.scissor;
    assert.deepEqual([x,y,z],[0,0,640]);
    assert(w>=180 && w<185);
  });
  camera.rotation.x=Math.PI/2;
  camera.updateMatrixWorld();
  assert(!visible());
  draw(camera,target,.2,.3,()=>assert.deepEqual(target.scissor.toArray(),[0,0,0,0]));
  camera.rotation.x=-Math.PI/2;
  camera.updateMatrixWorld();
  assert(visible());
  draw(camera,target,.2,.3,()=>assert(!target.scissorTest));
});

test('screen rays hitting partially clipped water stay inside the box through a turn', () => {
  const {mesh,camera,target,draw}=fixture(4,-3,14);
  const rays=new T.Raycaster(), plane=new T.Plane(new T.Vector3(0,1,0),2);
  const hit=new T.Vector3(), uv=new T.Vector2();
  camera.near=3;
  camera.far=9;
  camera.setViewOffset(1200,1200,40,130,1000,1000);
  let samples=0, partial=0;
  for(let i=0;i<48;i++){
    camera.rotation.set(-.32,i*Math.PI/24,.3*Math.sin(i),'YXZ');
    camera.updateMatrixWorld();
    const f=new T.Frustum().setFromProjectionMatrix(camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse));
    const visible=draw.intersectsFrustum(f);
    draw(camera,target,0,0,()=>{
      const {x,y,z:w,w:h}=target.scissor;
      assert.equal(visible,w*h>0);
      if(target.scissorTest && w*h>0)++partial;
      for(let u=8;u<640;u+=16) for(let v=6;v<360;v+=12){
        rays.setFromCamera(uv.set(2*u/640-1,2*v/360-1),camera);
        if(!rays.ray.intersectPlane(plane,hit) || Math.abs(hit.x-mesh.position.x)>7 ||
            Math.abs(hit.z-mesh.position.z)>7)continue;
        const depth=-hit.applyMatrix4(camera.matrixWorldInverse).z;
        if(depth<camera.near || depth>camera.far)continue;
        ++samples;
        assert(640-u>=x+1 && 640-u<=x+w-1 && v>=y+1 && v<=y+h-1);
      }
    });
  }
  assert(samples>1000 && partial>20);
});

test('a corner miss needs clipping, while a grazing edge retains the centimetre guard', () => {
  const f=new T.Frustum().setFromProjectionMatrix(new T.Matrix4());
  function triangle(offset) {
    const source=new T.BufferGeometry().setIndex([0,1,2]);
    source.setAttribute('position',new T.Float32BufferAttribute([0,0,offset, offset,0,0, offset,0,offset],3));
    return reflectionWindow(new T.Mesh(source));
  }
  assert(!triangle(3).intersectsFrustum(f));
  assert(triangle(2.01).intersectsFrustum(f));
  assert(triangle(2).intersectsFrustum(f));
  assert(!triangle(2.03).intersectsFrustum(f));
});

test('a grazing eye and sudden jumps agree with a full projected scan on the first frame', () => {
  const {mesh,camera,target,draw}=fixture(4100,-3600,600);
  const matrix=new T.Matrix4(), frustum=new T.Frustum();
  camera.near=.05;
  camera.far=120;
  camera.setViewOffset(1600,900,20,180,1200,675);
  for(const [offset,expected] of [[0,true],[900,false],[0,true],[-800,false],[0,true]]) {
    camera.position.copy(mesh.position).add(new T.Vector3(offset,.02,0));
    camera.rotation.set(-.0002,offset*.007,.04,'YXZ');
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    assert.equal(draw.intersectsFrustum(frustum),expected);
    draw(camera,target,.076,.25,()=>assert.equal(target.scissor.z>0,expected));
  }
});

test('recheck the last triangle across disjoint views and defer to changed geometry and multi-view', () => {
  const shape=new T.BufferGeometry().setIndex([0,1,2,3,4,5]);
  shape.setAttribute('position',new T.Float32BufferAttribute([
    -10,0,-1, -8,0,-1, -8,0,1, 8,0,-1, 10,0,-1, 8,0,1],3));
  const mesh=new T.Mesh(shape), f=new T.Frustum(), draw=reflectionWindow(mesh);
  const view=x=>f.setFromProjectionMatrix(new T.Matrix4().makeTranslation(-x,0,0));
  for(const x of [9,-9,0,9,0,-9,0])assert.equal(draw.intersectsFrustum(view(x)),x!==0);
  assert(draw.intersectsFrustum(new T.FrustumArray()));
  f.planes[1].constant=NaN;
  assert(draw.intersectsFrustum(f));
  shape.index.needsUpdate=true;
  assert(draw.intersectsFrustum(view(0)));
});

test('receiver culling preserves previous decisions and restores only its own hook', () => {
  const {draw,mesh}=fixture(0,0,1000);
  const f=new T.Frustum().setFromProjectionMatrix(new T.Matrix4());
  let enabled=true, rejected=0;
  const install=()=>draw.installCulling(()=>enabled,()=>++rejected);
  const stop=install();
  assert(!mesh.intersectsFrustum(f));
  enabled=false;
  assert(mesh.intersectsFrustum(f));
  stop();
  assert(!Object.hasOwn(mesh,'intersectsFrustum'));
  const before=mesh.intersectsFrustum=()=>false;
  const reset=install();
  enabled=true;
  f.setFromProjectionMatrix(new T.Matrix4().makeTranslation(0,2,0));
  assert(draw.intersectsFrustum(f));
  assert(!mesh.intersectsFrustum(f));
  assert.equal(rejected,2);
  reset();
  assert.equal(mesh.intersectsFrustum,before);
  const release=install();
  const replacement=mesh.intersectsFrustum=()=>true;
  release();
  assert.equal(mesh.intersectsFrustum,replacement);
});

test('restore target state across nested, failed and successful draws', () => {
  const {draw,camera,target}=fixture();
  const nested = new T.WebGLRenderTarget(120,80);
  const initial=target.scissor.set(4,5,6,7).clone();
  const pass=body=>draw(camera,target,.01,.03,body);
  assert.throws(()=>pass(()=>{
    const box=target.scissor.clone();
    assert(target.scissorTest && !box.equals(initial));
    pass(()=>assert(target.scissor.equals(box)));
    draw(camera,nested,0,0,()=>assert(!nested.scissorTest));
    throw Error('failed mirror');
  }),/failed mirror/);
  assert(!target.scissorTest && target.scissor.equals(initial));
  assert.equal(pass(()=>17),17);
  assert(!target.scissorTest && target.scissor.equals(initial));
  target.scissorTest=true;
  pass(()=>assert(target.scissor.equals(initial)));
  assert(target.scissorTest);
});

test('preserve the full pass when receiver, lens, filter or target assumptions fail', () => {
  const {draw,camera,target,mesh}=fixture();
  const full=()=>assert(!target.scissorTest);
  draw(camera,target,NaN,.1,full);
  draw(new T.OrthographicCamera(),target,0,0,full);
  camera.scale.set(2,.5,1);
  camera.updateMatrixWorld();
  draw(camera,target,0,0,full);
  camera.scale.setScalar(1);
  camera.updateMatrixWorld();
  target.texture.wrapS=T.RepeatWrapping;
  draw(camera,target,0,0,full);
  target.texture.wrapS=T.ClampToEdgeWrapping;
  target.texture.generateMipmaps=true;
  draw(camera,target,0,0,full);
  target.texture.generateMipmaps=false;
  target.viewport.z=320;
  draw(camera,target,0,0,full);
  target.viewport.z=640;
  mesh.rotation.y=.4;
  mesh.updateMatrixWorld();
  assert.equal(reflectionWindow(mesh),null);
  draw(camera,target,0,0,full);
  mesh.rotation.y=0;
  mesh.updateMatrixWorld();
  mesh.geometry.attributes.position.needsUpdate=true;
  draw(camera,target,0,0,full);
  mesh.geometry.attributes.position.setY(0,.1);
  assert.equal(reflectionWindow(mesh),null);
});

test('Float32 lookups at a covered pixel centre stay inside the box', () => {
  const side = 2048;
  const shape = new T.BufferGeometry().setIndex([0,2,1, 2,3,1]);
  shape.setAttribute('position', new T.Float32BufferAttribute([
    8176,0,-16, 8192,0,-16, 8176,0,0, 8192,0,0], 3));
  const mesh = new T.Mesh(shape);
  mesh.updateMatrixWorld();
  const camera = new T.PerspectiveCamera(90, 1, .05, 200);
  camera.position.set(8192 - (2**-5 - 2**-11 + 2**-15), 2**-5, 2**-4);
  camera.updateMatrixWorld();
  const mirror = new Reflector(shape);
  mirror.rotation.x = -Math.PI/2;
  mirror.updateMatrixWorld();
  const renderer = {getRenderTarget(){}, setRenderTarget(){}, render(){}, autoClear: true,
    xr: {}, shadowMap: {}, state: {buffers: {depth: {setMask(){}}}}};
  mirror.onBeforeRender(renderer, new T.Scene(), camera);

  // Unproject the pixel centre through the uploaded view translation.
  const px = 2*1526.5/side - 1, py = 2*512.5/side - 1;
  const w = -camera.position.y / py;
  const x = Math.fround(camera.position.x) + px*w, z = camera.position.z - w;
  assert(x < 8192 && z < 0 && x - 8176 > -z);

  const m = new Float32Array(mirror.material.uniforms.textureMatrix.value.elements);
  const row = r => m[r]*x - m[r+4]*z + m[r+12];
  const tapU = Math.floor(row(0)/row(3)*side - .5);
  const tapV = Math.floor(row(1)/row(3)*side - .5);
  let drawn = false;
  const target = new T.WebGLRenderTarget(side, side);
  reflectionWindow(mesh)(camera, target, 0, 0, () => {
    drawn = true;
    assert(target.scissorTest);
    const {x: left, y: bottom, z: width, w: height} = target.scissor;
    assert(tapU >= left && tapU + 1 < left + width, `texel ${tapU} outside from ${left}`);
    assert(tapV >= bottom && tapV + 1 < bottom + height);
  });
  assert(drawn);
  mirror.dispose();
});

test('receiver culling keeps triangles the Float32 lens draws past the ideal far plane', () => {
  const side = 2048, f = Math.fround;
  // The missing box corner faces the eye: sphere and box cross the far
  // plane while every vertex lies beyond it.
  const shape = new T.BufferGeometry().setIndex([0,1,2]);
  shape.setAttribute('position', new T.Float32BufferAttribute(
    [-28,0,-28, -28,0,28, 28,0,-28], 3));
  const mesh = new T.Mesh(shape);
  mesh.position.set(-3557, -2, -3557);
  mesh.updateMatrixWorld();
  const camera = new T.PerspectiveCamera(90, 1, .05, 10050);
  camera.position.set(3557, 4998, 3557);
  camera.rotation.y = Math.PI/4;
  camera.updateMatrixWorld();

  const upload = m => new Float32Array(m.elements);
  const mul = (m, v) => [0,1,2,3].map(r =>
    f(f(f(f(m[r]*v[0]) + f(m[r+4]*v[1])) + f(m[r+8]*v[2])) + f(m[r+12]*v[3])));
  const position = shape.attributes.position;
  // Emulate the vertex shader and the far clip test z <= w.
  function drawn() {
    const view = upload(new T.Matrix4().multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld));
    const lens = upload(camera.projectionMatrix);
    return [0,1,2].map(i => {
      const eye = mul(view, [position.getX(i), position.getY(i), position.getZ(i), 1]);
      assert(-eye[2] > camera.far + 10);
      const clip = mul(lens, eye);
      return clip[2] <= clip[3];
    });
  }
  const world = () => new T.Frustum().setFromProjectionMatrix(
    new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));

  // The triangle covers the centre of pixel (1024, 515).
  const rays = new T.Raycaster();
  rays.setFromCamera(new T.Vector2(2*1024.5/side - 1, 2*515.5/side - 1), camera);
  assert.equal(rays.intersectObject(mesh).length, 1);

  assert.deepEqual(drawn(), [true,true,true]);
  assert(mesh.intersectsFrustum(world()), 'Three must admit the receiver');
  let rejected = 0;
  const draw = reflectionWindow(mesh), target = new T.WebGLRenderTarget(side, side);
  const stop = draw.installCulling(() => true, () => ++rejected);
  assert(mesh.intersectsFrustum(world()), 'refinement opened a hole');
  assert.equal(rejected, 0);
  draw(camera, target, 0, 0, () => {
    const {x, y, z, w} = target.scissor;
    assert(x <= 1023 && x + z > 1024 && y <= 514 && y + w > 515);
  });

  // A well-conditioned lens still rejects the same triangle.
  camera.near = 10;
  camera.updateProjectionMatrix();
  assert.deepEqual(drawn(), [false,false,false]);
  assert(!mesh.intersectsFrustum(world()));
  assert.equal(rejected, 1);
  draw(camera, target, 0, 0, () => assert.equal(target.scissor.z, 0));
  stop();
});

test('scissor falls back when rounding can consume the whole depth', () => {
  // Same world placement, stored in the vertices or in the mesh translation.
  for (const [baked, scissored] of [[true, false], [false, true]]) {
    const geometry = new T.PlaneGeometry(4, 4).rotateX(-Math.PI/2);
    const mesh = new T.Mesh(geometry);
    if (baked) geometry.translate(9990, 0, 9990);
    else mesh.position.set(9990, 0, 9990);
    mesh.updateMatrixWorld();
    const camera = new T.PerspectiveCamera(90, 1, .05, 200);
    camera.position.set(9990, .02, 9990);
    camera.updateMatrixWorld();
    const target = new T.WebGLRenderTarget(640, 360);
    let calls = 0;
    reflectionWindow(mesh)(camera, target, 0, 0, () => {
      ++calls;
      assert.equal(target.scissorTest, scissored);
    });
    assert.equal(calls, 1);
  }
});

test('visibility ignores an unresolvable far plane but keeps orthographic rejection', () => {
  const sees = (camera, depth) => {
    const mesh = new T.Mesh(new T.PlaneGeometry(2, 2).rotateX(-Math.PI/2));
    mesh.position.z = 6000 - depth;
    mesh.updateMatrixWorld();
    camera.position.set(0, 2, 6000);
    camera.updateMatrixWorld();
    return reflectionWindow(mesh).intersectsFrustum(new T.Frustum().setFromProjectionMatrix(
      camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse)));
  };
  const lens = near => new T.PerspectiveCamera(90, 1, near, 12075);
  const f = Math.fround, p = lens(.05).projectionMatrix.elements;
  // The Float32 lens keeps this depth although it lies beyond the ideal far plane.
  assert(f(f(f(p[10]) * -12100) + f(p[14])) <= 12100);
  assert(sees(lens(.05), 12100));
  assert(sees(lens(.005), 15000));
  assert(!sees(lens(10), 15000));
  const ortho = new T.OrthographicCamera(-5, 5, 5, -5, .005, 12075);
  assert(sees(ortho, 12000));
  assert(!sees(ortho, 15000));
});

test('far clip keeps a cut triangle with a vertex far behind the eye', () => {
  const side = 2048, row = 134, f = Math.fround;
  const ahead = 8192 + 511/1024, behind = 8192 + 513/1024;
  const shape = new T.BufferGeometry().setIndex([0,2,1]);
  shape.setAttribute('position', new T.Float32BufferAttribute([
    -256,0,-ahead, 256,0,-ahead, 0,0,behind], 3));
  const mesh = new T.Mesh(shape);
  mesh.updateMatrixWorld();
  const camera = new T.PerspectiveCamera(90, 1, 1/16, 128 + 1/16);
  camera.position.y = 120;
  // Lower centre crop of a 4096-square view.
  camera.setViewOffset(2*side, 2*side, side/2, side, side, side);
  camera.updateMatrixWorld();

  // Float32 clip z minus w at a vertex, with w = -z.
  const p = camera.projectionMatrix.elements;
  const excess = z => f(f(f(p[10])*z) + f(p[14])) + z;
  // Water depth at the pixel centre, then its object-space weight.
  const depth = 120 / (1 - (row + .5)/side);
  const back = (ahead - depth) / (ahead + behind);
  assert(depth > camera.far + .35);
  assert((1 - back)*excess(-ahead) + back*excess(behind) <= 0,
    'the Float32 far clip must keep this pixel');

  const target = new T.WebGLRenderTarget(side, side);
  let drawn = false;
  reflectionWindow(mesh)(camera, target, 0, 0, () => {
    drawn = true;
    assert(target.scissorTest);
    const {x, y, z, w} = target.scissor;
    assert(x <= 1023 && x + z > 1024);
    assert(y <= row && row + 1 <= y + w, `row ${row} outside ${y + w}`);
  });
  assert(drawn);
});
