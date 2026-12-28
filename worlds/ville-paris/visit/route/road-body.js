// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';
import {interior,apartmentRoom,awningCloth,stoneCourses} from './passy-shops.js';
import {citySkyShader} from './regional-weather.js';

// Static faces share one buffer per finish. Orient each mirrored triangle
// against the desired outside direction, keeping hard creases at panel joins.
function panels(){
  const xyz=[],rgb=[],tint=new T.Color(),origin=new T.Vector3(),u=new T.Vector3(),v=new T.Vector3();
  // Only the continuous sheet reuses the actual section corner objects.
  const sums=new Map(),corners=[];
  function quad(out,a,b,c,d,colour=0xffffff,smooth=false){
    if(smooth){
      u.fromArray(c).sub(origin.fromArray(a));
      v.fromArray(d).sub(origin.fromArray(b));
      const n=u.cross(v).normalize();
      if(n.x*out[0]+n.y*out[1]+n.z*out[2]<0)n.negate();
      for(const point of [a,b,c,d]){
        if(!sums.has(point))sums.set(point,new T.Vector3());
        sums.get(point).add(n);
      }
    }
    tint.setHex(colour);
    origin.fromArray(a);
    for(const [p,q] of [[b,c],[c,d]]){
      u.fromArray(p).sub(origin);
      v.fromArray(q).sub(origin);
      const n=u.cross(v);
      const flip=n.x*out[0]+n.y*out[1]+n.z*out[2]<0;
      const second=flip?q:p,third=flip?p:q;
      if(smooth)corners.push([xyz.length/3,sums.get(a),sums.get(second),sums.get(third)]);
      xyz.push(...a,...second,...third);
      for(let i=0;i<3;i++)rgb.push(tint.r,tint.g,tint.b);
    }
  }
  function mesh(parent,name,material){
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
    geometry.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
    geometry.computeVertexNormals();
    for(const n of sums.values())n.normalize();
    const normals=geometry.attributes.normal;
    for(const [i,a,b,c] of corners){
      normals.setXYZ(i,a.x,a.y,a.z);
      normals.setXYZ(i+1,b.x,b.y,b.z);
      normals.setXYZ(i+2,c.x,c.y,c.z);
    }
    const part=new T.Mesh(geometry,material);
    part.name=name;
    parent.add(part);
  }
  return {quad,mesh,get count(){return xyz.length/3;}};
}

const up=[0,1,0],down=[0,-1,0],dark=0x171f24,chrome=0xc4cdd1;
const axles=[-1.28,1.28];

function body(shell,trim,lamps){
  // Chassis coordinates, +Z forward. Sweep around two tyre apertures.
  const stations=[-.82,.82];
  for(const z of [1.64,1.67,1.70,1.73,1.76,1.86,1.96,2.05])stations.push(-z,z);
  for(const z of axles)for(let i=0;i<=16;i++)stations.push(z+.35*Math.cos(Math.PI*i/16));
  stations.sort((a,b)=>a-b);
  function section(z,side){
    const end=Math.max(0,(Math.abs(z)-1.70)/.35);
    // A tangent quadratic inside the two straight chassis edges. Start
    // 10 mm beyond the tyre opening and rejoin the taper after 120 mm.
    const d=Math.abs(z)-1.64;
    const inset=d<=0?0:d<.12?d*d/.24:d-.06;
    const width=.88-inset*.18/.35;
    const rise=Math.sqrt(Math.max(0,.35**2-(Math.abs(z)-1.28)**2));
    const base=Math.max(-.32,rise-.358);
    const crown=.32-.082*end**2;
    return [[0,crown,z],[side*(width-.16),crown,z],[side*(width-.065),crown-.018,z],
      [side*(width-.015),crown-.064,z],[side*width,.123,z],[side*(width-.02),.085,z],
      [side*(width-.036),base+.037,z],[side*(width-.046),base,z],[side*.54,base,z],[0,base,z]];
  }
  for(const side of [-1,1]){
    let prev;
    for(const z of stations){
      const row=section(z,side);
      if(prev)for(let j=0;j<row.length-1;j++){
        const finish=j>=6?trim:shell;
        finish.quad(j<2?up:j>=7?down:[side,0,0],prev[j],prev[j+1],row[j+1],row[j],j>=6?dark:0xffffff,j<4);
      }
      prev=row;
    }
  }
  for(const end of [-1,1]){
    const face=[0,0,end],left=section(2.05*end,-1),right=section(2.05*end,1);
    for(let i=1;i<7;i++)(i===6?trim:shell).quad(face,left[i],right[i],right[i+1],left[i+1],i===6?dark:0xffffff);
    function band(batch,x1,x2,y1,y2,depth,color){
      const z=end*(2.05+depth);
      batch.quad(face,[x1,y1,z],[x2,y1,z],[x2,y2,z],[x1,y2,z],color);
    }
    band(trim,-.66,.66,-.28,-.225,.001,dark);
    if(end>0){
      band(trim,-.405,.405,-.22,.038,.002,dark);
      for(let i=0;i<5;i++)band(trim,-.39,.39,-.204+i*.05,-.195+i*.05,.004,0x42484b);
      band(trim,-.52,.52,.094,.155,.002,dark);
      band(trim,-.046,.046,.09,.16,.005,chrome);
    }else{
      band(trim,-.64,.64,.06,.114,.002,dark);
      band(trim,-.29,.29,-.16,.007,.002,dark);
    }
    band(trim,-.224,.224,-.133,-.038,.006,0xe5e7db);
    band(trim,-.224,-.201,-.133,-.038,.007,0x194979);
    for(const side of [-1,1]){
      band(trim,side*.37,side*.655,.047,.165,.004,0x151d27);
      band(lamps,side*.397,side*.641,.086,.146,.008,end>0?0xfff5dc:0xff293a);
      band(lamps,side*.604,side*.641,.06,.086,.008,end>0?0xffcf73:0xff293a);
      band(trim,side*.46,side*.61,-.19,-.108,.004,dark);
      band(lamps,side*.49,side*.59,-.163,-.14,.006,end>0?0xffefcc:0xdb1826);
    }
  }
}

