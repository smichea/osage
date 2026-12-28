// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';
import {citySkyShader} from './regional-weather.js';

// The pinned cook writes a pane, two trim quads, then either a door,
// an awning or an upper sill. Only the sloping awning admits a shop.
export function shopWindows(mesh,isPane,maskOnly=false){
  const geometry=mesh.geometry,panes=[],frames=[],bays=[];
  const pos=geometry.attributes.position;
  if(geometry.attributes.shopLocal)return;
  const data=new Int16Array(pos.count*3);
  const at=(i,y)=>Math.abs(pos.getY(i)-y)<.001;
  let count=0,doors=0,origin,section=0;
  const corner=k=>{
    const v=new THREE.Vector3().fromBufferAttribute(pos,k).applyMatrix4(mesh.matrixWorld);
    return new THREE.Vector2(v.x,v.z);
  };
  // The eight faces immediately before each ground pane are four
  // wall strips and four reveals. Use the same height datum in every bay.
  for(let i=32;i+19<pos.count;i+=4){
    if(!isPane(i)||!at(i,-.5)||!at(i+2,1.9)||!at(i-32,-.82)||!at(i-30,2.38))continue;
    const awning=at(i+12,1.56)&&at(i+14,2.01)&&at(i+16,1.38)&&at(i+18,1.56);
    if(!awning&&!(at(i+12,-.5)&&at(i+14,1.9)&&at(i+16,-.5)&&at(i+18,1.9)))continue;
    const half=Math.round(500*Math.hypot(pos.getX(i+1)-pos.getX(i),pos.getZ(i+1)-pos.getZ(i)));
    if(half<800||half>2000)continue;
    function panel(first,height,id){
      for(let j=0;j<4;j++)data.set([(j===0||j===3)?-half:half,j<2?0:height,id],3*(first+j));
    }
    // A door starts each lot. Keep stone courses continuous over the
    // other bays, with distances bounded by the signed millimetre range.
    if(!awning||origin===undefined){origin=i-32;section=0;}
    for(let k=i-32;k<i-16;k++){
      const x=Math.hypot(pos.getX(k)-pos.getX(origin),pos.getZ(k)-pos.getZ(origin));
      data.set([Math.round(1000*x),Math.round(1000*(pos.getY(k)+.82)),-1],3*k);
    }
    if(awning){
      if(bays.length)bays.at(-1).y++;
      const left=corner(i+14),right=corner(i+15);
      const centre=left.clone().lerp(right,.5);
      panes.push({centre,along:left.sub(right).normalize(),half:half*.001});
      // Third reveal is the horizontal sill at pavement height.
      for(let j=i-8;j<i-4;j++)data[3*j+2]=-8;
      panel(i,2400,++count);
      panel(i+12,988,-3);
      panel(i+16,180,-4-section++%4);
    }else{
      panel(i+12,2400,-2);
      // Each row starts with one door, then equally spaced openings.
      const start=corner(origin),axis=corner(origin+5).sub(start);
      const pitch=axis.length();
      axis.normalize();
      frames.push(new THREE.Vector4(start.x,start.y,axis.x,axis.y));
      bays.push(new THREE.Vector4(pitch,1,half*.001,count));
      doors++;
    }
  }
  if(!count)return;
  const canvas=new OffscreenCanvas(512,256);
  const ctx=canvas.getContext('2d');
  ctx.font='bold 46px serif';
  ctx.textAlign='center';
  const labels=['LIBRAIRIE','LITTÉRATURE','BEAUX ARTS','JEUNESSE'];
  labels.forEach((text,row)=>ctx.fillText([...text].join(' '),256,48+64*row,476));
  let sign;
  if(maskOnly){
    const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    const mask=new Uint8Array(canvas.width*canvas.height);
    for(let i=0;i<mask.length;i++)mask[i]=rgba[4*i+3];
    sign=new THREE.DataTexture(mask,canvas.width,canvas.height,THREE.RedFormat);
    sign.magFilter=THREE.LinearFilter;
    sign.minFilter=THREE.LinearMipmapLinearFilter;
    sign.flipY=true;
    sign.generateMipmaps=true;
    sign.needsUpdate=true;
  }else sign=new THREE.CanvasTexture(canvas);
  geometry.setAttribute('shopLocal',new THREE.Int16BufferAttribute(data,3));
  const spill={value:1},open={value:1},night={value:1};
  const mirror={value:1},distortion={value:1};
  const controls={open,mirror,distortion,spill,count,doors,front:{value:1},bytes:data.byteLength,visible:{value:1},depth:{value:1}};
  return {
    frames,bays,panes,open,night,spill,sign,rows:frames.length,signBytes:canvas.width*canvas.height*(maskOnly?1:4),
    reflect(shader,road){
      shader.uniforms.shopFrames={value:frames};
      shader.uniforms.shopBays={value:bays};
      shader.uniforms.shopMirror=mirror;
      shader.uniforms.shopDistortion=distortion;
      shader.fragmentShader=(road?interior:'')+reflection(frames.length)+shader.fragmentShader.replace(
        '#include <opaque_fragment>',`
        if(isWalk && roof<1. && shopTrading>0. && shopMirror>0. && !isOrthographic){
          vec3 V=normalize(cameraPosition-rainPoint);
          vec2 ripple=(fine.xy*.085+passyCoarse.xy*.034)*shopDistortion;
          vec3 N=normalize(vec3(ripple.x,1.,ripple.y));
          vec3 R=reflect(-V,N);
          float cosine=clamp(dot(N,V),0.,1.);
          float fresnel=.0204+.9796*pow(1.-cosine,5.);
          outgoingLight+=wetRoom(rainPoint,R)*fresnel*(1.-roof)*shopMirror;
        }
        #include <opaque_fragment>
      `);
    },
    prepare(material,dark){
      material.userData.shopWindows=controls;
      if(maskOnly)material.defines={...material.defines,SHOP_MASK_RED:1};
      const key=material.customProgramCacheKey(),base=material.onBeforeCompile;
      material.customProgramCacheKey=()=>key+(maskOnly?'-shop-r8':'-shop-v2');
      material.onBeforeCompile=function(shader,renderer){
        base.call(this,shader,renderer);
        shader.uniforms.shopOpen=open;
        shader.uniforms.shopFront=controls.front;
        shader.uniforms.shopSign={value:sign};
        shader.uniforms.shopVisible=controls.visible;
        shader.uniforms.shopDepth=controls.depth;
        shader.uniforms.shopNight=dark?night:{value:0};
        shader.vertexShader='attribute vec3 shopLocal; varying vec4 shopPoint; varying vec3 shopRay;\n'+
          shader.vertexShader.replace('#include <project_vertex>',`
            #include <project_vertex>
            shopPoint=vec4(shopLocal.xy*.001,abs(shopLocal.x)*.001,shopLocal.z);
            vec3 shopUp=normalize(mat3(modelViewMatrix)*vec3(0.,1.,0.));
            vec3 outward=normalize(normalMatrix*normal);
            vec3 shopView=isOrthographic?vec3(0.,0.,-1.):mvPosition.xyz;
            shopRay=vec3(dot(shopView,cross(shopUp,outward)),dot(shopView,shopUp),-dot(shopView,outward));
          `);
        shader.fragmentShader=interior+awningCloth+room+shader.fragmentShader.replace('#include <color_fragment>',`
          #include <color_fragment>
          vec2 frontDx=dFdx(shopPoint.xy),frontDy=dFdy(shopPoint.xy);
          if(shopPoint.w<-.5 && shopPoint.w>-7.5 && shopFront>0.){
            diffuseColor.rgb=frontFinish(diffuseColor.rgb,frontDx,frontDy);
          }
        `).replace('#include <emissivemap_fragment>',`
          #include <emissivemap_fragment>
          // The night palette also lights selected panes before room mapping.
          if(shopPoint.w>0. && shopOpen<.5)totalEmissiveRadiance=vec3(0.);
        `).replace('#include <opaque_fragment>',`
          float shopFootprint=max(fwidth(shopPoint.x),fwidth(shopPoint.y));
          if(shopPoint.w>0. && shopRay.z>0. && shopVisible>0. && (shopOpen<.5 || shopFootprint<.10)){
            float coverage=1.-smoothstep(.035,.10,shopFootprint);
            if(shopOpen<.5){
              outgoingLight=mix(outgoingLight,shutter(outgoingLight,shopPoint.xy,frontDx,frontDy),shopVisible);
            }else{
              outgoingLight=mix(outgoingLight,shopColour(outgoingLight,shopFootprint,shopPoint,shopRay,shopNight,shopDepth),coverage*shopVisible);
            }
          }
          #include <opaque_fragment>
        `);
      };
    },
    dispose(){sign.dispose();geometry.deleteAttribute('shopLocal');}
  };
}

