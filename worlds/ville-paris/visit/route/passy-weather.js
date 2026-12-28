// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';
import {citySkyShader} from './regional-weather.js';
import {projectCapsules,streetTraffic} from './sun-capsules.mjs';
import {lightFronts} from './road-body.js';
import {shopWindows,shopLightMap,upperFloors} from './passy-shops.js';

// These palette entries and the disjoint four-vertex panels belong to the
// optional Passy cook. They are never inferred from arbitrary city meshes.
const panes=new Set([0x1b2b36,0x111a22,0x2d3c43,0x454d4f]);
const lens=0xe6d29d;
const poolSpan=256;
function colour(c,i) {
  return Math.round(c.getX(i)*255)*65536+Math.round(c.getY(i)*255)*256+Math.round(c.getZ(i)*255);
}

// The avenue cook emits each lens as six independent quads. Pick the
// wide vertical face nearest the opposite signal, on either bank.
function stopFaces(g){
  const {color,position}=g.attributes;
  const boxes=[];
  for(let i=0;i<position.count;i++){
    if(colour(color,i)!==0xd61006)continue;
    if(i+48>position.count)return;
    for(let j=0;j<24;j++)if(colour(color,i+j)!==0xd61006 || colour(color,i+j+24)!==0x051f10)return;
    boxes.push(i);
    i+=23;
  }
  if(boxes.length!==2)return;
  const point=i=>new THREE.Vector3().fromBufferAttribute(position,i);
  const local=new Int8Array(position.count*2);
  for(const [k,i] of boxes.entries()){
    const other=point(boxes[1-k]);
    const front=point(i+12).distanceToSquared(other)<point(i+20).distanceToSquared(other)?i+12:i+20;
    const a=point(front),b=point(front+1),c=point(front+2);
    if(Math.abs(a.distanceTo(b)-.21)>.005 || Math.abs(c.y-b.y-.22)>.001 ||
       Math.abs(point(i+12).distanceTo(point(i+8))-.04)>.005)return;
    for(let j=i;j<i+24;j++)local[2*j+1]=-127;
    for(let j=front;j<front+4;j++){
      const delta=point(j).sub(point(j+24));
      if(delta.distanceTo(new THREE.Vector3(0,.33,0))>.001)return;
    }
    // Reserve -127 for the red rim and -1 through -125 for walking.
    local.set([-127,-1,127,-1,127,-125,-127,-125],2*(front+24));
    local.set([-127,1,127,1,127,127,-127,127],2*front);
  }
  g.setAttribute('stopFace',new THREE.BufferAttribute(local,2,true));
  return local.byteLength;
}

function stopFigures(material,walk){
  const key=material.customProgramCacheKey(),prepare=material.onBeforeCompile;
  material.customProgramCacheKey=()=>key+'-passy-stop-v2';
  material.onBeforeCompile=function(shader,renderer){
    prepare.call(this,shader,renderer);
    shader.uniforms.passyWalk=walk;
    shader.vertexShader='attribute vec2 stopFace; varying vec2 stopUV;\n'+shader.vertexShader.replace(
      '#include <project_vertex>','#include <project_vertex>\nstopUV=stopFace;');
    shader.fragmentShader=`
      uniform bool passyWalk;
      varying vec2 stopUV;
      float stopStroke(vec2 p,vec2 a,vec2 b,float radius){
        vec2 axis=b-a;
        return length(p-a-axis*clamp(dot(p-a,axis)/dot(axis,axis),0.,1.))-radius;
      }
    `+shader.fragmentShader.replace('#include <emissivemap_fragment>',`
      #include <emissivemap_fragment>
      bool walking=stopUV.y<0. && stopUV.y>-.99;
      vec2 signPoint=vec2(stopUV.x*.47727,(abs(stopUV.y)*127.-1.)/(walking?124.:126.));
      vec2 signWidth=fwidth(signPoint);
      if(stopUV.y!=0.){
        diffuseColor.rgb=vec3(.014,.009,.009);
        totalEmissiveRadiance=vec3(0.);
        if(stopUV.y>0. && !passyWalk){
          vec2 p=vec2(abs(signPoint.x),signPoint.y);
          float d=length(p-vec2(0.,.855))-.083;
          d=min(d,stopStroke(p,vec2(0.,.64),vec2(0.,.43),.087));
          d=min(d,stopStroke(p,vec2(.078,.67),vec2(.157,.42),.037));
          d=min(d,stopStroke(p,vec2(.046,.415),vec2(.073,.104),.046));
          float pixel=max(.0001,max(signWidth.x,signWidth.y));
          float mask=1.-smoothstep(-.55*pixel,.55*pixel,d);
          mask=mix(mask,.17,smoothstep(.08,.27,pixel));
          totalEmissiveRadiance=vec3(2.4,.025,.006)*mask;
        }else if(walking && passyWalk){
          vec2 p=signPoint;
          float d=length(p-vec2(.082,.85))-.083;
          d=min(d,stopStroke(p,vec2(.04,.65),vec2(-.04,.42),.08));
          d=min(d,stopStroke(p,vec2(.04,.66),vec2(.19,.51),.038));
          d=min(d,stopStroke(p,vec2(.19,.51),vec2(.29,.55),.038));
          d=min(d,stopStroke(p,vec2(.04,.66),vec2(-.16,.60),.04));
          d=min(d,stopStroke(p,vec2(-.16,.60),vec2(-.24,.46),.038));
          d=min(d,stopStroke(p,vec2(-.04,.42),vec2(.135,.285),.053));
          d=min(d,stopStroke(p,vec2(.135,.285),vec2(.19,.095),.047));
          d=min(d,stopStroke(p,vec2(-.04,.42),vec2(-.145,.2),.052));
          d=min(d,stopStroke(p,vec2(-.145,.2),vec2(-.29,.115),.046));
          float pixel=max(.0001,max(signWidth.x,signWidth.y));
          float mask=1.-smoothstep(-.55*pixel,.55*pixel,d);
          mask=mix(mask,.17,smoothstep(.08,.27,pixel));
          totalEmissiveRadiance=vec3(.008,2.,.18)*mask;
        }
      }
    `);
  };
}

function palette(){
  const data=new Uint8Array([
    0,0,0,255, 255,184,99,255, 100,59,25,255, 37,47,64,255,
    60,38,19,255, 24,14,8,255, 200,4,0,255, 0,0,0,255
  ]);
  const tex=new THREE.DataTexture(data,8,1);
  tex.channel=1;
  tex.needsUpdate=true;
  return tex;
}