function furnishings(trim,back,front,height,width){
  // The inside of the far wall terminates sight lines before another
  // car's transparent windows. Near faces are culled from outside.
  const corner=(s,t,z)=>[s*width(t),height(t),z(t)];
  for(const s of [-1,1]){
    for(const [a,b,c] of [[back,()=>-.38,0x52636c],[()=>-.38,()=>-.304,dark],[()=>-.304,front,0x52636c]])
      trim.quad([-s,0,0],corner(s,0,a),corner(s,0,b),corner(s,1,b),corner(s,1,a),c);
    const end=s>0?front:back;
    trim.quad([0,0,-s],corner(-1,0,end),corner(1,0,end),corner(1,1,end),corner(-1,1,end),0x52636c);
  }
  trim.quad(down,corner(-1,1,back),corner(1,1,back),corner(1,1,front),corner(-1,1,front),0x34363a);
  trim.quad(up,[-.714,.322,-1.67],[.714,.322,-1.67],[.714,.322,1.05],[-.714,.322,1.05],dark);

  // Back differently subdivided edges with a recessed bevel. A sample
  // between the two rasterised edges must hit trim before the driver.
  for(const s of [-1,1]){
    const rail=(t,z)=>[s*(width(t)-(t===1?.018:.002)),height(t)-.002,z(t)];
    trim.quad([s,1,0],rail(.97,back),rail(.97,front),rail(1,front),rail(1,back),dark);
    const end=s>0?front:back;
    const lip=(x,t)=>[x*(width(t)-.002),height(t)-.002,end(t)-s*(t===1?.022:.002)];
    trim.quad([0,1,s],lip(-1,.97),lip(1,.97),lip(1,1),lip(-1,1),dark);
    for(const k of [-1,1]){
      const pillar=(t,d)=>[k*(width(t)-(d?.002:.024)),height(t),end(t)-s*(d?.03:.002)];
      trim.quad([k,0,s],pillar(0,false),pillar(0,true),pillar(1,true),pillar(1,false),dark);
    }
  }

  // Taper and recline each upper ring independently in chassis space.
  function block(x,y,z,w,d,h,top,lean,colour){
    const row=(s,t)=>[x+s*(t?top:w),y+t*h,z+t*lean];
    function point(s,t,k){const v=row(s,t);v[2]+=k*d;return v;}
    for(const s of [-1,1]){
      trim.quad([s,0,0],point(s,0,-1),point(s,0,1),point(s,1,1),point(s,1,-1),colour);
      trim.quad([0,0,s],point(-1,0,s),point(1,0,s),point(1,1,s),point(-1,1,s),colour);
    }
    trim.quad(up,point(-1,1,-1),point(1,1,-1),point(1,1,1),point(-1,1,1),colour);
    trim.quad(down,point(-1,0,-1),point(1,0,-1),point(1,0,1),point(-1,0,1),colour);
  }
  for(const s of [-1,1]){
    const x=s*.335;
    block(x,.32,-.13,.263,.069,.272,.213,-.082,0x35383b);
    block(x,.59,-.212,.123,.064,.139,.108,-.023,0x47474a);
    block(x,.54,-1.019,.123,.058,.127,.106,-.02,0x47474a);
  }
  block(0,.32,-.943,.604,.064,.225,.566,-.074,0x35383b);
  block(0,.32,.685,.635,.157,.111,.595,-.048,0x23272b);
  block(.335,.423,.542,.179,.088,.071,.122,.025,0x181b1e);
}

