// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';

// Run as one expression in the browser. Sample linear colour on a
// wall crossing both zero coordinates. Align pixel centres to joints.
export async function checkMasonry(size) {
  const T=await import('three');
  const {surfaceMaps,usePairedChannels,useSurfacePlane}=await import('/crates/osage-procedural/web/surface-maps.mjs');
  const {surfacePlane,surfaceTile}=await import('/crates/osage-procedural/web/surface.mjs');
  const {finish,limestoneJoints}=await import('/crates/osage-procedural/web/surface-recipes.mjs');
  const {useMasonryColour}=await import('/crates/osage-procedural/web/surface-masonry.mjs');
  const {useMetricRelief}=await import('/crates/osage-procedural/web/surface-relief.mjs');
  const {r}=window.passes,gl=r.getContext(),full=size===512;
  const before=r.info.memory.textures,old=r.getSize(new T.Vector2());
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=2;
  const plane=new T.PlaneGeometry(2,2);
  const mesh=new T.Mesh(plane,null);
  const halves=[-.5,.5].map(x=>{
    const piece=new T.Mesh(new T.PlaneGeometry(1,2),null);
    piece.position.x=x;
    piece.visible=false;
    return piece;
  });
  const sun=new T.DirectionalLight(0xffefd7,4);
  sun.position.set(.9,1,.6);
  scene.add(mesh,...halves,sun,new T.HemisphereLight(0xf1f8ff,0xd3c5b5,.46));
  const w=1056,h=512,report={tiles:[],timings:[],transitions:[]};

  function view(width,height,sx,sy=sx,origin=0) {
    r.setSize(width,height,false);
    for(const piece of [mesh,...halves]) {
      const {uv,position:p}=piece.geometry.attributes;
      for(let i=0;i<uv.count;i++)uv.setXY(i,
        origin+((p.getX(i)+piece.position.x)*width-1)*sx/256,origin+(p.getY(i)*height-1)*sy/256);
      uv.needsUpdate=true;
    }
  }
  function draw(material,out,repeat=1,split=false,eye=camera) {
    mesh.visible=!split;
    mesh.material=material;
    for(const piece of halves) {
      piece.visible=split;
      piece.material=material;
    }
    for(let i=0;i<repeat;i++)r.render(scene,eye);
    const target=r.getRenderTarget();
    if(target)r.readRenderTargetPixels(target,0,0,target.width,target.height,out);
    else gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,out);
    if(gl.getError()!==gl.NO_ERROR || gl.isContextLost() || r.info.render.calls!==(split?2:1) ||
       out[3]!==255)throw Error('Invalid masonry draw');
    return out;
  }
  function program(recipe,maps,packed,mode,lit=false) {
    const m=new T.MeshStandardMaterial({roughness:full?1:.8});
    if(mode!=='repeat')useMasonryColour(m,recipe,mode==='adaptive'?{geometry:plane}:
      mode==='immediate'?{geometry:plane,switchPixels:0}:mode.startsWith('cross')?{palette:'cross'}:undefined);
    if(packed)useSurfacePlane(m,recipe,full);
    if(full) {
      usePairedChannels(m);
      useMetricRelief(m,finish(recipe).reliefMetres,'paired');
    }
    m.map=maps.map;
    m.bumpMap=m.roughnessMap=maps.relief;
    if(lit)return m;
    const compile=m.onBeforeCompile,key=m.customProgramCacheKey();
    m.customProgramCacheKey=()=>key+'-linear-'+mode;
    m.onBeforeCompile=function(shader,renderer) {
      compile.call(this,shader,renderer);
      let src=shader.fragmentShader;
      // D-1084 controls. Keep every other operation, including the
      // staggered stone address, from the material under test.
      const choice=mode.split('-')[0];
      if(choice==='fold') {
        const formula='uint j = (((i ^ (k >> 12u)) * (k | 1u)) + (k >> 6u)) & 63u;';
        if(!src.includes(formula))throw Error('Missing palette permutation');
        src=src.replace(formula,`
          uint j = ((i ^ (k >> 12u)) * (k | 1u)) & 63u;
          j ^= j >> 3u;
          j = (j * ((k >> 17u) | 1u) + (k >> 6u)) & 63u;
        `);
      }
      if(mode.endsWith('-indices')) {
        // Read actual palette addresses separately from baked grain.
        src=src.replace('uint replacement =','return vec3(float(j)/255.); uint replacement =');
        shader.fragmentShader=src.replace('#include <opaque_fragment>',
          'gl_FragColor=vec4(osageStoneDelta(vMapUv),1.); return;');
        return;
      }
      if(mode==='independent') {
        // Keep the same mask and grain. Give each block a fresh tint
        // without constraining the palette within each group of 64.
        const selection='osageStone(ivec2(j & 7u,j >> 3u))';
        if(!src.includes(selection))throw Error('Missing palette control');
        src=src.replace(selection,'osageStone(block ^ ivec2(71,113))');
      }
      shader.fragmentShader=src.replace('#include <opaque_fragment>',
        'gl_FragColor=vec4(diffuseColor.rgb,1.); return;');
    };
    return m;
  }
  const mean=v=>v.reduce((n,x)=>n+x,0)/v.length;
  const deviation=v=>{
    const avg=mean(v);
    return Math.sqrt(mean(v.map(x=>(x-avg)**2)));
  };
  function blocks(bytes,base,words) {
    // Average red over the central 5 by 5 pixels. A centre stays
    // inside its stone for all three allowed joint displacements.
    const values=[],groups=Array(32).fill(0);
    let mortar=0,spread=0;
    function joint(x,y) {
      const k=4*(w*y+x);
      for(let c=k;c<k+3;c++)mortar=Math.max(mortar,Math.abs(bytes[c]-base[c]));
    }
    for(let row=0;row<32;row++) {
      const shifts=words[(row&7)>>1]>>>((row&1)*16);
      for(let x=0;x<w;x++)joint(x,16*row);
      for(let col=0;col<64;col++) {
        const cx=24+16*col-8*(row&1),cy=16*row+8;
        const offset=((shifts>>>((col&7)*2))&3)-1;
        for(let y=-7;y<=7;y++)joint(cx-8+2*offset,cy+y);
        let sum=0,lo=255,hi=-255;
        for(let y=-2;y<=2;y++)for(let x=-2;x<=2;x++) {
          const i=4*((cy+y)*w+cx+x),delta=bytes[i]-base[i];
          sum+=bytes[i];
          lo=Math.min(lo,delta);
          hi=Math.max(hi,delta);
        }
        spread=Math.max(spread,hi-lo);
        values.push(sum/25);
        groups[(row>>3)*8+(col>>3)]+=sum/(25*64);
      }
    }
    function correlation(dx,dy,x0=0,y0=0,x1=64-dx,y1=32-dy) {
      const a=[],b=[];
      for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++) {
        a.push(values[y*64+x]);
        b.push(values[(y+dy)*64+x+dx]);
      }
      const ma=mean(a),mb=mean(b);
      return mean(a.map((p,i)=>(p-ma)*(b[i]-mb)))/(deviation(a)*deviation(b));
    }
    let peak=-1;
    for(const [dx,dy] of [[8,0],[0,8],[8,8],[8,-8],[16,0],[0,16]])
      for(let y=0;y<32;y+=8)for(let x=0;x<64;x+=8)
        if(x+dx<64 && y+dy>=0 && y+dy<32)
          peak=Math.max(peak,correlation(dx,dy,x,y,x+8,y+8));
    return {peak,x:correlation(8,0),y:correlation(0,8),contrast:deviation(values),
      average:mean(values),drift:deviation(groups),mortar,spread};
  }
  function lines(bytes) {
    const report={};
    for(let y=0;y<32;y+=8)for(let x=0;x<64;x+=8) {
      const at=(u,v)=>bytes[4*((16*(y+(v&7))+8)*w+24+16*(x+(u&7))-8*(v&1))];
      const group=Array.from({length:64},(_,i)=>at(i&7,i>>3));
      if(new Set(group).size!==64 || Math.max(...group)!==63)throw Error('Changed palette');
      for(const kind of ['row','column','rising','falling','halfRight','halfLeft']) {
        const stats=report[kind]??={minimum:8,intact:0};
        for(let l=0;l<8;l++) {
          // Odd rows start half a stone to the left. A straight line
          // through their centres advances one column every two rows.
          const ids=Array.from({length:8},(_,i)=>kind==='row'?at(i,l):kind==='column'?at(l,i):
            kind==='halfRight'?at(l+Math.ceil(i/2),i):kind==='halfLeft'?at(l-Math.floor(i/2),i):
            at(i,l+(kind==='rising'?i:-i)));
          const n=Math.min(new Set(ids.map(id=>id&7)).size,new Set(ids.map(id=>id>>3)).size);
          stats.minimum=Math.min(stats.minimum,n);
          if(n===1)stats.intact++;
        }
      }
    }
    return report;
  }
  // Sample both sides of each visible joint at 128 pixels per block
  // across the gap. A correction applied too late can leave a pale
  // stripe between the mortar centre and the newly darkened stone.
  function edgePeaks(repeat,varied,words,vertical) {
    const width=vertical?1024:256,height=vertical?256:1024;
    view(width,height,128/width,128/height,.5);
    const capture=m=>draw(m,new Uint8Array(width*height*4));
    const base=capture(repeat),current=capture(varied),excess=[];
    for(let row=0;row<8;row++)for(let col=0;col<8;col++) {
      const shift=((words[row>>1]>>>((row&1)*16+col*2))&3)-1;
      const centre=vertical?col*128+16*shift-(row&1)*64:row*128;
      if(centre<21 || centre+21>=1024)continue;
      const start=vertical?width*(row*32+16)+centre:width*centre+col*32+8;
      for(const sign of [-1,1]) {
        function overshoot(frame) {
          const value=t=>frame[4*(start+sign*t*(vertical?1:width))];
          const limit=Math.max(value(0),value(21));
          let peak=limit;
          for(let t=1;t<=20;t++)peak=Math.max(peak,value(t));
          return peak-limit;
        }
        excess.push(Math.max(0,overshoot(current)-overshoot(base)));
      }
    }
    excess.sort((a,b)=>a-b);
    return {count:excess.length,p95:excess[Math.floor(.95*excess.length)],max:excess.at(-1)};
  }
  // Use one unchanged wall across cameras, a smaller linear render
  // target and the display. Visit the transition band in both directions.
  function transitions(recipe,maps,packed) {
    view(320,180,4);
    const paths=['repeat','varied','immediate','adaptive'].map(mode=>program(recipe,maps,packed,mode,true));
    const [base,reference,immediate,adaptive]=paths;
    const other=camera.clone(),oblique=new T.PerspectiveCamera(60,16/9,.1,20);
    const target=new T.WebGLRenderTarget(80,45);
    const row={packed,views:[],compiled:[]};
    report.transitions.push(row);
    const compile=adaptive.onBeforeCompile;
    adaptive.onBeforeCompile=function(shader,renderer) {
      compile.call(this,shader,renderer);
      row.compiled.push(shader.fragmentShader.includes('osageStoneDelta'));
    };
    function compare(eye,small=false) {
      r.setRenderTarget(small?target:null);
      const read=m=>draw(m,new Uint8Array(4*(small?80*45:320*180)),1,false,eye);
      const prior=read(reference),current=read(adaptive),plain=read(base),instant=read(immediate);
      const changed=prior.some((v,i)=>v!==plain[i]);
      const equal=prior.every((v,i)=>v===current[i] && v===instant[i]);
      const repeat=!!adaptive.defines.OSAGE_MASONRY_REPEAT;
      row.views.push({changed,equal,repeat,immediate:!!immediate.defines.OSAGE_MASONRY_REPEAT,
        programs:r.properties.get(adaptive).programs.size});
    }
    try {
      for(let i=0;i<3;i++) {
        compare(camera);
        compare(other,true);
        compare(camera,true);
        compare(other);
      }
      for(const zoom of [.25,.4,.5,.4,.33,1]) {
        other.zoom=zoom;
        other.updateProjectionMatrix();
        compare(other);
      }
      mesh.rotation.set(.22,.83,0);
      oblique.setViewOffset(640,360,104,75,480,270);
      for(const z of [2.3,8,2.3]) {
        oblique.position.z=z;
        compare(oblique);
      }
      mesh.rotation.set(0,0,0);
      for(let i=0;i<6;i++)compare(other,true);
      compare(camera);
    } finally {
      mesh.rotation.set(0,0,0);
      r.setRenderTarget(null);
      target.dispose();
      for(const m of paths)m.dispose();
    }
  }
  function comparePalettes(recipe,maps) {
    const pixels=new Uint8Array(320*180*4);
    view(320,180,.5);
    const paths=['varied','cross'].map(mode=>program(recipe,maps,false,mode,true));
    const ms=[[],[]];
    try {
      for(const path of paths)draw(path,pixels,3);
      for(let round=0;round<12;round++)for(const first of [0,1]) {
        const index=(round+first)%2;
        const start=performance.now();
        draw(paths[index],pixels,4);
        ms[index].push((performance.now()-start)/4);
      }
      return ms;
    }finally{
      for(const m of paths)m.dispose();
    }
  }
  function timing(recipe,maps) {
    const modes=['repeat','varied','immediate','adaptive'];
    const pixels=new Uint8Array(320*180*4);
    for(const [scale,width] of [[.5,0],[16,0],[4,80],[4,160],[4,192]]) {
      // Extend the same wall beyond the display. Let the reflection
      // see more blocks at exactly one pixel per step at every size.
      view(320,180,width?16:scale);
      if(width)mesh.scale.setScalar(4);
      const paths=modes.map(mode=>program(recipe,maps,false,mode,true));
      const target=width?new T.WebGLRenderTarget(width,width*9/16):null;
      const other=camera.clone();
      if(width) {
        other.zoom=80/width;
        other.updateProjectionMatrix();
      }
      function submit(m,n) {
        if(!target)return draw(m,pixels,n);
        // An unresolved reflection and then a resolved display.
        // Include both changes of target in each path's elapsed time.
        mesh.material=m;
        for(let i=0;i<n;i++) {
          r.setRenderTarget(target);
          r.render(scene,other);
          r.setRenderTarget(null);
          if(i+1===n)draw(m,pixels);
          else r.render(scene,camera);
        }
      }
      try {
        const row={scale,width,repeat:[],varied:[],immediate:[],adaptive:[],lookups:{}};
        report.timings.push(row);
        for(const [index,m] of paths.entries()) {
          const mode=modes[index],key=m.customProgramCacheKey;
          row.lookups[mode]=0;
          m.customProgramCacheKey=function() {
            row.lookups[mode]++;
            return key.call(this);
          };
          submit(m,3);
          row.lookups[mode]=0;
        }
        row.skipped=!!paths[3].defines.OSAGE_MASONRY_REPEAT;
        const versions=paths.map(m=>m.version);
        // Each program appears in each slot three times. Balance
        // which program precedes each of the other three.
        const order=[0,1,3,2];
        for(let i=0;i<12;i++)for(const offset of order) {
          const index=(i+offset)%4;
          const start=performance.now();
          submit(paths[index],4);
          row[modes[index]].push((performance.now()-start)/4);
        }
        row.changes=paths.map((m,i)=>m.version-versions[i]);
      } finally {
        mesh.scale.setScalar(1);
        r.setRenderTarget(null);
        target?.dispose();
        for(const m of paths)m.dispose();
      }
    }
  }

  try {
    for(const [room,surface] of [[127,0],[127,1],[128,0],[0xffffffff,47]]) {
      const recipe={version:1,material:'limestone',room,surface};
      const {words}=limestoneJoints(recipe);
      for(const packed of [false,true]) {
        const tile=packed?surfacePlane(recipe,size,full):surfaceTile(recipe,size);
        const maps=surfaceMaps(tile,4,full);
        const sample=()=>new Uint8Array(w*h*4);
        const choices=['varied','fold','cross'];
        const modes=['repeat','independent',...choices,...choices.map(name=>name+'-indices')];
        const programs=modes.map(mode=>program(recipe,maps,packed,mode));
        const [repeat,independent]=programs;
        try {
          view(w,h,1);
          const base=draw(repeat,sample()),actual=sample(),control=draw(independent,sample());
          const row={room,surface,packed,repeat:blocks(base,base,words),independent:blocks(control,base,words)};
          report.tiles.push(row);
          for(const name of choices) {
            view(w,h,1);
            const material=programs[modes.indexOf(name)];
            draw(material,actual);
            const stats=row[name]=blocks(actual,base,words);
            draw(programs[modes.indexOf(name+'-indices')],control);
            stats.lines=lines(control);
            if(room!==127 || surface)continue;
            // Keep the original signed group fixtures independent of
            // the alternative permutations, on both sides of zero.
            if(name==='varied')row.anchors=[[-32,-16],[-1,-1],[0,0],[31,15],[0,-1],[-1,0]].map(([x,y])=>{
              const k=4*((h/2+16*y+8)*w+w/2+16*x+8-8*(y&1));
              return actual[k]-base[k];
            });
            draw(material,control,1,true);
            let peak=0;
            for(let i=0;i<actual.length;i++)peak=Math.max(peak,Math.abs(actual[i]-control[i]));
            draw(material,control);
            const restored=actual.every((v,i)=>v===control[i]);
            view(320,180,16);
            draw(repeat,control);
            draw(material,actual);
            const distant=actual.subarray(0,320*180*4).every((v,i)=>v===control[i]);
            const checks={cut:peak,restored,distant,vertical:edgePeaks(repeat,material,words,true),
              horizontal:edgePeaks(repeat,material,words,false)};
            Object.assign(name==='varied'?row:stats,checks);
          }
          if(room===127 && !surface) {
            transitions(recipe,maps,packed);
            if(!packed){
              report.palettes=comparePalettes(recipe,maps);
              timing(recipe,maps);
            }
          }
        } finally {
          for(const m of programs)m.dispose();
          maps.dispose();
        }
      }
    }
    if(before!==r.info.memory.textures)throw Error('Masonry test leaked a map');
    return report;
  } finally {
    plane.dispose();
    for(const piece of halves)piece.geometry.dispose();
    r.setSize(old.x,old.y,false);
  }
}

