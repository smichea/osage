// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0


// Offline comparison only. Match the fraction passing a half threshold
// at level zero. Count four bilinear samples per texel over all layers,
// with the array's clamp addressing and no blend between directions.
export function foliageAreaThresholds({rgba,size,layers}){
  const bins=new Uint32Array(16*255+1),half=8*255,levels=[];
  let alpha=new Uint8Array(layers*size*size),fraction;
  for(let i=0;i<alpha.length;i++)alpha[i]=rgba[4*i+3];
  for(let n=size;n>=1;n/=2){
    bins.fill(0);
    for(let i=0;i<alpha.length;i++){
      const x=i%n,y=Math.floor(i/n)%n;
      for(let j=-1;j<=1;j+=2)for(let k=-1;k<=1;k+=2){
        const u=x+j<0 || x+j>=n?0:j,v=y+k<0 || y+k>=n?0:k*n;
        // Quarter-texel offsets give exact integer weights over 16.
        bins[9*alpha[i]+3*(alpha[i+u]+alpha[i+v])+alpha[i+u+v]]++;
      }
    }
    const samples=4*alpha.length;
    if(n===size){
      fraction=bins.subarray(half).reduce((a,b)=>a+b,0)/samples;
      levels.push(.5);
    }else{
      // Among equally close areas keep the threshold closest to half.
      // Never promote transparent black, even on the last level.
      let pass=0,best=half,error=Infinity;
      for(let t=bins.length-1;t>0;t--){
        pass+=bins[t];
        const delta=Math.abs(pass-samples*fraction);
        if(delta<error || (delta===error && Math.abs(t-half)<Math.abs(best-half))){
          best=t;
          error=delta;
        }
      }
      // Avoid float comparisons exactly on the lowest included value.
      levels.push(best===half ? .5 : (best-.5)/(16*255));
    }
    if(n===1)break;
    // Reduce in place. The read cursor stays ahead of the write cursor.
    let dest=0;
    for(let y=0;y<layers*n;y+=2)for(let x=0;x<n;x+=2){
      const i=y*n+x;
      alpha[dest++]=(alpha[i]+alpha[i+1]+alpha[i+n]+alpha[i+n+1]+2)>>2;
    }
    alpha=alpha.subarray(0,dest);
  }
  return levels;
}

