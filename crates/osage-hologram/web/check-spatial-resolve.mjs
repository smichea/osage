// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Runs inside the browser with a Three r187 renderer. Compare the GPU
// against scalar cubic coefficients or explicit area integrals at the
// actual pixel bounds, including edge clamping.
export async function checkSpatialResolve(modes,renderer) {
  const T=await import('three');
  const {spatialResolve}=await import('/crates/osage-hologram/web/spatial-resolve.mjs');
  const r=renderer??window.passes.r,gl=r.getContext();
  const original=r.getSize(new T.Vector2()),ratio=r.getPixelRatio();
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,0,1);
  const quad=new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({
    depthTest:false,depthWrite:false,
    vertexShader:'void main(){gl_Position=vec4(position,1.);}',
    fragmentShader:`
      void main(){
        vec2 p=floor(gl_FragCoord.xy);
        float line=abs(p.x-p.y)<.5 ? 1. : 0.;
        float dotValue=p.x==7. && p.y==10. ? 1. : 0.;
        gl_FragColor=vec4(line+dotValue,p.y/32.,.375,1.);
      }`,
  }));
  quad.frustumCulled=false;
  scene.add(quad);
  const nested=new T.WebGLRenderTarget(5,3);
  const result={};
  try{
    r.setPixelRatio(1.25);
    r.setSize(53,37,false);
    const W=gl.drawingBufferWidth,H=gl.drawingBufferHeight;
    const w=Math.floor(W*.65),h=Math.floor(H*.65);
    const data=new Uint8Array(4*W*H);
    quad.onBeforeRender=()=>{
      r.setRenderTarget(nested);
      r.setRenderTarget(null);
      const v=r.getCurrentViewport(new T.Vector4());
      if(v.z!==w || v.w!==h)throw Error('Viewport drifted after a nested pass');
    };
    function weights(t,a) {
      function basis(d) {
        if(d<=1)return 1+d*d*((a+2)*d-(a+3));
        return a*(d*d*(d-5)+8*d-4);
      }
      return [basis(1+t),basis(t),basis(1-t),basis(2-t)];
    }
    function texel(x,y,c) {
      x=Math.max(0,Math.min(w-1,x));
      y=Math.max(0,Math.min(h-1,y));
      return c===0 ? (x===y || x===7 && y===10 ? 255 : 0) : c===1 ? Math.round(y*255/32) : 96;
    }
    // Integrate the two shifted intervals in edge coordinates.
    // Keep an empty neighbour for the transverse contrast bound.
    function pieces(n,src,dst) {
      const start=n*src/dst,end=(n+1)*src/dst,parts=[];
      const first=Math.floor((start+end-1)/2);
      const shift=3*Math.min(src,dst-src)/(8*dst);
      for(const j of [first,first+1]){
        let mass=0,moment=0;
        for(const offset of [-shift,shift]){
          const l=Math.max(start+offset,j)-j-.5,r=Math.max(l,Math.min(end+offset,j+1)-j-.5);
          mass+=(r-l)/(2*(end-start));
          moment+=(r*r-l*l)/(4*(end-start));
        }
        parts.push({j,mass,moment});
      }
      return parts;
    }
    function integral(axis,strip,read) {
      const average=i=>strip.reduce((s,p)=>s+p.mass*read(i,p.j),0);
      const reach=2*Math.max(...strip.map(p=>Math.abs(p.moment)));
      let sum=0;
      for(const {j,moment} of axis){
        const a=average(j)-average(j-1),b=average(j+1)-average(j);
        if(a*b<=0)continue;
        const k=Math.min(Math.abs(a),Math.abs(b));
        const g=reach*Math.abs(read(j,strip[0].j)-read(j,strip.at(-1).j));
        sum+=moment*Math.sign(a)*Math.min(Math.abs(a+b)/2,Math.max(k,2*k-g));
      }
      return sum;
    }
    function area(x,y,c) {
      const horizontal=pieces(x,w,W),vertical=pieces(y,h,H);
      let total=0;
      for(const a of horizontal)for(const b of vertical)
        total+=a.mass*b.mass*texel(a.j,b.j,c);
      return total+integral(horizontal,vertical,(i,j)=>texel(i,j,c))
                  +integral(vertical,horizontal,(j,i)=>texel(i,j,c));
    }
    function hermite(at,t,limited=true) {
      function slope(i){
        const left=at(i)-at(i-1),right=at(i+1)-at(i);
        if(!limited)return (left+right)/2;
        if(left*right<=0)return 0;
        return Math.sign(left)*Math.min(Math.abs(left+right)/2,3*Math.abs(left),3*Math.abs(right));
      }
      const m=slope(0),n=slope(1),d=at(1)-at(0);
      return at(0)+t*(m+t*((3*d-2*m-n)+t*(m+n-2*d)));
    }
    for(const mode of modes){
      const coefficient=mode==='bounded25'?-.25:mode==='bounded75'?-.75:-.5;
      const pass=spatialResolve(r,mode);
      try{
        if(!pass.draw(scene,camera,.65))throw Error('Unsupported test viewport');
        gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,data);
        if(gl.getError()!==gl.NO_ERROR)throw Error('Resolve readback failed');
      }finally{pass.dispose();}
      let max=0;
      for(let y=0;y<H;++y)for(let x=0;x<W;++x){
        const u=(x+.5)*w/W-.5,v=(y+.5)*h/H-.5;
        const i=Math.floor(u),j=Math.floor(v),fx=u-i,fy=v-j;
        const a=weights(fx,coefficient),b=weights(fy,coefficient);
        for(let c=0;c<3;++c){
          let sum=0,mass=0,box=0,horizontal=0,vertical=0,linear=0;
          let lo=255,hi=0;
          for(let l=0;l<4;++l)for(let k=0;k<4;++k){
            const value=texel(i+k-1,j+l-1,c),weight=a[k]*b[l];
            const nearX=k===1||k===2,nearY=l===1||l===2;
            if(nearX || nearY || mode==='cubic'){
              sum+=weight*value;
              mass+=weight;
            }
            if(nearX)vertical+=weight*value;
            if(nearY)horizontal+=weight*value;
            if(nearX && nearY){
              box+=weight*value;
              lo=Math.min(lo,value);
              hi=Math.max(hi,value);
              linear+=value*(k===1?1-fx:fx)*(l===1?1-fy:fy);
            }
          }
          const ax=a[1]+a[2],ay=b[1]+b[2],centre=box/(ax*ay);
          let cross=horizontal/ay+vertical/ax-centre;
          const simple=mode==='hermite'||mode==='hermiteFlat';
          if(simple||mode==='adaptive'||mode==='saddle'){
            const row=x=>(1-fy)*texel(i+x,j,c)+fy*texel(i+x,j+1,c);
            const col=y=>(1-fx)*texel(i,j+y,c)+fx*texel(i+1,j+y,c);
            cross=hermite(row,fx)+hermite(col,fy)-linear;
            if(!simple && hi>lo){
              const a=texel(i,j,c),b=texel(i+1,j,c),d=texel(i,j+1,c),e=texel(i+1,j+1,c);
              let dx=0,dy=0;
              for(let k=0;k<3;k++){
                const p=texel(i,j,k),q=texel(i+1,j,k),u=texel(i,j+1,k),v=texel(i+1,j+1,k);
                dx+=Math.abs(p-q)+Math.abs(u-v);
                dy+=Math.abs(p-u)+Math.abs(q-v);
              }
              const ratio=mode==='adaptive'?1-Math.abs(dx-dy)/(dx+dy):
                Math.max(0,Math.min(a,e)-Math.max(b,d),Math.min(b,d)-Math.max(a,e))/(hi-lo);
              const alt=1.5*(hermite(row,fx,false)+hermite(col,fy,false))-2*linear;
              const extra=mode==='adaptive'?Math.max(lo-hi,Math.min(hi-lo,alt-cross)):alt-cross;
              cross+=extra*ratio*(4*fx*(1-fx))*(4*fy*(1-fy));
            }
          }
          const limited=Math.max(lo,Math.min(hi,mode==='detail'?1.5*cross-.5*linear:cross));
          const value=mode==='area'?area(x,y,c):mode==='linear'?linear:mode==='centre'?centre:
            mode==='cross'||mode==='cubic'?sum/mass:limited;
          const expected=Math.round(Math.max(0,Math.min(255,value)));
          max=Math.max(max,Math.abs(expected-data[4*(y*W+x)+c]));
        }
      }
      result[mode]=max;
    }
  }finally{
    quad.geometry.dispose();
    quad.material.dispose();
    nested.dispose();
    r.setPixelRatio(ratio);
    r.setSize(original.x,original.y,false);
  }
  return result;
}

