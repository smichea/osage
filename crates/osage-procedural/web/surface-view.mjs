// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';

/** Project local bounding spheres per colour submission. Use several
 * small spheres for a long facade. A single sphere around the entire
 * building would demand the finest tile even for a distant street. */
export function surfaceView(bounds, metres) {
  const tile = Math.max(...metres);
  if (!bounds.length || !Number.isFinite(tile) || tile<=0)
    throw new RangeError('Expected bounded surface and metric tile');
  return projection(bounds,tile,0);
}

// Bound the squared stretch by the largest absolute row sum of MᵀM.
// The longest column alone underestimates a sheared parent transform.
function stretch(m) {
  const e=m.elements;
  const dot=(i,j)=>Math.abs(e[i]*e[j]+e[i+1]*e[j+1]+e[i+2]*e[j+2]);
  const xy=dot(0,4),xz=dot(0,8),yz=dot(4,8);
  return Math.sqrt(Math.max(dot(0,0)+xy+xz,dot(4,4)+xy+yz,dot(8,8)+xz+yz));
}

// One box per group of neighbouring triangles in the index stream.
// The sphere culls groups. Use box support along the depth axis to
// avoid assigning a long diagonal's nearest sphere depth to the face.
function projectedArea(groups,view,scale,frustum,sphere,near) {
  const m=view.elements;
  const x=Math.abs(m[2]),y=Math.abs(m[6]),z=Math.abs(m[10]);
  let total=0;
  for(let i=0;i<groups.length;i+=8) {
    const c=sphere.center.fromArray(groups,i).applyMatrix4(view);
    sphere.radius=scale*groups[i+6];
    if(!frustum.intersectsSphere(sphere))continue;
    const depth=-c.z-(x*groups[i+3]+y*groups[i+4]+z*groups[i+5]);
    if(depth<=near)return Infinity;
    const slope=(Math.hypot(c.x,c.y)+sphere.radius)/depth;
    // The cross product of the two screen gradients gains the
    // oblique factor once. The eye-space area can still face away.
    total+=groups[i+7]*Math.sqrt(1+slope*slope)/(depth*depth);
  }
  return total;
}

function projection(bounds,tile,guard,groups,area) {
  const view = new T.Matrix4(), sphere = new T.Sphere();
  const viewport = new T.Vector4(), frustum = new T.Frustum();

  return (renderer, camera, world,work) => {
    if ((!camera.isPerspectiveCamera && !camera.isOrthographicCamera) || camera.isArrayCamera)
      return Infinity;
    renderer.getCurrentViewport(viewport);
    if (viewport.z<=0 || viewport.w<=0) return 0;
    const projection = camera.projectionMatrix, p = projection.elements;
    // Off-centre frusta and oblique near planes are fine. Only the
    // standard X, Y and W rows are supported for the magnification.
    if (p[1] || p[3] || p[4] || p[7] || (camera.isPerspectiveCamera
      ? p[11]!==-1 || p[12] || p[13] || p[15]
      : p[8] || p[9] || p[11] || p[15]!==1)) return Infinity;
    const fx=.5*viewport.z*Math.abs(p[0]),fy=.5*viewport.w*Math.abs(p[5]);
    const focal = Math.max(fx,fy);
    view.multiplyMatrices(camera.matrixWorldInverse,world);
    frustum.setFromProjectionMatrix(projection,camera.coordinateSystem,camera.reversedDepth);
    const scale = stretch(view);
    let pixels=0;
    for (const bound of bounds) {
      sphere.center.copy(bound.center).applyMatrix4(view);
      sphere.radius = scale*bound.radius;
      if (!frustum.intersectsSphere(sphere)) continue;
      if (camera.isOrthographicCamera) {
        pixels=focal*tile;
        break;
      }
      const {x,y,z} = sphere.center, d = -z-sphere.radius;
      if (d<=camera.near) return Infinity;
      // Maximum perspective magnification on the sphere, including
      // oblique screen edges. An area average would lose narrow features.
      const slope = (Math.hypot(x,y)+sphere.radius)/d;
      pixels=Math.max(pixels,(tile*focal*Math.sqrt(1+slope*slope)+guard)/d);
    }
    pixels*=scale;
    if(work && groups && pixels>0 && pixels<=(work.maxStep??Infinity)) {
      const size=camera.isOrthographicCamera?area:
        projectedArea(groups,view,scale,frustum,sphere,camera.near);
      work.area=Math.min(viewport.z*viewport.w,size*scale*scale*fx*fy);
    }
    return pixels;
  };
}

