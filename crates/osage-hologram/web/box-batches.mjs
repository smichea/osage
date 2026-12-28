// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';

const identity=new T.Matrix4();
const attributes=['position','normal','uv','osageFaceUV'];

// Keep the local position through the same mat4 product as Mesh.
// Baking a world-space Float32 position first rounds twice.
function project(material,view,world,slots) {
  const compile=material.onBeforeCompile, key=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>key+'-box-origins-v2-'+slots;
  material.onBeforeCompile=function(shader,renderer) {
    compile.call(this,shader,renderer);
    const vertex='#include <project_vertex>', position='#include <worldpos_vertex>';
    const chunk=T.ShaderChunk.worldpos_vertex;
    if(!shader.vertexShader.includes(vertex) || !shader.vertexShader.includes(position) ||
       !chunk.includes('modelMatrix * worldPosition'))
      throw Error('Unsupported box projection shader');
    shader.uniforms.osageView={value:view};
    shader.uniforms.osageWorld={value:world};
    shader.vertexShader=`
      uniform vec3 osageView[${slots}];
      uniform vec3 osageWorld[${slots}];
    `+shader.vertexShader.replace(vertex,`
      int boxSlot = gl_VertexID / 24;
      mat4 boxView = modelViewMatrix;
      boxView[3].xyz = osageView[boxSlot];
      vec4 mvPosition = boxView * vec4(transformed, 1.);
      gl_Position = projectionMatrix * mvPosition;
    `).replace(position,chunk.replace('modelMatrix * worldPosition',
      'vec4(worldPosition.xyz + osageWorld[boxSlot], 1.)'));
  };
}

function standard(mesh) {
  const {start,count}=mesh.geometry.drawRange;
  return mesh.type==='Mesh' && !mesh.castShadow && !mesh.receiveShadow && !mesh.renderOrder &&
    start===0 && count>=36 && mesh.boundingSphere===undefined &&
    mesh.onBeforeRender===T.Mesh.prototype.onBeforeRender &&
    mesh.onAfterRender===T.Mesh.prototype.onAfterRender;
}

function eligible({mesh,matrix,geometry}) {
  const a=matrix.elements;
  return a[0]===1 && a[5]===1 && a[10]===1 && standard(mesh) &&
    Object.keys(geometry.attributes).every(name=>attributes.includes(name)) &&
    ['position','normal','uv'].every(name=>{
      const attr=geometry.attributes[name];
      return attr?.array instanceof Float32Array && attr.isBufferAttribute &&
        !attr.normalized && attr.count===24 && attr.itemSize===(name==='uv'?2:3);
    });
}

