// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as T from 'three';
import {foliageViews} from './foliage-views.mjs';
import {checkFoliageHeadings} from './check-foliage-headings.mjs';

// Two alternating premultiplied layers, each with shifted stripes.
// Four texels per output pixel. The reference averages a whole period.
const paint=[
  [[240,12,0,240],[24,32,0,112]],
  [[8,56,0,64],[0,0,0,0]],
];
function stripes(){
  const size=64,layers=12,rgba=new Uint8Array(4*size*size*layers);
  for(let i=0;i<rgba.length/4;i++)rgba.set(paint[(i>>12)&1][((i+1)>>1)&1],4*i);
  return {size,layers,rgba,half:1,centre:[0,0,0],axis:[0,2,0]};
}

function reference(angle,nearest){
  const f=angle%1, weight=nearest?Math.round(f):f;
  const mean=k=>paint[k&1][0].map((c,i)=>(c+paint[k&1][1][i])/2);
  const a=mean(Math.floor(angle)),b=mean(Math.floor(angle)+1);
  const [red,green,,alpha]=a.map((v,i)=>v+(b[i]-v)*weight);
  return [red/alpha,green/alpha,alpha/255];
}

// Preserve Three's alpha and output chunks. Blue measures coverage.
function showCoverage(material){
  const compile=material.onBeforeCompile;
  material.customProgramCacheKey=()=>'osage-coverage-test';
  material.onBeforeCompile=shader=>{
    compile(shader);
    const output='#include <opaque_fragment>';
    if(!shader.fragmentShader.includes(output))throw Error('No foliage output');
    shader.fragmentShader=shader.fragmentShader.replace(output,
      'outgoingLight=vec3(diffuseColor.rg,1.);\n'+output);
  };
}

function inspect(data,angle,nearest,samples,kind){
  const [red,green,alpha]=reference(angle,nearest);
  let total=0,error=0;
  for(let i=0;i<32*32;i++){
    const r=data[4*i],g=data[4*i+1],b=data[4*i+2],x=i%32,y=i>>5;
    if(data[4*i+3]!==255)throw Error('Foliage changed background alpha '+kind);
    if(x<8 || x>=24 || y<8 || y>=24){
      if(r || g || b)throw Error('Foliage outside quad');
    }else{
      total+=b;
      error=Math.max(error,Math.abs(r-red*b),Math.abs(g-green*b));
    }
  }
  const coverage=total/(256*255);
  const difference=Math.abs(coverage-(samples?alpha:Number(alpha>=.5)));
  if(error>3 || difference>(samples?1/samples+2/255:1/255))
    throw Error('Partial foliage '+JSON.stringify({kind,angle,nearest,samples,alpha,coverage,error}));
  return {coverage,error};
}

// Isolate the cutoff from filtering using constant premultiplied layers.
// One alpha code either side of 3/8, 7/16 and 1/2 distinguishes the
// two clamps and the intermediate octave at both atlas resolutions.
function checkCutoffs(r,targets){
  const scene=new T.Scene(),eye=new T.OrthographicCamera(-16,16,16,-16,.1,20);
  scene.background=new T.Color(0);
  eye.position.z=10;
  const pixels=new Uint8Array(4*32*32);
  for(const size of [64,128]){
    const rgba=new Uint8Array(4*size*size*12);
    const atlas={rgba,size,layers:12,half:1,centre:[0,0,0],axis:[0,2,0]};
    for(const alpha of [95,96,111,112,127,128]){
      rgba.fill(alpha);
      const make=footprintTarget=>foliageViews([new T.Matrix4()],atlas,{footprintTarget});
      const fixed=make(),adjusted=make(target=>target===targets[0]);
      try{
        for(const [side,min] of [[2,96],[4,96],[8,112],[16,128],[20,128]]){
          for(const target of targets){
            let baseline;
            for(const batch of [fixed,adjusted]){
              const {mesh}=batch;
              mesh.scale.setScalar(side/2);
              mesh.material.emissive.setHex(0xffffff);
              scene.add(mesh);
              r.setRenderTarget(target);
              r.render(scene,eye);
              scene.remove(mesh);
              r.setRenderTarget(null);
              r.readRenderTargetPixels(target,0,0,32,32,pixels);
              if(target.samples){
                if(baseline && pixels.some((v,i)=>v!==baseline[i]))throw Error('Changed multisample foliage');
                baseline=pixels.slice();
              }else{
                const visible=alpha>=(batch===fixed || target!==targets[0]?128:min);
                for(let i=0;i<32*32;i++){
                  const x=i%32-15.5,y=Math.floor(i/32)-15.5;
                  const expected=visible && Math.max(Math.abs(x),Math.abs(y))<side/2?255:0;
                  if(pixels[4*i]!==expected || pixels[4*i+3]!==255)
                    throw Error('Wrong cutoff '+JSON.stringify({size,side,alpha,expected,i}));
                }
              }
            }
          }
        }
      }finally{fixed.dispose();adjusted.dispose();}
    }
  }
}

