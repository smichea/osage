// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';

const columns=193,rows=65;

// Normalized projected solid angle. The receiver touches the lower edge
// plane. A side wall sees the same aperture rotated by a quarter turn.
function factor(d,t,width,height) {
  const edge=r=>d*(Math.atan(width*t/r)+Math.atan(width*(1-t)/r))/r;
  return (edge(d)-edge(Math.hypot(d,height)))/(2*Math.PI);
}

export function passageTable(width,height,length) {
  const data=new Uint8Array(columns*rows*2);
  for(let j=0;j<rows;j++) for(let i=0;i<columns;i++) {
    const d=Math.max(1e-6,length*i/(columns-1)),t=j/(rows-1),k=2*(j*columns+i);
    data[k]=Math.round(510*factor(d,t,width,height));
    data[k+1]=Math.round(510*factor(d,t,height,width));
  }
  const map=new T.DataTexture(data,columns,rows,T.RGFormat);
  map.minFilter=map.magFilter=T.LinearFilter;
  map.needsUpdate=true;
  return map;
}

// courtyard_dressing.py uses the same stagger and longitudinal U for both finishes.
// R points toward the brighter street-facing bevel, G holds grain and joint shade.
export function passageRelief() {
  const size=256,data=new Uint8Array(size*size*2);
  let seed=127;
  for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
    const u=(x+((y>>6)&1)*32)&63,v=y&63;
    const edge=Math.min(u,63-u,v,63-v);
    const bevel=(u===2 || u===3?1:u===60 || u===61?-1:0);
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const grain=(seed/4294967296-.5);
    const k=2*(y*size+x);
    data[k]=Math.round(128+112*bevel*Number(v>=2 && v<62)+24*grain);
    data[k+1]=Math.round(196+34*grain-(edge<2?71:edge===2?18:0));
  }
  const map=new T.DataTexture(data,size,size,T.RGFormat);
  map.wrapS=map.wrapT=T.RepeatWrapping;
  map.magFilter=T.LinearFilter;
  map.minFilter=T.LinearMipmapLinearFilter;
  map.generateMipmaps=true;
  map.needsUpdate=true;
  return map;
}

// The two authored maps are opaque sRGB with unit base colour.
export function meanReflectance(data) {
  const linear=Float64Array.from({length:256},(_,i)=>{
    const x=i/255;
    return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
  });
  const sum=new T.Vector3();
  for(let i=0;i<data.length;i+=4) {
    sum.x+=linear[data[i]];
    sum.y+=linear[data[i+1]];
    sum.z+=linear[data[i+2]];
  }
  return sum.multiplyScalar(4/data.length);
}

// Uniform diffuse mixing. The two sides of a closed door belong to
// separate enclosures, each with a single opening and one solid end.
export function bounce(width,height,length,floor,lining,closed) {
  const cap=width*height,paving=width*length;
  const walls=(width+2*height)*length+(closed?cap:0);
  const p=(closed?1:2)*cap/(2*cap+2*(width+height)*length);
  const rho=floor.clone().lerp(lining,walls/(paving+walls));
  const balance=r=>r*p/(1-r*(1-p));
  return new T.Vector3(balance(rho.x),balance(rho.y),balance(rho.z));
}

const indoorResponse=`
  uniform vec3 passageThrough,passageStreet,passageCourt;
  uniform float passageOpen;
  vec3 passageDiffuse(vec3 indirect,float visible,float depthP) {
    vec3 bounced=mix(depthP>0.?passageCourt:passageStreet,passageThrough,passageOpen);
    return indirect*mix(bounced,vec3(1.),clamp(visible,0.,1.));
  }
`;

