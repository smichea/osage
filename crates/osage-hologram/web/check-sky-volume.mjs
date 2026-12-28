// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';
import {LightProbeGridWebGL} from 'three/addons/lighting/LightProbeGridWebGL.js';
import {prepareSkyVolume} from './sky-volume.mjs';
import {skyVolumeLight, streamSkyVolume} from './sky-volume-light.mjs';

// A square absorbing roof in a white upper hemisphere. Compute irradiance
// at the *lookup* locations. The two readers use the same half-cell shift.
function reference() {
  const directions = [[0,1,0],[1,0,0],[-1,0,0],[0,0,-1],[0,0,1],
    [.6,.8,0],[-.6,.8,0],[0,.8,-.6],[.8,0,.6]];
  const samples = 32768, receivers = [];
  for (const point of [[0,1,0],[-1,1,0],[1,1,-1],[0,2,1],[-1,2,-1],[0,2,0]]) {
    const sum = directions.map(()=>0);
    for (let i=0; i<samples; i++) {
      const y = (i+.5)/samples, angle = i*Math.PI*(3-Math.sqrt(5));
      const radius = Math.sqrt(1-y*y), t = (4-point[1])/y;
      const x = radius*Math.cos(angle), z = radius*Math.sin(angle);
      if (Math.abs(point[0]+t*x)<=1.5 && Math.abs(point[2]+t*z)<=1.5) continue;
      for (const [k,n] of directions.entries())
        sum[k] += 2*Math.max(0,x*n[0]+y*n[1]+z*n[2])/samples;
    }
    for (const [k,n] of directions.entries())
      receivers.push({p:point.map((v,j)=>v-.5*n[j]), n, goal:sum[k]});
  }
  return receivers;
}