const room=`
varying vec4 shopPoint;
varying vec3 shopRay;
uniform float shopNight,shopDepth,shopVisible,shopOpen;

uniform float shopFront;
vec3 shutter(vec3 base,vec2 p,vec2 dx,vec2 dy){
  // A folded edge catches the street light just above each recessed joint.
  float y=p.y/.076,w=max(abs(dx.y)+abs(dy.y),.0001)/.076;
  float seam=stripCoverage(y,w,.105),lip=stripCoverage(y-.105,w,.09);
  float lower=1.-frontEdge(p.y-.089,.076*w);
  return (base*.58+vec3(.017,.022,.026))*(1.-.78*seam+.67*lip-.47*lower);
}

vec3 frontFinish(vec3 base,vec2 dx,vec2 dy){
  vec2 p=shopPoint.xy;
  vec2 fw=max(abs(dx)+abs(dy),vec2(.0001));
  float w=max(fw.x,fw.y);
  float kind=round(-shopPoint.w);
  if(kind==1.){
    return groundCourses(base,p,w);
  }
  if(kind==2.){
    float x=abs(p.x),width=shopPoint.z;
    vec2 edge=min(vec2(x,p.y),vec2(width-x,2.4-p.y));
    float frame=min(edge.x,edge.y);
    float field=min(frame,abs(p.y-.75));
    float bevel=frontEdge(field-.092,w)-frontEdge(field-.116,w);
    float groove=frontEdge(field-.116,w)-frontEdge(field-.144,w);
    float grain=sin(x*157.+sin(p.y*4.+x*21.))*exp(-fw.x*90.);
    vec3 wood=base*(.79+.085*grain+.63*bevel-.42*groove+.17*frontEdge(field-.155,w));
    wood*=.36+.64*frontEdge(frame-.045,w);
    float pull=length(vec2(x-.13,max(abs(p.y-1.08)-.125,0.)));
    vec3 brass=vec3(.71,.39,.093)*(.58+.42*frontEdge(.13-x,w));
    return mix(wood,brass,frontEdge(.019-pull,w));
  }
  return awningFinish(base,p,kind,dx,dy);
}
`;