// One material id immediately after the ordinary variant, so the two
// choices have the same ordering relative to all other layer materials.
export function boxBatch(entries,ordinary,createMaterial) {
  if(entries.length<2 || !entries.every(eligible))return;
  const n=entries.length, geometry=new T.BufferGeometry();
  for(const name of attributes) {
    const data=e=>name==='osageFaceUV' && e.coordinates?e.coordinates:e.geometry.attributes[name].array;
    const array=data(entries[0]), size=array.length/24;
    const values=new array.constructor(24*size*n);
    for(const [i,e] of entries.entries())values.set(data(e),i*24*size);
    geometry.setAttribute(name,new T.BufferAttribute(values,size));
  }
  const index=new T.BufferAttribute(new Uint16Array(36*n),1).setUsage(T.DynamicDrawUsage);
  // r187 leaves the pending ranges intact on a complete first upload.
  index.onUpload(()=>index.clearUpdateRanges());
  geometry.setIndex(index);
  const material=createMaterial(), proxy=new T.Mesh(geometry,material);
  // The program is shared within a size class. WebGL only receives
  // the populated prefix, including culled slots referenced on return.
  const slots=Math.max(64,T.MathUtils.ceilPowerOfTwo(n));
  const view=new Float32Array(3*n), world=new Float32Array(3*n);
  project(material,view,world,slots);
  proxy.frustumCulled=false;
  const rows=entries.map(({matrix,mesh,geometry},i)=>{
    world.set(matrix.elements.slice(12,15),3*i);
    const source=[geometry.index,geometry.attributes.position,geometry.attributes.normal,geometry.attributes.uv];
    const versions=source.map(a=>a.version);
    function current() {
      const {position,normal,uv}=geometry.attributes;
      return source[0]===geometry.index && source[1]===position && source[2]===normal &&
        source[3]===uv && source.every((a,k)=>a.version===versions[k]);
    }
    return {matrix,mesh,geometry,i,current,z:0,mask:0};
  });
  const visible=[], previous=new Int16Array(n).fill(-1);
  const centre=new T.Vector4(), mv=new T.Matrix4();
  return {
    // Reserve room for the standard shader even when both arrays are live.
    uniforms:128+2*slots,
    dispose:()=>geometry.dispose(),
    start(scene,camera,frustum,clip) {
      if(!ordinary.visible || ordinary.transparent || ordinary.wireframe)return false;
      visible.length=0;
      for(const row of rows) {
        const {matrix,mesh,geometry,i}=row;
        if(mesh.parent!==scene || mesh.material!==ordinary || mesh.geometry!==geometry ||
           !mesh.matrixWorld.equals(matrix) || !standard(mesh) || !row.current())return false;
        row.mask=mesh.layers.mask;
        if(!mesh.visible || !camera.layers.test(mesh.layers) ||
           (mesh.frustumCulled && !mesh.intersectsFrustum(frustum)))continue;
        if(!geometry.boundingSphere)geometry.computeBoundingSphere();
        row.z=centre.copy(geometry.boundingSphere.center).applyMatrix4(matrix).applyMatrix4(clip).z;
        if(camera.reversedDepth)row.z=-row.z;
        const a=mv.multiplyMatrices(camera.matrixWorldInverse,matrix).elements;
        view[i*3]=a[12];
        view[i*3+1]=a[13];
        view[i*3+2]=a[14];
        visible.push(row);
      }
      if(visible.length<2)return false;
      visible.sort((a,b)=>a.z-b.z || a.mesh.id-b.mesh.id);
      let changed=false;
      for(const [k,{i,geometry:g}] of visible.entries()) {
        if(previous[k]===i)continue;
        previous[k]=i;
        for(let j=0;j<36;j++)index.array[36*k+j]=24*i+g.index.getX(j);
        index.addUpdateRange(36*k,36);
        changed=true;
      }
      if(changed)index.needsUpdate=true;
      geometry.setDrawRange(0,visible.length*36);
      proxy.layers.mask=camera.layers.mask;
      for(const {mesh} of rows)mesh.layers.mask=0;
      return true;
    },
    proxy,
    finish() {
      for(const {mesh,mask} of rows)mesh.layers.mask=mask;
      proxy.removeFromParent();
    },
  };
}

// A single, synchronous, default-sorted opaque view. XR, custom passes
// and multiple cameras should use the individual meshes directly.
export function boxDraw(batches) {
  if(!batches.length)return (renderer,scene,camera)=>renderer.render(scene,camera);
  const frustum=new T.Frustum(), clip=new T.Matrix4(), active=[];
  return function render(renderer,scene,camera) {
    if(active.length)throw Error('Nested box pass');
    if(!batches.length || !renderer.isWebGLRenderer || !scene.isScene || scene.overrideMaterial ||
        camera.isArrayCamera || renderer.xr?.isPresenting || !renderer.sortObjects ||
        (renderer.capabilities.reversedDepthBuffer && !camera.reversedDepth) ||
        renderer.capabilities.maxVertexUniforms<256)
      return renderer.render(scene,camera);
    if(scene.matrixWorldAutoUpdate)scene.updateMatrixWorld();
    if(!camera.parent && camera.matrixWorldAutoUpdate)camera.updateMatrixWorld();
    if(!scene.matrixWorld.equals(identity))return renderer.render(scene,camera);
    clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(clip,T.WebGLCoordinateSystem,camera.reversedDepth);
    try {
      for(const batch of batches)if(renderer.capabilities.maxVertexUniforms>=batch.uniforms &&
          batch.start(scene,camera,frustum,clip)) {
        active.push(batch);
        scene.add(batch.proxy);
      }
      return renderer.render(scene,camera);
    } finally {
      for(const batch of active)batch.finish();
      active.length=0;
    }
  };
}