// Each row is a different phase of the same thin rail and step.
// The default height aligns the row centres. A second height exercises
// the blend between phases. The horizontal ratio has a long period.
export async function checkMovingLines(modes,H=256) {
  const T=await import('three');
  const {spatialFilter}=await import('/crates/osage-hologram/web/spatial-resolve.mjs');
  const r=window.passes.r,gl=r.getContext();
  const original=r.getSize(new T.Vector2()),ratio=r.getPixelRatio();
  const w=657,W=1011,h=256,pitch=w/W;
  const input=new Uint8Array(4*w*h),output=new Uint8Array(4*W*H);
  const texture=new T.DataTexture(input,w,h);
  texture.minFilter=texture.magFilter=T.LinearFilter;
  const channels=[[61,194],[0,255],[194,61]];
  const span=a=>Math.max(...a)-Math.min(...a);
  function coverage(x,y,p){
    const left=300+y/64;
    // The step is 64 source pixels beyond the start of the rail.
    if(x>345)return Math.min(1,Math.max(0,(x+p-left-64)/p));
    return Math.max(0,Math.min(x+p,left+1)-Math.max(x,left))/p;
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=4*(y*w+x),fraction=coverage(x,y,1);
    for(const [c,[lo,hi]] of channels.entries())input[i+c]=Math.round(lo+(hi-lo)*fraction);
    input[i+3]=255;
  }
  texture.needsUpdate=true;
  function metrics(channel){
    const [lo,hi]=channels[channel],contrast=hi-lo;
    const source=[],outputArea=[],residual=[],peak=[];
    let error=0,count=0,overshoot=0;
    for(let y=0;y<H;y++){
      let total=0,area=0,max=0;
      const v=Math.max(0,Math.min(h-1,(y+.5)*h/H-.5));
      const j=Math.floor(v),k=Math.min(h-1,j+1);
      for(let x=290;x<320;x++){
        const a=input[4*(j*w+x)+channel],b=input[4*(k*w+x)+channel];
        total+=(a+(b-a)*(v-j)-lo)/contrast;
      }
      for(let x=0;x<W;x++){
        const a=output[4*(y*W+x)+channel],u=x*pitch;
        if(u>=290 && u<320){
          const value=(a-lo)/contrast;
          max=Math.max(max,value);
          area+=pitch*value;
          if(u>=296 && u<309){
            const reference=lo+contrast*coverage(u,v,pitch);
            error+=(a-reference)**2;
            count++;
          }
        }
        if(u>=350 && u<380)overshoot=Math.max(overshoot,a-Math.max(lo,hi),Math.min(lo,hi)-a);
      }
      source.push(total);
      outputArea.push(area);
      residual.push(area-total);
      peak.push(max);
    }
    return {source:span(source),area:span(outputArea),ripple:span(residual),
      minPeak:Math.min(...peak),rms:Math.sqrt(error/count),overshoot};
  }
  const result={};
  try{
    r.setPixelRatio(1);
    r.setSize(W,H,false);
    for(const mode of modes){
      const pass=spatialFilter(mode);
      try{
        pass.draw(r,texture);
        gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,output);
        if(gl.getError()!==gl.NO_ERROR || output.some((v,i)=>i%4===3 && v!==255))
          throw Error('Invalid rail readback');
        result[mode]={grey:metrics(0),saturated:metrics(1),dark:metrics(2)};
      }finally{pass.dispose();}
    }
  }finally{
    texture.dispose();
    r.setPixelRatio(ratio);
    r.setSize(original.x,original.y,false);
  }
  return result;
}