// Fixed upper body for scripted cars. +Z is forward, +X is driver's left.
function seatedDriver(trim){
  const x=.335,skin=0xc58a65,hair=0x33231e,jacket=0x32627c;
  // Each section gives centre, two radii and colour of the following band.
  function loft(n,sections,alongZ=false){
    let previous,finish;
    for(const [cx,y,z,w,r,colour] of sections){
      const ring=Array.from({length:n},(_,i)=>{
        const t=i*2*Math.PI/n,h=r*Math.cos(t);
        return [cx+w*Math.sin(t),y+(alongZ?h:0),z+(alongZ?0:h)];
      });
      if(previous)for(let i=0;i<n;i++){
        const j=(i+1)%n,t=(i+.5)*2*Math.PI/n,h=Math.cos(t);
        trim.quad([Math.sin(t),alongZ?h:0,alongZ?0:h],previous[i],previous[j],ring[j],ring[i],finish,true);
      }
      previous=ring;
      finish=colour;
    }
  }
  loft(6,[[x,.32,.018,.167,.112,jacket],[x,.49,.003,.218,.115,jacket],
    [x,.542,-.006,.083,.073,skin],[x,.61,-.006,.059,.059]]);
  loft(8,[[x,.55,.031,.034,.045,skin],[x,.59,.018,.076,.094,skin],
    [x,.663,.002,.091,.114,skin],[x,.714,-.006,.095,.113,hair],
    [x,.774,-.016,.071,.085,hair],[x,.792,-.016,.004,.004]]);
  for(const s of [-1,1]){
    loft(4,[[x+s*.165,.483,-.038,.052,.054,jacket],[x+s*.206,.396,.145,.057,.063,jacket],
      [x+s*.151,.491,.295,.042,.043,skin],[x+s*.13,.534,.345,.037,.037,skin],
      [x+s*.128,.538,.381,.012,.014]],true);
  }
  // Square-section steering rim, tipped back towards the hands.
  function rim(i,j){
    const t=i*Math.PI/6,a=j*Math.PI/2,r=.15+.014*Math.cos(a),d=.014*Math.sin(a);
    const h=r*Math.sin(t);
    return [x+r*Math.cos(t),.46+.92*h+.39*d,.375-.39*h+.92*d];
  }
  for(let i=0;i<12;i++)for(let j=0;j<4;j++){
    const a=rim(i,j),b=rim(i,j+1),c=rim(i+1,j+1),d=rim(i+1,j);
    const opposite=rim(i+.5,j+2.5);
    trim.quad(rim(i+.5,j+.5).map((v,k)=>v-opposite[k]),a,b,c,d,dark);
  }
}