// Compare the coverage increase with a constant on the same driver.
// The filter check uses opaque stripes so the mask cannot sharpen them.
function checkDetail(r){
  const scene=new T.Scene(),eye=new T.OrthographicCamera(-24,24,24,-24,.1,20);
  scene.background=new T.Color(0);
  eye.position.z=10;
  const gl=r.getContext();
  const targets=[4,4,0].map(samples=>new T.WebGLRenderTarget(48,48,{samples}));
  const [selected,other,single]=targets;
  let frames=0,worst=0;
  const gains=[];
  function draw(batch,target,side,offset=0){
    const {mesh}=batch,data=new Uint8Array(4*48*48);
    mesh.scale.setScalar(side/2);
    mesh.position.x=offset;
    scene.add(mesh);
    r.setRenderTarget(target);
    if(gl.getParameter(gl.SAMPLES)!==target.samples)throw Error('Wrong detail sample count');
    r.render(scene,eye);
    if(r.info.render.calls!==1 || r.info.render.triangles!==2)throw Error('Missing detail card');
    scene.remove(mesh);
    r.setRenderTarget(null);
    r.readRenderTargetPixels(target,0,0,48,48,data);
    for(let i=3;i<data.length;i+=4)if(data[i]!==255)throw Error('Detail changed background alpha');
    frames++;
    return data;
  }
  try{
    for(const size of [64,128]){
      const make=(alpha,detail=false,coverage=true)=>{
        const rgba=new Uint8Array(4*size*size*12);
        for(let i=0;i<rgba.length;i+=4){
          if(alpha!==null){
            rgba[i]=rgba[i+3]=alpha;
            rgba[i+1]=Math.floor(alpha/2);
          }else{
            // Alternating headings contribute one channel each. At
            // the finer mip each period has four texels: 0 1 1 0.
            const stripe=Math.floor(i/4*32/size)%4;
            rgba[i+(Math.floor(i/(4*size*size))&1)]=stripe===1 || stripe===2?255:0;
            rgba[i+3]=255;
          }
        }
        const atlas={rgba,size,layers:12,half:1,centre:[0,0,0],axis:[0,2,0]};
        const batch=foliageViews([new T.Matrix4().makeRotationY(-Math.PI/12)],atlas,
          {coverage,detailTarget:detail?t=>t===selected:undefined});
        showCoverage(batch.mesh.material);
        return batch;
      };
      // The two constant inputs give exact byte controls. At eight
      // pixels use 140 × 1.15, at sixteen use 192 × (1 + 3/64).
      for(const [side,alpha,expectedAlpha] of [[8,140,161],[16,192,201],[16,null,null]]){
        const fixed=make(alpha),detail=make(alpha,true);
        try{
          const offset=alpha===null ? .5 : 0;
          const original=draw(fixed,selected,side,offset),actual=draw(detail,selected,side,offset);
          for(const [target,width] of [[other,side],[single,side],[selected,32],[selected,40]]){
            const a=draw(fixed,target,width,offset),b=draw(detail,target,width,offset);
            if(a.some((v,i)=>v!==b[i]))throw Error('Detail changed an excluded card');
          }
          if(alpha!==null){
            // A driver can map both codes to the same sample mask.
            const control=make(expectedAlpha);
            try{
              const reference=draw(control,selected,side);
              let gain=0,error=0;
              for(let i=0;i<actual.length;i+=4){
                const blue=actual[i+2];
                if(blue!==reference[i+2])throw Error('Incorrect detail coverage');
                error=Math.max(error,Math.abs(actual[i]-blue),Math.abs(actual[i+1]-.5*blue));
                gain+=blue-original[i+2];
              }
              if(error>2 || gain<0)throw Error('Incorrect detail albedo or mask');
              worst=Math.max(worst,error);
              gains.push({size,side,gain:gain/(255*side*side)});
            }finally{control.dispose();}
          }else{
            // Shift the 16-pixel card half a pixel. At a coarse
            // boundary the two fine taps are equal. The ordinary
            // level is 1/2, a half-level bias gives 1/4 or 3/4.
            for(let x=17;x<32;x++){
              const p=4*(24*48+x),expected=x%2?96:32;
              for(const i of [p,p+1])worst=Math.max(worst,
                Math.abs(original[i]-64),Math.abs(actual[i]-expected));
              if(worst>3 || actual[p+2]!==255)throw Error('Incorrect fine foliage filter');
            }
            const hard=make(null,false,false),disabled=make(null,true,false);
            try{
              const a=draw(hard,selected,side,offset),b=draw(disabled,selected,side,offset);
              if(a.some((v,i)=>v!==b[i]))throw Error('Detail changed the hard cutoff');
            }finally{hard.dispose();disabled.dispose();}
          }
        }finally{fixed.dispose();detail.dispose();}
      }
    }
    return {frames,gains,worst};
  }finally{for(const t of targets)t.dispose();}
}