// Horizontal receiving plane. Accumulate cosine / distance² with a smooth
// cutoff. The reserved black border also serves the unlit pole vertices.
function pools(centres,positions,origin){
  const n=512, span=poolSpan, scale=n/span;
  const data=new Uint8Array(n*n*4);
  const uv=new Float32Array(2*positions.count);
  for(let i=0;i<positions.count;i++){
    if(positions.getY(i)>-.49)continue;
    uv[2*i]=(positions.getX(i)-origin.x)/span+.5;
    uv[2*i+1]=(positions.getZ(i)-origin.z)/span+.5;
  }
  for(const p of centres){
    const u=(p.x-origin.x)*scale+n/2,v=(p.z-origin.z)*scale+n/2;
    const h=p.y+.65;
    for(let y=Math.floor(v)-28;y<=v+28;y++)for(let x=Math.floor(u)-28;x<=u+28;x++){
      if(x<1||x>=n-1||y<1||y>=n-1)continue;
      const r2=((x+.5-u)**2+(y+.5-v)**2)/(scale*scale);
      if(r2>=196)continue;
      const intensity=5000*h*(1-(r2/196)**2)**2/(r2+h*h)**1.5;
      const offset=4*(y*n+x);
      for(let k=0;k<3;k++){
        data[offset+k]=Math.min(255,data[offset+k]+Math.round(intensity*[1,.64,.31][k]));
      }
      data[offset+3]=255;
    }
  }
  const map=new THREE.DataTexture(data,n,n);
  map.channel=2;
  map.minFilter=map.magFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  return {map,uv};
}

function illuminate(mesh,original,road,centres,finish){
  const g=mesh.geometry, pos=g.attributes.position, color=g.attributes.color;
  const lit=original.clone(), uv=new Uint8Array(2*pos.count);
  let windows=0;
  if(road){
    for(let i=0;i<pos.count;i++){
      const c=colour(color,i);
      if(c===lens){
        if(i===0||colour(color,i-1)!==lens){
          const box=new THREE.Box3();
          for(let j=i;j<i+24;j++)box.expandByPoint(new THREE.Vector3().fromBufferAttribute(pos,j));
          centres.push(box.getCenter(new THREE.Vector3()));
        }
        uv[i*2]=48;
      }else if(c===0xd61006)uv[i*2]=208;
    }
    const bounds=new THREE.Box3().setFromBufferAttribute(pos);
    const origin=bounds.getCenter(new THREE.Vector3());
    const {map,uv:coords}=pools(centres,pos,origin);
    g.setAttribute('uv2',new THREE.BufferAttribute(coords,2));
    lit.lightMap=map;
    lit.lightMapIntensity=4;
    if(finish)finish.light={mesh,centres,origin,map};
  }else{
    if(finish?.light){
      const {mesh:avenue,origin,map}=finish.light;
      const toRoad=avenue.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
      const v=new THREE.Vector3(),coords=new Float32Array(2*pos.count);
      for(let i=0;i<pos.count;i++){
        if(colour(color,i)!==0x706658)continue;
        v.fromBufferAttribute(pos,i).applyMatrix4(toRoad);
        coords[2*i]=(v.x-origin.x)/poolSpan+.5;
        coords[2*i+1]=(v.z-origin.z)/poolSpan+.5;
      }
      g.setAttribute('uv2',new THREE.BufferAttribute(coords,2));
      lit.lightMap=map;
      lit.lightMapIntensity=4;
    }
    for(let i=0;i<pos.count;i+=4){
      if(!panes.has(colour(color,i)))continue;
      const seed=Math.imul(i/4+19,0x9e3779b1)>>>0;
      if((seed>>>24)>110)continue;
      windows++;
      const bucket=2+((seed>>>12)&3);
      for(let j=i;j<i+4;j++)uv[j*2]=bucket*32+16;
    }
  }
  g.setAttribute('uv1',new THREE.BufferAttribute(uv,2,true));
  lit.emissiveMap=palette();
  lit.emissive.setHex(0xffffff);
  lit.emissiveIntensity=road?2:1;
  lit.userData.passy={windows,bulbs:centres.length,bytes:uv.byteLength+32+(g.attributes.stopFace?.array.byteLength??0)+
    (road?lit.lightMap.image.data.byteLength:0)+(g.attributes.uv2?.array.byteLength??0)};
  return lit;
}

function wetGrain(){
  const data=new Uint8Array(128*128*4);
  let seed=73;
  for(let i=0;i<data.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    data[i]=seed>>>24;
  }
  const texture=new THREE.DataTexture(data,128,128);
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
  texture.generateMipmaps=true;
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.magFilter=THREE.LinearFilter;
  texture.anisotropy=4;
  texture.needsUpdate=true;
  return texture;
}

// Evaluate only specular energy here. The planar light map already
// provides diffuse irradiance. The pinned street is static in the scene.
function wetNight(night,centres,mesh,receiver,shared){
  const wet=night.clone();
  wet.color.multiplyScalar(.63);
  wet.roughness=.28;
  if(!centres.length)return receiver.material(wet);
  const lamps=centres.map(p=>p.clone().applyMatrix4(mesh.matrixWorld));
  const strength={value:1};
  const variation={value:1},grain=shared?.grain??wetGrain();
  if(!shared?.grain){
    wet.addEventListener('dispose',()=>grain.dispose());
    if(shared)shared.grain=grain;
  }
  wet.userData.passyHighlights={strength,lamps,variation};
  return receiver.material(wet,'-passy-'+lamps.length,shader=>{
    shader.uniforms.passyLamp={value:lamps};
    shader.uniforms.passyStrength=strength;
    shader.uniforms.passyGrain={value:grain};
    shader.uniforms.passyVariation=variation;
    shader.fragmentShader=`
      uniform vec3 passyLamp[${lamps.length}];
      uniform float passyStrength;
      uniform sampler2D passyGrain;
      uniform float passyVariation;
    `+shader.fragmentShader.replace('#include <lights_fragment_end>',`
      #include <lights_fragment_end>
      vec3 fine=texture2D(passyGrain,rainPoint.xz/7.).rgb-.5;
      vec3 passyCoarse=texture2D(passyGrain,rainPoint.zx/39.).rgb-.5;
      if(rainPoint.y < -.49 && passyStrength > 0. && roof < 1.){
        vec2 slope=(fine.xy*.21+passyCoarse.xy*.075)*passyVariation;
        vec3 N=normalize(geometryNormal+mat3(viewMatrix)*vec3(slope.x,0.,slope.y));
        PhysicalMaterial film=material;
        film.roughness+=passyVariation*(.055+.16*passyCoarse.z+.12*fine.z);
        vec3 glint=vec3(0.);
        for(int i=0;i<${lamps.length};i++){
          vec3 delta=passyLamp[i]-rainPoint;
          float d2=dot(delta,delta);
          if(d2>=4096.)continue;
          vec3 L=mat3(viewMatrix)*delta*inversesqrt(d2);
          float cosine=max(dot(N,L),0.);
          float attenuation=getDistanceAttenuation(sqrt(d2),64.,2.);
          glint+=BRDF_GGX(L,geometryViewDir,N,film)*cosine*attenuation;
        }
        reflectedLight.directSpecular+=glint*vec3(1.,.64,.31)*(5000.*4./255.)*passyStrength*(1.-roof);
      }
    `);
  });
}