function yardMap({origin,span,opening,pixels,slope},sunSlope,signal) {
  if(!Array.isArray(origin) || origin.length!==2 || !origin.every(Number.isFinite) ||
     ![span,opening,slope].every(Number.isFinite) || span<=0 || opening<=0 || opening>=.5 ||
     slope<=0 || typeof pixels!=='string' || pixels.length!==5464) throw Error('Invalid courtyard sky');
  const bytes=atob(pixels);
  if(bytes.length!==4096) throw Error('Invalid courtyard sky size');
  if(!(sunSlope>slope)) return;
  // Extend one texel under the walls so the exterior code cannot bleed
  // onto the paving when a bilinear footprint straddles the boundary.
  const source=Uint8Array.from(bytes,c=>c.charCodeAt(0));
  const padded=source.slice();
  for(let i=0;i<source.length;i++) {
    if(source[i]===255) continue;
    if(source[i]>50 || i%64<2 || i%64>61 || i<128 || i>=3968) throw Error('Invalid courtyard sky border');
    for(const delta of [-65,-64,-63,-1,1,63,64,65]) {
      if(source[i+delta]===255) padded[i+delta]=Math.min(padded[i+delta],source[i]);
    }
  }
  const map=new T.DataTexture(padded,64,64,T.RedFormat);
  map.minFilter=map.magFilter=T.LinearFilter;
  map.needsUpdate=true;
  signal.addEventListener('abort',()=>map.dispose(),{once:true});
  // Uniform mixing with an illustrative mean diffuse wall reflectance.
  const rho=.55;
  return {courtSkyMap:{value:map},courtSkyGain:{value:1},
    courtBox:{value:new T.Vector4(...origin,span,rho*opening/(1-rho*(1-opening)))}};
}

// Match the texel centres and outside fade of the paving shader.
function yardStops(yard,x,z) {
  const box=yard.courtBox.value,bytes=yard.courtSkyMap.value.image.data;
  const u=(x-box.x)*64/box.z-.5,v=(z-box.y)*64/box.z-.5;
  if(u<0 || v<0 || u>=63 || v>=63) return 0;
  const i=Math.floor(u),j=Math.floor(v),k=64*j+i;
  const row=offset=>T.MathUtils.lerp(bytes[offset],bytes[offset+1],u-i);
  const code=T.MathUtils.lerp(row(k),row(k+64),v-j);
  const response=box.w+(1-box.w)*Math.min(.1,code/2540);
  return (1-T.MathUtils.smoothstep(code,50,255))*Math.min(2,-.5*Math.log2(response));
}

// The authored frame and shutters still occlude the opaque pane.
const casements=`
  varying vec2 roomUV;
  uniform float roomDepth;
  vec3 casement(vec3 glass,vec3 world,vec3 outward,float footprint) {
    float id=floor(roomUV.y*.5);
    vec2 p=vec2(roomUV.x,roomUV.y-2.*id);
    vec3 ray=normalize(world-cameraPosition);
    float facing=max(.03,-dot(ray,outward));
    vec2 slope=vec2(dot(ray,cross(vec3(0.,1.,0.),outward)),ray.y)*roomDepth/facing;
    vec2 extent=vec2(1.48,1.42);
    vec2 origin=p-vec2(0.,.50);
    vec2 travel=(extent-sign(slope)*origin)/max(abs(slope),vec2(.0001));
    float stop=min(travel.x,travel.y);
    float seed=fract(id*.618034);
    vec3 paint=mix(vec3(.64,.42,.29),vec3(.30,.46,.49),seed);
    vec2 rear=origin+2.7*slope;
    float aa=max(.003,footprint/facing);
    vec2 frame=abs(rear-vec2(seed-.5,.09))-vec2(.39,.28);
    float border=max(frame.x,frame.y);
    vec3 printColour=mix(vec3(.13,.25,.27),vec3(.68,.47,.23),smoothstep(.0,.08,rear.y));
    vec3 picture=mix(printColour,vec3(.09,.065,.044),smoothstep(-.05-aa,-.05+aa,border));
    vec3 back=mix(picture,paint,smoothstep(-aa,aa,border))*.36;
    vec3 side=paint*(travel.x<travel.y?.62:.44);
    vec3 room=mix(side,back,smoothstep(2.7-aa,2.7+aa,stop));
    vec2 cloth=p+.16*slope;
    float fold=cos(cloth.x*86.+seed*6.);
    float edge=abs(cloth.x+.05*(seed-.5))-(.12+.21*seed+.04*cloth.y);
    float curtain=smoothstep(-aa,aa,edge)*(1.-smoothstep(.48-aa,.48+aa,abs(cloth.x)));
    vec3 linen=vec3(.76,.65,.49)*(.81+.19*fold*(1.-smoothstep(.012,.06,aa)));
    room=mix(room,linen,curtain);
    float reflection=.14+.78*pow(1.-clamp(facing,0.,1.),5.);
    return mix(room,glass,reflection);
  }
`;

