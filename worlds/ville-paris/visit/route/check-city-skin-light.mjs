// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Evaluate the production GLSL in the vertex stage. Each point stores a
// 16-bit factor across two channels of an offscreen RGBA8 target.
export async function checkSkinLight() {
  const T=await import('three');
  const {passageIntegral}=await import('/route/city-passage-light.mjs');
  const {renderer}=window.liveEye;
  const poses=[],normals=[],expected=[];
  let sphereError=0;
  for(const [x,y,d] of [[0,1.375,.15],[.3,.8,.6],[-.65,1.7,1.5],[.4,1.1,3],[0,1.7,7]]) {
    for(const direction of [[0,0,1],[0,0,-1],[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[1,.5,-.4],[-1,.3,.2]]) {
      const [a,b,c]=new T.Vector3(...direction).normalize().toArray();
      let sum=0,mx=0,my=0,mz=0;
      const n=384;
      for(let j=0;j<n;++j) for(let i=0;i<n;++i) {
        const u=(i+.5)*2/n-1-x,v=(j+.5)*2.75/n-y;
        const weight=5.5*d/(Math.PI*n*n*(u*u+v*v+d*d)**2);
        sum+=Math.max(0,a*u+b*v+c*d)*weight;
        mx+=u*weight;my+=v*weight;mz+=d*weight;
      }
      // Three.js clipped-sphere estimate using the same numerical first moment.
      const l=Math.hypot(mx,my,mz);
      const sphere=Math.max(0,(l*l+a*mx+b*my+c*mz)/(1+l));
      sphereError=Math.max(sphereError,Math.abs(sum-sphere));
      expected.push(sum);
      poses.push(x,y,d);
      normals.push(a,b,c);
    }
  }
  const count=expected.length;
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(poses,3));
  geometry.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
  const material=new T.ShaderMaterial({
    vertexShader:passageIntegral+`
      varying float result;
      void main(){
        gl_Position=vec4((float(gl_VertexID)+.5)*2./${count}.-1.,0.,0.,1.);
        gl_PointSize=1.;
        result=passageFactor(position.xy,position.z,normal,vec2(1.,2.75));
      }`,
    fragmentShader:`varying float result;void main(){
      float code=floor(result*65535.+.5);
      gl_FragColor=vec4(floor(code/256.),mod(code,256.),255.,255.)/255.;
    }`
  });
  const points=new T.Points(geometry,material);
  points.frustumCulled=false;
  const target=new T.WebGLRenderTarget(count,1),before=renderer.getRenderTarget();
  const data=new Uint8Array(count*4);
  try {
    renderer.setRenderTarget(target);
    renderer.render(points,new T.Camera());
    renderer.readRenderTargetPixels(target,0,0,count,1,data);
  } finally {
    renderer.setRenderTarget(before);
    target.dispose();geometry.dispose();material.dispose();
  }
  const error=Math.max(...expected.map((v,i)=>Math.abs(v-(256*data[i*4]+data[i*4+1])/65535)));
  if(error>=.002 || error>=sphereError) throw Error('skin aperture error '+[error,sphereError]);
  return {count,error,sphereError};
}