// Serialised into the browser by the foliage oracle. The crop has the
// projection of a 640 x 360 mirror. Only the reference uses a finer grid.
export function checkFoliageReflection(T,r,scene,view,full,create,pivot,yaw,score,alternatives,levels,pair) {
  const size=80,scale=4,gl=r.getContext(),eye=view.clone();
  const saved=r.getRenderTarget(),colour=scene.background.clone();
  const target=n=>new T.WebGLRenderTarget(n,n,{samples:0,type:T.HalfFloatType});
  const low=target(size),high=target(size*scale),fine=target(size*7);
  const multi=target(size);
  multi.samples=4;
  const bits=new Uint16Array(4*size*size);
  const buffer=new Float32Array(4*fine.width*fine.height);
  const backdrop=new Float32Array(buffer.length);
  const cutoffs=['0.375','0.4375','0.5','0.5625'];
  const batches={native:create()},totals=new Map(cutoffs.map(name=>[name,0]));
  // Restrict alternative thresholds to this test. Compare an explicit
  // half against the untouched material to catch a stale shader variant.
  for(const cutoff of [...cutoffs,'mipArea']){
    const batch=batches[cutoff]=create(),m=batch.mesh.material;
    const compile=m.onBeforeCompile;
    m.customProgramCacheKey=()=>'foliage-cutoff-'+cutoff;
    m.onBeforeCompile=shader=>{
      compile(shader);
      const old=shader.fragmentShader;
      if(!old.includes('float cutoff=.5;'))throw Error('Missing foliage cutoff');
      if(cutoff==='mipArea'){
        shader.uniforms.areaLevels={value:new Float32Array(levels)};
        shader.fragmentShader='uniform float areaLevels['+levels.length+'];\n'+old.replace('float cutoff=.5;',`
          vec2 n=vec2(textureSize(foliageImages,0).xy);
          vec2 dx=n*dFdx(vUv),dy=n*dFdy(vUv);
          float lod=min(.5*log2(max(1.,max(dot(dx,dx),dot(dy,dy)))),${levels.length-1}.);
          float cutoff=mix(areaLevels[int(lod)],areaLevels[int(ceil(lod))],fract(lod));
        `);
      }else shader.fragmentShader=old.replace('float cutoff=.5;', 'float cutoff='+cutoff+';');
    };
  }

  // Integrate radiance and coverage separately. Alpha is retained from
  // the background, so measure transmission with black and white.
  function read(mesh,target,draw){
    const n=target.width,step=n/size,weight=1/(step*step);
    const alpha=new Float32Array(size*size),rgb=new Float32Array(4*size*size);
    const black=buffer.subarray(0,4*n*n);
    const white=backdrop.subarray(0,black.length);
    scene.add(mesh);
    try{
      for(const data of [black,white]){
        scene.background.setHex(data===black?0:0xffffff);
        r.setRenderTarget(target);
        if(draw)draw(scene,target,()=>r.render(scene,eye));
        else r.render(scene,eye);
        if(target===multi){
          if(gl.getParameter(gl.SAMPLES)!==4)throw Error('Missing four-sample control');
          // Read the resolved half-float texture, not the active MSAA
          // framebuffer. Poison the output in case a driver skips a read.
          r.setRenderTarget(null);
          bits.fill(0x7e00);
          r.readRenderTargetPixels(target,0,0,n,n,bits);
          for(let k=0;k<bits.length;k++)data[k]=T.DataUtils.fromHalfFloat(bits[k]);
        }else gl.readPixels(0,0,n,n,gl.RGBA,gl.FLOAT,data);
        if(gl.getError()!==gl.NO_ERROR || !r.info.render.calls)throw Error('Invalid mirror sample');
      }
    }finally{scene.remove(mesh);}
    let area=0;
    for(let i=0;i<n*n;i++){
      const k=i*4;
      const red=white[k]-black[k],green=white[k+1]-black[k+1],blue=white[k+2]-black[k+2];
      let a=1-red;
      if(draw || target===multi){
        // Allow two binary16 rounding units near one, only for the
        // partial controls. Each resolved sample has weight one quarter.
        a=1-(red+green+blue)/3;
        a=target===multi?Math.round(a*4)/4:Math.max(0,Math.min(1,a));
        const error=Math.max(Math.abs(red+a-1),Math.abs(green+a-1),Math.abs(blue+a-1));
        if(!(error<=2/1024 && a>=0 && a<=1) || black[k+3]!==1 || white[k+3]!==1)
          throw Error('Invalid fractional transmission');
      }else if((a!==0 && a!==1) || green!==1-a || blue!==1-a)
        throw Error('Expected binary coverage');
      if(!a)continue;
      const x=Math.floor(i%n/step),y=Math.floor(i/n/step),j=y*size+x;
      if(!x || !y || x===size-1 || y===size-1)throw Error('Clipped mirror sample');
      area+=weight*a;
      alpha[j]+=weight*a;
      for(let ch=0;ch<3;ch++)rgb[j*4+ch]+=black[k+ch]*weight;
    }
    return {area,alpha,rgb};
  }

  for(const [name,make] of Object.entries(alternatives))batches[name]=make(low);
  function record(frame,ref,name,proxy,prev){
    if(Object.hasOwn(frame,name))throw Error('Duplicate mirror metric '+name);
    const result=score(ref,proxy,prev[name]);
    prev[name]=result;
    frame[name]={...result.metrics,bias:proxy.area/ref.area-1};
  }
  const detail={};
  function measure(holdout,paired=false){
    if(holdout){
      const count=paired?2:1,selected=target=>target===multi;
      detail.native=create(count,selected);
      for(const name of ['box','direct'])detail[name]=alternatives[name](low,count,selected);
    }
    const rows=[];
    const centre=paired?pair.pivot:pivot,heading=paired?pair.yaw:yaw;
    const distances=holdout?[212,424,600]:[150,300,600];
    const headings=paired?[0,10,170,180]:holdout?[52.5,118,195,359.75]:[0,7.5,15,67.5];
    for(const distance of distances)for(const degrees of headings){
      const prev={},other={},frames=[],finer=[];
      let shared;
      for(let k=-2;k<=2;k++){
        // The extra poses move across directions, range and both screen
        // axes. The last heading crosses the atlas seam.
        const angle=heading+(degrees+(holdout?k*.25:0))*Math.PI/180;
        const range=holdout?distance*(1+k*.01):distance;
        eye.position.set(Math.sin(angle),holdout?-.08:-.04,Math.cos(angle)).normalize().multiplyScalar(range).add(centre);
        eye.lookAt(centre);
        eye.setViewOffset(640,360,(640-size)/2+(holdout?k*.2:k*.25),
          (360-size)/2+(holdout?k*.125:0),size,size);
        const ref=read(full,high),frame={area:ref.area};
        const ref7=holdout && read(full,fine),frame7=holdout && {area:ref7.area};
        if(!ref.area || (holdout && !ref7.area))throw Error('Empty mirror reference');
        function compare(name,proxy){
          record(frame,ref,name,proxy,prev);
          if(holdout)record(frame7,ref7,name,proxy,other);
        }
        compare('mesh',read(full,low));
        compare('meshMS',read(full,multi));
        if(paired && !k){
          // Establish that these are actually overlapping masks at
          // this resolution, independently of sorting and blending.
          const {mesh}=batches.native;
          mesh.geometry.setDrawRange(0,6);
          const first=read(mesh,low);
          mesh.geometry.setDrawRange(6,6);
          const second=read(mesh,low);
          mesh.geometry.setDrawRange(0,Infinity);
          shared=first.alpha.reduce((s,a,i)=>s+a*second.alpha[i],0);
        }
        let control,wider,widest;
        for(const [name,batch] of Object.entries(batches)){
          if(holdout && name.startsWith('eight'))continue;
          const proxy=read(batch.mesh,low);
          if(name==='native')control=proxy;
          else if(totals.has(name)){
            if(wider && proxy.alpha.some((a,i)=>a>wider[i]))throw Error('Non-nested cutoff masks');
            wider=proxy.alpha;
            widest??=wider;
            if(!holdout)totals.set(name,totals.get(name)+proxy.area);
          }
          if(name==='0.5' && (proxy.alpha.some((a,i)=>a!==control.alpha[i]) ||
              proxy.rgb.some((v,i)=>v!==control.rgb[i])))throw Error('Wrong cutoff control');
          if(name==='footprint' && proxy.alpha.some((a,i)=>a<control.alpha[i] || (widest && a>widest[i])))
            throw Error('Footprint outside cutoff bounds');
          compare(name,proxy);
          if(name==='native' || name==='box' || name==='direct'){
            compare(name+'MS',read(batch.mesh,multi));
            if(holdout)compare(name+'DetailMS',read(detail[name].mesh,multi));
            const sorted=read(batch.mesh,low,batch.drawReflection);
            if(!sorted.alpha.some(a=>a>0 && a<1))throw Error('Missing partial coverage');
            compare(name+'Over',sorted);
          }
        }
        frames.push(frame);
        if(holdout)finer.push(frame7);
      }
      rows.push(holdout?{distance,degrees,frames,finer,shared}:{distance,degrees,frames});
    }
    for(const [name,batch] of Object.entries(detail)){
      delete detail[name];
      batch.dispose();
    }
    return rows;
  }
  try{
    full.count=1;
    const rows=measure(false);
    for(let i=1;i<cutoffs.length;i++)
      if(totals.get(cutoffs[i-1])<=totals.get(cutoffs[i]))throw Error('Indistinguishable cutoff programs');
    const holdout=measure(true);
    for(const [name,batch] of Object.entries(batches)){
      batch.dispose();
      delete batches[name];
    }
    full.count=2;
    batches.native=create(2);
    for(const [name,make] of Object.entries(alternatives))
      if(!name.startsWith('eight'))batches[name]=make(low,2);
    return {rows,holdout,levels,paired:measure(true,true)};
  }finally{
    r.setRenderTarget(saved);
    scene.background.copy(colour);
    low.dispose();
    multi.dispose();
    high.dispose();
    fine.dispose();
    for(const batch of Object.values(detail))batch.dispose();
    for(const batch of Object.values(batches))batch.dispose();
  }
}