export const awningCloth=`
uniform sampler2D shopSign;
vec3 groundCourses(vec3 base,vec2 p,float w){
    vec2 grid=p/vec2(.94,.4);
    grid.x+=.5*mod(floor(grid.y),2.);
    vec2 seam=(.5-abs(fract(grid)-.5))*vec2(.94,.4);
    float joint=min(seam.x,seam.y);
    float block=shopHash(floor(grid.x)+floor(grid.y)*13.);
    float shade=.86+.13*block-.41*(1.-frontEdge(joint-.005,w))
                 +.09*(1.-frontEdge(abs(joint-.011)-.003,w));
    shade*=.64+.36*smoothstep(.32,.54,p.y);
    shade*=1.-.24*smoothstep(2.84,3.2,p.y);
    return base*mix(.89,shade,1.-smoothstep(.028,.12,w));
}


// Average a periodic strip over a pixel, including complete periods.
float stripCoverage(float centre,float width,float duty){
  vec2 ends=centre+vec2(-.5,.5)*width;
  vec2 area=duty*floor(ends)+min(fract(ends),vec2(duty));
  return clamp((area.y-area.x)/width,0.,1.);
}

vec3 awningFinish(vec3 base,vec2 p,float kind,vec2 dx,vec2 dy){
  vec2 fw=max(abs(dx)+abs(dy),vec2(.0001));
  // Integrate an ivory band over the horizontal pixel footprint.
  float pitch=.265;
  float band=stripCoverage(p.x/pitch+.19,fw.x/pitch,.38);
  vec3 ivory=vec3(.85,.76,.55);
  vec3 cloth=mix(base,ivory,band);
  if(kind==3.)return cloth*(.78+.22*smoothstep(0.,.08,p.y))*(1.-.3*smoothstep(.74,.988,p.y));
  vec2 scale=vec2(1./1.44,.25/.18);
  vec4 lettering=textureGrad(shopSign,p*scale+vec2(.5,(7.-kind)*.25),dx*scale,dy*scale);
  #ifdef SHOP_MASK_RED
    float ink=lettering.r;
  #else
    float ink=lettering.a;
  #endif
  vec3 hem=mix(base*.78,cloth,frontEdge(abs(p.x)-.795,fw.x));
  float piping=1.-frontEdge(abs(p.y-.014)-.005,fw.y);
  return mix(hem,ivory,max(ink,piping));
}

`;

