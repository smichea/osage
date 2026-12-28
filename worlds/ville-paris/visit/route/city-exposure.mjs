// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';

// Smooth in stops. Reset the time origin on suspension, never integrate
// wall time from a hidden tab or a lost context into the next frame.
export function exposureClock() {
  let stops=0,last,previous=0;
  return {
    pause(){last=undefined;},
    advance(target,now,reduced=false) {
      const dt=last===undefined?0:Math.max(0,now-last)/1000;
      last=now;
      // A new reading cannot retroactively expose an idle interval.
      stops=reduced?target:T.MathUtils.damp(stops,previous,previous>stops?2:5,dt);
      previous=target;
      if(Math.abs(target-stops)<.002) stops=target;
      return {gain:2**stops,pending:stops!==target};
    }
  };
}

export function passageCamera(renderer,canvas,measure) {
  const clock=exposureClock(),seen=new WeakSet();
  renderer.toneMapping=T.CustomToneMapping;
  function install(mesh) {
    if(!mesh.material) return;
    for(const material of [].concat(mesh.material)) {
      if(seen.has(material) || !material.toneMapped) continue;
      seen.add(material);
      const original=material.onBeforeCompile,key=material.customProgramCacheKey();
      material.customProgramCacheKey=()=>key+'-city-eye-1';
      material.onBeforeCompile=function(shader,active) {
        original.call(this,shader,active);
        // Three enables TONE_MAPPING only on the final colour destination.
        shader.fragmentShader=shader.fragmentShader.replace('#include <tonemapping_fragment>',`
          #ifdef TONE_MAPPING
            float peakEye=max(gl_FragColor.r,max(gl_FragColor.g,gl_FragColor.b));
            if(peakEye<1. && toneMappingExposure>1.)
              gl_FragColor.rgb*=toneMappingExposure/(1.+(toneMappingExposure-1.)*peakEye);
          #endif
        `);
      };
      material.needsUpdate=true;
    }
  }
  return {
    pause:clock.pause,
    install,
    paint(target,reduced) {
      const {gain,pending}=clock.advance(target,performance.now(),reduced);
      renderer.toneMappingExposure=gain;
      if(measure) Object.assign(canvas.dataset,{targetStops:String(target),exposure:String(gain),adapting:String(pending)});
      return pending;
    }
  };
}
