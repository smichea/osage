// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Offline WebGL control embedded by check-city-masonry.py.
import * as T from 'three';
import {nightLandmark} from 'eiffel';
import {loadCitySurvey} from 'city';

try {
  const directory = JSON.parse(atob(files[keys.crossing+'.json']));
  const landmark = directory.pages.find(p => p.kind === 'landmark');
  let towerReads = 0, streetReads = 0, pageReads = 0, freshReads = 0;
  const read = (layer,name) => {
    if (landmark && name === landmark.sha256+'.z') ++towerReads;
    if (name.endsWith('.z')) {
      if (layer === 'streets') ++streetReads;
      else ++pageReads;
    }
    return Uint8Array.from(atob(files[name]),c => c.charCodeAt(0));
  };
  const material = new T.MeshBasicMaterial({side:T.DoubleSide});
  const crossingMaterial = new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide});
  const options = {inventory:keys.inventory,read,material,crossingMaterial,halfWidth:70};
  const tour = await loadCitySurvey(options);
  const scene = new T.Scene();
  scene.add(tour.group);
  const renderer = new T.WebGLRenderer();
  renderer.setSize(160,160);
  const camera = new T.OrthographicCamera(-60,60,60,-60,1,400);
  camera.up.set(0,0,-1);
  const gl = renderer.getContext(), pixels = new Uint8Array(160*160*4);
  const tower = tour.group.children.find(m => m.userData.crossing?.kind === 'landmark');
  if (landmark && !tower) throw Error('missing tower at bridge');
  let towerPixels, night;
  if (tower) {
    const eye = new T.PerspectiveCamera(54,1,.1,2500);
    const [x,z] = tour.at(0);
    eye.position.set(x,37.3,z);
    eye.lookAt(tower.position);
    function deckFrame(visible) {
      tower.visible = visible;
      renderer.render(scene,eye);
      gl.readPixels(0,0,160,160,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      return pixels.slice();
    }
    const hidden = deckFrame(false), hiddenCalls = renderer.info.render.calls;
    const shown = deckFrame(true);
    towerPixels = 0;
    for (let i=0;i<hidden.length;i+=4)
      if (shown[i] !== hidden[i] || shown[i+1] !== hidden[i+1] || shown[i+2] !== hidden[i+2]) ++towerPixels;
    if (towerPixels < 100 || gl.getError() !== gl.NO_ERROR) throw Error('tower visibility '+towerPixels);
    const day = tower.material;
    const calls = renderer.info.render.calls;
    if (calls !== hiddenCalls+1) throw Error('expected one landmark draw');
    const off = new T.MeshBasicMaterial({side:T.DoubleSide,vertexColors:true});
    off.color.setScalar(.05);
    const uniform = off.clone();
    uniform.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>',
        'outgoingLight += vec3(.28,.11,.025);\n#include <opaque_fragment>');
    };
    tower.material = off;
    const unlit = deckFrame(true);
    tower.material = uniform;
    const amber = deckFrame(true);
    // Generate the detailed visit's lookup on its original face-split vertices.
    const ref = keys.reference, geo = new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(ref.positions.flat(),3));
    geo.setAttribute('normal',new T.Float32BufferAttribute(ref.normals.flat(),3));
    geo.setAttribute('color',new T.Uint8BufferAttribute(ref.colours.flat(),4,true));
    const sample = new T.Mesh(geo,new T.MeshStandardMaterial());
    sample.userData.platformsM = ref.decks;
    const controller = nightLandmark(sample);
    controller.apply(true);
    const ramp = sample.material.emissiveMap, coords = geo.attributes.uv1.array;
    if (coords.byteLength+ramp.image.data.byteLength !== 81952) throw Error('reference size');
    // Match camera, depth, ambient and triangle order on the streamed positions.
    const streamed = tower.geometry, split = streamed.toNonIndexed();
    const uv = new Uint8Array(ref.indices.length*2);
    ref.indices.forEach((j,i) => {
      uv[2*i] = coords[2*j];
      uv[2*i+1] = coords[2*j+1];
    });
    split.setAttribute('pilotUV',new T.BufferAttribute(uv,2,true));
    const reference = off.clone();
    reference.onBeforeCompile = shader => {
      shader.uniforms.referenceRamp = {value:ramp};
      shader.vertexShader = 'attribute vec2 pilotUV; varying vec2 refUV;\n'+shader.vertexShader
        .replace('#include <begin_vertex>','#include <begin_vertex>\n refUV=pilotUV;');
      shader.fragmentShader = 'uniform sampler2D referenceRamp; varying vec2 refUV;\n'+shader.fragmentShader
        .replace('#include <opaque_fragment>',
          'outgoingLight += .92*texture2D(referenceRamp,refUV).rgb;\n#include <opaque_fragment>');
    };
    tower.geometry = split;
    tower.material = reference;
    const detailed = deckFrame(true);
    tower.geometry = streamed;
    tower.material = day;
    controller.dispose();
    sample.material.dispose();
    geo.dispose();
    reference.dispose();
    split.dispose();
    const before = tour.snapshot();
    tour.setLandmarkNight(true);
    const illuminated = deckFrame(true);
    if (renderer.info.render.calls !== calls) throw Error('extra tower draw');
    tour.setLandmarkNight(false);
    const restored = deckFrame(true);
    if (!shown.every((v,i) => v === restored[i]) || before.buffers !== tour.snapshot().buffers ||
        before.reads !== tour.snapshot().reads) throw Error('tower daylight or residency changed');
    off.dispose();
    uniform.dispose();

    const luma = (image,i) => .2126*image[i]+.7152*image[i+1]+.0722*image[i+2];
    let mask = 0, saturated = 0, leaks = 0, error = 0;
    const scores = [unlit,amber,illuminated,detailed].map(image => ({image,sum:0,squares:0,contrast:0}));
    for (let i=0;i<hidden.length;i+=4) {
      if (Math.abs(amber[i]-hidden[i])<20) {
        const matches = image => image[i]===hidden[i] && image[i+1]===hidden[i+1] && image[i+2]===hidden[i+2];
        if (matches(amber) && matches(unlit) && !matches(illuminated)) ++leaks;
        continue;
      }
      ++mask;
      error += Math.abs(luma(illuminated,i)-luma(detailed,i));
      if (illuminated[i] === 255) ++saturated;
      for (const score of scores) {
        const value = luma(score.image,i);
        score.sum += value;
        score.squares += value*value;
        score.contrast += Math.abs(value-luma(hidden,i));
      }
    }
    const contrast = scores.map(s => s.contrast/mask);
    const spread = scores.map(s => Math.sqrt(Math.max(0,s.squares/mask-(s.sum/mask)**2)));
    night = {mask,contrast,spread,saturated,leaks,mae:error/mask};
    if (!mask || night.mae > 5 || contrast[3] < 50 || leaks || saturated >= .01*mask || contrast[2]-contrast[0] < 25 ||
        spread[2]-spread[1] < 10 || gl.getError() !== gl.NO_ERROR)
      throw Error('night '+JSON.stringify(night));
  }
  const warm = tour.snapshot().buffers;
  const frames = new Map(), count = Math.ceil(tour.length/40);
  for (let step=0;step<=2*count;++step) {
    const index = Math.min(step,2*count-step);
    const [x,z] = await tour.move(tour.length*(index/count));
    if (tower && tower.parent !== tour.group) throw Error("tower evicted on island");
    camera.position.set(x,250,z);
    camera.lookAt(x,0,z);
    renderer.render(scene,camera);
    gl.readPixels(0,0,160,160,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    if (gl.getError() !== gl.NO_ERROR || !pixels.some((v,i) => i%4 !== 3 && v))
      throw Error('blank frame or WebGL error at '+index);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',pixels)).join();
    const ids = tour.group.children.map(m => m.userData.crossing?.digest ??
      m.userData.buildings.map(r => r.id).join()).sort();
    const frame = JSON.stringify([digest,ids,tour.snapshot().buffers]);
    if (step <= count) frames.set(index,frame);
    else if (frame !== frames.get(index)) throw Error('revisit mismatch at '+index);
    freshReads += tour.snapshot().pages;
  }
  if (landmark && towerReads !== 1) throw Error('unexpected tower reads');
  const {buffers,peakBuffers} = tour.snapshot();
  if (buffers !== warm || pageReads >= freshReads || streetReads !== 2 || new Set(frames.values()).size < 10)
    throw Error('invalid survey residency or movement');
  tour.dispose();
  if (tour.snapshot().buffers || tour.group.children.length) throw Error('resident after disposal');
  material.dispose();
  crossingMaterial.dispose();
  renderer.dispose();
  document.body.textContent = 'PASS '+JSON.stringify({night,towerPixels,towerReads,frames:2*count+1,streetReads,pageReads,
    freshReads,warm,peakBuffers,buffers});
} catch (error) {
  document.body.textContent = 'FAIL '+error.message;
}