export const interior=`
// Pixel-filtered distance to a bevel, positive inside the panel.
float frontEdge(float d,float w){return smoothstep(-.5*w,.5*w,d);}


float shopHash(float n){
  uint x=uint(int(round(n)));
  x=(x^(x>>16u))*0x7feb352du;
  x=(x^(x>>15u))*0x846ca68bu;
  return float(x^(x>>16u))/4294967296.;
}

vec3 binding(float id){
  vec3 c=mix(vec3(.026,.11,.105),vec3(.51,.095,.043),step(.49,shopHash(id)));
  c=mix(c,vec3(.86,.57,.23),step(.76,shopHash(17.+id*5.)));
  return c*(.52+.48*shopHash(3.+id*7.));
}

// Rows of books on the back and return walls. Fade details finer
// than the approximate footprint of a pixel at the hit depth.
vec3 shelves(vec2 p,float seed,float footprint){
  vec2 cell=p/vec2(.064,.36);
  vec2 f=fract(cell);
  float id=floor(cell.x)+73.*floor(cell.y)+seed*193.;
  float h=.61+.34*shopHash(id+8.);
  vec3 timber=vec3(.22,.083,.035);
  vec3 ink=binding(id)*(.65+.35*sin(f.x*3.14159));
  if(abs(f.y-h*.74)<.026 || (shopHash(id+5.)>.66 && abs(f.y-.25)<.018))ink=vec3(.9,.65,.25);
  vec3 c=f.y>h || f.x<.044?vec3(.034,.016,.009):ink;
  c=mix(c,vec3(.18,.09,.045),smoothstep(.01,.055,footprint));
  if(f.y<.095||fract(p.x/.84)<.045)c=timber*(f.y<.024?1.6:.8);
  return c*mix(.55,1.,smoothstep(.1,.45,f.y));
}

vec3 shopColour(vec3 glass,float footprint,vec4 shopPoint,vec3 shopRay,float shopNight,float shopDepth){
  vec2 entry=shopPoint.xy;
  float width=shopPoint.z+.20;
  float seed=floor(shopPoint.w+.5);
  vec2 slope=shopRay.xy/max(.001,shopRay.z)*shopDepth;
  vec2 distanceToWall=vec2(width-sign(slope.x)*entry.x,slope.y>0.?2.75-entry.y:entry.y);
  vec2 t=distanceToWall/max(abs(slope),vec2(.00001));
  float back=2.65;
  float depth=min(back,min(t.x,t.y));
  vec2 hit=entry+slope*depth;
  float pixels=footprint*(1.+depth/max(.1,shopRay.z));
  vec3 c;
  if(depth==t.y){
    bool floorHit=slope.y<0.;
    float seam=fract((hit.x+width)*5.);
    c=floorHit?vec3(.32,.147,.061)*(.75+.25*smoothstep(.0,.04,seam)):vec3(.34,.26,.18);
  }else{
    bool rear=depth==back;
    float u=rear?hit.x+width:depth;
    c=shelves(vec2(u,hit.y),seed,pixels)*(rear?1.:.65);
    if(hit.y>2.16)c=vec3(.23,.135,.078);
    c*=.47+.58*exp(-1.6*(hit.y-1.42)*(hit.y-1.42));
    c*=.68+.32*smoothstep(0.,.29,max(width-abs(hit.x),back-depth)+.01);
  }
  // Standing books on a wooden display, 42 cm behind the glass.
  vec2 front=entry+slope*.42;
  if(depth>.42 && abs(front.x)<width-.33){
    vec2 p=front-vec2(0.,.68);
    float slot=floor(p.x/.31),u=fract(p.x/.31);
    float id=seed*29.+slot;
    float height=.255+.103*shopHash(id+3.);
    if(p.y<0.){
      vec2 edge=min(vec2(fract(front.x/.62),-p.y/.68),vec2(1.-fract(front.x/.62),1.+p.y/.68));
      float inset=min(edge.x,edge.y);
      c=vec3(.21,.071,.028)*(.58+.42*smoothstep(.04,.18,-p.y));
      c*=1.+.32*smoothstep(.065,.08,inset)-.56*smoothstep(.083,.11,inset);
    }
    if(p.y<.0 && p.y>-.045)c=vec3(.56,.29,.097);
    if(p.y>0. && p.y<height && abs(u-.5)<.37){
      c=binding(id)*1.25;
      vec2 uv=vec2(u,p.y/height);
      if(abs(uv.y-.77)<.035 && abs(u-.5)<.25)c=vec3(.89,.71,.42);
      if(length((uv-vec2(.5,.4))*vec2(.72,1.))<.137)c=mix(c,vec3(.9,.7,.42),.72);
    }
  }
  vec2 hanger=seed==1.?vec2(.54,1.58):vec2(shopHash(seed)-.5,1.48+.38*shopHash(seed+4.));
  vec2 lamp=entry+slope*.94-hanger;
  if(depth>.94){
    if(lamp.y>.04 && abs(lamp.x)<.009)c=vec3(.026,.013,.006);
    c+=vec3(.45,.22,.059)*exp(-9.*length(lamp));
    float radius=length(lamp);
    c=mix(c,vec3(2.4,1.42,.60),1.-smoothstep(.087,.087+pixels,radius));
  }
  c*=mix(.67,1.,shopNight)*(.85+.15*shopHash(seed));
  float grazing=pow(1.-clamp(normalize(shopRay).z,0.,1.),5.);
  vec3 sky=mix(vec3(.14,.20,.27),vec3(.014,.022,.042),shopNight);
  return mix(c,glass*.35+sky,.12+.76*grazing);
}
`;