export const courtIntersection=`
  uniform vec4 courtEdges[10];
  uniform float courtTop;
  vec4 courtHit(vec3 eye,vec3 ray) {
    vec4 hit=vec4(1e4,0.,0.,0.);
    for(int i=0;i<10;i++) {
      vec4 edge=courtEdges[i];
      vec2 from=edge.xy-eye.xz;
      float det=dot(ray.xz,vec2(edge.w,-edge.z));
      if(abs(det)<1e-6) continue;
      float t=dot(from,vec2(edge.w,-edge.z))/det;
      float u=dot(from,vec2(ray.z,-ray.x))/det;
      if(t>.001 && t<hit.x && u>=0. && u<=1.)
        hit=vec4(t,u,length(edge.zw),eye.y+t*ray.y);
    }
    if(hit.z==0. || hit.w<0. || hit.w>courtTop) return vec4(0.);
    return hit;
  }
`;

const courtReflection=courtIntersection+`
  uniform float mirrorGain;
  vec3 reflectedCourt(vec3 original,vec3 positionYard,vec3 outward,float pixel) {
    vec3 incoming=normalize(positionYard-cameraPosition);
    vec3 local=positionYard-vec3(courtBox.x,courtHeight.x,courtBox.y);
    vec4 hit=courtHit(local,reflect(incoming,outward));
    if(hit.x==0. || hit.x>100.) return original;
    float bays=max(1.,floor(hit.z/2.25));
    float x=abs(fract(hit.y*bays)-.5)*hit.z/bays;
    float y=mod(hit.w,3.12)-.985;
    float aa=clamp(pixel*(1.+hit.x/max(.1,length(positionYard-cameraPosition))),.012,.22);
    vec3 colour=vec3(.72,.60,.45);
    if(hit.z>=2. && hit.w<21.84) {
      float shutter=max(abs(x-.685)-.135,abs(y-.59)-.635);
      float frame=max(x-.535,abs(y-.59)-.71);
      float pane=max(x-.403,abs(y-.59)-.59);
      float rail=min(abs(y-.445),abs(y-.825));
      pane=max(pane,max(.023-x,.017-rail));
      colour=mix(colour,vec3(.15,.26,.21),1.-smoothstep(-aa,aa,shutter));
      colour=mix(colour,vec3(.85,.76,.59),1.-smoothstep(-aa,aa,frame));
      colour=mix(colour,vec3(.12,.19,.22),1.-smoothstep(-aa,aa,pane));
    }
    float light=mix(courtBox.w,.82,smoothstep(0.,courtHeight.y,hit.w));
    float fresnel=.04+.96*pow(1.-clamp(-dot(incoming,outward),0.,1.),5.);
    return mix(original,colour*light,fresnel*mirrorGain*roomGain*(1.-smoothstep(.035,.1,pixel)));
  }
`;

function mirrorUniforms(sky) {
  const ring=sky.ring;
  if(!ring) return;
  if(!Array.isArray(ring) || ring.length!==10 ||
     !ring.every(p=>Array.isArray(p) && p.length===2 &&
       p.every((v,i)=>Number.isFinite(v) && v>=sky.origin[i] && v<=sky.origin[i]+sky.span)))
    throw Error('Invalid courtyard reflection boundary');
  const edges=ring.map(([x,z],i)=>{
    const [u,v]=ring[(i+1)%ring.length];
    if(Math.hypot(u-x,v-z)<.01) throw Error('Degenerate courtyard edge');
    return new T.Vector4(x-sky.origin[0],z-sky.origin[1],u-x,v-z);
  });
  return {courtEdges:{value:edges},courtTop:{value:sky.height},mirrorGain:{value:1}};
}

