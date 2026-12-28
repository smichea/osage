// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {checkSpatialResolve,checkMovingLines,checkObliqueLines,checkSmallChanges} from '../../../../crates/osage-hologram/web/check-spatial-resolve.mjs';

const methods=['linear','centre','cross','cubic','bounded','bounded25','bounded75','detail',
  'hermite','adaptive','saddle','area'];

export function measureDisplay(W,H,w,h,low,full,pixels){
  const previous=new Map();
  return function errors(mode,moving){
    let energy=0,edgeEnergy=0,edges=0,excursions=0,worst=0,delta=0;
    let last=moving && previous.get(mode);
    const paired=!!last;
    if(moving && !last)previous.set(mode,last=new Int16Array(3*W*H));
    for(let i=0,k=0,y=0;y<H;++y){
      const v=Math.floor((y+.5)*h/H-.5);
      const top=Math.max(0,v)*w,bottom=Math.min(h-1,v+1)*w;
      for(let x=0;x<W;++x,i+=4){
        const u=Math.floor((x+.5)*w/W-.5);
        const left=Math.max(0,u),right=Math.min(w-1,u+1);
        let edge=0,e=0,excess=0;
        for(let c=0;c<3;++c,++k){
          const p=pixels[i+c],ref=full[i+c],d=p-ref;
          e+=d*d;
          if(x)edge=Math.max(edge,Math.abs(ref-full[i+c-4]));
          if(y)edge=Math.max(edge,Math.abs(ref-full[i+c-4*W]));
          const a=low[4*(top+left)+c],b=low[4*(top+right)+c];
          const l=low[4*(bottom+left)+c],m=low[4*(bottom+right)+c];
          excess=Math.max(excess,p-Math.max(a,b,l,m),Math.min(a,b,l,m)-p);
          if(last){
            const change=d-last[k];
            delta+=change*change;
            last[k]=d;
          }
        }
        energy+=e;
        if(edge>=24){++edges;edgeEnergy+=e;}
        if(excess>1)++excursions;
        worst=Math.max(worst,excess);
      }
    }
    return {energy,edges,edgeEnergy,excursions,worst,delta:paired?delta:null};
  };
}