// The final 1.4 metres of sidewalk belong to the frontage batch.
// Its disjoint quads have a dedicated palette entry in passy_blocks.py.
function frontageWalk(mesh,coverReceiver){
  const {color,position}=mesh.geometry.attributes;
  const bounds=new THREE.Box3(),point=new THREE.Vector3();
  for(let i=0;i<position.count;i++){
    if(colour(color,i)!==0x706658 || Math.abs(position.getY(i)+.5)>.001)continue;
    bounds.expandByPoint(point.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld));
  }
  if(bounds.isEmpty())return;
  const receiver=coverReceiver(mesh,mesh.material,
    'all(lessThan(abs(vColor.rgb*255.-vec3(112.,102.,88.)),vec3(.5)))');
  receiver.bounds=bounds;
  return receiver;
}

function wetWalk(source,receiver){
  const wet=source.clone();
  wet.color.multiplyScalar(.63);
  wet.roughness=.28;
  return receiver.material(wet);
}

// The pinned cook uses constant vertex colours on disjoint faces. Keep
// its UV channels free for emission and the lamp map. Sample only ground
// faces, with explicit gradients taken before the material branch.
function streetFinish(material,textures,road,finish){
  const key=material.customProgramCacheKey(),prepare=material.onBeforeCompile;
  const spill=material.lightMap&&finish.shops;
  const mirror=spill && material.userData.passyHighlights;
  material.customProgramCacheKey=()=>key+'-passy-finish-'+road+'-'+!!spill+'-'+(mirror?spill.rows:0);
  material.onBeforeCompile=function(shader,renderer){
    prepare.call(this,shader,renderer);
    if(spill){
      const lighting=finish.shopLight??=shopLightMap(finish.shops.panes);
      shader.uniforms.shopFade=finish.shops.night;
      shader.uniforms.shopTrading=finish.shops.open;
      shader.uniforms.shopSpill=finish.shops.spill;
      shader.uniforms.shopIrradiance={value:lighting.map};
      shader.uniforms.shopProjection={value:lighting.uv};
      shader.fragmentShader=`
        uniform float shopSpill,shopTrading,shopFade;
        uniform sampler2D shopIrradiance;
        uniform mat3 shopProjection;
      `+shader.fragmentShader.replace('#include <lights_fragment_maps>',`
        #include <lights_fragment_maps>
        if((isWalk${road?'':' || shopPoint.w< -7.5'}) && shopTrading>0. && shopSpill>0.){
          vec2 uvShop=(shopProjection*vec3(streetUV*vec2(4.,-4.),1.)).xy;
          float energy=textureLod(shopIrradiance,uvShop,0.).r;
          irradiance+=energy*vec3(1.,.51,.21)*shopSpill*shopFade;
        }
      `);
    }
    if(mirror && spill.rows)spill.reflect(shader,road);
    const names=['asphaltBase','asphaltSlope','asphaltArm','walkBase','walkSlope','walkArm'];
    for(const [i,name] of names.entries())shader.uniforms[name]={value:textures[i]};
    shader.vertexShader='varying vec2 streetUV;\n'+shader.vertexShader.replace(
      '#include <project_vertex>',`
        #include <project_vertex>
        streetUV=(modelMatrix*vec4(transformed,1.)).xz*vec2(.25,-.25);
      `);
    shader.fragmentShader=`
      varying vec2 streetUV;
      uniform sampler2D asphaltBase,asphaltSlope,asphaltArm,walkBase,walkSlope,walkArm;
      bool streetColour(vec3 rgb,vec3 code){
        return all(lessThan(abs(rgb*255.-code),vec3(.5)));
      }
    `+shader.fragmentShader.replace('#include <map_fragment>',`
      #include <map_fragment>
      vec2 streetDx=dFdx(streetUV),streetDy=dFdy(streetUV);
      vec2 streetSlope=vec2(0.);
      float streetRough=1.;
      bool isWalk=streetColour(vColor.rgb,vec3(112.,102.,88.)) || streetColour(vColor.rgb,vec3(97.,88.,75.));
      if(isWalk){
        // Normalize the cooked tile by its linear mean before retaining
        // half the contrast over the authored sidewalk colour.
        vec3 aggregate=textureGrad(walkBase,streetUV,streetDx,streetDy).rgb;
        diffuseColor.rgb*=mix(vec3(1.),aggregate/vec3(.199,.166,.114),.5);
        streetSlope=textureGrad(walkSlope,streetUV,streetDx,streetDy).xy*2.-1.;
        streetRough=textureGrad(walkArm,streetUV,streetDx,streetDy).g;
      }
      ${road?`else if(streetColour(vColor.rgb,vec3(30.,32.,34.))){
        diffuseColor.rgb*=textureGrad(asphaltBase,streetUV,streetDx,streetDy).rgb*vec3(255./30.,255./32.,255./34.);
        streetSlope=textureGrad(asphaltSlope,streetUV,streetDx,streetDy).xy*2.-1.;
        streetRough=textureGrad(asphaltArm,streetUV,streetDx,streetDy).g;
      }`:''}
    `).replace('#include <normal_fragment_maps>',`
      #include <normal_fragment_maps>
      if(any(notEqual(streetSlope,vec2(0.)))){
        vec3 tilt=mat3(viewMatrix)*vec3(streetSlope.x,0.,-streetSlope.y);
        normal=normalize(normal+(isWalk ? .34 : .68)*(tilt-normal*dot(tilt,normal)));
      }
    `).replace('#include <metalnessmap_fragment>',`
      // Both batches have the same wet endpoint. Match the avenue's
      // dry roughness on frontage pavement, including intermediate drying.
      ${road?'':'if(isWalk)roughnessFactor=.28+(roughnessFactor-.28)*(.88-.28)/(.81-.28);'}
      roughnessFactor*=streetRough;
      #include <metalnessmap_fragment>
    `);
  };
}