// Integrate the projected solid angle on a horizontal walk. x runs
// along the wall, z starts at the wall and increases towards the road.
function paneLight(x,z,half){
  if(z<=-.18 || (z<=0 && Math.abs(x)>=half))return 0;
  const d=z+.18;
  // Project the jambs back onto the pane through the receiver.
  const lo=z<=0?-half:Math.max(-half,(-half*d-.18*x)/z);
  const hi=z<=0?half:Math.min(half,(half*d-.18*x)/z);
  if(lo>=hi)return 0;
  const top=z>.88?Math.min(2.4,1.88*d/(z-.88)):2.4;
  const radii=[.68,1.87,1.95,top].map(y=>Math.sqrt(d*d+y*y));
  function edge(u){
    const t=u-x;
    return d*.5*(Math.atan(t/radii[0])/radii[0]-Math.atan(t/radii[1])/radii[1]
      +Math.atan(t/radii[2])/radii[2]-Math.atan(t/radii[3])/radii[3]);
  }
  let light=0;
  if(lo<-.036)light+=edge(Math.min(hi,-.036))-edge(lo);
  if(hi>.036)light+=edge(hi)-edge(Math.max(.036,lo));
  return light;
}

// Align the single-channel map with the shop row to avoid storing
// empty blocks on either side of the street.
export function shopLightMap(panes,step=.125){
  const first=panes[0].centre,last=panes.at(-1).centre;
  const axis=last.clone().sub(first).normalize();
  if(!axis.lengthSq())axis.set(1,0);
  const side=new THREE.Vector2(-axis.y,axis.x);
  const bounds=new THREE.Box2();
  for(const {centre} of panes)bounds.expandByPoint(new THREE.Vector2(centre.dot(axis),centre.dot(side)));
  bounds.expandByScalar(7);
  const size=bounds.getSize(new THREE.Vector2()).divideScalar(step).ceil();
  const data=new Uint8Array(size.x*size.y);
  const sum=new Float32Array(data.length);
  for(const {centre,along,half} of panes){
    const cx=(centre.dot(axis)-bounds.min.x)/step,cy=(centre.dot(side)-bounds.min.y)/step;
    const a=along.dot(axis),b=along.dot(side),radius=6/step;
    for(let j=Math.floor(cy-radius);j<cy+radius;j++)for(let i=Math.floor(cx-radius);i<cx+radius;i++){
      const u=(i+.5-cx)*step,v=(j+.5-cy)*step;
      const r2=u*u+v*v;
      if(r2>=36)continue;
      const z=a*v-b*u;
      if(z<=-.18)continue;
      const fade=THREE.MathUtils.smoothstep(r2,16,36);
      sum[j*size.x+i]+=paneLight(a*u+b*v,z,half)*(1-fade);
    }
  }
  for(let i=0;i<data.length;i++)data[i]=Math.round(255*Math.min(1,sum[i]));
  const map=new THREE.DataTexture(data,size.x,size.y,THREE.RedFormat);
  map.minFilter=map.magFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  const uv=new THREE.Matrix3().set(
    axis.x,axis.y,-bounds.min.x,
    side.x,side.y,-bounds.min.y,
    0,0,1
  ).premultiply(new THREE.Matrix3().makeScale(1/(step*size.x),1/(step*size.y)));
  return {map,uv};
}