async function setupReconstruction(modes,measure){
  const {spatialFilter,spatialResolve}=await import('/crates/osage-hologram/web/spatial-resolve.mjs');
  const T=await import('three');
  const {scene,r,camera,motion}=window.passes,gl=r.getContext();
  const water=scene.getObjectsByProperty('isMesh',true).find(m=>m.material.userData.seine).material.userData.seine;
  const {width:W,height:H}=motion,w=Math.floor(W*.65),h=Math.floor(H*.65);
  const low=new Uint8Array(4*w*h),full=motion.bytes(),pixels=motion.bytes();
  const filters=modes.map(mode=>spatialFilter(mode));
  function require(ok,why){if(!ok)throw Error(why);}
  require(r.getPixelRatio()===1,'Expected the fixed output size from the route setup');
  const read=(bytes,width=W,height=H)=>{
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
    require(!gl.isContextLost() && gl.getError()===gl.NO_ERROR,'Invalid resolve readback');
  };

  const errors=measure(W,H,w,h,low,full,pixels);
  let source;
  passes.resolveView=async(label,eye,aim,preset,moving)=>{
    if(document.querySelector('#visit-condition').value!==preset)passes.bank.preset(preset);
    const reference=motion.draw('auto',eye,aim,full);
    const viewport=r.getViewport(new T.Vector4());
    const before=water.refreshes,copy=r.copyFramebufferToTexture;
    const auto=r.info.autoReset,clear=r.autoClear;
    let copies=0,calls;
    r.copyFramebufferToTexture=function(texture){
      const vp=r.getCurrentViewport(new T.Vector4());
      require(vp.x===0 && vp.y===0 && vp.z===w && vp.w===h,'Wrong small viewport');
      require(texture.image.width===w && texture.image.height===h,'Wrong copy size');
      calls=r.info.render.calls;
      ++copies;
      read(low,w,h);
      source=texture;
      return copy.apply(this,arguments);
    };
    water.dirty=true;
    try{routeAudit.renderView(true);}finally{r.copyFramebufferToTexture=copy;}
    require(copies===1 && calls+1===r.info.render.calls,'Expected one copy and one extra draw');
    require(r.info.autoReset===auto && r.autoClear===clear && !r.getRenderTarget() &&
      r.getViewport(new T.Vector4()).equals(viewport) && gl.drawingBufferWidth===W &&
      gl.drawingBufferHeight===H,'Changed presentation state');
    require(water.refreshes-before===Number(!!reference.mirror),'Unexpected mirror refresh');
    read(pixels);
    const hash=await motion.hash(pixels);
    const results={};
    let boundedHash,hermiteHash;
    for(const [i,mode] of modes.entries()){
      filters[i].draw(r,source);
      read(pixels);
      if(mode==='bounded')boundedHash=await motion.hash(pixels);
      if(mode==='hermite')hermiteHash=await motion.hash(pixels);
      if(mode==='adaptive')require(hash===await motion.hash(pixels),'Wrong production filter');
      results[mode]=errors(mode,moving);
    }
    let resized;
    if(label==='return' || label==='outward'){
      try{
        r.setPixelRatio(.65);
        water.dirty=true;
        routeAudit.renderView(false);
        read(pixels,w,h);
        resized=low.reduce((n,value,i)=>n+(value!==pixels[i]),0);
      }finally{r.setPixelRatio(1);}
    }
    return {label,hash,boundedHash,hermiteHash,reference:await motion.hash(full),results,calls,resized};
  };

  // Timings include a blocking pixel read. Keep canvas resizing outside
  // steady intervals and report the transition separately.
  passes.resolveTimes=(eye,aim)=>{
    passes.bank.preset('sun');
    motion.draw('auto',eye,aim,full);
    water.dirty=true;
    routeAudit.renderView(true);
    const pixel=new Uint8Array(4),x=camera.position.x;
    const frame={full:[],bounded:[],hermite:[],adaptive:[],area:[],resized:[]},transition=[],kernel={};
    const controls={bounded:spatialResolve(r,'bounded'),hermite:spatialResolve(r,'hermite'),area:spatialResolve(r,'area')};
    for(const mode of modes)kernel[mode]=[];
    function finish(){
      gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
      require(gl.getError()===gl.NO_ERROR && !gl.isContextLost(),'Timing readback failed');
    }
    finish();
    for(let i=0;i<2*modes.length;++i)for(let j=0;j<modes.length;++j){
      const k=(i+(i<modes.length?j:modes.length-j))%modes.length;
      const start=performance.now();
      filters[k].draw(r,source);
      finish();
      kernel[modes[k]].push(performance.now()-start);
    }
    try{
      const order=Object.keys(frame);
      for(const mode of [...order,...order.reverse()]){
        const resizing=mode==='resized';
        for(let i=0;i<=4;++i){
          const start=performance.now();
          if(!i && resizing)r.setPixelRatio(.65);
          camera.position.x=x+.01*i;
          camera.updateMatrixWorld();
          water.dirty=true;
          const before=water.refreshes;
          if(controls[mode])require(controls[mode].draw(scene,camera,.65),'Missing control '+mode);
          else routeAudit.renderView(mode==='adaptive');
          finish();
          const ms=performance.now()-start;
          require(water.refreshes===before+1,'Missing mirror in timing');
          if(i)frame[mode].push(ms);
          else transition.push({mode,ms});
        }
        if(resizing)r.setPixelRatio(1);
      }
    }finally{
      camera.position.x=x;
      camera.updateMatrixWorld();
      water.dirty=true;
      if(r.getPixelRatio()!==1)r.setPixelRatio(1);
      for(const control of Object.values(controls))control.dispose();
      for(const f of filters)f.dispose();
    }
    return {frame,transition,kernel};
  };
  return {width:W,height:H,w,h,samples:gl.getParameter(gl.SAMPLES)};
}