function wallFinish(yard,limit,signal,mirror) {
  const clones=new WeakMap();
  const courtHeight={value:limit},courtWallGain={value:1};
  const roomGain={value:1},roomDepth={value:1};
  function shade(base,trim=false) {
    if(clones.has(base)) return clones.get(base);
    const material=base.clone(),prior=base.onBeforeCompile,key=base.customProgramCacheKey();
    material.customProgramCacheKey=()=>key+(trim?(mirror?'-court-mirror-1':'-court-glass-1'):'-court-wall-1');
    material.onBeforeCompile=function(shader,renderer) {
      prior.call(this,shader,renderer);
      Object.assign(shader.uniforms,yard,{courtHeight,courtWallGain});
      if(trim) {
        Object.assign(shader.uniforms,{roomGain,roomDepth},mirror);
        shader.vertexShader='varying vec2 roomUV;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
          #include <begin_vertex>
          roomUV=uv;
        `);
        shader.fragmentShader=casements+shader.fragmentShader.replace('#include <normal_fragment_maps>',`
          #include <normal_fragment_maps>
          float pixel=max(fwidth(roomUV.x),fwidth(roomUV.y));
          if(roomUV.y>1. && pixel<.1 && roomGain>0.) {
            vec3 outward=inverseTransformDirection(normal,viewMatrix);
            vec3 room=casement(diffuseColor.rgb,yardPosition,outward,pixel);
            diffuseColor.rgb=mix(diffuseColor.rgb,room,roomGain*(1.-smoothstep(.035,.1,pixel)));
          }
        `);
      }
      shader.vertexShader='varying vec3 yardPosition;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        yardPosition=(modelMatrix*vec4(position,1.)).xyz;
      `);
      shader.fragmentShader=`
        varying vec3 yardPosition;
        uniform vec4 courtBox;
        uniform sampler2D courtSkyMap;
        uniform vec2 courtHeight;
        uniform float courtWallGain;
        ${trim?'uniform float roomGain;':''}
        ${trim && mirror?courtReflection:''}
      `+shader.fragmentShader.replace('#include <opaque_fragment>',`
        vec2 uvYard=(yardPosition.xz-courtBox.xy)/courtBox.z;
        float elevation=(yardPosition.y-courtHeight.x)/courtHeight.y;
        float skyCode=texture2D(courtSkyMap,uvYard).r*255.;
        float weight=(1.-smoothstep(50.,255.,skyCode))*(1.-smoothstep(.0,1.,elevation));
        outgoingLight=mix(outgoingLight,outgoingLight*courtBox.w,weight*courtWallGain);
        ${trim && mirror?`
          if(roomUV.y>1. && pixel<.1 && mirrorGain>0.)
            outgoingLight=reflectedCourt(outgoingLight,yardPosition,inverseTransformDirection(normal,viewMatrix),pixel);
        `:''}
        #include <opaque_fragment>
      `);
    };
    signal.addEventListener('abort',()=>material.dispose(),{once:true});
    clones.set(base,material);
    return material;
  }
  return {shade,courtWallGain,courtHeight,roomGain,roomDepth,mirror};
}

// The municipal camera and actor roots share local coordinates. Bone
// positions, like the paving receiver, are in projected world coordinates.
export function playerContacts() {
  const links=new Float32Array(32),joints=new WeakMap(),point=new T.Vector3();
  return {value:links,update(walkers,camera) {
    let first,second,near=35*35,far=near;
    walkers.forEachPlayer((_name,{instance})=>{
      if(!instance.root.visible) return;
      const d=instance.root.position.distanceToSquared(camera.position);
      if(d<near) {second=first;far=near;first=instance;near=d;}
      else if(d<far) {second=instance;far=d;}
    });
    links.fill(0);
    for(const [index,model] of [first,second].entries()) {
      if(!model) break;
      let bones=joints.get(model);
      if(!bones) {
        bones=['foot_l','ball_l','foot_r','ball_r'].map(name=>model.body.getObjectByName(name));
        joints.set(model,bones);
      }
      if(bones.some(b=>!b)) continue;
      bones.forEach((bone,i)=>{
        const k=index*16+i*4;
        bone.getWorldPosition(point).toArray(links,k);
        links[k+3]=1;
      });
    }
  }};
}