// Two half-covered cards. Reversing the camera exchanges the layers of
// the atlas and the order in depth. Red should still cover blue. The
// green opaque strip lies between them and must hide just the far card.
function checkLayers(r,target){
  const scene=new T.Scene(),eye=new T.OrthographicCamera(-2,2,2,-2,.1,20);
  const plane=new T.PlaneGeometry(1,2);
  plane.setIndex([...plane.index.array,0,1,2]);
  plane.setAttribute('color',new T.BufferAttribute(new Uint8Array([
    0,255,0,255, 0,255,0,255, 0,255,0,255, 0,255,0,255,
  ]),4,true));
  const base=new T.Mesh(plane,new T.MeshStandardMaterial({side:T.DoubleSide,vertexColors:true}));
  const red=new T.Matrix4().makeTranslation(0,0,1);
  const blue=new T.Matrix4().makeRotationY(Math.PI).setPosition(0,0,-1);
  const clear=r.getClearColor(new T.Color()),alpha=r.getClearAlpha(),pixels=new Uint8Array(32*32*4);
  let frames=0,worst=0;
  try{
    r.setClearColor(0,.25);
    for(const size of [64,128]){
      const rgba=new Uint8Array(4*size*size*12);
      for(let i=0;i<size*size*12;i++){
        rgba[i*4+3]=128;
        rgba[i*4+((Math.floor(i/(size*size))+3)%12<6?0:2)]=128;
      }
      const atlas={rgba,size,layers:12,half:1,centre:[0,0,0],axis:[0,2,0]};
      const baseline=[];
      for(const placements of [[red,blue],[blue,red]])for(const detail of [false,true]){
        const batch=foliageViews(placements,atlas,{base,keep:6,sortedReflection:true,
          detailTarget:detail?()=>true:undefined});
        try{
          // Remove the standard material's light response. Keep the
          // actual colour lookup, alpha output, depth and blend state.
          const seen=new Set();
          batch.mesh.onBeforeRender=(_r,_s,_c,_g,m)=>{
            if(seen.has(m))return;
            seen.add(m);
            const compile=m.onBeforeCompile;
            m.customProgramCacheKey=()=>'osage-layer-chart';
            m.onBeforeCompile=shader=>{
              compile(shader);
              const output='#include <opaque_fragment>';
              shader.fragmentShader=shader.fragmentShader.replace(output,'outgoingLight=diffuseColor.rgb;\n'+output);
            };
          };
          scene.add(batch.mesh);
          for(const z of [10,-10,10]){
            eye.position.z=z;
            eye.lookAt(0,0,0);
            r.setRenderTarget(target);
            batch.drawReflection(scene,target,()=>r.render(scene,eye));
            if(r.info.render.calls!==2 || r.info.render.triangles!==6)throw Error('Incorrect layer draws');
            r.setRenderTarget(null);
            r.readRenderTargetPixels(target,0,0,32,32,pixels);
            if(!detail)baseline.push(pixels.slice());
            else{
              const reference=baseline.shift();
              if(pixels.some((v,i)=>v!==reference[i]))throw Error('Detail changed a sorted layer');
            }
            for(let i=0;i<32*32;i++){
              const x=Math.abs(i%32-15.5),y=Math.abs((i>>5)-15.5);
              const cards=x<8 && y<8,strip=cards && x<4;
              const expected=[cards?128:0,strip?127:0,cards && !strip?64:0,64];
              for(let c=0;c<4;c++){
                const error=Math.abs(pixels[i*4+c]-expected[c]);
                worst=Math.max(worst,error);
                if(error>2)throw Error('Reflection order '+JSON.stringify(
                  {size,z,i,expected,actual:[...pixels.slice(i*4,i*4+4)]}));
              }
            }
            frames++;
          }
        }finally{batch.dispose();}
      }
    }
    return {frames,worst};
  }finally{
    r.setClearColor(clear,alpha);
    base.material.dispose();
    plane.dispose();
  }
}