export async function measureReconstruction(tab,run,poses){
  await tab.waitFor("passes.bank.bank.getObjectByName('River masonry')?.visible");
  run.synthetic=await tab.evaluate('('+checkSpatialResolve+')('+JSON.stringify(methods)+')');
  console.log(run.height,'scalar errors',run.synthetic);
  assert(Object.values(run.synthetic).every(error=>error<=2));
  if(run.height===720){
    run.changes=await tab.evaluate('('+checkSmallChanges+')('+JSON.stringify(methods)+')');
    for(const [name,row] of Object.entries(run.changes))
      console.log('Perturbation',name,row.rail,row.tint,...row.shade.map(v=>v.distance));
    assert(run.changes.linear.shade.every(v=>v.distance<2));
    assert(run.changes.adaptive.change<=2);
    const [flat,bumped]=run.changes.adaptive.tint;
    assert(Math.abs(bumped-flat)<=3);
    assert(run.changes.adaptive.shade[0].distance<2);
    run.oblique=await tab.evaluate('('+checkObliqueLines+')('+JSON.stringify(methods)+')');
    run.lines=await tab.evaluate('('+checkMovingLines+')('+JSON.stringify(methods)+')');
    const controls=['bounded','hermite','adaptive','area'];
    run.between=await tab.evaluate('('+checkMovingLines+')('+JSON.stringify(controls)+',393)');
    for(const mode of methods){
      const oblique=run.oblique[mode];
      console.log('Oblique',mode,...oblique.flatMap(row=>[row.rms,row.motion,row.max]));
      assert(oblique.every(row=>row.count>0 && Number.isFinite(row.rms) && Number.isFinite(row.motion)));
      if(controls.includes(mode))assert(oblique[2].max<1);
      const {grey,saturated,dark}=run.lines[mode];
      console.log('Rail',mode,grey.ripple,saturated.ripple,dark.ripple,grey.rms,grey.overshoot);
      for(const row of [grey,saturated,dark]){
        assert(row.minPeak>0 && row.rms>0);
        if(mode!=='cross' && mode!=='cubic')assert.equal(row.overshoot,0);
      }
    }
    for(const key of ['grey','saturated','dark']){
      const {hermite,adaptive,bounded}=run.lines;
      assert(hermite[key].ripple<bounded[key].ripple);
      assert(adaptive[key].ripple<=hermite[key].ripple+1e-6);
      const rail=run.between;
      console.log('Between rows',key,...controls.map(name=>rail[name][key].ripple));
      assert.notDeepEqual(rail.adaptive[key],rail.hermite[key]);
      assert(rail.adaptive[key].ripple<rail.bounded[key].ripple);
      assert.equal(rail.adaptive[key].overshoot,0);
      for(const rows of [run.lines,run.between]){
        assert(rows.area[key].ripple<=.5*rows.hermite[key].ripple,key+' area swing');
        assert.equal(rows.area[key].overshoot,0);
      }
    }
    for(const i of [0,1])for(const metric of ['rms','motion'])
      assert(run.oblique.adaptive[i][metric]<run.oblique.bounded[i][metric],metric);
  }
  run.source=await tab.evaluate('('+setupReconstruction+')('+JSON.stringify(methods)+','+measureDisplay+')');
  assert.equal(run.source.height,run.height);
  assert(run.source.samples>0);
  const call=(name,args)=>tab.evaluate('passes.'+name+'(...'+JSON.stringify(args)+')');
  const [,eye,aim]=poses[0];
  const steps=Array.from({length:5},(_,i)=>[i?'step-'+i:'return',
    [eye[0]+i*.01,eye[1],eye[2]],aim,'sun',true]);
  for(const args of [...steps,...poses.slice(1).map(p=>[...p.slice(0,4),false])]){
    const v=await call('resolveView',args);
    assert(v.results.linear.energy>0 && v.results.linear.edges>0);
    for(const key of methods)if(key!=='cross' && key!=='cubic')assert(v.results[key].worst<=1,key);
    if(v.resized!==undefined)assert.equal(v.resized,0);
    run.views.push(v);
    console.log(run.height,v.label,Object.values(v.results).map(s=>Math.sqrt(s.energy/(3*run.source.width*run.height)).toFixed(2)).join(' '));
  }
  assert.equal(new Set(run.views.slice(0,5).map(v=>v.hash)).size,5);
  const total=(key,metric)=>run.views.reduce((n,v)=>n+(v.results[key][metric]??0),0);
  for(const mode of ['hermite','adaptive','area']){
    for(const metric of ['energy','edgeEnergy','delta']){
      assert(total(mode,metric)<total('bounded',metric),mode+' '+metric);
      for(const {label,results} of run.views){
        if(results.bounded[metric]===null)continue;
        assert(results[mode][metric]<=results.bounded[metric],mode+' '+label+' '+metric);
      }
    }
    assert(total(mode,'energy')<.97**2*total('linear','energy'));
  }
  run.times=await call('resolveTimes',[eye,aim]);
  console.log(run.height,'draw ms',Object.values(run.times.frame).map(t=>t.map(Math.round)));
}