export function passyWeather(mesh,coverReceiver,finish){
  const textures=finish?.textures;
  const road=mesh.userData.name==='visual/Passy-avenue';
  if(!road&&mesh.userData.name!=='visual/Passy-blocks')return;
  const g=mesh.geometry, original=mesh.material;
  if(!g.index||!g.attributes.color||g.attributes.uv1||g.attributes.uv2||!original.isMeshStandardMaterial)return;
  const centres=[];
  const signs=road && stopFaces(g),walk={value:false};
  const day=textures || signs?original.clone():original;
  const shops=textures && !road ? shopWindows(mesh,i=>panes.has(colour(g.attributes.color,i))) : undefined;
  if(shops)finish.shops=shops;
  const prepared=new WeakSet();
  const receiver=road?coverReceiver(mesh,original):frontageWalk(mesh,coverReceiver);
  let night,wet,storm;
  function fade(weight){
    if(shops)shops.night.value=weight;
    mesh.material.emissiveIntensity=(road?2:1)*weight;
    mesh.material.lightMapIntensity=4*weight;
  }
  return {
    fade,
    receiver,
    crossing(open){walk.value=open===true;},
    surface(){
      const p=g.attributes.position.clone().applyMatrix4(mesh.matrixWorld);
      return {positions:p.array,indices:g.index.array};
    },
    apply(value,wetness=1,open=true){
      if(shops)shops.open.value=open?1:0;
      if(value==='night'||value==='night-rain'){
        night??=illuminate(mesh,original,road,centres,finish);
        if(receiver && value==='night-rain'){
          const light=finish?.light;
          if(light)storm??=wetNight(night,light.centres,light.mesh,receiver,light);
          else storm??=road?wetNight(night,centres,mesh,receiver):wetWalk(night,receiver);
          mesh.material=storm;
        }else mesh.material=night;
        fade(1);
      }else if(value==='rain'&&receiver){
        wet??=road?receiver.material(original.clone()):wetWalk(original,receiver);
        wet.roughness=THREE.MathUtils.lerp(original.roughness,.28,wetness);
        wet.color.copy(original.color).multiplyScalar(1-.37*wetness);
        mesh.material=wet;
      }else mesh.material=day;
      if((textures || signs) && !prepared.has(mesh.material)){
        if(signs){
          stopFigures(mesh.material,walk);
        }
        if(textures)streetFinish(mesh.material,textures,road,finish);
        shops?.prepare(mesh.material,value==='night'||value==='night-rain');
        prepared.add(mesh.material);
      }
    },
    dispose(){
      walk.value=false;
      mesh.material=original;
      if(day!==original)day.dispose();
      if(signs)g.deleteAttribute('stopFace');
      if(shops)finish.shopLight?.map.dispose();
      shops?.dispose();
      wet?.dispose();
      storm?.dispose();
      if(night){
        if(road)night.lightMap?.dispose();
        night.emissiveMap.dispose();
        night.dispose();
        g.deleteAttribute('uv1');
        if(night.lightMap)g.deleteAttribute('uv2');
      }
    }
  };
}

// The cook places the back wall 14 m behind the row of ground floor
// bays. Match both corners before borrowing its actual colour and height.
function cityFronts(mesh,shops){
  const {position:p,color}=mesh.geometry.attributes;
  const {frames,bays}=shops;
  if(frames.length!==12)return;
  const data=new Float32Array(12*frames.length);
  let lot=0;
  for(let i=0;i<p.count && lot<frames.length;i+=4){
    const height=p.getY(i+2)-p.getY(i);
    if(height<15 || Math.abs(p.getY(i)+.82)>.001)continue;
    const frame=frames[lot],bay=bays[lot];
    const x=p.getX(i)-p.getX(i+1),z=p.getZ(i)-p.getZ(i+1),width=Math.hypot(x,z);
    if(width<1 || Math.abs(width-bay.x*bay.y)>.01)continue;
    const u=x/width,v=z/width;
    if(Math.hypot(p.getX(i+1)-14*v+mesh.position.x-frame.x,
       p.getZ(i+1)+14*u+mesh.position.z-frame.y)>.002 || u*frame.z+v*frame.w<.99999)continue;
    data.set([frame.x,frame.y,u,v,width,mesh.position.y+p.getY(i),height,width/bay.y,
      color.getX(i),color.getY(i),color.getZ(i),bay.z],12*lot++);
  }
  if(lot===frames.length)return data;
}

// Recover independent corners for the authored shop trim. The palette
// compressor shares positions between adjacent faces with the same colour.
function cityShopFinish(mesh,height,sky) {
  const g=mesh.geometry, {position,color}=g.attributes;
  const order=g.index.array;
  if(order.length%6 || !Number.isFinite(height)) throw Error('Invalid Passy frontage');
  const points=new Float32Array(order.length*2), colours=new Uint8Array(points.length);
  const indices=[];
  for(let i=0;i<order.length;i+=6) {
    if(order[i]!==order[i+3] || order[i+2]!==order[i+4]) throw Error('Invalid Passy quad');
    const start=i/6*4;
    for(const [j,k] of [0,1,2,5].entries()) {
      const index=order[i+k],offset=(start+j)*3;
      points[offset]=position.getX(index);
      points[offset+1]=position.getY(index)+mesh.position.y-height;
      points[offset+2]=position.getZ(index);
      for(let c=0;c<3;c++){
        const value=color.array[3*index+c],byte=Math.round(255*value);
        if(byte<0 || byte>255 || Math.fround(byte/255)!==value) throw Error('Invalid Passy colour');
        colours[offset+c]=byte;
      }
    }
    indices.push(start,start+1,start+2,start,start+2,start+3);
  }
  g.setAttribute('position',new THREE.BufferAttribute(points,3));
  g.setAttribute('color',new THREE.BufferAttribute(colours,3,true));
  g.setIndex(indices);
  g.computeVertexNormals();
  mesh.position.y=height;
  mesh.updateMatrixWorld();
  const shops=shopWindows(mesh,i=>panes.has(colour(g.attributes.color,i)),true);
  if(!shops) throw Error('Missing Passy displays');
  const day=mesh.material.clone();
  shops.prepare(day,false);
  mesh.material=day;
  upperFloors(mesh,i=>panes.has(colour(g.attributes.color,i)),sky);
  const fronts=cityFronts(mesh,shops);
  // Return walls can add upper panes before the first shop of a lot.
  const seeds=new Float32Array(24),tags=g.attributes.shopLocal;
  let row=0,display=0;
  for(let i=0;i<tags.count;i+=4){
    const id=tags.getZ(i);
    if(id>0 && !display)display=id;
    if(display && id<=-20 && id> -2000){
      seeds.set([display-1,-id],row*2);
      row++;
      display=0;
    }
  }
  if(fronts && row!==12)throw Error('Missing Passy room indices');
  return {fronts,seeds,sign:shops.sign,bytes:tags.array.byteLength+shops.signBytes+(fronts?.byteLength??0)+seeds.byteLength,
    dispose(){shops.dispose();day.dispose();}};
}