function greenhouse(frame,glass,trim,interior,rearSlope=.46,frontSlope=.72){
  // The door glass is cut into a ruled surface. Reserve the middle
  // pillar in world metres at both heights so its edges stay upright.
  const back=t=>-1.68+rearSlope*t,front=t=>1.055-frontSlope*t;
  const height=t=>.32+.518*t,width=t=>.716-.119*t;
  if(interior)furnishings(trim,back,front,height,width);
  for(const side of [-1,1]){
    const face=[side,0,0];
    const row=t=>[back(t),back(t)+.115,-.38,-.304,front(t)-.085,front(t)]
      .map(z=>[side*width(t),height(t),z]);
    let prev;
    for(const t of [0,.072,.10,.9,.935,1]){
      const current=row(t);
      if(prev)for(let j=0;j<5;j++){
        const pane=(j===1||j===3) && t===.9;
        const edge=j===0||j===4||t===.072||t===1;
        const batch=edge?frame:pane?glass:trim;
        batch.quad(face,prev[j],prev[j+1],current[j+1],current[j],edge?0xffffff:pane?0x2d4556:dark);
      }
      prev=current;
    }
    // Side mirrors, door handles and the gap between the doors.
    const tip=side*.98;
    trim.quad(face,[tip,.389,.72],[tip,.39,.87],[tip,.47,.86],[tip,.475,.73],dark);
    for(const end of [-1,1]){
      const z=end>0 ? .87 : .72;
      trim.quad([0,0,end],[side*.69,.367,z],[tip,.39,z],[tip,.47,z],[side*.74,.445,z],end>0?dark:chrome);
    }
    frame.quad(up,[side*.69,.446,.72],[tip,.475,.72],[tip,.47,.87],[side*.69,.446,.87]);
    for(const z of [-1.22,-.235]){
      const p=(a,y)=>[side*.875,y,z+a];
      trim.quad(face,p(0,.195),p(.15,.195),p(.15,.216),p(0,.216),chrome);
    }
    for(const [y1,x1,y2,x2] of [[-.27,.846,.085,.862],[.085,.862,.123,.882],[.123,.882,.255,.867]]){
      const p=(x,y,z)=>[x*side,y,z];
      trim.quad(face,p(x1,y1,-.35),p(x1,y1,-.342),p(x2,y2,-.342),p(x2,y2,-.35),dark);
    }
  }
  for(const end of [-1,1]){
    const point=(t,x)=>[width(t)*x,height(t),end>0?front(t):back(t)];
    let prev;
    for(const t of [0,.055,.94,1]){
      const row=[-1,-.92,.92,1].map(x=>point(t,x));
      if(prev)for(let i=0;i<3;i++){
        const pane=i===1 && t===.94;
        (pane?glass:frame).quad([0,0,end],prev[i],prev[i+1],row[i+1],row[i],pane?0x30485c:0xffffff);
      }
      prev=row;
    }
  }
  let prev;
  // Cluster samples near the bends. The perimeter stays on the straight
  // top edges of all four panes, including both windscreen corners.
  for(let i=0;i<=10;i++){
    const x=-Math.cos(i*Math.PI/10),row=[];
    for(let j=0;j<=8;j++){
      const t=-Math.cos(j*Math.PI/8);
      const h=height(1)+.057*(1-x**4)*(1-t**4);
      row.push([x*width(1),h,back(1)+(front(1)-back(1))*(1+t)/2]);
    }
    if(prev)for(let j=0;j<row.length-1;j++)
      frame.quad(up,prev[j],prev[j+1],row[j+1],row[j],0xffffff,true);
    prev=row;
  }
}

function rim(wheel,side,metal){
  const disc=panels(),out=[side,0,0];
  const p=(r,t,d)=>[side*d,r*Math.cos(t),r*Math.sin(t)];
  for(let i=0;i<32;i++){
    const a=i*Math.PI/16,b=(i+1)*Math.PI/16;
    for(const [r,s,d,color] of [[.001,.055,.146,chrome],[.055,.175,.136,0x485059],[.175,.195,.142,chrome]])
      disc.quad(out,p(r,a,d),p(s,a,d),p(s,b,d),p(r,b,d),color);
  }
  for(let i=0;i<8;i++){
    const a=i*Math.PI/4;
    disc.quad(out,p(.04,a-.32,.145),p(.183,a-.02,.144),p(.183,a+.176,.144),p(.04,a+.33,.145),0xe5e9ec);
  }
  disc.mesh(wheel,'Alloy rim',metal);
}

// Three vec4s per lot: origin and tangent, dimensions, plaster and half pane.
export const frontTrace=`
uniform vec4 glassLots[36];
uniform int glassCount;
vec4 frontHit(vec3 origin,vec3 ray){
  vec4 hit=vec4(0.,0.,-1.,1e6);
  for(int i=0;i<12;i++){
    if(i>=glassCount)break;
    vec4 frame=glassLots[3*i],bounds=glassLots[3*i+1];
    vec2 outward=vec2(-frame.w,frame.z);
    float inward=-dot(ray.xz,outward);
    if(inward<.0001)continue;
    vec2 delta=origin.xz-frame.xy;
    float t=dot(delta,outward)/inward;
    if(t<=0. || t>=hit.w)continue;
    float x=dot(delta+t*ray.xz,frame.zw),y=origin.y+t*ray.y-bounds.y;
    if(x>=0. && x<bounds.x && y>=0. && y<bounds.z)hit=vec4(x,y,float(i),t);
  }
  return hit;
}
`;

