// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

const direct = [1, 1, 1];
const dot = (a,b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const subtract = (a,b) => a.map((v,i)=>v-b[i]);
const point = p => Array.isArray(p) && p.length===3 && p.every(Number.isFinite);

// Build the crossing test for the rectangular face once. Corners run from the
// lower hinge round the leaf. The same test applies to the shared room aperture.
function rectangle(corners) {
  if (!Array.isArray(corners) || corners.length!==4 || !corners.every(point)) throw Error('Rectangle acoustique invalide.');
  const [origin,b,c,d]=corners, u=subtract(b,origin), v=subtract(d,origin);
  const uu=dot(u,u), vv=dot(v,v);
  if (uu<1e-8 || vv<1e-8 || Math.abs(dot(u,v))>1e-5*Math.sqrt(uu*vv) ||
      c.some((x,i)=>Math.abs(x-origin[i]-u[i]-v[i])>1e-4)) throw Error('Rectangle acoustique déformé.');
  const normal=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
  return (from,to)=>{
    const delta=subtract(to,from), denominator=dot(delta,normal);
    if (Math.abs(denominator)<1e-10) return false;
    const t=dot(subtract(origin,from),normal)/denominator;
    if (t<0 || t>1) return false;
    const hit=from.map((x,i)=>x+t*delta[i]-origin[i]);
    const along=dot(hit,u)/uu, up=dot(hit,v)/vv;
    return along>=-1e-7 && along<=1+1e-7 && up>=-1e-7 && up<=1+1e-7;
  };
}

function roomContains(room) {
  const {origin_m:origin,bounds_m:bounds,yaw_deg:yaw}=room;
  if (!point(origin) || !Array.isArray(bounds) || bounds.length!==2 || !bounds.every(point) ||
      bounds[0].some((n,i)=>n>=bounds[1][i]) || !Number.isFinite(yaw)) throw Error('Volume acoustique invalide.');
  const angle=yaw*Math.PI/180, cos=Math.cos(angle), sin=Math.sin(angle);
  return p=>{
    const [x,y,z]=subtract(p,origin);
    return [cos*x-sin*z,y,sin*x+cos*z].every((v,i)=>v>=bounds[0][i]-1e-8 && v<=bounds[1][i]+1e-8);
  };
}

export function courtyardPath(recipe,door,content) {
  if (recipe.version!==1 || recipe.door_id!==door.id || recipe.door_sha256!==content.sha256('door') ||
      recipe.source_contact_sha256!==content.sha256('contact') || !point(recipe.source_m) ||
      !point(recipe.material?.transmission) || recipe.material.transmission.some(t=>t<0 || t>1) ||
      recipe.material.bands_hz?.join(',')!=='250,1000,4000' ||
      recipe.rooms?.length!==2 || recipe.portal?.rooms?.length!==2 ||
      new Set(recipe.rooms.map(r=>r.id)).size!==2 ||
      recipe.rooms.some((r,i)=>r.id!==recipe.portal.rooms[i])) throw Error('Recette acoustique incompatible.');
  const rooms=recipe.rooms.map(roomContains), recipeSource=recipe.source_m;
  if (rooms.filter(contains=>contains(recipeSource)).length!==1) throw Error('Source hors de sa cellule acoustique.');
  const throughPortal=rectangle(recipe.portal.corners_m);
  let throughExit;
  if(recipe.exit) {
    const {room,portal}=recipe.exit;
    if(!room?.id || recipe.rooms.some(r=>r.id===room.id) || portal?.rooms?.length!==2 ||
        portal.rooms[0]!==recipe.rooms[1].id || portal.rooms[1]!==room.id)
      throw Error('Sortie acoustique incompatible.');
    rooms.push(roomContains(room));
    throughExit=rectangle(portal.corners_m);
  }
  const closed=rectangle(recipe.panel_corners_m.closed), open=rectangle(recipe.panel_corners_m.open);
  const forSource=(source,eye,yaw,pitch,state,strict=false)=>{
    if (!state || state.id!==recipe.door_id || typeof state.open!=='boolean' || state.revision==null ||
        !point(eye) || !Number.isFinite(yaw) || !Number.isFinite(pitch)) return;
    // Adjacent volumes share a face. Own its roundoff band on the
    // source side: a ray ending on that face need not cross the doorway.
    // The ray is between two moving poses. Apply the measured portal only
    // when both endpoints belong to the published cells and the segment
    // crosses their shared aperture; all other scene paths remain direct.
    const sourceRoom=rooms.findIndex(contains=>contains(source));
    const eyeRoom=rooms.findIndex(contains=>contains(eye));
    const near=Math.min(sourceRoom,eyeRoom), far=Math.max(sourceRoom,eyeRoom);
    const connected=near>=0 && (near===far ||
      ((far!==2 || throughExit(source,eye)) && (near!==0 || throughPortal(source,eye))));
    if (strict && !connected) return;
    const through=connected && near===0 && far>0;
    const blocked=through && (state.open ? open : closed)(source,eye);
    // Inverse of the camera's YXZ orientation. The binaural renderer uses +X
    // right, +Y up, -Z forward and computes distance attenuation and delay.
    const [x,y,z]=subtract(source,eye);
    const right=Math.cos(yaw)*x-Math.sin(yaw)*z, back=Math.sin(yaw)*x+Math.cos(yaw)*z;
    return {energy:blocked ? recipe.material.transmission : direct,
      relative:[right,Math.cos(pitch)*y+Math.sin(pitch)*back,-Math.sin(pitch)*y+Math.cos(pitch)*back],
      revision:String(state.revision)};
  };
  const path=(eye,yaw,pitch,state)=>forSource(recipeSource,eye,yaw,pitch,state,true);
  path.forSource=(source,eye,yaw,pitch,state)=>forSource(source,eye,yaw,pitch,state);
  return path;
}

// The stationary walker sounds independently of keyboard input. Slips in the
// page clock skip overdue strikes and never play a catch-up burst.
export function installCourtyardAudio(button,createVoice,readPath,onError,signal) {
  const interval=1000*.75/1.4;
  let voice, enabled=false, timer, previous, sequence=0;

  function reset() {
    if (previous) voice?.resetRemote();
    previous=undefined;
    clearTimeout(timer);
  }
  function update() {
    if (!enabled) return;
    const path=readPath();
    if (!path) {reset();return;}
    const changed=!previous || previous.revision!==path.revision || previous.energy!==path.energy ||
      path.relative.some((n,i)=>n!==previous.relative[i]);
    if (changed && !voice.remotePath(path)) {reset();return;}
    if (!previous) timer=setTimeout(strike,interval);
    previous=path;
  }
  function strike() {
    update();
    if (!previous) return;
    voice.remoteStrike(++sequence,1.4);
    timer=setTimeout(strike,interval);
  }
  function stop() {
    enabled=false;
    previous=undefined;
    clearTimeout(timer);
    button.setAttribute('aria-pressed','false');
    const old=voice;
    voice=undefined;
    return old?.dispose();
  }
  button.hidden=false;
  button.disabled=false;
  button.addEventListener('click',async()=>{
    button.disabled=true;
    try {
      if (enabled) {await stop();return;}
      const current=createVoice({banks:'fixed',onError:error=>{
        if (voice!==current) return;
        void stop();
        if (!signal.aborted) onError(error);
      }});
      voice=current;
      if (!await current.activate() || current!==voice || signal.aborted) return;
      enabled=true;
      button.setAttribute('aria-pressed','true');
      update();
    } catch (error) {
      await stop();
      if (!signal.aborted) onError(error);
    } finally {button.disabled=signal.aborted;}
  },{signal});
  signal.addEventListener('abort',()=>{button.disabled=true;void stop();},{once:true});
  return {update,reset};
}