// The streamed road has no material groups. On non-signal vertices the
// spare horizontal lens coordinate identifies the two coplanar finishes.
const reflectedTraffic=streetTraffic+`
  uniform vec4 carPaint[8];
  uniform mat4 worldToTraffic;
  bool reflectTraffic(vec3 point,vec3 ray,float limit,inout vec3 light){
    if(carCount==0)return false;
    // Keep t in world metres even when the route scales XZ independently of Y.
    point=(worldToTraffic*vec4(point,1.)).xyz;
    ray=mat3(worldToTraffic)*ray;
    float invLength2=1./dot(ray,ray);
    float best=limit;
    for(int i=0;i<carCount;i++){
      vec3 delta=point-carPoses[2*i].xyz;
      vec3 offset=delta+ray*clamp(-dot(delta,ray)*invLength2,0.,best);
      if(dot(offset,offset)>5.76)continue;
      vec4 q=carPoses[2*i+1],paint=carPaint[i];
      vec3 p=chassisVector(q,delta),d=chassisVector(q,ray);
      vec2 body=carBody(p,d),cabin=carCabin(p,d,carPoses[2*i].w);
      if(body.x<=body.y && body.x<best){
        best=body.x;
        vec3 a=p+d*best;
        light=a.y<-.305?vec3(.012):paint.rgb*.55+.012;
        if(abs(a.z)>2.049 && abs(abs(a.x)-.519)<.122 && abs(a.y-.116)<.03){
          light=a.z<0.?vec3(1.,.022,.042)*mix(.22,1.,paint.w):vec3(1.,.91,.72);
        }
      }
      if(cabin.x<=cabin.y && cabin.x<best){
        best=cabin.x;
        light=vec3(.038,.055,.065);
      }
      // Clip the circular cross section to each finite axle slab.
      float speed2=dot(d.yz,d.yz);
      for(int side=0;side<2;side++){
        vec2 span=vec2(0.,best);
        carSlab(span,p.x-(side==0?-.76:.76),d.x,.135);
        if(span.x>span.y)continue;
        for(int axle=0;axle<2;axle++){
          vec2 r=p.yz-vec2(-.358,axle==0?-1.28:1.28)+span.x*d.yz;
          float b=dot(r,d.yz),c=dot(r,r)-.09;
          float disc=b*b-speed2*c;
          if(c>0. && (b>=0. || disc<0.))continue;
          float t=span.x+(c<=0.?0.:c/(-b+sqrt(max(0.,disc))));
          if(t<=span.y && t<best){
            best=t;
            light=vec3(.014,.017,.024);
          }
        }
      }
    }
    return best<limit;
  }
`;