// Independent off-axis control. Average the same continuous strip over
// every source and destination pixel, with no interpolation in the reference.
export async function checkObliqueLines(modes) {
  const T=await import('three');
  const {spatialFilter}=await import('/crates/osage-hologram/web/spatial-resolve.mjs');
  const r=window.passes.r,gl=r.getContext();
  const original=r.getSize(new T.Vector2()),ratio=r.getPixelRatio();
  const w=96,h=64,W=149,H=99,N=33;
  const input=new Uint8Array(4*w*h),output=new Uint8Array(4*W*H);
  const texture=new T.DataTexture(input,w,h);
  texture.minFilter=texture.magFilter=T.LinearFilter;
  const slopes=[.375,.875],filters=modes.map(mode=>spatialFilter(mode));
  const result={},previous=modes.map(()=>new Float64Array(output.length));
  const square=t=>t>0?t*t:0;
  function channel(x,y,dx,dy,c,phase){
    if(c===2)return Math.max(0,Math.min(255,128+20*(x+.5*dx+.5*(y+.5*dy))));
    const s=slopes[c],b=dy*s,half=.5*Math.hypot(1,s),centre=phase-x-s*y;
    function area(t){
      if(t<=0)return 0;
      if(t>=dx+b)return 1;
      return (square(t)-square(t-dx)-square(t-b))/(2*dx*b);
    }
    return 61+133*(area(centre+half)-area(centre-half));
  }
  for(const name of modes)result[name]=[0,1,2].map(()=>({sum:0,delta:0,count:0,max:0}));
  try{
    r.setPixelRatio(1);
    r.setSize(W,H,false);
    // Each signal has its own RGB guidance.
    for(let c=0;c<3;c++)for(let n=0;n<N;n++){
      const phase=n/(N-1)-.5;
      for(let j=0;j<h;j++)for(let i=0;i<w;i++){
        const k=4*(j*w+i);
        input.fill(Math.round(channel(i-w/2,j-h/2,1,1,c,phase)),k,k+3);
        input[k+3]=255;
      }
      texture.needsUpdate=true;
      for(const [index,name] of modes.entries()){
        filters[index].draw(r,texture);
        gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,output);
        if(gl.getError()!==gl.NO_ERROR)throw Error('Invalid diagonal readback');
        const dx=w/W,dy=h/H;
        for(let j=5;j<H-5;j++)for(let i=5;i<W-5;i++){
          const x=i*dx-w/2,y=j*dy-h/2;
          // Keep the band fixed in time and the ramp clear of its ends.
          if(Math.abs(x+(c===2 ? .5 : slopes[c])*y)>(c===2?2:5))continue;
          const k=4*(j*W+i)+c,row=result[name][c],e=output[k]-channel(x,y,dx,dy,c,phase);
          row.sum+=e*e;
          if(n)row.delta+=(e-previous[index][k])**2;
          previous[index][k]=e;
          row.max=Math.max(row.max,Math.abs(e));
          row.count++;
        }
      }
    }
    for(const rows of Object.values(result))for(const row of rows){
      row.rms=Math.sqrt(row.sum/row.count);
      row.motion=Math.sqrt(row.delta*N/(row.count*(N-1)));
    }
    return result;
  }finally{
    for(const filter of filters)filter.dispose();
    texture.dispose();
    r.setPixelRatio(ratio);
    r.setSize(original.x,original.y,false);
  }
}