// Both receivers use the municipal scene's single sun and hemisphere.
// Insert after the Three light declarations so the reflected normal is
// independent of the road or window normal.
export function lightFronts(shader,response,detail={value:1},seeds,awning){
  shader.uniforms.shopSign=awning?.sign??{value:null};
  shader.uniforms.frontAwning=awning?.enabled??{value:0};
  shader.uniforms.frontCourses=awning?.courses??{value:1};
  shader.uniforms.frontSeeds=seeds??{value:new Float32Array(24)};
  shader.uniforms.frontDetail=detail;
  shader.uniforms.frontResponse=response;
  shader.fragmentShader=interior+apartmentRoom+stoneCourses+'#define SHOP_MASK_RED\n'+awningCloth+frontTrace+shader.fragmentShader.replace('#include <lights_pars_begin>',`
#include <lights_pars_begin>
uniform float frontResponse,frontDetail,frontAwning,frontCourses;
uniform vec2 frontSeeds[12];
vec3 frontIrradiance(int i,vec4 hit,float depth,vec3 outward){
  vec4 frame=glassLots[i];
  vec3 n=mat3(viewMatrix)*outward;
  vec3 flux=getAmbientLightIrradiance(ambientLightColor);
  #if NUM_HEMI_LIGHTS > 0
    flux+=getHemisphereLightIrradiance(hemisphereLights[0],n);
  #endif
  #if NUM_DIR_LIGHTS > 0
    float sun=max(dot(n,directionalLights[0].direction),0.);
    #ifdef PASSY_BLOCK_SUN
      if(sun>0. && blockEnabled>0.){
        vec2 xz=frame.xy+frame.zw*hit.x+vec2(-frame.w,frame.z)*depth;
        vec3 wall=vec3(xz.x,glassLots[i+1].y+hit.y,xz.y);
        sun*=blockVisibility(wall+outward*.085);
      }
    #endif
    flux+=sun*directionalLights[0].color;
  #endif
  return flux*RECIPROCAL_PI;
}
vec3 frontColour(vec4 hit){
  int i=int(hit.z)*3;
  vec4 bounds=glassLots[i+1],plaster=glassLots[i+2];
  float storey=floor(hit.y/3.2),y=mod(hit.y,3.2);
  bool shop=storey<.5;
  float x=abs(mod(hit.x,bounds.w)-.5*bounds.w);
  bool balcony=storey==2. || storey==floor(bounds.z/3.2+.5)-1.;
  float sill=shop?.32:(balcony?.24:.69);
  float edge=min((shop?plaster.w:.26*bounds.w)-x,min(y-sill,2.72-y));
  float blur=clamp(.0025*hit.w,.025,.3);
  vec3 wall=shop?vec3(.737,.667,.549):plaster.rgb;
  vec3 pane=shop && hit.x<bounds.w?vec3(.169,.098,.055):vec3(.12,.18,.22);
  vec4 frame=glassLots[i];
  vec3 factor=mix(vec3(.72),frontIrradiance(i,hit,0.,vec3(-frame.w,0.,frame.z)),frontResponse);
  return factor*mix(wall,pane,smoothstep(-blur,blur,edge));
}

// Traverse backwards from the wall. The greatest positive depth is
// the first balcony surface seen from the road or the pane.
void balconyHit(vec2 hit,vec2 slope,vec2 size,float floorY,float limit,
                inout float depth,inout vec3 normal,inout bool iron){
  vec2 p=hit-vec2(0.,floorY);
  vec2 end=p-slope*.75;
  if(max(p.y,end.y)<-.1 || min(p.y,end.y)>1.005)return;
  vec2 safe=mix(vec2(.000001),slope,greaterThan(abs(slope),vec2(.000001)));
  vec2 a=(p-vec2(0.,-.10))/safe,b=(p-vec2(size.x,.07))/safe;
  vec2 exitAt=max(a,b),enterAt=min(a,b);
  float z=min(.75,min(exitAt.x,exitAt.y));
  if(z>depth && z<limit && z>=max(enterAt.x,enterAt.y)){
    depth=z;
    normal=z==.75?vec3(0.,0.,1.):exitAt.y<=exitAt.x?
      vec3(0.,-sign(slope.y),0.):vec3(-sign(slope.x),0.,0.);
    iron=false;
  }
  vec2 rail=p-.71*slope,post=p-.70*slope;
  if(.71>depth && .71<limit && rail.x>=0. && rail.x<size.x &&
     (abs(rail.y-.2125)<.0325 || abs(rail.y-.9725)<.0325)){
    depth=.71;iron=true;normal=vec3(0.,0.,1.);
  }
  if(.70>depth && .70<limit && post.x>=0. && post.x<size.x &&
      post.y>=.06 && post.y<.98 && mod(post.x,size.y/8.)<.042){
    depth=.70;iron=true;normal=vec3(0.,0.,1.);
  }
}
// Both panels span a single display. Test the bay at each intersection,
// since an oblique ray can cross a bay boundary before reaching the wall.
bool awningHit(vec2 hit,vec2 slope,vec2 size,float width,float limit,
               inout float depth,out vec2 uv,out float kind){
  vec2 edge=hit-.88*slope;
  if(min(hit.y,edge.y)>2.83 || max(hit.y,edge.y)<2.20)return false;
  if(depth<.88 && limit>.88 && edge.y>=2.20 && edge.y<=2.38 &&
      edge.x>=size.y && edge.x<size.x){
    uv=vec2(mod(edge.x,size.y)-.5*size.y,edge.y-2.20);
    if(abs(uv.x)<=width){
      kind=4.+mod(floor(edge.x/size.y)-1.,4.);
      depth=.88;
      return true;
    }
  }
  float divisor=.45/.88-slope.y;
  if(abs(divisor)<.00001)return false;
  float z=(2.83-hit.y)/divisor;
  if(z<=depth || z> .88 || z>=limit)return false;
  float x=hit.x-slope.x*z;
  if(x<size.y || x>=size.x)return false;
  uv=vec2(mod(x,size.y)-.5*size.y,.988*(1.-z/.88));
  if(abs(uv.x)>width)return false;
  kind=3.;
  depth=z;
  return true;
}
vec3 reflectedFront(inout vec4 hit,vec3 worldRay,float footprint,vec3 sky){
  if(frontDetail<=0. || glassCount!=12)return frontColour(hit);
  int i=int(hit.z)*3;
  vec4 frame=glassLots[i],bounds=glassLots[i+1];
  vec3 outDir=vec3(-frame.w,0.,frame.z),along=vec3(frame.z,0.,frame.w);
  vec3 ray=vec3(dot(worldRay,along),worldRay.y,-dot(worldRay,outDir));
  vec2 slope=ray.xy/ray.z;
  float depth=0.;
  vec3 face=vec3(0.);
  bool iron=false;
  balconyHit(hit.xy,slope,bounds.xw,6.4,hit.w*ray.z,depth,face,iron);
  balconyHit(hit.xy,slope,bounds.xw,bounds.z-3.2,hit.w*ray.z,depth,face,iron);
  vec2 clothUV;
  float kind;
  if(frontAwning>0. && awningHit(hit.xy,slope,bounds.xw,glassLots[i+2].w,
                                  hit.w*ray.z,depth,clothUV,kind)){
    hit.xy-=slope*depth;
    hit.w-=depth/ray.z;
    vec3 n=kind==3.?normalize(.45*outDir+vec3(0.,.88,0.)):outDir;
    if(dot(n,worldRay)>0.)n=-n;
    int dye=int(hit.z)%4;
    vec3 base=(dye==0?vec3(19.,52.,43.):dye==1?vec3(92.,25.,20.):
               dye==2?vec3(26.,39.,62.):vec3(91.,63.,38.))/255.;
    vec3 colour=awningFinish(base,clothUV,kind,vec2(footprint,0.),vec2(0.,footprint));
    return colour*mix(vec3(.72),frontIrradiance(i,hit,depth,n),frontResponse);
  }
  if(depth>0.){
    hit.xy-=slope*depth;
    hit.w-=depth/ray.z;
    vec3 n=face.x*along+vec3(0.,face.y,0.)+face.z*outDir;
    vec3 colour=(iron?vec3(13.,18.,22.):vec3(188.,170.,140.))/255.;
    return colour*mix(vec3(.72),frontIrradiance(i,hit,depth,n),frontResponse);
  }
  vec2 seeds=frontSeeds[int(hit.z)];
  if(ray.z<.05 || seeds.y==0.)return frontColour(hit);
  if(hit.y>=3.2){
    float floorId=floor(hit.y/3.2),col=floor(hit.x/bounds.w);
    bool balcony=floorId==2. || floorId==round(bounds.z/3.2)-1.;
    float sill=balcony?.24:.69,width=.26*bounds.w;
    vec2 p=hit.xy-vec2((col+.5)*bounds.w,floorId*3.2);
    vec2 entry=p+.18*slope;
    if(abs(p.x)>=width || p.y<sill || p.y>=2.72){
      if(frontCourses<=0.)return frontColour(hit);
      float tag=-(balcony?4000.:2000.)-round(width*1000.);
      float shade=stoneBay(vec4(p,width,tag),vec2(max(.001,footprint)));
      vec3 light=mix(vec3(.72),frontIrradiance(i,hit,0.,outDir),frontResponse);
      return shade*glassLots[i+2].rgb*light;
    }
    vec3 fill=frontIrradiance(i,hit,-.18,outDir);
    if(abs(entry.x)>=width || entry.y<sill || entry.y>=2.72)
      return fill*vec3(188.,170.,140.)/255.;
    if(abs(p.x+.11*slope.x)<.036 || abs(p.y+.12*slope.y-2.23)<.04)
      return fill*vec3(13.,18.,22.)/255.;
    float id=seeds.y+(floorId-1.)*round(bounds.x/bounds.w)+col;
    vec3 inside=apartment(vec4(entry,width,-id),ray,max(.001,footprint),1.);
    float f=.04+.96*pow(1.-clamp(ray.z,0.,1.),5.);
    return mix(inside,sky,f*smoothstep(0.,.16,ray.y));
  }
  if(hit.y<.32 || hit.y>=2.72 || abs(mod(hit.x,bounds.w)-.5*bounds.w)>=glassLots[i+2].w){
    if(frontCourses<=0.)return frontColour(hit);
    vec3 stone=groundCourses(vec3(188.,170.,140.)/255.,hit.xy,max(.001,footprint));
    return stone*mix(vec3(.72),frontIrradiance(i,hit,0.,outDir),frontResponse);
  }
  if(hit.x<bounds.w)return frontColour(hit);
  float bay=floor(hit.x/bounds.w),halfWidth=glassLots[i+2].w;
  vec2 aperture=hit.xy-vec2((bay+.5)*bounds.w,.32);
  vec2 entry=aperture+.18*slope;
  vec3 light=mix(vec3(.72),frontIrradiance(i,hit,-.18,outDir),frontResponse);
  if(abs(entry.x)>=halfWidth || entry.y<0. || entry.y>=2.4 ||
      abs(aperture.x+.11*slope.x)<.036 || abs(aperture.y+.12*slope.y-1.91)<.04)
    return light*vec3(188.,170.,140.)/255.;
  float seed=seeds.x+bay;
  int tint=(int(hit.z)+3*int(bay))%4;
  vec3 glass=light*(tint==0?vec3(27.,43.,54.):tint==1?vec3(17.,26.,34.):
    tint==2?vec3(45.,60.,67.):vec3(69.,77.,79.))/255.;
  float distanceToGlass=hit.w+.18/ray.z;
  vec3 room=shopColour(glass,max(.001,footprint),vec4(entry,halfWidth,seed),
                       ray*distanceToGlass,0.,1.);
  return mix(room,glass,smoothstep(.035,.10,footprint));
}
`);
}