function avenueFilm(material,sky,asphalt){
  const aggregate={value:asphalt?2:1},frontResponse={value:1},frontDetail={value:1};
  const seeds={value:new Float32Array(24)},awning={sign:{value:null},enabled:{value:0}};
  const space={value:new THREE.Matrix4()};
  const carSun={value:true},cars={value:0},poses={value:new Float32Array(64)},paint={value:new Float32Array(32)};
  const wet={value:0},grain=wetGrain(),lots={value:new Float32Array(144)},count={value:0};
  const panorama=!!sky.material?.map;
  const inverse=panorama && new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(
    sky.quaternion.clone().invert()));
  const key=material.customProgramCacheKey(),prepare=material.onBeforeCompile;
  material.customProgramCacheKey=()=>key+'-wet-avenue-4-'+Number(panorama)+Number(!!asphalt);
  material.onBeforeCompile=function(shader,renderer){
    prepare.call(this,shader,renderer);
    shader.uniforms.streetFinish=aggregate;
    if(asphalt)shader.uniforms.streetColour={value:asphalt};
    Object.assign(shader.uniforms,{carSun,carCount:cars,carPoses:poses,carPaint:paint,worldToTraffic:space,avenueWet:wet,avenueSky:{value:panorama?sky.material.map:sky},
      avenueInverse:{value:inverse},avenueGrain:{value:grain},glassCount:count,glassLots:lots});
    lightFronts(shader,frontResponse,frontDetail,seeds,awning);
    shader.fragmentShader=citySkyShader(shader,sky)+reflectedTraffic+`
      uniform bool carSun;
      uniform int streetFinish;
      ${asphalt?'uniform sampler2D streetColour;':''}
      uniform float avenueWet;
      uniform sampler2D avenueGrain;
      ${panorama?'uniform sampler2D avenueSky; uniform mat3 avenueInverse;':'uniform vec3 avenueSky;'}
    `+shader.fragmentShader.replace('#include <lights_fragment_end>',`
      #include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
        if(carSun && carCount>0 && stopUV.y==0. && stopUV.x>.49 &&
            dot(normal,viewMatrix[1].xyz)>.999 && any(greaterThan(reflectedLight.directDiffuse,vec3(0.)))){
          vec3 point=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
          vec3 sun=transformDirectionByInverseViewMatrix(directionalLights[0].direction,viewMatrix);
          float visibility=trafficVisibility((worldToTraffic*vec4(point,1.)).xyz,
            normalize(mat3(worldToTraffic)*sun));
          reflectedLight.directDiffuse*=visibility;
          reflectedLight.directSpecular*=visibility;
        }
      #endif
    `).replace('#include <opaque_fragment>',`
      vec3 roadPoint=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
      vec2 roadDx=dFdx(roadPoint.xz),roadDy=dFdy(roadPoint.xz);
      // Vertical slab sides share some of the asphalt's top vertices.
      if(stopUV.y==0. && stopUV.x>.49 &&
          abs(dot(normal,viewMatrix[1].xyz))>.999 && cameraPosition.y>roadPoint.y){
        vec3 fine=textureGrad(avenueGrain,roadPoint.xz/7.,roadDx/7.,roadDy/7.).rgb-.5;
        vec3 broad=textureGrad(avenueGrain,roadPoint.zx/39.,roadDx.yx/39.,roadDy.yx/39.).rgb-.5;
        if(streetFinish>0){
          float grit=.70*fine.z+.40*broad.z+.25*fine.y;
          ${asphalt?`
          if(streetFinish==2){
            vec2 scale=vec2(.25,-.25);
            vec3 tile=textureGrad(streetColour,roadPoint.xz*scale,roadDx*scale,roadDy*scale).rgb;
            // Relative linear brightness, retaining the municipal road palette.
            grit=clamp(dot(tile,vec3(.213,.715,.072))/.112-1.,-.8,1.3)+.25*broad.z;
          }
          `:''}
          if(stopUV.x>.75){
            outgoingLight*=1.+.69*grit;
          }else{
            float wear=smoothstep(.35,.8,-grit+.18*fine.x);
            outgoingLight*=clamp(.95+.16*grit-.58*wear,.2,1.06);
          }
        }
        if(avenueWet>0.){
          vec2 tilt=(.075*fine.xy+.035*broad.xy)*(1.-.4*avenueWet);
          vec3 up=normalize(vec3(tilt.x,1.,tilt.y));
          vec3 eye=normalize(cameraPosition-roadPoint);
          vec3 ray=reflect(-eye,up);
          ${panorama?`
          vec3 dome=avenueInverse*ray;
          vec2 uv=vec2(atan(dome.z,-dome.x)/(2.*PI),.5+asin(clamp(dome.y,0.,1.))/PI);
          float level=5.-2.*avenueWet;
          vec3 light=cloudSky(textureLod(avenueSky,uv,level).rgb,uv,level);
          `:'vec3 light=avenueSky;'}
          float coverage=smoothstep(0.,.12,ray.y);
          vec4 hit=frontHit(roadPoint,ray);
          if(hit.z>=0.){
            light=reflectedFront(hit,ray,.004*hit.w,light);
            coverage=1.;
          }
          if(reflectTraffic(roadPoint,ray,hit.w,light))coverage=1.;
          float f=.0204+.9796*pow(1.-clamp(dot(up,eye),0.,1.),5.);
          float film=avenueWet*clamp(.85+.24*broad.z+.16*fine.z,0.,1.);
          float absorption=stopUV.x>.75?.37:.16;
          outgoingLight=mix(outgoingLight*(1.-absorption*film),light,film*f*coverage);
        }
      }
      #include <opaque_fragment>
    `);
  };
  let bound;
  return {wet,grain,count,cars,carSun,aggregate,frontResponse,frontDetail,awning,
    resetCars(world){
      cars.value=0;
      if(world)space.value.copy(world).invert();
    },
    placeCar(model,tint,braking,profile=0){
      const i=cars.value++,q=model.quaternion;
      model.position.toArray(poses.value,8*i);
      poses.value[8*i+3]=profile;
      poses.value[8*i+4]=-q.x;
      poses.value[8*i+5]=-q.y;
      poses.value[8*i+6]=-q.z;
      poses.value[8*i+7]=q.w;
      tint.toArray(paint.value,4*i);
      paint.value[4*i+3]=Number(braking);
    },
    bind(value,pages){
      const block=pages.find(m=>m.visible && m.userData.finish?.fronts)?.userData.finish;
      const fronts=block?.fronts;
      if(bound===fronts && value===wet.value)return false;
      if(fronts && fronts!==bound){
        lots.value.set(fronts);
        if(block.seeds)seeds.value.set(block.seeds);
        else seeds.value.fill(0);
      }
      awning.sign.value=block?.sign??null;
      awning.enabled.value=block?.sign?1:0;
      bound=fronts;
      count.value=fronts?12:0;
      wet.value=value;
      return true;
    }
  };
}

// The palette shares the front corners with the box sides. Replay only
// the four lenses through the same face selection as the detailed visit.
export function cityPassyFinish(mesh,height,object,sky,asphalt){
  if(object==='visual/Passy-blocks')return cityShopFinish(mesh,height,sky);
  const g=mesh.geometry,{position,color}=g.attributes,order=g.index.array;
  const faces=[],corners=[];
  for(let i=0;i<order.length;i+=3){
    const rgb=colour(color,order[i]);
    if(rgb!==0xd61006 && rgb!==0x051f10)continue;
    if(order[i]!==order[i+3] || order[i+2]!==order[i+4] ||
       ![1,2,5].every(k=>colour(color,order[i+k])===rgb))throw Error('Invalid Passy lens');
    faces.push(i);
    for(const k of [0,1,2,5])corners.push(order[i+k]);
    i+=3;
  }
  if(faces.length!==24)throw Error('Missing Passy lenses');
  const lenses=new THREE.BufferGeometry();
  for(const attr of [position,color]){
    const copy=new THREE.BufferAttribute(new Float32Array(3*corners.length),3);
    corners.forEach((v,j)=>copy.copyAt(j,attr,v));
    lenses.setAttribute(attr===position?'position':'color',copy);
  }
  if(!stopFaces(lenses))throw Error('Invalid Passy signal orientation');
  const local=lenses.attributes.stopFace.array;
  const count=position.count+16;
  const tags=new Int8Array(count*2);
  const deckY=height-.65-mesh.position.y;
  if(sky)for(let i=0;i<position.count;i++){
    if(Math.abs(position.getY(i)-deckY)>.001)continue;
    const rgb=colour(color,i);
    if(rgb===0x1e2022 || rgb===0xd6cdb1)tags[i*2]=rgb===0x1e2022?127:64;
  }
  for(const key of ['position','color']){
    const source=g.attributes[key],expanded=new THREE.BufferAttribute(new Float32Array(3*count),3);
    expanded.array.set(source.array);
    g.setAttribute(key,expanded);
  }
  const index=Array.from(order);
  let next=position.count;
  for(const [f,start] of faces.entries()){
    const y=local[8*f+1];
    if(y===-127 || y===0){
      for(let j=0;j<4;j++)tags[2*corners[f*4+j]+1]=y;
      continue;
    }
    for(let j=0;j<4;j++){
      const v=corners[f*4+j];
      g.attributes.position.copyAt(next+j,position,v);
      g.attributes.color.copyAt(next+j,color,v);
    }
    tags.set(local.subarray(8*f,8*f+8),2*next);
    for(const [k,j] of [0,1,2,0,2,3].entries())index[start+k]=next+j;
    next+=4;
  }
  if(next!==count)throw Error('Invalid Passy signal faces');
  g.setIndex(index);
  g.setAttribute('stopFace',new THREE.BufferAttribute(tags,2,true));
  const day=mesh.material.clone();
  const walk={value:false};
  stopFigures(day,walk);
  mesh.material=day;
  const film=sky && avenueFilm(day,sky,asphalt);
  return {bytes:tags.byteLength+(film?.grain.image.data.byteLength??0),walk,deckY,film,
    dispose(){film?.grain.dispose();day.dispose();g.deleteAttribute('stopFace');}};
}