// A row is a finite vertical wall. Resolve the closest wall before
// testing its opening so that a door can occlude a more distant pane.
function reflection(rows){
  return `
uniform vec4 shopFrames[${rows}],shopBays[${rows}];
uniform float shopMirror,shopDistortion;
vec3 wetRoom(vec3 P,vec3 R){
  if(R.y<=0.)return vec3(0.);
  float nearest=22.;
  int row=-1;
  vec2 hit=vec2(0.);
  vec3 ray=vec3(0.);
  for(int i=0;i<${rows};i++){
    vec4 frame=shopFrames[i];
    vec2 normal=vec2(-frame.w,frame.z);
    float inward=-dot(R.xz,normal);
    if(inward<.05)continue;
    vec2 delta=P.xz-frame.xy;
    float t=dot(delta,normal)/inward;
    if(t<=0.||t>=nearest)continue;
    float u=dot(delta+t*R.xz,frame.zw);
    if(u<0.||u>=shopBays[i].x*shopBays[i].y)continue;
    nearest=t;
    row=i;
    hit=vec2(u,P.y+.5+t*R.y);
    ray=vec3(dot(R.xz,frame.zw),R.y,inward);
  }
  if(row<0)return vec3(0.);
  vec4 bay=shopBays[row];
  float index=floor(hit.x/bay.x);
  hit.x-=(index+.5)*bay.x;
  vec2 slope=ray.xy/ray.z;
  vec2 entry=hit+.18*slope;
  if(index<1. || max(abs(hit.x),abs(entry.x))>=bay.z || entry.y>=2.4 ||
     abs(hit.x+.11*slope.x)<.036 || abs(hit.y+.12*slope.y-1.91)<.04)return vec3(0.);
  float footprint=.012+shopDistortion*.009*nearest;
  vec3 colour=shopColour(vec3(0.),footprint,vec4(entry,bay.z,bay.w+index),ray*nearest,1.,1.);
  return colour*(1.-smoothstep(14.,22.,nearest));
}
`;
}