// A 4x4 input and an odd output place the centre at half phase on both
// axes. The two hues lie on R + G = 2B even after the column shading.
export async function checkSmallChanges(modes,renderer) {
  const T=await import('three');
  const {spatialFilter}=await import('/crates/osage-hologram/web/spatial-resolve.mjs');
  const r=renderer??window.passes.r,gl=r.getContext();
  const original=r.getSize(new T.Vector2()),ratio=r.getPixelRatio(),result={};
  const input=new Uint8Array(64),pixel=new Uint8Array(4);
  const texture=new T.DataTexture(input,4,4);
  texture.minFilter=texture.magFilter=T.LinearFilter;
  function centre(filter,signal){
    for(let y=0;y<4;y++)for(let x=0;x<4;x++)input.set([...signal(x,y),255],4*(4*y+x));
    texture.needsUpdate=true;
    filter.draw(r,texture);
    gl.readPixels(3,3,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    if(gl.getError()!==gl.NO_ERROR || pixel[3]!==255)throw Error('Invalid centre sample');
    return Array.from(pixel.subarray(0,3));
  }
  try{
    r.setPixelRatio(1);
    r.setSize(7,7,false);
    for(const mode of modes){
      const filter=spatialFilter(mode);
      try{
        const rail=[0,1].map(bump=>centre(filter,(x,y)=>{
          const level=y===0||y===3?0:x<2?240:250;
          const v=level+(x===1 && y===2?bump:0);
          return [v,v,v];
        })[0]);
        const shade=[[.5,1,.75,.25],[.5,1,1,.5]].map(light=>{
          const rgb=centre(filter,(x,y)=>(x===y?[40,200,120]:[200,40,120]).map(v=>light[x]*v));
          return {rgb,distance:Math.abs(rgb[0]+rgb[1]-2*rgb[2])/Math.sqrt(6)};
        });
        // Only red carries a gradient. All channels affect the weight.
        const tint=[0,1].map(bump=>centre(filter,(x,y)=>{
          if(y===0||y===3)return [0,0,0];
          const d=x===1 && y===2?bump:0;
          return [(x<2?240:250)+d,240+d,240+d];
        })[0]);
        result[mode]={rail,change:Math.abs(rail[1]-rail[0]),shade,tint};
      }finally{filter.dispose();}
    }
    return result;
  }finally{
    texture.dispose();
    r.setPixelRatio(ratio);
    r.setSize(original.x,original.y,false);
  }
}