export async function check(r){
  const headings=await checkFoliageHeadings(r);
  if(headings.frames!==400 || headings.checks!==7200 || headings.worst>3)
    throw Error('Foliage heading error '+JSON.stringify(headings));
  const gl=r.getContext(),yaw=1.13,atlas=stripes();
  const eye=new T.PerspectiveCamera(2*Math.atan(.2)*T.MathUtils.RAD2DEG,1,.1,30);
  const scene=new T.Scene(),pixels=new Uint8Array(4*32*32);
  scene.background=new T.Color(0);
  // Keep the prefix outside the chart so any difference is in the cards.
  const geometry=new T.PlaneGeometry().translate(0,8,0);
  geometry.setAttribute('color',new T.BufferAttribute(new Uint8Array(16).fill(255),4,true));
  const base=new T.Mesh(geometry,new T.MeshStandardMaterial({side:T.DoubleSide,vertexColors:true}));
  const previous=r.getRenderTarget();
  const rows=[0,4].map(samples=>({samples,worst:0,frames:0,blend:[],nearest:[]}));
  const targets=rows.map(({samples})=>new T.WebGLRenderTarget(32,32,{samples}));
  try{
    // A second single-sample target can be the primary colour pass.
    const intermediate=new T.WebGLRenderTarget(32,32,{samples:0});
    try{checkCutoffs(r,[...targets,intermediate]);}
    finally{intermediate.dispose();}
    for(const kind of ['blend','nearest','premultiplied','equations']){
      const nearest=kind==='nearest';
      base.material.premultipliedAlpha=kind==='premultiplied';
      base.material.blendEquation=kind==='equations'?T.ReverseSubtractEquation:T.AddEquation;
      base.material.blendEquationAlpha=kind==='equations'?T.SubtractEquation:null;
      const batch=foliageViews([new T.Matrix4().makeRotationY(yaw)],atlas,
        kind==='blend' || nearest?{nearest}:{base,keep:3});
      try{
        showCoverage(batch.mesh.material);
        scene.add(batch.mesh);
        let index=0;
        for(const k of [0,11])for(const fraction of [.25,.375,.625,.75]){
          const angle=k+fraction,turn=yaw+angle*Math.PI/6;
          eye.position.set(10*Math.sin(turn),0,10*Math.cos(turn));
          eye.lookAt(0,0,0);
          // Switch targets on the same live material and shader uniforms.
          for(const [i,target] of targets.entries()){
            const row=rows[i],samples=row.samples;
            r.setRenderTarget(target);
            if(gl.getParameter(gl.SAMPLES)!==samples)throw Error('Wrong sample count');
            r.render(scene,eye);
            if(r.info.render.calls!==1)throw Error('Missing foliage');
            r.setRenderTarget(null);
            r.readRenderTargetPixels(target,0,0,32,32,pixels);
            const {coverage,error}=inspect(pixels,angle,nearest,samples,kind);
            if(kind==='blend' || nearest)row[kind].push(coverage);
            else if(coverage!==row.blend[index])throw Error('Inherited '+kind+' changed coverage');
            row.worst=Math.max(row.worst,error);
            row.frames++;
          }
          index++;
        }
      }finally{batch.dispose();}
    }
    for(const row of rows)
      if(!row.blend.some((v,i)=>v!==row.nearest[i]))throw Error('Indistinguishable coverage controls');
    return {headings,rows,layers:checkLayers(r,targets[0]),detail:checkDetail(r)};
  }finally{
    r.setRenderTarget(previous);
    targets.forEach(target=>target.dispose());
    geometry.dispose();
    base.material.dispose();
  }
}