// Run on a fresh WebGL2 context in an isolated browser page. Float
// filtering is required by the r187 reference, but not by Osage.
export async function checkSkyVolume() {
  const r = new T.WebGLRenderer(), gl = r.getContext();
  const rt = new T.WebGLRenderTarget(3,3);
  const scene = new T.Scene(), eye = new T.OrthographicCamera(-1,1,1,-1,.1,10);
  const light = new T.HemisphereLight(0xffffff,0xffffff,Math.PI*.95);
  const material = new T.MeshStandardMaterial({roughness:1});
  const object = new T.InstancedMesh(new T.PlaneGeometry(1,1),material,1);
  object.frustumCulled = false;
  scene.add(light,object);
  const bake = new T.Scene();
  const pos = new T.Vector3(), axis = new T.Vector3(0,0,1), normal = new T.Vector3();
  const rot = new T.Quaternion(), matrix = new T.Matrix4(), unit = new T.Vector3(1,1,1);
  const bytes = new Uint8Array(4);
  function read(n,p) {
    normal.fromArray(n);
    pos.fromArray(p);
    rot.setFromUnitVectors(axis,normal);
    object.setMatrixAt(0,matrix.compose(pos,rot,unit));
    object.instanceMatrix.needsUpdate = true;
    eye.position.copy(pos).addScaledVector(normal,2);
    eye.quaternion.copy(rot);
    r.render(scene,eye);
    r.readRenderTargetPixels(rt,1,1,1,1,bytes);
    if (bytes[3]!==255 || gl.getError()!==gl.NO_ERROR || r.info.render.calls!==1 || gl.isContextLost())
      throw new Error('Invalid irradiance readback');
    return bytes[0];
  }
  try {
    if (T.REVISION!=='187' || !gl.getExtension('OES_texture_float_linear') ||
        !gl.getExtension('EXT_color_buffer_float'))
      throw new Error('Expected the Three r187 float grid reference');
    r.setRenderTarget(rt);
    const scale = read([0,1,0],[0,0,0]);
    if (scale<=200 || scale===255) throw new Error('Invalid diffuse white reference');
    const receivers = reference(), results = {}, transition = {}, contacts = {};
    function score(key,storage) {
      const errors = receivers.map(({n,p,goal})=>read(n,p)/scale-goal);
      const rms = Math.sqrt(errors.reduce((s,v)=>s+v*v,0)/errors.length);
      results[key] = {bytes:storage,rms,peak:Math.max(...errors.map(Math.abs))};
    }
    light.groundColor.setRGB(0,0,0);
    score('hemi',0);
    // The highest upward receiver lies under the centre of the roof.
    const sample = () => read([0,1,0],[0,1.5,0]);
    const open = sample();
    const roof = new Float32Array([-1.5,4,-1.5, 1.5,4,-1.5, 1.5,4,1.5,
                                    -1.5,4,-1.5, 1.5,4,1.5, -1.5,4,1.5]);
    for (const samples of [64,256]) {
      const options = {blockers:roof,min:[-2,0,-2],max:[2,3,2],size:[5,4,5],samples};
      const field = await prepareSkyVolume(options);
      if (!field) throw new Error('Sky volume worker failed');
      for (const quality of ['linear','quadratic']) {
        const layer = skyVolumeLight(field,{quality});
        let closed;
        try {
          layer.apply(material,{normalBias:.5});
          score(quality+samples,field.pixels.length/(quality==='linear'?3:1));
          closed = sample();
        } finally { layer.dispose(); }
        if (samples !== 64) continue;
        const stream = streamSkyVolume(options,{quality});
        try {
          stream.apply(material,{normalBias:.5});
          if (stream.update(2)!==null || sample()!==open || !await stream.prepared ||
              sample()!==open || stream.update(2)!==0 || sample()!==open)
            throw new Error('Sky volume changed before its first presentation step');
          let previous = open, peak = 0;
          for (let frame=1; frame<=18; frame++) {
            stream.update(1/60);
            const value = sample();
            if (value>previous || value<closed) throw new Error('Non-monotone sky volume transition');
            peak = Math.max(peak,previous-value);
            previous = value;
          }
          if (previous!==closed || open<=closed || peak>(open-closed)/4)
            throw new Error('Unexpected sky volume transition');
          transition[quality] = {open,closed,peak};
        } finally { stream.dispose(); }
      }
    }
    // Sample a fine node beside a wall. It lies between volume probes.
    // Keep the roof as well, so obscured rays can hit both surfaces.
    const floor = {min:[-2,0,-2],max:[2,3,2],size:[5,4,5],samples:64,
      ground:{height:1,subdivisions:8},
      blockers:new Float32Array([...roof,0,0,-2, 0,1,-2, 0,1,2, 0,0,-2, 0,1,2, 0,0,2])};
    const detailed = await prepareSkyVolume(floor);
    if (!detailed?.ground) throw new Error('Missing ground visibility');
    const {width,pixels} = detailed.ground, target = pixels[16*width+17]/255;
    const near = () => read([0,1,0],[.125,0,0]);
    for (const quality of ['linear','quadratic']) {
      const layer = skyVolumeLight(detailed,{quality});
      let prepared;
      try {
        layer.apply(material,{ground:true});
        prepared = near();
        if (Math.abs(prepared/scale-target)>2/scale || prepared>=open)
          throw new Error('Ground differs from the integrated sky');
      } finally { layer.dispose(); }
      const stream = streamSkyVolume(floor,{quality});
      try {
        stream.apply(material,{ground:true});
        if (near()!==open || !await stream.prepared || stream.update(1)!==0 || near()!==open)
          throw new Error('Ground admitted early');
        for (let frame=0; frame<18; frame++) stream.update(1/60);
        if (near()!==prepared) throw new Error('Streamed ground differs from prepared ground');
        contacts[quality] = {open,prepared,target};
      } finally { stream.dispose(); }
    }
    scene.remove(light);
    bake.background = new T.Color().setRGB(.95,.95,.95);
    for (const [y,w] of [[-.25,512],[4,3]]) {
      const rect = new T.Mesh(new T.PlaneGeometry(w,w),new T.MeshBasicMaterial({color:0,side:T.DoubleSide}));
      rect.rotation.x = -Math.PI/2;
      rect.position.y = y;
      bake.add(rect);
    }
    for (const cubemapSize of [8,16]) {
      const probe = new LightProbeGridWebGL(5,4,5,5,4,5);
      try {
        probe.position.y = 1.5;
        probe.updateBoundingBox();
        probe.bake(r,bake,{cubemapSize,near:.01,far:300});
        scene.add(probe);
        const {width,height,depth} = probe.texture.image;
        score('three'+cubemapSize,width*height*depth*16);
      } finally {
        scene.remove(probe);
        probe.dispose();
      }
    }
    if (results.three16.rms>.025 || results.quadratic256.rms>.025 ||
        results.quadratic256.rms>=.5*results.linear256.rms)
      throw new Error('Unexpected sky transfer error '+JSON.stringify(results));
    return {scale,count:receivers.length,results,transition,contacts};
  } finally {
    r.setRenderTarget(null);
    rt.dispose();
    object.dispose();
    material.dispose();
    object.geometry.dispose();
    for (const rect of bake.children) {
      rect.geometry.dispose();
      rect.material.dispose();
    }
    r.dispose();
  }
}