// Exercise the actual motion checkbox, including the first draw after
// a turn and the automatic return to the original canvas.
function watchMovement(){
  const events=window.__THREE_DEVTOOLS__=new EventTarget();
  let copy,renderer,viewports,reuse;
  const rows=window.scaleRows=[];
  events.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    renderer=r;
    const render=r.render;
    r.render=function(scene,camera){
      if(scene.material?.defines?.TURN && !r.getRenderTarget())reuse=scene.material.uniforms.reuse.value;
      if(!scene.isScene || !camera.isPerspectiveCamera || r.getRenderTarget())
        return render.apply(this,arguments);
      const gl=r.getContext(),read=()=>Array.from(gl.getParameter(gl.VIEWPORT));
      const before=read(),result=render.apply(this,arguments);
      viewports=[before,read()];
      return result;
    };
    const original=r.copyFramebufferToTexture;
    r.copyFramebufferToTexture=function(texture){
      copy=[texture.image.width,texture.image.height];
      return original.apply(this,arguments);
    };
  });
  events.osageDrawReturned=(canvas,detailHeight)=>{
    const checked=document.querySelector('#motion-quality').checked;
    if(checked && renderer){
      const size=[canvas.width,canvas.height];
      rows.push({size,ratio:renderer.getPixelRatio(),copy:copy||null,detailHeight,viewports,reuse});
    }
    copy=viewports=reuse=undefined;
  };
}

// Drive one real pointer capture for a longer turn. Keep real query
// availability, ordering and GPU work even on the programmed trace.
function watchFeedback(mode){
  const state=window.feedback={samples:[],frames:[],moves:0};
  const events=window.__THREE_DEVTOOLS__,returned=events.osageDrawReturned;
  let pointer,query,frame;
  document.addEventListener('pointerdown',e=>{pointer=e.pointerId;},true);
  events.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    const gl=r.getContext(),name='EXT_disjoint_timer_query_webgl2';
    state.error=()=>gl.getError();
    if(mode==='absent'){
      const get=gl.getExtension;
      gl.getExtension=function(key){
        if(key===name){state.refused=true;return null;}
        return get.apply(this,arguments);
      };
      return;
    }
    const timer=gl.getExtension(name);
    if(!timer)throw Error('GPU timer unavailable in software test');
    const start=gl.beginQuery,stop=gl.endQuery,result=gl.getQueryParameter;
    gl.beginQuery=function(target,q){
      if(query || frame || target!==timer.TIME_ELAPSED_EXT)throw Error('Overlapping queries');
      query=q;
      frame={passes:[]};
      return start.apply(this,arguments);
    };
    gl.endQuery=function(){
      query=null;
      return stop.apply(this,arguments);
    };
    gl.getQueryParameter=function(q,p){
      const value=result.apply(this,arguments);
      if(p!==gl.QUERY_RESULT)return value;
      const i=state.samples.length;
      const programmed=i<3?30:i<6?20:i<11?12:4;
      // Reject the first return to 65%. Remain at the same cost for
      // four further blocks, then supply enough headroom to recover.
      const retry=i<3?32:i<6?19:i<21?7:i<24?19:i<44?7:4;
      const ms=mode==='programmed'?programmed:mode==='retry'?retry:mode==='relaxed'?25:value/1e6;
      if(!state.done)state.samples.push({actual:value/1e6,used:ms,at:state.frames.length});
      return mode==='observed'?value:ms*1e6;
    };
    const render=r.render,copy=r.copyFramebufferToTexture;
    r.render=function(scene,camera){
      if(query && !r.getRenderTarget())frame.passes.push(camera.isPerspectiveCamera?'scene':'filter');
      return render.apply(this,arguments);
    };
    r.copyFramebufferToTexture=function(){
      if(query)frame.passes.push('copy');
      return copy.apply(this,arguments);
    };
  });
  events.osageDrawReturned=(canvas,height)=>{
    returned(canvas,height);
    const passes=frame?.passes??[];
    frame=null;
    if(state.done && performance.now()-state.done>550 && !passes.length && !window.scaleRows.at(-1).copy)
      state.rested=true;
    if(!pointer || !canvas.hasPointerCapture(pointer) || state.done)return;
    if(query)throw Error('Unclosed query');
    state.frames.push({...window.scaleRows.at(-1),passes,accepted:state.samples.length});
    const required=mode==='programmed'?48:mode==='retry'?80:0;
    if(required?state.samples.length>=required:state.frames.length>=24){
      state.done=performance.now();
      return;
    }
    if(state.frames.length>150)throw Error('No fresh feedback');
    canvas.dispatchEvent(new PointerEvent('pointermove',{pointerId:pointer,movementX:2,buttons:1}));
    state.moves++;
  };
}

