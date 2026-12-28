// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Runs inside the live tab after the operator has left the panel open.
export async function walkEye({door,origin,source,exit,street},actor,capture,checkSky) {
  const {scene,camera,renderer}=window.liveEye;
  const canvas=renderer.domElement,button=document.querySelector('button');
  const data=canvas.dataset;
  const leaf=scene.getObjectByName(door),group=leaf.parent.parent;
  const [x,,z]=origin,heading=Math.atan2(source[0]-x,source[2]-z);
  const ax=-Math.sin(heading),az=-Math.cos(heading);
  const wait=async condition=>{
    const limit=performance.now()+12000;
    while(!condition()) {
      if(performance.now()>limit || data.state==='error')
        throw Error('eye walk '+[data.state,data.applied,data.exposure,data.adapting]);
      await new Promise(resolve=>setTimeout(resolve,20));
    }
  };
  let shaded=false;
  scene.traverseVisible(node=>{if(node.userData.courtSkyGain) shaded=true;});
  if(checkSky && !shaded) throw Error('missing shaded courtyard');
  const path=[];
  function compare(inCourt) {
    const gl=renderer.getContext();
    const gain=renderer.toneMappingExposure;
    function frame(g) {
      renderer.toneMappingExposure=g;
      renderer.render(scene,camera);
      const pixels=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
      gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      if(gl.getError()!==gl.NO_ERROR) throw Error('eye readback');
      return pixels;
    }
    try {
      const fixed=frame(1);
      const stats=()=>[renderer.info.render.calls,renderer.info.render.triangles].join();
      const draw=stats(),adapted=frame(gain);
      if(stats()!==draw) throw Error('exposure draw cost');
      let changed=0,clipped=0;
      for(let i=0;i<fixed.length;i+=4) {
        if(adapted[i+1]>fixed[i+1]) changed++;
        for(let j=i;j<i+3;j++) if(adapted[j]===255 && fixed[j]<255) clipped++;
      }
      const result={changed,clipped};
      if(inCourt && shaded) {
        const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
        result.paving=[fixed,adapted].map(pixels=>{
          const patch=[];
          for(let y=0;y<Math.floor(h*.12);y++)
            for(let x=Math.floor(w*.4);x<Math.floor(w*.6);x++) patch.push(pixels[4*(y*w+x)+1]);
          patch.sort((a,b)=>a-b);
          return {median:patch[Math.floor(patch.length*.5)],
            contrast:patch[Math.floor(patch.length*.95)]-patch[Math.floor(patch.length*.05)]};
        });
        const [before,after]=result.paving;
        if(after.median<=before.median || after.contrast<=before.contrast)
          throw Error('court exposure '+JSON.stringify(result));
      }
      if(checkSky) {
        let mesh;
        scene.traverseVisible(node=>{if(node.userData.courtSkyGain) mesh=node;});
        if(!mesh) throw Error('missing sky map');
        const gate=mesh.userData.courtSkyGain;
        try {
          gate.value=0;
          const plain=frame(gain);
          if(stats()!==draw) throw Error('sky draw cost');
          let darker=0,brighter=0;
          for(let i=1;i<adapted.length;i+=4) {
            if(plain[i]-adapted[i]>5) darker++;
            if(adapted[i]-plain[i]>5) brighter++;
          }
          result.sky={draw,darker,brighter};
          const {roomGain,roomDepth}=mesh.userData;
          if(roomGain) {
            gate.value=1;
            try {
              const mirror=mesh.userData.courtMirror;
              if(mirror) {
                try {
                  mirror.mirrorGain.value=0;
                  const bare=frame(gain);
                  if(stats()!==draw) throw Error('mirror draw cost');
                  let changed=0,paving=0;
                  for(let i=1;i<adapted.length;i+=4) if(Math.abs(bare[i]-adapted[i])>=2) {
                    changed++;
                    if(i<4*gl.drawingBufferWidth*gl.drawingBufferHeight*.12) paving++;
                  }
                  result.sky.mirror={changed,paving};
                  if(inCourt && (changed<500 || paving)) throw Error('reflection '+JSON.stringify(result));
                } finally {mirror.mirrorGain.value=1;}
              }
              roomGain.value=0;
              const flat=frame(gain);
              if(stats()!==draw) throw Error('pane draw cost');
              roomGain.value=1;
              roomDepth.value=0;
              const collapsed=frame(gain);
              let panes=0,parallax=0,paving=0;
              for(let i=1;i<adapted.length;i+=4) {
                if(Math.abs(flat[i]-adapted[i])>3) {
                  panes++;
                  if(i<4*gl.drawingBufferWidth*gl.drawingBufferHeight*.12) paving++;
                }
                if(Math.abs(collapsed[i]-adapted[i])>3) parallax++;
              }
              result.sky.glass={panes,parallax,paving};
              if(inCourt && (panes<1000 || parallax<500 || paving))
                throw Error('missing room depth '+JSON.stringify(result));
            } finally {roomDepth.value=roomGain.value=1;}
          }
          const wall=mesh.userData.courtWallGain;
          if(wall) {
            gate.value=1;
            wall.value=0;
            try {
              const sunlit=frame(gain);
              if(stats()!==draw) throw Error('wall draw cost');
              let shaded=0;
              for(let i=1;i<adapted.length;i+=4) if(sunlit[i]-adapted[i]>5) shaded++;
              result.sky.walls=shaded;
            } finally {wall.value=1;}
          }
        } finally {gate.value=1;renderer.render(scene,camera);}
      }
      return result;
    } finally {renderer.toneMappingExposure=gain;}
  }
  const station=()=>{
    const [u,y,v]=JSON.parse(data.local);
    const [east,feet,south]=JSON.parse(data.municipal);
    return {depth:(u-x)*ax+(v-z)*az,side:(u-x)*az-(v-z)*ax,
      gain:+data.exposure,target:+data.targetStops,at:performance.now(),
      pose:{x:u,y,z:v,xz:[east,south],feet,applied:+data.applied}};
  };
  // Measure the first settled paint, independent of the last batch time.
  let firstOutside,settled;
  const observe=()=>{
    if(shaded ? +data.applied===24*24 : +data.applied>24*12 && +data.targetStops===0) {
      firstOutside??=performance.now();
      if(data.adapting==='false' && Math.abs(+data.exposure-2**+data.targetStops)<1e-6) settled??=performance.now();
    }
  };
  const observer=new MutationObserver(observe);
  observer.observe(canvas,{attributes:true,attributeFilter:['data-target-stops','data-adapting']});
  try {
    for(let i=0;i<24;i++) {
      const current=station(),sign=i<3?-1:1;
      const dir=camera.getWorldDirection(camera.position.clone()).transformDirection(group.matrixWorld.clone().invert());
      const yaw=Math.atan2(-dir.x,-dir.z);
      const desired=Math.atan2(-sign*ax+current.side*az,-sign*az-current.side*ax);
      const angle=Math.atan2(Math.sin(desired-yaw),Math.cos(desired-yaw));
      const turns=Math.round(angle*12/Math.PI);
      for(let j=0;j<Math.abs(turns);j++)
        canvas.dispatchEvent(new KeyboardEvent('keydown',{key:turns>0?'ArrowLeft':'ArrowRight'}));
      button.click();
      await wait(()=>+data.applied===(i+1)*24 && data.state==='ready' && !button.disabled);
      if(i===2 || i===23) await wait(()=>data.adapting==='false');
      const p=station();
      const near=Math.abs(p.depth)<=2;
      if(document.querySelector('#city-door').hidden===near)
        throw Error('door proximity '+p.depth);
      if(data.actor!==actor || !leaf.parent.visible || leaf.rotation.y!==-Math.PI/2 ||
         Math.abs(p.depth-current.depth-sign*.56)>.025 || Math.abs(p.side)>.25 ||
         !(p.gain>=1 && p.gain<=4)) throw Error('unexpected station '+JSON.stringify({i,current,p}));
      if(i===2 || i===12 || i===23) {
        p.pixels=compare(i===23);
        if(checkSky && i===23) {
          window.inCourt=canvas.toDataURL();
          if(p.pixels.sky.darker<1000 || p.pixels.sky.walls<1000 || p.pixels.sky.brighter) throw Error('court shading '+JSON.stringify(p));
        }
        if(checkSky && i===2 && (p.pixels.sky.darker || p.pixels.sky.walls || p.pixels.sky.glass?.panes || p.pixels.sky.mirror?.changed)) throw Error('shaded approach');
        if(i===12 && capture) window.insidePassage=canvas.toDataURL();
        if(p.pixels.clipped || (i===12 || (shaded && i===23) ? p.pixels.changed<10000 : p.pixels.changed!==0))
          throw Error('eye pixels '+JSON.stringify(p));
      }
      path.push(p);
    }
    const start=path[2],end=path.at(-1),middle=path.filter(p=>p.depth>2 && p.depth<5);
    if(!(start.depth<street-.7 && start.gain===1 && end.depth>exit+.7 &&
         (shaded ? end.gain>2 && path.filter(p=>p.depth>exit-2).every(p=>p.target>1) : end.gain===1) &&
         middle.length>=4 && middle.every(p=>p.gain>2) && firstOutside && settled>=firstOutside))
      throw Error('eye transition '+JSON.stringify(path.map(p=>[p.depth,p.gain,p.target])));
    return {path,settleMs:settled-firstOutside};
  } finally {observer.disconnect();}
}