// A fixed sun only needs one view of the static street. Keep its projection
// independent of the bridge map and of the visitor's changing camera.
export function cityPassySun(renderer,sunlight){
  const map=cityBlockDepth(renderer,512);
  const sun=sunlight.clone().normalize();
  const {depth,projection,enabled}=map;
  const materials=new WeakSet();
  function install(material,casters){
    if(materials.has(material) || !(material.isMeshLambertMaterial || material.isMeshStandardMaterial))return;
    materials.add(material);
    const key=material.customProgramCacheKey(),prepare=material.onBeforeCompile;
    material.customProgramCacheKey=()=>key+'-passy-sun-1'+(casters?.map?'-crowd':casters?'-walkers':'');
    material.onBeforeCompile=function(shader,gl){
      prepare.call(this,shader,gl);
      if(casters)projectCapsules(shader,casters,true);
      Object.assign(shader.uniforms,{blockDepth:depth,blockProjection:projection,blockEnabled:enabled});
      shader.fragmentShader='#define PASSY_BLOCK_SUN\n'+blockVisibilityGLSL+shader.fragmentShader.replace('#include <lights_fragment_end>',`
        #include <lights_fragment_end>
        if(blockEnabled>0.){
          vec3 worldPoint=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
          vec3 offset=transformDirectionByInverseViewMatrix(normal,viewMatrix)*.085;
          float visibleSun=blockVisibility(worldPoint+offset);
          reflectedLight.directDiffuse*=visibleSun;
          reflectedLight.directSpecular*=visibleSun;
        }
      `);
    };
  }
  map.install=install;
  map.bind=pages=>map.cast(pages,sun);
  return map;
}

const blockVisibilityGLSL=`
        uniform sampler2D blockDepth;
        uniform mat4 blockProjection;
        uniform float blockEnabled;
        float blockVisibility(vec3 point){
          vec3 uv=(blockProjection*vec4(point,1.)).xyz*.5+.5;
          if(any(lessThan(uv,vec3(0.))) || any(greaterThan(uv,vec3(1.))))return 1.;
          vec2 size=vec2(textureSize(blockDepth,0)),pixel=uv.xy*size-.5;
          vec2 a=(floor(pixel)+.5)/size,b=a+1./size;
          vec4 z=vec4(texture(blockDepth,a).r,texture(blockDepth,vec2(b.x,a.y)).r,
                      texture(blockDepth,vec2(a.x,b.y)).r,texture(blockDepth,b).r);
          vec4 lit=step(vec4(uv.z-.0004),z);
          vec2 f=fract(pixel);
          return mix(mix(lit.x,lit.y,f.x),mix(lit.z,lit.w,f.x),f.y);
        }
      `;
const rainVisibilityGLSL=blockVisibilityGLSL.replaceAll('block','rain');

function cityBlockDepth(renderer,height){
  const width=2048,direction=new THREE.Vector3();
  let source,target,passes=0;
  const depth={value:null},projection={value:new THREE.Matrix4()},enabled={value:0};
  const eye=new THREE.OrthographicCamera();
  const caster=new THREE.MeshBasicMaterial({side:THREE.DoubleSide,colorWrite:false});
  function release(){
    enabled.value=0;
    depth.value=null;
    target?.dispose();
    target=source=undefined;
  }
  function cast(pages,upstream){
    const block=pages.find(m=>m.visible && m.userData.finish?.fronts);
    if(block===source && (!block || direction.equals(upstream)))return false;
    release();
    if(!block)return true;
    direction.copy(upstream);
    const frame=block.userData.finish.fronts;
    const axis=new THREE.Vector3(frame[2],0,frame[3]);
    eye.up.crossVectors(direction,axis).normalize();
    block.updateWorldMatrix(true,false);
    const centre=new THREE.Vector3().setFromMatrixPosition(block.matrixWorld);
    eye.position.copy(centre).addScaledVector(direction,300);
    eye.lookAt(centre);
    eye.updateMatrixWorld();
    const transform=new THREE.Matrix4().multiplyMatrices(eye.matrixWorldInverse,block.matrixWorld);
    const box=new THREE.Box3(),point=new THREE.Vector3(),p=block.geometry.attributes.position;
    for(let i=0;i<p.count;i++)box.expandByPoint(point.fromBufferAttribute(p,i).applyMatrix4(transform));
    box.expandByScalar(1);
    Object.assign(eye,{left:box.min.x,right:box.max.x,bottom:box.min.y,top:box.max.y,
      near:-box.max.z,far:-box.min.z+50});
    eye.updateProjectionMatrix();
    projection.value.multiplyMatrices(eye.projectionMatrix,eye.matrixWorldInverse);
    // A render list retains its last mesh while its scene is live.
    const scene=new THREE.Scene(),proxy=new THREE.Mesh(block.geometry,caster);
    proxy.matrixAutoUpdate=false;
    proxy.matrix.copy(block.matrixWorld);
    scene.add(proxy);
    const prior=renderer.getRenderTarget();
    target=new THREE.WebGLRenderTarget(width,height,{format:THREE.RedFormat,
      depthTexture:new THREE.DepthTexture(width,height)});
    try{
      renderer.setRenderTarget(target);
      renderer.render(scene,eye);
      passes++;
    }finally{
      renderer.setRenderTarget(prior);
      scene.remove(proxy);
    }
    source=block;
    depth.value=target.depthTexture;
    enabled.value=1;
    return true;
  }
  return {cast,direction,projection,enabled,depth,release,get passes(){return passes;},
    dispose(){release();caster.dispose();}};
}