export async function measureMasonry(tab,out,run,size) {
  const data=await tab.evaluate('('+checkMasonry+')('+size+')');
  run.masonry=data;
  await writeFile(join(out,run.mode+'-masonry.json'),JSON.stringify(data));
  assert.equal(data.tiles.length,8);
  for(const row of data.tiles) {
    const {repeat,independent,varied}=row;
    assert(repeat.x>.999 && repeat.y>.999);
    assert.equal(varied.lines.column.intact,256);
    for(const kind of ['row','column','rising','falling','halfRight','halfLeft']){
      const {minimum,intact}=row.cross.lines[kind];
      assert.equal(intact,0);
      assert(minimum>=(kind==='row' || kind==='column'?8:4));
    }
    for(const name of ['varied','fold','cross']){
      const stats=row[name];
      assert(Number.isFinite(stats.peak) && stats.peak<1);
      assert(Math.max(Math.abs(stats.x),Math.abs(stats.y))<.25);
      assert(stats.contrast>.85*repeat.contrast && stats.contrast<1.15*repeat.contrast);
      assert(Math.abs(stats.average-repeat.average)<.1);
      assert(stats.drift<.1 && stats.drift<independent.drift);
      assert.equal(stats.mortar,0);
      assert(stats.spread<=1);
      if(row.room===127 && !row.surface) {
        const checks=name==='varied'?row:stats;
        assert(checks.restored && checks.distant && checks.cut<=1);
        for(const edge of [checks.vertical,checks.horizontal])
          assert(edge.count>=100 && edge.p95<=8 && edge.max<=12);
      }
    }
    if(row.room===127 && !row.surface) {
      assert.deepEqual(row.anchors,[21,44,31,10,-43,19]);
      console.log(run.mode,'peak local correlation',row.packed,varied.peak,row.fold.peak,row.cross.peak);
    }
  }
  assert(data.tiles.some(row=>row.fold.lines.row.intact>0));
  assert.equal(data.palettes.length,2);
  assert(data.palettes.every(ms=>ms.length===12 && ms.every(Number.isFinite)));
  assert.equal(data.transitions.length,2);
  for(const {views,compiled} of data.transitions) {
    assert(views.every(v=>v.equal && (!(v.repeat || v.immediate) || !v.changed)));
    assert(views[0].changed && views.at(-1).changed);
    assert.deepEqual(views.map(v=>Number(v.immediate)),[
      0,1,1,0,0,1,1,0,0,1,1,0,1,1,0,0,1,0,0,1,0,1,1,1,1,1,1,0]);
    assert.deepEqual(views.map(v=>Number(v.repeat)),[...Array(25).fill(0),1,1,0]);
    assert.deepEqual(compiled,[true,true,false]);
    assert(views.slice(1,25).every(v=>v.programs===2));
    assert(views.slice(25).every(v=>v.programs===3));
  }
  assert.equal(data.timings.length,5);
  for(const {scale,width,repeat,varied,immediate,adaptive,skipped,changes,lookups} of data.timings) {
    assert.equal(skipped,scale===16);
    const expected=[0,0,width?96:0,width===192?96:0];
    assert.deepEqual(changes,expected);
    assert.deepEqual(Object.values(lookups),expected);
    const median=v=>{
      assert.equal(v.length,12);
      const a=v.toSorted((x,y)=>x-y);
      return (a[5]+a[6])/2;
    };
    console.log(run.mode,'masonry median ms',scale,width,median(repeat),median(varied),
      median(immediate),median(adaptive));
  }
}
