// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {checkSurfaceEntry} from './check-surface-entry.mjs';

// Exact gain of a sinusoidal slope over a unit square pixel. The
// arguments are signed cycles along its two projected edges.
export function meanSlopeGain(dx,dy) {
  const sinc=x=>x===0?1:Math.sin(Math.PI*x)/(Math.PI*x);
  return sinc(dx)*sinc(dy);
}

// Evaluated as one expression in the browser. Emit unlit camera-space
// normals for the analytic test. Restore normal lighting for the oak.
export async function checkRelief(gain=meanSlopeGain) {
  const T=await import('three');
  const {useMetricRelief}=await import('/crates/osage-procedural/web/surface-relief.mjs');
  const {r}=window.passes, gl=r.getContext();
  const old=r.getSize(new T.Vector2()), scene=new T.Scene();
  const w=320,h=180,frame=new Uint8Array(4*w*h);
  const camera=new T.OrthographicCamera(-1,1,h/w,-h/w,.1,80);
  camera.position.z=30;
  const geometry=new T.PlaneGeometry(16,16);
  const {position,uv}=geometry.attributes;
  const setUV=(u,v)=>{
    for(let i=0;i<position.count;i++)
      uv.setXY(i,.5+position.getX(i)/u,.5+position.getY(i)/v);
  };
  setUV(2,1);
  const mesh=new T.Mesh(geometry,null);
  scene.add(mesh);
  function draw(eye=camera,count=1) {
    for(let i=0;i<count;i++)r.render(scene,eye);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,frame);
    if(gl.getError()!==gl.NO_ERROR || gl.isContextLost() || r.info.render.calls!==1 ||
       r.info.render.triangles!==2 || !frame.some(x=>x))throw Error('Invalid relief draw');
  }
  const tau=Math.PI*2, size=512;
  const pixels=new Uint8Array(size*size);
  const map=new T.DataTexture(pixels,size,size,T.RedFormat);
  map.wrapS=map.wrapT=T.RepeatWrapping;
  map.generateMipmaps=true;
  map.minFilter=T.LinearMipmapLinearFilter;
  map.magFilter=T.LinearFilter;
  function reference(mode,amplitude) {
    const m=new T.MeshStandardMaterial({bumpMap:map,bumpScale:amplitude*(mode==='calibrated'?w:1)});
    m.customProgramCacheKey=()=>mode+'-normal-output';
    m.onBeforeCompile=shader=>{
      shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',
        'gl_FragColor=vec4(.5*normal+.5,1.); return;');
      if(['forward','quad','centred'].includes(mode)) {
        // Keep the real lengths of the surface differentials in metres.
        const pair=mode==='forward'?'dHdxy_fwd()':mode==='quad'?'vec2(dFdx(value), dFdy(value))':`
          bumpScale * vec2(
            textureGrad(bumpMap, st+.5*dx,dx,dy).r-textureGrad(bumpMap,st-.5*dx,dx,dy).r,
            textureGrad(bumpMap, st+.5*dy,dx,dy).r-textureGrad(bumpMap,st-.5*dy,dx,dy).r
          )`;
        shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',`
          vec3 a = dFdx(-vViewPosition), b = dFdy(-vViewPosition);
          vec3 x = cross(b,normal), y = cross(normal,a);
          vec2 st = vBumpMapUv, dx = dFdx(st), dy = dFdy(st);
          float value = bumpScale*texture2D(bumpMap,vBumpMapUv).r;
          vec2 offset = ${pair};
          normal = normalize(normal - (x*offset.x+y*offset.y)/(dot(a,x)*faceDirection));
        `);
      }
    };
    if(mode==='metric' || mode==='unbounded' || mode==='paired')
      useMetricRelief(m,amplitude,mode==='paired'?'paired':'native');
    if(mode==='unbounded') {
      // Isolate the minimum support without changing the production API.
      // Both UV gradients of the test plane have nonzero length.
      const compile=m.onBeforeCompile;
      m.onBeforeCompile=function(shader,renderer) {
        compile.call(this,shader,renderer);
        const floor='vec2(1.0/512.0)';
        if(!shader.fragmentShader.includes(floor))throw Error('Missing UV support control');
        shader.fragmentShader=shader.fragmentShader.replace(floor,'vec2(0.0)');
      };
    }
    return m;
  }
  function error(width,angle,sign,frequency,roll,integrate=false) {
    let squares=0,max=0;
    const c=Math.cos(angle),s=Math.sin(angle);
    // Undo the roll of the image for both pixel positions and normals.
    const cr=Math.cos(roll),sr=Math.sin(roll);
    // The test plane spans two metres per U repeat and one per V.
    // Project the same pixel edges as for the centre coordinates below.
    const uStep=10*frequency*width*sign/(w*2*c),vStep=7*frequency*width/w;
    const gu=integrate?gain(cr*uStep,sr*uStep):1;
    const gv=integrate?gain(-sr*vStep,cr*vStep):1;
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const px=i+.5-w/2,py=j+.5-h/2;
      const u=.5+(cr*px+sr*py)*width*sign/(w*2*c),v=.5+(cr*py-sr*px)*width/w;
      const du=sign*.024*57/255*tau*5*Math.cos(tau*10*u*frequency)*gu;
      const dv=.024*49/255*tau*7*Math.cos(tau*7*v*frequency)*gv;
      const k=4*(j*w+i),nx=frame[k]-127.5,ny=frame[k+1]-127.5,z=frame[k+2]-127.5;
      const x=cr*nx+sr*ny,y=cr*ny-sr*nx;
      const dot=(x*(s-du*c)-y*dv+z*(c+du*s))/(Math.hypot(x,y,z)*Math.hypot(du,dv,1));
      const d=Math.acos(Math.max(-1,Math.min(1,dot)))*360/tau;
      squares+=d*d;
      max=Math.max(max,d);
    }
    return {rms:Math.sqrt(squares/(w*h)),max};
  }
  function difference(a,b) {
    let sum=0,max=0,over8=0,changed=0;
    for(let i=0;i<frame.length;i+=4) {
      const d=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));
      max=Math.max(max,d);
      sum+=d;
      over8+=d>8;
      changed+=d>0;
    }
    return {mean:sum/(w*h),max,over8,changed};
  }
  const report={slopes:[],approach:[],png:{},paired:{approach:[]}};
  async function oak(result,filter) {
    const {useSurfacePlane,usePairedChannels}=await import('/crates/osage-procedural/web/surface-maps.mjs');
    const {finish}=await import('/crates/osage-procedural/web/surface-recipes.mjs');
    const {surfaceStream}=await import('/crates/osage-procedural/web/surface-stream.mjs');
    const recipe={version:1,material:'oak',room:127,surface:0};
    const {metres,reliefMetres}=finish(recipe);
    setUV(...metres);
    uv.needsUpdate=true;
    mesh.scale.x=1;
    camera.zoom=2/.68;
    camera.updateProjectionMatrix();
    const sun=new T.DirectionalLight(0xffefd7,5),sky=new T.HemisphereLight(0xf1f8ff,0xd3c5b5,.46);
    sun.position.set(.1,2,.34);
    scene.add(sun,sky);
    const m=mesh.material=new T.MeshStandardMaterial({roughness:1});
    const removeColour=useSurfacePlane(m,recipe,true);
    const removeChannels=filter==='paired'?usePairedChannels(m):null;
    const removeRelief=useMetricRelief(m,reliefMetres,filter);
    // The four programs sample the same settled texture. Rotate their
    // order and include the same readback in each timed group of draws.
    function comparePrograms() {
      function program(filter,channels=false) {
        const material=new T.MeshStandardMaterial({roughness:1});
        if(filter)useMetricRelief(material,reliefMetres,filter);
        if(channels)usePairedChannels(material);
        useSurfacePlane(material,recipe,true);
        material.map=material.roughnessMap=material.bumpMap=m.map;
        return material;
      }
      const metric=program('native'),height=program('paired'),paired=program('paired',true);
      const flat=program(null,true);
      flat.bumpMap=null;
      const programs=Object.entries({stock:m,metric,height,paired});
      const patch=new T.PlaneGeometry(...metres);
      const normalMap=new T.DataTexture(new Uint8Array([133,182,239,255]),1,1);
      normalMap.needsUpdate=true;
      const {normal,uv}=patch.attributes;
      const timings=report.timings=[];
      report.guards={};
      report.heightGuards={};
      report.paired.guards={};
      const originalUV=uv.array.slice();
      mesh.geometry=patch;
      try {
        for(const degrees of [0,55]) {
          mesh.rotation.y=degrees*tau/360;
          const row={degrees,stock:[],metric:[],height:[],paired:[]};
          timings.push(row);
          for(const [,material] of programs) {
            mesh.material=material;
            draw(camera,3);
          }
          for(let i=0;i<12;i++)for(let j=0;j<programs.length;j++) {
            const [label,material]=programs[(i+j)%programs.length];
            mesh.material=material;
            const start=performance.now();
            draw(camera,5);
            row[label].push((performance.now()-start)/5);
          }
        }
        mesh.rotation.y=0;
        // Compare to an unperturbed reference. In the last case the
        // supplied smooth normal lies in the actual tangent plane.
        for(const key of ['absent','tangentMap','objectMap','constantUV','zeroArea']) {
          m.bumpMap=null;
          height.bumpMap=paired.bumpMap=metric.bumpMap=key==='absent'?null:m.map;
          for(const material of [m,flat,metric,height,paired]) {
            material.normalMap=key==='tangentMap'||key==='objectMap'?normalMap:null;
            material.normalMapType=key==='objectMap'?T.ObjectSpaceNormalMap:T.TangentSpaceNormalMap;
            material.needsUpdate=true;
          }
          if(key==='constantUV'||key==='zeroArea') {
            if(key==='constantUV')uv.array.fill(.5);
            else {
              uv.array.set(originalUV);
              for(let i=0;i<normal.count;i++)normal.setXYZ(i,1,0,0);
              normal.needsUpdate=true;
            }
            uv.needsUpdate=true;
          }
          for(const [material,control,guards] of [[metric,m,report.guards],
            [height,m,report.heightGuards],[paired,flat,report.paired.guards]]) {
            mesh.material=control;
            draw();
            const expected=frame.slice();
            mesh.material=material;
            draw();
            guards[key]=difference(frame,expected);
          }
        }
        mesh.geometry=geometry;
        for(const material of [metric,height,paired]) {
          material.normalMap=null;
          material.bumpMap=m.map;
          material.needsUpdate=true;
        }
        const filters={metric,height,paired};
        report.turns=compareMotion(filters,.025);
        report.fineTurns=compareMotion(filters,.0005);
        report.anchors=compareAnchors(filters);
      } finally {
        mesh.geometry=geometry;
        mesh.material=m;
        m.normalMap=null;
        normalMap.dispose();
        patch.dispose();
        metric.dispose();
        height.dispose();
        flat.dispose();
        paired.dispose();
      }
    }
    // Cross ties between the two pixel edges and changes of anisotropy
    // with the same small movement for all programs.
    function compareMotion(filters,halfTurn) {
      const views=[];
      for(const [width,yaw,roll] of [
        [.68,0,45],[.68,55,45],[.68,80,45],[1,84,45],
        [.68,Math.acos(.6)*360/tau,0],[.68,Math.acos(.4)*360/tau,0],[1,Math.acos(1/7.5)*360/tau,0],
        [.68,76,23],[.68,33,23],[.18,7,23],[1.6,64,0],[1,77,0]
      ]) {
        camera.zoom=2/width;
        camera.updateProjectionMatrix();
        const last={},row={width,yaw,roll};
        for(const step of [-halfTurn,halfTurn]) {
          mesh.rotation.y=(yaw+step)*tau/360;
          camera.rotation.z=-(roll+step)*tau/360;
          for(const [key,material] of Object.entries(filters)) {
            mesh.material=material;
            draw();
            if(last[key])row[key]=difference(frame,last[key]);
            last[key]=frame.slice();
          }
          // A change of footprint can fall on either side of the turn.
          const delta=difference(last.paired,last.metric);
          if(step<0)row.before=delta;
          else row.delta=delta;
        }
        views.push(row);
      }
      camera.rotation.z=mesh.rotation.y=0;
      return views;
    }
    // Hold one point of the wood at a pixel centre during the larger
    // turn. Orthographic projection lets us undo its screen motion by a
    // translation of the plane. Include the D-1066 maximum and its mirror.
    function compareAnchors(filters) {
      const width=.68, yaw=Math.acos(.6), step=.025*tau/360;
      camera.zoom=2/width;
      camera.updateProjectionMatrix();
      const rows=[];
      for(const [i,j] of [[301,91],[18,88],[275,89],[44,90],[160,90],[32,24],[287,155]]) {
        const x=(i+.5-w/2)*width/w,y=(j+.5-h/2)*width/w;
        const k=4*(j*w+i),row={i,j},last={};
        for(const roll of [-step,step]) {
          const cr=Math.cos(roll),sr=Math.sin(roll);
          mesh.rotation.y=yaw+roll;
          camera.rotation.z=-roll;
          mesh.position.set(cr*x+sr*y-x*Math.cos(yaw+roll)/Math.cos(yaw),cr*y-sr*x-y,0);
          for(const [key,material] of Object.entries(filters)) {
            mesh.material=material;
            draw();
            const rgb=frame.slice(k,k+3);
            if(last[key])row[key]=Math.max(...Array.from(rgb,(v,c)=>Math.abs(v-last[key][c])));
            last[key]=rgb;
          }
        }
        rows.push(row);
      }
      mesh.position.set(0,0,0);
      camera.rotation.z=mesh.rotation.y=0;
      return rows;
    }
    const before=r.info.memory.textures, errors=[];
    const pool=surfaceStream(r,{packed:true,onError:e=>errors.push(e)});
    const handle=pool.acquire(recipe);
    const save=key=>{
      if(filter==='paired')key='paired-'+key;
      report.png[key]=r.domElement.toDataURL('image/png').split(',')[1];
    };
    const views=[0,55].map(degrees=>({degrees,rows:[]}));
    const eye=new T.PerspectiveCamera(42,w/h,.05,30);
    // At every new camera pose save the old LOD before advancing.
    // Compare the new LOD at that exact pose to isolate the transition.
    function previous() {
      mesh.rotation.y=0;
      // Extend the approach back seven poses for the base 64 to 128
      // transition. Keep the original fourteen close poses unchanged.
      const t=(result.approach.length-7)/13, a=(5+35*t)*tau/360;
      eye.position.set(Math.sin(a),0,Math.cos(a)).multiplyScalar(1.5-t);
      eye.lookAt(0,0,0);
      draw(eye);
      return frame.slice();
    }
    try {
      const deadline=performance.now()+30000;
      for(const size of [64,128,256,512]) {
        let prior;
        while(true) {
          if(performance.now()>deadline)throw Error('Missing oak level '+size);
          if(size>64)prior??=previous();
          handle.request(size*.8);
          const changed=pool.advance();
          if(errors.length)throw errors[0];
          const maps=handle.current;
          if(maps?.size===size && changed && (size!==64 || !maps.floor)) {
            m.map=m.roughnessMap=m.bumpMap=maps.map;
            if(prior) {
              draw(eye);
              result.approach.push({size,floor:maps.floor,delta:difference(frame,prior)});
              prior=undefined;
            }
            for(const view of views) {
              const {rows,degrees}=view;
              mesh.rotation.y=degrees*tau/360;
              draw();
              if(r.info.memory.textures!==before+1)throw Error('Unexpected relief texture');
              const row={size,floor:maps.floor};
              if(rows.length)row.delta=difference(frame,view.last);
              view.last=frame.slice();
              if(!maps.floor) {
                if(view.coarse)row.instant=difference(frame,view.coarse);
                view.coarse=frame.slice();
                if(!degrees)save('oak-'+size);
              }
              rows.push(row);
            }
            if(!maps.floor)break;
          }
          await new Promise(resolve=>setTimeout(resolve,2));
        }
      }
      mesh.rotation.y=0;
      const fine=views[0].last;
      m.bumpScale=0;
      draw();
      const flat=frame.slice();
      save('oak-flat');
      result.effect=difference(flat,fine);
      removeRelief();
      m.bumpScale=.012;
      draw();
      save('oak-stock');
      result.stock=difference(flat,frame);
      if(filter==='native')comparePrograms();
      result.oak=views.map(({degrees,rows})=>({degrees,rows}));
    } finally {
      scene.remove(sun,sky);
      m.map=m.bumpMap=m.roughnessMap=null;
      removeRelief();
      removeChannels?.();
      removeColour();
      pool.dispose();
      m.dispose();
    }
    if(r.info.memory.textures!==before)throw Error('Relief test leaked a map');
  }
  try {
    r.setSize(w,h,false);
    for(const frequency of [1,8]) {
      // Shorten the wavelength and reduce the amplitude together to
      // keep the analytic slopes equal. Avoid aliasing the reference.
      for(let j=0;j<size;j++)for(let i=0;i<size;i++)
        pixels[j*size+i]=Math.round(127+57*Math.sin(tau*10*frequency*(i+.5)/size)+
          49*Math.sin(tau*7*frequency*(j+.5)/size));
      map.needsUpdate=true;
      for(const mode of ['stock','calibrated','quad','forward','centred','unbounded','metric','paired']) {
        mesh.material=reference(mode,.024/frequency);
        const widths=frequency===1?[.25,1,2.5]:[.25,.5];
        // At 45 degrees both screen derivatives of this chart have the
        // same length even for a highly elongated texture footprint.
        for(const roll of [0,23,45]) {
          const radians=roll*tau/360;
          camera.rotation.z=-radians;
          for(const width of widths)for(const [degrees,sign] of [[0,1],[55,1],[-45,-1]]) {
            const angle=degrees*tau/360;
            camera.zoom=2/width;
            camera.updateProjectionMatrix();
            mesh.rotation.y=angle;
            mesh.scale.x=sign;
            draw();
            report.slopes.push({frequency,mode,width,degrees,sign,roll,
              ...error(width,angle,sign,frequency,radians),
              meanSlope:error(width,angle,sign,frequency,radians,true)});
          }
        }
        mesh.material.dispose();
      }
    }
    camera.rotation.z=0;
    await oak(report,'native');
    await oak(report.paired,'paired');
    return report;
  } finally {
    map.dispose();
    geometry.dispose();
    r.setSize(old.x,old.y,false);
  }
}

export async function measureRelief(tab,out,run) {
  const {png,...data}=await tab.evaluate('('+checkRelief+')('+meanSlopeGain+')');
  data.entry=await tab.evaluate('('+checkSurfaceEntry+')()');
  assert.equal(data.entry.length,24);
  for(const row of data.entry) {
    assert(row.steps.length===7 && row.peak<row.cut.mean);
    if(row.material==='limestone')assert(row.slopePeak<.5*row.slopeCut.mean);
  }
  // Keep the original end-of-turn acceptance test. Report the stricter
  // two-sided comparison separately, including failures of the old filter.
  const outside=x=>!(x.mean<1 && x.max<=16);
  data.turnAgreement={};
  for(const key of ['before','delta']){
    const failed=data.turns.filter(row=>outside(row[key]));
    data.turnAgreement[key]=failed.map(({yaw,roll,width,[key]:error})=>({yaw,roll,width,error}));
  }
  console.log('oak endpoint violations',JSON.stringify(data.turnAgreement));
  run.relief=data;
  for(const [name,image] of Object.entries(png)) {
    assert(/^(paired-)?oak-(flat|stock|64|128|256|512)$/.test(name));
    await writeFile(join(out,name+'.png'),Buffer.from(image,'base64'));
  }
  await writeFile(join(out,'relief.json'),JSON.stringify(data));
  for(const roll of [0,23,45])for(const frequency of [1,8]) {
    const modes=['stock','calibrated','quad','forward','centred','unbounded','metric','paired'];
    const integrated={};
    const scores=modes.map(mode=>{
      const rows=data.slopes.filter(row=>row.mode===mode && row.frequency===frequency && row.roll===roll);
      assert.equal(rows.length,frequency===1?9:6);
      assert(rows.every(row=>row.meanSlope.rms>=0 && row.meanSlope.rms<=row.meanSlope.max &&
        row.meanSlope.max<=180));
      integrated[mode]=Math.hypot(...rows.map(row=>row.meanSlope.rms))/Math.sqrt(rows.length);
      return Math.hypot(...rows.map(row=>row.rms))/Math.sqrt(rows.length);
    });
    console.log('relief degrees',roll,frequency,Object.fromEntries(modes.map((k,i)=>[k,scores[i]])));
    console.log('mean slope degrees',roll,frequency,integrated);
    assert(scores.at(-2)<Math.min(...scores.slice(0,-2)));
    assert(scores.at(-1)<=scores.at(-2)+.05);
  }
  const native=data.slopes.filter(row=>row.mode==='metric');
  const excess=data.slopes.filter(row=>row.mode==='paired').map(row=>{
    const ref=native.find(n=>n.frequency===row.frequency && n.roll===row.roll &&
      n.width===row.width && n.degrees===row.degrees && n.sign===row.sign);
    return row.rms-ref.rms;
  });
  console.log('largest individual RMS increase',Math.max(...excess));
  assert(Math.max(...excess)<.1);
  for(const name of ['turns','fineTurns']) {
    const rows=data[name];
    assert.equal(rows.length,12);
    const mean=key=>rows.reduce((n,r)=>n+r[key].mean,0)/rows.length;
    const peak=key=>Math.max(...rows.map(r=>r[key].max));
    for(const key of ['metric','height','paired','delta'])
      console.log('oak',name,key,mean(key),peak(key),rows.reduce((s,r)=>s+r[key].over8,0));
    assert(mean('delta')<1 && mean('paired')<=mean('metric'));
    if(name==='fineTurns') {
      assert(mean('paired')<=mean('height'));
      assert(peak('paired')<=4 && peak('paired')<peak('height'));
    }
  }
  assert.equal(data.turnAgreement.delta.length,0);
  assert.equal(data.anchors.length,7);
  const maximum=key=>Math.max(...data.anchors.map(row=>row[key]));
  console.log('oak fixed points',maximum('metric'),maximum('height'),maximum('paired'));
  assert(maximum('paired')<=8 && maximum('paired')<maximum('height'));
  assert.equal(Object.keys(data.heightGuards).length,5);
  for(const sample of Object.values(data.heightGuards))assert.equal(sample.changed,0);
  for(const {degrees,stock,metric,height,paired} of data.timings) {
    const median=values=>{
      assert.equal(values.length,12);
      const sorted=values.toSorted((a,b)=>a-b);
      return (sorted[5]+sorted[6])/2;
    };
    console.log('oak median ms',degrees,median(stock),median(metric),median(height),median(paired));
  }
  checkOak(data,'native');
  checkOak(data.paired,'paired');
}

function checkOak(data,filter) {
  assert(data.effect.mean>data.stock.mean && data.effect.over8>0);
  assert.equal(Object.keys(data.guards).length,5);
  for(const sample of Object.values(data.guards))assert.equal(sample.changed,0);
  assert.equal(data.approach.length,21);
  for(const sample of data.approach)if(sample.floor===1)assert.equal(sample.delta.changed,0);
  for(const {degrees,rows} of data.oak) {
    assert.equal(rows.length,22);
    for(const size of [128,256,512]) {
      const levels=rows.filter(row=>row.size===size);
      assert.deepEqual(levels.map(row=>row.floor),[1,5/6,4/6,3/6,2/6,1/6,0]);
      assert.deepEqual(data.approach.filter(row=>row.size===size).map(row=>row.floor),levels.map(row=>row.floor));
      assert.equal(levels[0].delta.changed,0);
      const {instant}=levels.at(-1);
      const worst=k=>Math.max(...levels.map(row=>row.delta[k]));
      console.log('oak',filter,degrees,size,instant.mean,worst('mean'),instant.max,worst('max'));
      for(const field of ['mean','max','over8'])assert(worst(field)<instant[field]);
    }
  }
}