// Streamed quads have independent corners. Keep the existing shop attribute
// and use the unused negative range for upper walls and recessed glazing.
export function upperFloors(mesh,isPane,sky){
  const {position:p,shopLocal:tag}=mesh.geometry.attributes;
  let panes=0;
  for(let i=32;i+11<p.count;i+=4){
    if(!isPane(i))continue;
    const floor=p.getY(i-32),sill=p.getY(i)-floor;
    if(floor<2 || Math.abs(p.getY(i-30)-floor-3.2)>.001 ||
       Math.abs(p.getY(i+2)-floor-2.72)>.001 ||
       Math.min(Math.abs(sill-.24),Math.abs(sill-.69),Math.abs(sill-.70))>.001)continue;
    const dx=p.getX(i+1)-p.getX(i),dz=p.getZ(i+1)-p.getZ(i);
    const width=Math.hypot(dx,dz),half=Math.round(500*width);
    if(half<500 || half>1200)continue;
    const kind=-(sill<.5?4000:2000)-half;
    for(let k=i-32;k<i-16;k++){
      const along=((p.getX(k)-p.getX(i))*dx+(p.getZ(k)-p.getZ(i))*dz)/width;
      tag.setXYZ(k,Math.round(1000*along)-half,Math.round(1000*(p.getY(k)-floor)),kind);
    }
    const id=-20-panes++;
    for(let j=0;j<4;j++)tag.setXYZ(i+j,j===0||j===3?-half:half,j<2?Math.round(sill*1000):2720,id);
  }
  const material=mesh.material,controls=material.userData.shopWindows;
  controls.panes=panes;
  controls.masonry={value:1};
  controls.glazing={value:1};
  controls.roomDepth={value:1};
  const panorama=!!sky?.material?.map;
  const inverse=panorama && new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(
    sky.quaternion.clone().invert()));
  const key=material.customProgramCacheKey(),prepare=material.onBeforeCompile;
  material.customProgramCacheKey=()=>key+'-upper-1-'+Number(panorama);
  material.onBeforeCompile=function(shader,renderer){
    prepare.call(this,shader,renderer);
    Object.assign(shader.uniforms,{upperStone:controls.masonry,upperGlass:controls.glazing,
      upperDepth:controls.roomDepth,upperSky:{value:panorama?sky.material.map:sky??new THREE.Color(0xb9d7e8)},
      upperInverse:{value:inverse}});
    shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 upperWidth=max(fwidth(shopPoint.xy),vec2(.0001));
      if(shopPoint.w< -1999. && upperStone>0.)
        diffuseColor.rgb*=mix(1.,stoneBay(shopPoint,upperWidth),upperStone);
    `).replace('#include <opaque_fragment>',`
      if(shopPoint.w< -19. && shopPoint.w> -1999. && shopRay.z>0. && upperGlass>0.){
        vec3 eye=normalize(vViewPosition);
        vec3 ray=transformDirectionByInverseViewMatrix(reflect(-eye,normal),viewMatrix);
        ${panorama?`
          vec3 dome=upperInverse*ray;
          vec2 uv=vec2(atan(dome.z,-dome.x)/(2.*PI),.5+asin(clamp(dome.y,-1.,1.))/PI);
          vec3 skyLight=cloudSky(textureLod(upperSky,uv,3.).rgb,uv,3.);
        `:'vec3 skyLight=upperSky;'}
        float f=.04+.96*pow(1.-clamp(dot(normal,eye),0.,1.),5.);
        float footprint=max(upperWidth.x,upperWidth.y);
        vec3 inside=apartment(shopPoint,shopRay,footprint,upperDepth);
        vec3 glass=mix(inside,skyLight,f*smoothstep(0.,.16,ray.y));
        outgoingLight=mix(outgoingLight,glass,upperGlass*(1.-smoothstep(.10,.24,footprint)));
      }
      #include <opaque_fragment>
    `).replace('#include <common>',`
      #include <common>
      ${citySkyShader(shader,sky)}
      ${panorama?'uniform sampler2D upperSky; uniform mat3 upperInverse;':'uniform vec3 upperSky;'}
      uniform float upperStone,upperGlass,upperDepth;
      ${stoneCourses}
      ${apartmentRoom}
    `);
  };
}

export const stoneCourses=`
float stoneBay(vec4 point,vec2 fw){
  float kind=round(-point.w);
  bool balcony=kind>4000.;
  float halfBay=(kind-(balcony?4000.:2000.))*.001;
  vec2 p=point.xy;
  float sill=balcony?.24:.69;
  float w=max(fw.x,fw.y);
  vec2 outer=vec2(abs(p.x)-halfBay,max(sill-p.y,p.y-2.72));
  float border=max(outer.x,outer.y);
  float inset=1.-frontEdge(border-.135,w);
  float trim=frontEdge(border-.102,w)-frontEdge(border-.138,w);
  float course=floor(p.y/.4);
  float x=p.x/.96+.5*mod(course,2.);
  vec2 joint=(.5-abs(fract(vec2(x,p.y/.4))-.5))*vec2(.96,.4);
  float groove=1.-frontEdge(min(joint.x,joint.y)-.007,w);
  float shade=.97+.09*shopHash(floor(x)+course*19.)-.34*groove;
  shade=mix(shade,1.15-.32*trim,inset);
  shade*=1.-.24*(1.-smoothstep(0.,.07,border));
  // Underside of the sill and the overhanging floor above.
  shade*=1.-.31*(1.-smoothstep(.11,.29,sill-p.y))*step(p.y,sill)*(1.-frontEdge(outer.x-.13,w));
  shade*=1.-.38*smoothstep(2.85,3.2,p.y);
  return mix(shade,1.,smoothstep(.09,.24,w));
}

`;

export const apartmentRoom=`
vec3 apartment(vec4 point,vec3 ray,float w,float upperDepth){
  float id=round(-point.w);
  vec2 p=point.xy;
  vec2 slope=ray.xy/max(.001,ray.z)*upperDepth;
  vec2 limit=vec2(1.75,1.55);
  vec2 origin=p-vec2(0.,1.55);
  vec2 t=(limit-sign(slope)*origin)/max(abs(slope),vec2(.0001));
  float depth=min(3.6,min(t.x,t.y));
  vec2 hit=origin+slope*depth;
  float warm=shopHash(id);
  vec3 wall=mix(vec3(.038,.063,.078),vec3(.135,.095,.065),warm);
  vec3 light=wall*(.38+.28*shopHash(id+51.));
  if(depth<3.6){
    light=wall*(t.y<t.x?(slope.y>0.?.92:.22):.68);
    light*=1.-.34*smoothstep(1.48,1.75,abs(hit.x))*smoothstep(1.25,1.55,abs(hit.y));
  }
  vec2 cloth=p+.22*slope;
  float gap=point.z*(.08+.91*shopHash(id+17.));
  float edge=abs(cloth.x)-gap+.055*sin(2.4*cloth.y+id);
  float fold=.78+.22*cos(cloth.x*39.+sin(cloth.y*2.))*exp(-w*12.);
  vec3 linen=mix(vec3(.095,.111,.118),vec3(.46,.395,.31),shopHash(id+5.));
  light=mix(light,linen*fold,frontEdge(edge,w)*.82);
  float shade=min(point.z-abs(p.x),2.72-p.y);
  return light*(.44+.56*smoothstep(0.,.19,shade));
}
`;