// Borrow the same daylight map and rotation as the municipal dome.
// The direct-lit glass remains the substrate below the skyline.
export function reflectGlazing(material,sky,fronts){
  return reflectFinish(material,sky,fronts,false);
}

function reflectFinish(material,sky,fronts,coat){
  if(!sky)return;
  const inverse=new T.Matrix3().setFromMatrix4(new T.Matrix4().makeRotationFromQuaternion(
    sky.quaternion.clone().invert()));
  const strength={value:1};
  if(fronts){
    material.userData.frontResponse={value:1};
    material.userData.frontDetail={value:1};
  }
  material.customProgramCacheKey=()=>coat?'passy-coat-1':fronts?'passy-fronts-1':'passy-glass-1';
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,{glassSky:{value:sky.material.map},glassInverse:{value:inverse},
      glassReflection:strength});
    if(fronts){
      Object.assign(shader.uniforms,{glassLots:fronts.glassLots,glassCount:fronts.glassCount});
      lightFronts(shader,material.userData.frontResponse,material.userData.frontDetail,fronts.frontSeeds,fronts.awning);
    }
    shader.fragmentShader=citySkyShader(shader,sky)+`
      uniform sampler2D glassSky;
      uniform mat3 glassInverse;
      uniform float glassReflection;
    `+shader.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 glassEye=normalize(vViewPosition);
      vec3 glassWorld=transformDirectionByInverseViewMatrix(reflect(-glassEye,normal),viewMatrix);
      vec3 glassRay=glassInverse*glassWorld;
      vec2 glassUV=vec2(atan(glassRay.z,-glassRay.x)/(2.*PI),.5+asin(clamp(glassRay.y,-1.,1.))/PI);
      vec2 glassDx=dFdx(glassUV),glassDy=dFdy(glassUV);
      glassDx.x-=round(glassDx.x);
      glassDy.x-=round(glassDy.x);
      ${coat?`
        vec2 skySize=vec2(textureSize(glassSky,0));
        float footprint=max(length(glassDx*skySize),length(glassDy*skySize));
        float lobe=roughnessFactor*roughnessFactor*skySize.y/PI;
        float glassLevel=log2(max(1.,max(footprint,lobe)));
        vec3 glassLight=cloudSky(textureLod(glassSky,glassUV,glassLevel).rgb,glassUV,glassLevel);
      `:`vec3 glassLight=cloudSkyGrad(textureGrad(glassSky,glassUV,glassDx,glassDy).rgb,glassUV,glassDx,glassDy);`}
      float glassF=.04+.96*pow(1.-clamp(dot(normal,glassEye),0.,1.),5.);
      float coverage=smoothstep(0.,.12,glassRay.y);
      ${fronts?`
        vec3 glassOrigin=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
        vec4 facade=frontHit(glassOrigin,glassWorld);
        if(facade.z>=0.){
          glassLight=reflectedFront(facade,glassWorld,.003*facade.w,glassLight);
          coverage=1.;
        }
      `:''}
      outgoingLight=mix(outgoingLight,glassLight,glassReflection*glassF*coverage);
      #include <opaque_fragment>
    `);
  };
  return strength;
}

export function roadBody(sky,fronts,scripted=false){
  const car=new T.Group(),cabin=new T.Group(),wheels=[];
  const finish=(roughness,metalness)=>new T.MeshStandardMaterial({roughness,metalness,vertexColors:true});
  const paint=finish(.34,.28),glass=finish(.18,.18),trim=finish(.54,.18),metal=finish(.32,.44);
  const reflection=reflectGlazing(glass,sky,fronts);
  const coat=reflectFinish(paint,sky,undefined,true);
  paint.color.setHex(0x186c76);
  const rubber=new T.MeshStandardMaterial({color:0x20232b,roughness:.89});
  const shell=panels(),fittings=panels(),lights=panels();
  body(shell,fittings,lights);
  shell.mesh(car,'Body panels',paint);
  fittings.mesh(car,'Bumpers and trim',trim);
  lights.mesh(car,'Light clusters',new T.MeshBasicMaterial({vertexColors:true}));
  car.add(cabin);
  if(sky){
    glass.transparent=true;
    glass.opacity=.5;
    glass.name='Passy tinted glazing';
  }
  function buildCabin(group,rear,front){
    const frame=panels(),panes=panels(),details=panels();
    greenhouse(frame,panes,details,!!sky,rear,front);
    frame.mesh(group,'Roof and pillars',paint);
    panes.mesh(group,'Glazing',glass);
    const driverStart=details.count;
    if(sky && scripted)seatedDriver(details);
    details.mesh(group,'Window surrounds',trim);
    if(details.count>driverStart)group.getObjectByName('Window surrounds').geometry.userData.driverStart=driverStart;
  }
  buildCabin(cabin);
  if(scripted){
    // Estate and fastback use the same belt line and cabin topology.
    for(const [rear,front] of [[.105,.59],[.74,.84]]){
      const target=new T.Group();
      buildCabin(target,rear,front);
      for(const [i,part] of cabin.children.entries()){
        const shape=target.children[i].geometry;
        for(const key of ['position','normal']){
          const list=part.geometry.morphAttributes[key]??=[];
          list.push(shape.attributes[key]);
        }
      }
    }
    for(const part of cabin.children)part.updateMorphTargets();
  }
  for(const side of [-1,1])for(const z of axles){
    const wheel=new T.Mesh(new T.CylinderGeometry(.30,.30,.27,32).rotateZ(Math.PI/2),rubber);
    wheel.position.set(side*.76,-.358,z);
    car.add(wheel);
    rim(wheel,side,metal);
    wheels.push(wheel);
  }
  car.visible=false;
  return {car,cabin,wheels,paint,reflection,coat};
}