// Browser-side continuation of the D-711 walk. The view follows the
// existing replicated root. Only camera visibility changes during a pair.
export async function walkLight({peer,actor,current,wait,depth,heading,mesh,recipe}) {
  const T=await import('three');
  const {scene,renderer}=window.liveEye;
  const root=scene.getObjectByName('district-player/'+actor);
  const calf=root?.getObjectByName('calf_l');
  if(!calf) throw Error('missing animated peer '+actor);
  const target=new T.WebGLRenderTarget(128,192);
  target.texture.colorSpace=T.SRGBColorSpace;
  const eye=new T.OrthographicCamera(-.8,.8,1.2,-1.2,.01,8);
  eye.layers.set(30);
  const skin=mesh.userData.passageSkin,yard=mesh.userData.courtSkin;
  const lights=[];
  scene.traverse(n=>{if(n.isLight) lights.push(n);});
  const focus=new T.Vector3(),rows=[];
  let last,maxAngle=0;
  function contact() {
    const links=mesh.userData.shoeLinks.value,copy=links.slice();
    const saved=renderer.getRenderTarget(),mask=mesh.layers.mask;
    const lightMasks=lights.map(n=>n.layers.mask);
    const positions=['foot_l','ball_l','foot_r','ball_r'].map((name,i)=>{
      const p=root.getObjectByName(name).getWorldPosition(new T.Vector3());
      if(!links[i*4+3] || p.distanceTo(new T.Vector3().fromArray(links,i*4))>.001)
        throw Error('shoe registration '+[name,...p.toArray(),...links.slice(i*4,i*4+4)]);
      return p;
    });
    const view=new T.OrthographicCamera(-.8,.8,1.2,-1.2,.01,2.1);
    view.layers.set(30);
    root.getWorldPosition(focus);
    view.position.copy(focus).y+=1.8;
    view.up.set(0,0,-1);
    view.lookAt(focus);
    const read=()=>{
      renderer.render(scene,view);
      const data=new Uint8Array(target.width*target.height*4);
      renderer.readRenderTargetPixels(target,0,0,target.width,target.height,data);
      return data;
    };
    try {
      mesh.layers.enable(30);
      lights.forEach(n=>n.layers.enable(30));
      renderer.setRenderTarget(target);
      const on=read(),calls=renderer.info.render.calls;
      links.fill(0);
      const off=read();
      if(calls!==renderer.info.render.calls) throw Error('contact draws');
      links.set(copy);
      for(let i=1;i<16;i+=4) links[i]+=1;
      const lifted=read();
      let darker=0,leak=0;
      for(let i=1;i<off.length;i+=4) {
        if(lifted[i]!==off[i] || on[i]>off[i]) throw Error('shoe height fade');
        if(on[i]===off[i]) continue;
        darker++;
        const x=focus.x+((i>>2)%128+.5-64)/80,z=focus.z-(Math.floor(i/512)+.5-96)/80;
        if(!positions.some(p=>Math.hypot(p.x-x,p.z-z)<.26)) leak++;
      }
      if(darker<10 || leak) throw Error('paving shadow '+[darker,leak,...positions.map(p=>p.y-focus.y)]);
      return {darker,leak,calls};
    } finally {
      links.set(copy);
      mesh.layers.mask=mask;
      lights.forEach((n,i)=>n.layers.mask=lightMasks[i]);
      renderer.setRenderTarget(saved);
    }
  }
  function compare() {
    const saved=renderer.getRenderTarget(),masks=new Map();
    function include(n) {
      masks.set(n,n.layers.mask);
      n.layers.enable(30);
    }
    const render=value=>{
      skin.value=value;
      renderer.render(scene,eye);
      const data=new Uint8Array(target.width*target.height*4);
      renderer.readRenderTargetPixels(target,0,0,target.width,target.height,data);
      return data;
    };
    try {
      root.traverse(include);
      lights.forEach(include);
      root.getWorldPosition(focus);
      focus.y+=.9;
      eye.position.copy(focus).add(new T.Vector3(2,0,2));
      eye.lookAt(focus);
      renderer.setRenderTarget(target);
      const shaded=render(1),draws=renderer.info.render.calls;
      if(yard) yard.value=0;
      const on=yard?render(1):shaded;
      if(renderer.info.render.calls!==draws) throw Error('court actor draw count');
      const off=render(0);
      if(!draws || renderer.info.render.calls!==draws) throw Error('invalid actor draw count');
      let changed=0,delta=0,loss=0,courtChanged=0,courtLoss=0;
      for(let i=0;i<on.length;i+=4) {
        const d=Math.abs(on[i]-off[i])+Math.abs(on[i+1]-off[i+1])+Math.abs(on[i+2]-off[i+2]);
        if(d) changed++;
        if(on[i]!==shaded[i] || on[i+1]!==shaded[i+1] || on[i+2]!==shaded[i+2]) courtChanged++;
        courtLoss+=on[i]+on[i+1]+on[i+2]-shaded[i]-shaded[i+1]-shaded[i+2];
        delta+=d;
        loss+=off[i]+off[i+1]+off[i+2]-on[i]-on[i+1]-on[i+2];
      }
      return {changed,delta,loss,draws,courtChanged,courtLoss};
    } finally {
      skin.value=1;
      if(yard) yard.value=1;
      for(const [node,mask] of masks) node.layers.mask=mask;
      renderer.setRenderTarget(saved);
    }
  }
  try {
    for(let i=0;i<25;i++) {
      const first=current().applied+1n,forward=i<4?-1:1;
      const steps=Array.from({length:24},()=>({heading,forward,right:0,run:false}));
      if(peer.sendWalk(actor,first,steps)===false) throw Error('transition input refused');
      await wait(()=>current().applied>=first+23n,'transition batch');
      const {x,z}=current();
      const error=()=>Math.hypot(root.position.x-x,root.position.z-z);
      await wait(()=>error()<.01,'remote pose '+[i,root.position.x,root.position.z]);
      const d=depth(root.position.x,root.position.z);
      if(last) maxAngle=Math.max(maxAngle,last.angleTo(calf.quaternion));
      last=calf.quaternion.clone();
      rows.push({depth:d,error:error(),...compare(),contact:[3,14,24].includes(i)?contact():undefined});
    }
    const street=recipe.rooms[0].bounds_m[0][2],court=recipe.rooms[1].bounds_m[1][2];
    const path=rows.slice(3);
    const inside=path.filter(r=>r.depth>street+.5 && r.depth<court-.5);
    const mouths=[street,court].map(end=>path.find(r=>Math.abs(r.depth-end)<.16));
    const centre=path.find(r=>Math.abs(r.depth-(street+court)/2)<.3);
    if(!(centre?.loss>0 && mouths.every(r=>r?.delta>0 && r.delta<centre.delta) &&
         path[0].depth<street-.8 && path.at(-1).depth>court+.8 &&
         path[0].changed===0 && path.at(-1).changed===0 && maxAngle>.01 &&
         path.every((r,i)=>r.loss>=0 && (!i || Math.abs(r.depth-path[i-1].depth-.56)<.025)) &&
         inside.length>=14 && inside.every(r=>r.changed>500)))
      throw Error('transition mismatch '+JSON.stringify({maxAngle,rows}));
    if(yard && !(path.filter(r=>r.depth<court-2).every(r=>!r.courtChanged) &&
       mouths[1].courtChanged>0 && path.at(-1).courtChanged>500 &&
       path.every(r=>r.courtLoss>=0) && path.at(-1).courtLoss>0))
      throw Error('court visitor mismatch '+JSON.stringify(path.map(r=>[r.depth,r.courtChanged,r.courtLoss])));
    return {maxAngle,rows};
  } finally {target.dispose();}
}