/** Upper bound for the shorter projected grid step on a static UV0
 * mesh, including a perspective allowance for a half-cell derivative
 * test. Optional local spheres must cover the entire surface. Pass
 * a fourth argument to the returned function for projected pixel
 * area in work.area. Set work.maxStep to skip it for resolved views. */
export function surfaceCellView(geometry,cells,bounds) {
  const {position:p,uv}=geometry.attributes, {index}=geometry;
  const count=index?.count ?? p?.count;
  const uncertain=(renderer,camera,object,work)=>{
    if(work)work.area=0;
    return Infinity;
  };
  if(!p || !uv || !count || count%3 || p.count!==uv.count || !(cells>0) ||
      geometry.morphAttributes.position?.length || geometry.morphAttributes.uv?.length)
    return uncertain;
  const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3();
  const box=new T.Box3(),triangles=count/3;
  const batch=Math.max(32,Math.ceil(triangles/64));
  const groups=new Float64Array(8*Math.ceil(triangles/batch));
  let offset=0;
  let short=0,guard=0,area=0;
  for(let i=0;i<count;i+=3) {
    const x=index?index.getX(i):i,y=index?index.getX(i+1):i+1,z=index?index.getX(i+2):i+2;
    const u=uv.getX(y)-uv.getX(x),v=uv.getY(y)-uv.getY(x);
    const s=uv.getX(z)-uv.getX(x),t=uv.getY(z)-uv.getY(x);
    const det=Math.abs(u*t-v*s)*cells;
    if(!(det>0))return uncertain;
    box.expandByPoint(a.fromBufferAttribute(p,x));
    box.expandByPoint(b.fromBufferAttribute(p,y));
    box.expandByPoint(c.fromBufferAttribute(p,z));
    b.sub(a);
    c.sub(a);
    const du=a.copy(b).multiplyScalar(t).addScaledVector(c,-v).length()/det;
    const dv=a.copy(c).multiplyScalar(u).addScaledVector(b,-s).length()/det;
    groups[offset+7]+=.5*a.crossVectors(b,c).length();
    if((i+3)%(3*batch)===0 || i+3===count) {
      box.getCenter(a).toArray(groups,offset);
      box.getSize(a).multiplyScalar(.5).toArray(groups,offset+3);
      groups[offset+6]=a.length();
      area+=groups[offset+7];
      offset+=8;
      box.makeEmpty();
    }
    short=Math.max(short,Math.min(du,dv));
    guard=Math.max(guard,du+dv);
  }
  if(!(short>0) || !Number.isFinite(guard))return uncertain;
  if(!bounds) {
    if(!geometry.boundingSphere)geometry.computeBoundingSphere();
    bounds=[geometry.boundingSphere];
  }
  // If both fwidths are below 1/2, a neighbouring sample moves
  // at most (du+dv)/2 in depth before scaling. Reserve that error
  // in the two-pixel cutoff as well as bounding the local Jacobian.
  const project=projection(bounds,short,guard,groups,area);
  const version=attr=>attr.isInterleavedBufferAttribute?attr.data.version:attr.version;
  const vp=version(p),vt=version(uv),vi=index?.version;
  return (renderer,camera,object,work)=>{
    if(work)work.area=0;
    if(object.geometry!==geometry || object.isInstancedMesh || object.isBatchedMesh ||
       object.isSkinnedMesh || geometry.index!==index || index?.version!==vi ||
       geometry.attributes.position!==p || geometry.attributes.uv!==uv ||
       version(p)!==vp || version(uv)!==vt)return Infinity;
    return project(renderer,camera,object.matrixWorld,work);
  };
}