export async function checkMovingCanvas(openTab,debug,site,digest,reconstruct,feedback){
  const tab=await openTab(debug,()=>{});
  try{
    await tab.call('Page.enable');
    await tab.call('Runtime.enable');
    await tab.call('Emulation.setDeviceMetricsOverride',{width:640,height:480,deviceScaleFactor:1.25,mobile:false});
    await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+watchMovement+')()'});
    if(feedback)await tab.call('Page.addScriptToEvaluateOnNewDocument',{
      source:'('+watchFeedback+')('+JSON.stringify(feedback)+')',
    });
    const url=new URL('/route.html',site);
    url.searchParams.set('manifest','/manifests/'+digest+'.json');
    if(reconstruct)url.searchParams.set('walk-reconstruct',reconstruct);
    if(feedback)url.searchParams.set('walk-motion-budget',feedback==='relaxed'?'30':'60');
    await tab.call('Page.navigate',{url:url.href});
    await tab.waitFor("document.querySelector('#status')?.textContent.includes('quartier charg')");
    const {x,y}=await tab.evaluate(`(()=>{
      const canvas=document.querySelector('#walk'),option=document.querySelector('#motion-quality');
      if(option.checked || option.disabled || !option.getClientRects().length)throw Error('Missing motion option');
      option.click();
      canvas.scrollIntoView({block:'center'});
      const rect=canvas.getBoundingClientRect();
      const x=Math.floor(rect.left+rect.width/2),y=Math.floor(rect.top+rect.height/2);
      if(document.elementFromPoint(x,y)!==canvas)throw Error('Canvas is covered');
      return {x,y};
    })()`);
    await tab.waitFor('scaleRows.length>=1');
    const mouse=(type,x,buttons)=>tab.call('Input.dispatchMouseEvent',{type,x,y,button:'left',buttons,clickCount:1});
    if(feedback){
      await mouse('mousePressed',x,1);
      await mouse('mouseMoved',x+2,1);
      if(feedback==='retry')await tab.waitFor('feedback.samples.length>=44');
      await tab.waitFor('feedback.done');
      await mouse('mouseReleased',x+2,0);
      await tab.waitFor('feedback.rested');
      const run=await tab.evaluate('({moves:feedback.moves,frames:feedback.frames,samples:feedback.samples,'+
        'stop:scaleRows.at(-1),refused:feedback.refused,error:feedback.error()})');
      assert.equal(run.error,0);
      assert.equal(run.moves,run.frames.length-1);
      if(feedback==='absent'){
        assert(run.refused);
        assert.equal(run.samples.length,0);
      }else assert(run.samples.length>=5 && run.samples.every(s=>Number.isFinite(s.actual) && s.actual>0));
      const transitions=[];
      for(const row of run.frames){
        const source=row.copy??row.size,view=[0,0,...source];
        if(reconstruct==='turn' && row.copy){
          assert.equal(typeof row.reuse,'boolean','Missing turn pass');
          if(source[1]!==transitions.at(-1))assert.equal(row.reuse,false,'Reused a different grid');
        }
        assert.deepEqual(row.size,run.stop.size);
        assert.equal(row.ratio,1.25);
        assert.equal(row.detailHeight,source[1]);
        assert.deepEqual(row.viewports,[view,view]);
        if(row.passes.length)assert.deepEqual(row.passes,row.copy?['scene','copy','filter']:['scene']);
        if(feedback==='relaxed')assert.equal(row.copy,null);
        if(feedback==='absent' && row.copy)assert.deepEqual(row.copy,row.size.map(n=>Math.floor(n*.65)));
        if(feedback==='programmed'){
          const i=row.accepted;
          const scale=i<3 || i>=41 ? 1 : i<6 || i>=26 ? .65 : .5;
          assert.deepEqual(source,row.size.map(n=>Math.floor(n*scale)),'Wrong grid after '+i+' samples');
        }
        if(feedback==='retry'){
          const i=row.accepted;
          const scale=i<3 || i>=74 ? 1 : i<6 || (i>=21 && i<24) || i>=59 ? .65 : .5;
          assert.deepEqual(source,row.size.map(n=>Math.floor(n*scale)),'Wrong recovery after '+i+' samples');
        }
        if(source[1]!==transitions.at(-1))transitions.push(source[1]);
      }
      if(feedback==='absent')assert(run.frames.filter(row=>row.copy).length>=20);
      if(feedback==='programmed')assert.deepEqual(transitions,[1,.65,.5,.65,1].map(s=>Math.floor(run.stop.size[1]*s)));
      if(feedback==='retry')assert.deepEqual(transitions,[1,.65,.5,.65,.5,.65,1].map(s=>Math.floor(run.stop.size[1]*s)));
      assert.equal(run.stop.copy,null);
      assert.equal(run.stop.detailHeight,run.stop.size[1]);
      return {feedback,transitions,...run};
    }
    // A slow frame can already consume the entire hold time. Wait for
    // restoration between gestures so both turns exercise both edges.
    const moving='row=>row.copy!==null || row.ratio!==scaleRows[0].ratio';
    for(const from of [x,x+32]){
      const before=await tab.evaluate('scaleRows.length');
      await mouse('mousePressed',from,1);
      await mouse('mouseMoved',from+32,1);
      await mouse('mouseReleased',from+32,0);
      await tab.waitFor('scaleRows.slice('+before+').some('+moving+') && !('+moving+')(scaleRows.at(-1))');
    }
    const frames=await tab.evaluate('scaleRows');
    const start=frames[0],turn=frames.find(row=>row.copy || row.ratio!==start.ratio);
    const stop=frames.at(-1);
    assert.equal(start.copy,null);
    assert.equal(start.ratio,1.25);
    const states=frames.map(({size,ratio,copy})=>({size,ratio,copy}));
    const transitions=states.filter((s,i)=>!i || JSON.stringify(s)!==JSON.stringify(states[i-1]));
    assert.deepEqual(transitions,[states[0],transitions[1],states[0],transitions[1],states[0]]);
    if(reconstruct){
      assert.deepEqual(turn.size,start.size);
      assert.equal(turn.ratio,start.ratio);
      assert.deepEqual(turn.copy,start.size.map(n=>Math.floor(n*.65)));
      if(reconstruct==='turn')for(const [i,row] of frames.entries()){
        if(row.copy && !frames[i-1]?.copy)assert.equal(row.reuse,false,'Reused across rest');
      }
    }else{
      assert.equal(turn.copy,null);
      assert.equal(turn.ratio,start.ratio*.65);
      assert(turn.size.every((n,i)=>Math.abs(n-start.size[i]*.65)<=1));
    }
    return {method:reconstruct??'resize',start,turn,stop,frames};
  }finally{await tab.close();}
}