// Compare the shader's first boundary hit to independently triangulated walls.
export async function checkCourtHits() {
  const T=await import('three');
  const {courtIntersection}=await import('/route/city-passage-light.mjs');
  const {scene,renderer}=window.liveEye;
  let uniforms;
  scene.traverseVisible(node=>{uniforms??=node.userData.courtMirror;});
  if(!uniforms) return;
  const height=uniforms.courtTop.value;
  const triangles=[];
  for(const {x,y,z,w} of uniforms.courtEdges.value) {
    const a=new T.Vector3(x,0,y),b=new T.Vector3(x+z,0,y+w);
    const c=b.clone().setY(height),d=a.clone().setY(height);
    triangles.push([a,b,c],[a,c,d]);
  }
  const positions=[],rays=[],expected=[];
  let hidden=0;
  for(const [x,z] of [[4.5,4.5],[6,3],[2.5,6]]) for(let i=0;i<64;i++) {
    const a=(i+.37)*Math.PI/32;
    const point=new T.Vector3(x,1.5,z);
    const dir=new T.Vector3(Math.cos(a),i%4===0?-1:.12,Math.sin(a)).normalize();
    const ray=new T.Ray(point,dir),hits=[];
    for(const tri of triangles) {
      const p=ray.intersectTriangle(...tri,false,new T.Vector3());
      if(p) hits.push(p.distanceTo(point));
    }
    if(hits.length>1) hidden++;
    expected.push(hits.length?Math.min(...hits):0);
    positions.push(...point.toArray());
    rays.push(...dir.toArray());
  }
  const count=expected.length;
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geometry.setAttribute('normal',new T.Float32BufferAttribute(rays,3));
  const material=new T.ShaderMaterial({uniforms,
    vertexShader:courtIntersection+`
      varying float result;
      void main(){
        gl_Position=vec4((float(gl_VertexID)+.5)*2./${count}.-1.,0.,0.,1.);
        gl_PointSize=1.;
        result=courtHit(position,normal).x;
      }`,
    fragmentShader:`varying float result;void main(){
      float code=floor(result*4096.+.5);
      gl_FragColor=vec4(floor(code/256.),mod(code,256.),255.,255.)/255.;
    }`});
  const points=new T.Points(geometry,material);
  points.frustumCulled=false;
  const target=new T.WebGLRenderTarget(count,1),before=renderer.getRenderTarget();
  const data=new Uint8Array(count*4);
  try {
    renderer.setRenderTarget(target);
    renderer.render(points,new T.Camera());
    renderer.readRenderTargetPixels(target,0,0,count,1,data);
  } finally {
    renderer.setRenderTarget(before);
    target.dispose();geometry.dispose();material.dispose();
  }
  const error=Math.max(...expected.map((v,i)=>Math.abs(v-(256*data[i*4]+data[i*4+1])/4096)));
  if(error>=.002 || !hidden || !expected.includes(0)) throw Error('court reflection error '+[error,hidden]);
  return {count,error,hidden};
}