const contactShader=`
  uniform vec4 shoeLinks[8];
  varying vec3 pavingWorld;
  float shoeShade(vec3 p) {
    float shade=0.;
    for(int i=0;i<8;i+=2) {
      if(shoeLinks[i].w==0.) break;
      vec3 a=shoeLinks[i].xyz,b=shoeLinks[i+1].xyz;
      float gap=min(a.y,b.y)-p.y;
      if(gap<-.04 || gap>=.22) continue;
      vec2 axis=b.xz-a.xz;
      float span=length(axis);
      if(span<.001) continue;
      axis/=span;
      vec2 offset=p.xz-.5*(a.xz+b.xz);
      vec2 uv=vec2(dot(offset,axis)/(.115+.5*span),dot(offset,vec2(axis.y,-axis.x))/.115);
      float size=smoothstep(0.,.15,.22-gap);
      shade=max(shade,.32*size*(1.-smoothstep(0.,size,length(uv))));
    }
    return shade;
  }
`;

export function passageLight(recipe,project,signal,measure,sky,sunSlope,contacts) {
  const [outside,inside]=recipe.rooms;
  const [x,y,z]=inside.origin_m;
  const [half,height,depth]=inside.bounds_m[1],street=-outside.bounds_m[0][2];
  const yaw=inside.yaw_deg*Math.PI/180;
  const {xz:[u,v],feet}=project({x,y,z});
  const {xz:[a,b]}=project({x:x+Math.sin(yaw),y,z:z+Math.cos(yaw)});
  const scale2=(a-u)**2+(b-v)**2;
  const yard=sky && yardMap(sky,sunSlope,signal);
  const walls=yard && sky.building && Number.isFinite(sky.height) && sky.height>0 &&
    wallFinish(yard,new T.Vector2(feet,sky.height*(1-sky.slope/sunSlope)),signal,mirrorUniforms(sky));
  const actorYard=walls && {courtSkyMap:yard.courtSkyMap,courtBox:yard.courtBox,
    courtHeight:walls.courtHeight,courtSkin:{value:1}};
  const table=passageTable(2*half,height,street+depth);
  const uniforms={
    passageMap:{value:table},passageDetail:{value:null},passageReliefGain:{value:1},passageSkin:{value:1},passageOpen:{value:1},
    passageThrough:{value:new T.Vector3()},passageStreet:{value:new T.Vector3()},passageCourt:{value:new T.Vector3()},
    passageOrigin:{value:new T.Vector3(u,feet,v)},
    passageAxis:{value:new T.Vector2((a-u)/scale2,(b-v)/scale2)},
    passageBox:{value:new T.Vector4(half,height,street,depth)}
  };
  signal.addEventListener('abort',()=>{table.dispose();uniforms.passageDetail.value?.dispose();},{once:true});
  function compile(shader) {
    if(contacts && this.userData.passageShade) {
      shader.uniforms.shoeLinks=contacts;
      shader.defines={...shader.defines,COURT_SHOES:1};
    }
    if(yard && this.userData.passageShade) {
      Object.assign(shader.uniforms,yard);
      shader.defines={...shader.defines,COURT_SKY:1};
    }
    shader.uniforms.passageShade={value:this.userData.passageShade};
    Object.assign(shader.uniforms,uniforms);
    shader.vertexShader=`
      varying vec3 passagePoint;
      #ifdef COURT_SHOES
        varying vec3 pavingWorld;
      #endif
      #ifdef COURT_SKY
        varying vec2 courtUV;
        uniform vec4 courtBox;
      #endif
      uniform vec3 passageOrigin;
      uniform vec2 passageAxis;
    `+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      vec3 offsetP=(modelMatrix*vec4(position,1.)).xyz-passageOrigin;
      #ifdef COURT_SHOES
        pavingWorld=offsetP+passageOrigin;
      #endif
      #ifdef COURT_SKY
        courtUV=(offsetP.xz+passageOrigin.xz-courtBox.xy)/courtBox.z;
      #endif
      passagePoint=vec3(dot(offsetP.xz,vec2(passageAxis.y,-passageAxis.x)),
                        offsetP.y,dot(offsetP.xz,passageAxis));
    `);
    shader.fragmentShader=`
      varying vec3 passagePoint;
      #ifdef COURT_SKY
        varying vec2 courtUV;
        uniform vec4 courtBox;
        uniform float courtSkyGain;
        uniform sampler2D courtSkyMap;
      #endif
      uniform vec4 passageBox;
      ${indoorResponse}
      uniform sampler2D passageMap,passageDetail;
      uniform float passageReliefGain,passageShade;
      #ifdef COURT_SHOES
        ${contactShader}
      #endif
      float aperture(float distanceM,float t,bool wall) {
        vec2 st=vec2(distanceM/(passageBox.z+passageBox.w),t);
        vec2 dim=vec2(textureSize(passageMap,0));
        vec2 f=texture2D(passageMap,(clamp(st,0.,1.)*(dim-1.)+.5)/dim).rg;
        return .5*(wall?f.g:f.r);
      }
    `+shader.fragmentShader.replace('#include <opaque_fragment>',`
      float sideP=abs(passagePoint.x);
      float streetP=passagePoint.z+passageBox.z;
      float courtP=passageBox.w-passagePoint.z;
      float covered=smoothstep(-.30,.30,min(streetP,courtP))*
                    (1.-smoothstep(passageBox.x+.01,passageBox.x+.16,sideP));
      vec2 relief=texture2D(passageDetail,vMapUv).rg*255.;
      float slope=(relief.r-128.)*(.65/112.)*passageReliefGain;
      float shade=mix(1.,relief.g/196.,passageReliefGain*passageShade);
      #ifdef COURT_SKY
        float code=texture2D(courtSkyMap,courtUV).r*255.;
        float mask=1.-smoothstep(50.,255.,code);
        // The cut is oblique. Join the two lighting fields in the
        // overlap instead of exposing a strip of unobstructed sun.
        float mouth=(1.-smoothstep(.4,1.4,abs(courtP)))*
                    (1.-smoothstep(passageBox.x+.01,passageBox.x+.16,sideP));
        mask=max(mask,mouth);
        vec3 yardLight=outgoingLight*courtBox.w+reflectedLight.indirectDiffuse*(1.-courtBox.w)*min(.1,code/2540.);
        outgoingLight=mix(outgoingLight,yardLight*shade,mask*courtSkyGain);
      #endif
      if(covered>0.) {
        bool wall=abs(inverseTransformDirection(normal,viewMatrix).y)<.5;
        float t=wall?passagePoint.y/passageBox.y:.5+.5*passagePoint.x/passageBox.x;
        float light=aperture(streetP,t,wall)*(1.+slope)*(passagePoint.z>0.?passageOpen:1.)
                   +aperture(courtP,t,wall)*(1.-slope)*(passagePoint.z>0.?1.:passageOpen);
        vec3 indoor=shade*passageDiffuse(reflectedLight.indirectDiffuse,light,passagePoint.z);
        outgoingLight=mix(outgoingLight,indoor,covered);
      }
      #ifdef COURT_SHOES
        outgoingLight*=1.-shoeShade(pavingWorld);
      #endif
      #include <opaque_fragment>
    `);
  }
  const installed=new WeakSet();
  let calibrated=false;
  return {
    door(open){uniforms.passageOpen.value=open?1:0;},
    meter(eye) {
      if(!calibrated) return 0;
      const dx=eye.x-u,dz=eye.z-v,axis=uniforms.passageAxis.value;
      const side=dx*axis.y-dz*axis.x,d=dx*axis.x+dz*axis.y;
      const near=Math.min(street+d,depth-d);
      if(eye.y<feet || eye.y>feet+height) return 0;
      const inLane=Math.abs(side)<half;
      let destination=0,blend=0;
      if(yard && d>depth-3) {
        // Sample beyond the oblique cut while approaching the mouth.
        // Reduce the look-ahead continuously to zero once clear.
        const ahead=inLane?Math.max(0,depth+1.4-d):0;
        destination=yardStops(yard,eye.x+ahead*(a-u),eye.z+ahead*(b-v));
        blend=T.MathUtils.smoothstep(d,depth-3,depth);
      }
      if(near<=-.25 || !inLane) return destination;
      const cover=T.MathUtils.smoothstep(near,-.25,1.4)*
        (1-T.MathUtils.smoothstep(Math.abs(side),half*.75,half));
      const open=uniforms.passageOpen.value,t=.5+.5*side/half;
      const floor=distance=>factor(Math.max(.025,distance),t,half*2,height);
      const visible=floor(street+d)*(d>0?open:1)+floor(depth-d)*(d>0?1:open);
      const reflected=(open?uniforms.passageThrough:d>0?uniforms.passageCourt:uniforms.passageStreet).value.y;
      const response=reflected+(1-reflected)*Math.min(1,visible);
      return T.MathUtils.lerp(cover*Math.min(2,-.5*Math.log2(response)),destination,blend);
    },
    walker(root) {
      root.traverse(node=>{
        if(!node.isSkinnedMesh) return;
        for(const m of [].concat(node.material)) {
          if(installed.has(m)) continue;
          dress(m,uniforms,actorYard);
          installed.add(m);
        }
      });
    },
    bind(group) {
      for(const mesh of group.children) {
        if(installed.has(mesh)) continue;
        if(walls && mesh.userData.buildings?.some(row=>row.id===sky.building)) {
          mesh.material=walls.shade(mesh.material);
          installed.add(mesh);
          continue;
        }
        if(mesh.userData.crossing?.kind!=='courtyard') continue;
        if(walls) mesh.material[0]=walls.shade(mesh.material[0],true);
        if(!calibrated) {
          const [floor,lining]=mesh.material.slice(1).map(m=>meanReflectance(m.map.image.data));
          const enclosure=(length,closed)=>bounce(2*half,height,length,floor,lining,closed);
          uniforms.passageThrough.value=enclosure(street+depth,false);
          uniforms.passageStreet.value=enclosure(street,true);
          uniforms.passageCourt.value=enclosure(depth,true);
          uniforms.passageDetail.value=passageRelief();
          calibrated=true;
        }
        for(const [index,m] of mesh.material.slice(1).entries()) {
          // Preserve the pale lime seams on the lining. Setts have deep dark joints.
          m.userData.passageShade=index===0?1:0;
          m.onBeforeCompile=compile;
          m.customProgramCacheKey=()=>(yard && index===0?'osage-court-sky-1':'osage-passage-light-3')+
            (contacts && index===0?'-shoes':'');
          m.needsUpdate=true;
        }
        if(measure) {
          if(walls) Object.assign(mesh.userData,{courtSkin:actorYard.courtSkin,courtWallGain:walls.courtWallGain,
            roomGain:walls.roomGain,roomDepth:walls.roomDepth,courtMirror:walls.mirror});
          if(contacts) mesh.userData.shoeLinks=contacts;
          if(yard) mesh.userData.courtSkyGain=yard.courtSkyGain;
          mesh.userData.passageReliefGain=uniforms.passageReliefGain;
          mesh.userData.passageOpen=uniforms.passageOpen;
          mesh.userData.passageSkin=uniforms.passageSkin;
          mesh.userData.passageOrigin=uniforms.passageOrigin;
        }
        installed.add(mesh);
      }
    }
  };
}

// Integrate the projected solid angle of the visible part of a rectangle.
// Each arc contributes its angle times the oriented great-circle normal.
export const passageIntegral=`
float projectedArc(vec3 a,vec3 b,vec3 n) {
  vec3 axis=cross(a,b);
  float s=length(axis);
  if(s<1e-8) return 0.;
  return dot(axis,n)*atan(s,dot(a,b))/s;
}
float passageFactor(vec2 p,float d,vec3 n,vec2 size) {
  vec3 corners[4];
  corners[0]=vec3(-size.x-p.x,-p.y,d);
  corners[1]=vec3( size.x-p.x,-p.y,d);
  corners[2]=vec3( size.x-p.x,size.y-p.y,d);
  corners[3]=vec3(-size.x-p.x,size.y-p.y,d);
  vec3 enterP=vec3(0.),exitP=vec3(0.);
  float sum=0.;
  for(int i=0;i<4;i++) {
    vec3 a=corners[i],b=corners[(i+1)%4];
    float da=dot(a,n),db=dot(b,n);
    if(da<=0. && db<=0.) continue;
    if(da<=0.) {a=mix(a,b,da/(da-db));enterP=a;}
    if(db<=0.) {b=mix(a,b,da/(da-db));exitP=b;}
    sum+=projectedArc(a,b,n);
  }
  return clamp((sum+projectedArc(exitP,enterP,n))/6.28318530718,0.,1.);
}`;

function dress(material,uniforms,actorYard) {
  const prior=material.onBeforeCompile,key=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>key+(actorYard?'-court-skin-1':'-passage-skin-2');
  material.onBeforeCompile=function(shader,renderer) {
    prior.call(this,shader,renderer);
    Object.assign(shader.uniforms,uniforms);
    if(actorYard) {
      Object.assign(shader.uniforms,actorYard);
      shader.defines={...shader.defines,COURT_ACTOR:1};
    }
    shader.vertexShader=passageIntegral+`
      uniform vec3 passageOrigin;
      uniform vec2 passageAxis;
      uniform vec4 passageBox;
      uniform float passageOpen,passageSkin;
      varying vec3 passageExposure;
      #ifdef COURT_ACTOR
        uniform vec4 courtBox;
        uniform vec2 courtHeight;
        uniform sampler2D courtSkyMap;
        uniform float courtSkin;
        varying vec2 yardExposure;
      #endif
    `+shader.vertexShader.replace('#include <project_vertex>',`
      #include <project_vertex>
      vec3 deltaP=(modelMatrix*vec4(transformed,1.)).xyz-passageOrigin;
      vec2 rightP=vec2(passageAxis.y,-passageAxis.x);
      vec3 posP=vec3(dot(deltaP.xz,rightP),deltaP.y,dot(deltaP.xz,passageAxis));
      float streetD=passageBox.z+posP.z,courtD=passageBox.w-posP.z;
      float coverP=smoothstep(-.30,.30,min(streetD,courtD))*
        (1.-smoothstep(passageBox.x+.01,passageBox.x+.16,abs(posP.x)))*
        (1.-smoothstep(0.,.12,max(-posP.y,posP.y-passageBox.y)));
      passageExposure=vec3(coverP*passageSkin,0.,posP.z);
      vec3 worldN=inverseTransformDirection(transformedNormal,viewMatrix);
      #ifdef COURT_ACTOR
        yardExposure=vec2(0.);
        vec3 worldP=deltaP+passageOrigin;
        vec2 uvYard=(worldP.xz-courtBox.xy)/courtBox.z;
        float elevation=(worldP.y-courtHeight.x)/courtHeight.y;
        if(courtSkin*passageSkin>0. && elevation<1. && posP.y>-.12 &&
           all(greaterThanEqual(uvYard,vec2(0.))) && all(lessThanEqual(uvYard,vec2(1.)))) {
          float code=texture2D(courtSkyMap,uvYard).r*255.;
          float mask=1.-smoothstep(50.,255.,code);
          float mouth=(1.-smoothstep(.4,1.4,abs(courtD)))*
                      (1.-smoothstep(passageBox.x+.01,passageBox.x+.16,abs(posP.x)));
          yardExposure.x=max(mask,mouth)*(1.-smoothstep(0.,1.,elevation))*courtSkin*passageSkin;
          yardExposure.y=max(0.,worldN.y)*min(.1,code/2540.);
        }
      #endif
      if(passageExposure.x>0.) {
        vec3 nP=normalize(vec3(dot(worldN.xz,rightP),worldN.y,dot(worldN.xz,passageAxis)));
        float streetF=passageFactor(posP.xy,max(.025,streetD),nP*vec3(1.,1.,-1.),passageBox.xy);
        float courtF=passageFactor(posP.xy,max(.025,courtD),nP,passageBox.xy);
        passageExposure.y=streetF*(posP.z>0.?passageOpen:1.)+courtF*(posP.z>0.?1.:passageOpen);
      }
    `);
    shader.fragmentShader=indoorResponse+`
      varying vec3 passageExposure;
      #ifdef COURT_ACTOR
        uniform vec4 courtBox;
        varying vec2 yardExposure;
      #endif
    `+shader.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 skinLight=passageDiffuse(reflectedLight.indirectDiffuse,passageExposure.y,passageExposure.z);
      #ifdef COURT_ACTOR
        vec3 yardLight=outgoingLight*courtBox.w+reflectedLight.indirectDiffuse*(1.-courtBox.w)*yardExposure.y;
        outgoingLight=mix(outgoingLight,yardLight,yardExposure.x);
      #endif
      outgoingLight=mix(outgoingLight,skinLight,passageExposure.x);
      #include <opaque_fragment>
    `);
  };
  material.needsUpdate=true;
}