// Both palette pages use the same world projection, including the strip
// ending at the shops. The drawing origin of each page is different.
export function cityPaving(acquire,renderer){
  const wet={value:0},strength={value:1};
  const cover=cityBlockDepth(renderer,256);
  function install(material,texture){
    const key=material.customProgramCacheKey(),prepare=material.onBeforeCompile;
    material.customProgramCacheKey=()=>key+'-city-paving-2';
    material.onBeforeCompile=function(shader,renderer){
      prepare.call(this,shader,renderer);
      Object.assign(shader.uniforms,{walkTile:{value:texture},walkWet:wet,walkFinish:strength,
        rainDepth:cover.depth,rainProjection:cover.projection,rainEnabled:cover.enabled});
      shader.vertexShader='varying vec3 walkWorld;\n'+shader.vertexShader.replace('#include <project_vertex>',`
        #include <project_vertex>
        walkWorld=(modelMatrix*vec4(transformed,1.)).xyz;
      `);
      shader.fragmentShader=rainVisibilityGLSL+`
        varying vec3 walkWorld;
        uniform sampler2D walkTile;
        uniform float walkWet,walkFinish;
      `+shader.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        vec2 walkXZ=walkWorld.xz;
        vec2 walkUV=walkXZ*vec2(.25,-.25);
        vec2 walkDx=dFdx(walkUV),walkDy=dFdy(walkUV);
        // Keep the paving courses parallel to the average street heading.
        vec2 slab=mat2(.65,.76,-.76,.65)*walkXZ/vec2(.92,.56);
        vec2 footprint=max(fwidth(slab),vec2(.0001));
        vec3 code=vColor.rgb*255.;
        if(walkFinish>0. && (all(lessThan(abs(code-vec3(112.,102.,88.)),vec3(.5))) ||
                             all(lessThan(abs(code-vec3(97.,88.,75.)),vec3(.5))))){
          vec3 tile=textureGrad(walkTile,walkUV,walkDx,walkDy).rgb;
          vec3 finish=mix(vec3(1.),tile/vec3(.199,.166,.114),.5);
          slab.x+=.5*mod(floor(slab.y),2.);
          vec2 edge=.5-abs(fract(slab)-.5);
          vec2 width=vec2(.006,.009);
          vec2 joint=clamp((edge+width)/footprint+.5,0.,1.)-clamp((edge-width)/footprint+.5,0.,1.);
          float seam=max(joint.x,joint.y)*(1.-smoothstep(.2,.6,max(footprint.x,footprint.y)));
          float water=walkWet;
          if(rainEnabled>0. && water>0.)water*=rainVisibility(walkWorld+vec3(0.,.2,0.));
          finish*=(1.-.52*seam)*(1.-.37*water);
          diffuseColor.rgb*=mix(vec3(1.),finish,walkFinish);
        }
      `);
    };
  }
  return {acquire,wet,strength,install,cover};
}

// A static tile wraps around the eye in the plane normalised to y=0.
// Each column stays on one upstream ray even when the viewer moves.
export function cityShower(scene,cover){
  const seeds=[];
  const noise=(x,z,salt)=>{
    const h=Math.sin(x*127.1+z*311.7+salt)*43758.5453123;
    return h-Math.floor(h);
  };
  for(let z=0;z<23;z++)for(let x=0;x<23;x++){
    const seed=[(x+noise(x,z,1))*.95,noise(x,z,3)*8,(z+noise(x,z,2))*.95];
    seeds.push(...seed,...seed);
  }
  const count=seeds.length/3,geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(seeds,3));
  const uniforms={rainDepth:cover.depth,rainProjection:cover.projection,
    upstream:{value:cover.direction},seconds:{value:0},strength:{value:0}};
  const material=new THREE.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,
    vertexShader:`
      uniform vec3 upstream;
      uniform float seconds;
      varying vec3 drop;
      varying float fade;
      void main(){
        vec2 slope=upstream.xz/upstream.y;
        vec2 eye=cameraPosition.xz-slope*cameraPosition.y;
        vec2 offset=mod(position.xz-eye+10.925,21.85)-10.925;
        float dy=mod(position.y-seconds*6.4-cameraPosition.y+2.,8.)-2.;
        float tail=float(gl_VertexID%2);
        dy+=tail*.18;
        drop=cameraPosition+vec3(offset.x,dy,offset.y);
        drop.xz+=slope*dy;
        float d=length(offset);
        fade=(1.-smoothstep(8.,10.9,d))*smoothstep(.45,1.3,d)*(1.-.75*tail);
        gl_Position=projectionMatrix*viewMatrix*vec4(drop,1.);
      }
    `,
    fragmentShader:rainVisibilityGLSL+`
      uniform float strength;
      varying vec3 drop;
      varying float fade;
      void main(){
        if(rainVisibility(drop)<.5)discard;
        gl_FragColor=vec4(.48,.65,.77,fade*strength);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  const mesh=new THREE.LineSegments(geometry,material);
  mesh.name='Passy shower';
  // A cached river reflection must not retain an old shower.
  mesh.onBeforeRender=renderer=>geometry.setDrawRange(0,renderer.getRenderTarget()?0:count);
  mesh.visible=mesh.frustumCulled=false;
  scene.add(mesh);
  function bind(camera,frame,reduced,fronts){
    mesh.visible=false;
    if(reduced || !fronts || !cover.enabled.value || !(frame?.rainMmH>0))return;
    // Keep this street's shelter field out of the bridge and courtyard.
    let distance=Infinity;
    for(let i=0;i<fronts.length;i+=12){
      const x=camera.position.x-fronts[i],z=camera.position.z-fronts[i+1];
      const u=fronts[i+2],v=fronts[i+3],along=x*u+z*v;
      distance=Math.min(distance,Math.hypot(Math.max(-along,along-fronts[i+4],0),z*u-x*v));
    }
    if(distance>=28)return;
    uniforms.seconds.value=frame.seconds;
    uniforms.strength.value=.55*Math.min(1,frame.rainMmH/12)*Math.min(1,(28-distance)/8);
    mesh.visible=true;
  }
  return {mesh,bind,dispose(){mesh.removeFromParent();geometry.dispose();material.dispose();}};
}
