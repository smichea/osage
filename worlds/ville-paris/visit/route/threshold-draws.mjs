// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';

export function checkDraws({draws,confirmed,start,suspended,peak,worker,closeDelivery,firstAckAt},spec,pause,reclose=false,overlap=false,s5=false) {
  const phases=[];
  let previous=-Infinity;
  for(const frame of draws) {
    const {at,calls,revision,angle,eye,shown,error}=frame;
    assert(at>=previous && calls>0);
    previous=at;
    if(phases.at(-1)!==revision) phases.push(revision);
    assert(Number.isFinite(angle) && Math.abs(angle-(revision%2?spec.angle_deg:0))<.001);
    assert(error>=0 && error<.000001 && Math.abs(eye-shown)<.000001);
  }
  if(reclose && !overlap && !phases.includes(3)) assert.deepEqual(phases,[0,1,2,4,5,6]);
  else assert.deepEqual(phases,reclose?[0,1,2,3,4,5,6]:[0,1,2,3,4]);
  const frames=n=>draws.filter(d=>d.revision===n);
  const closed=frames(2),opened=frames(reclose?5:3);
  assert(Math.abs(frames(0).at(-1).eye-start)<.001);
  const lastOpen=frames(1).at(-1);
  assert(lastOpen.eye>.77 && lastOpen.applied===0);
  if(s5) {
    // The TCP backlog can deliver the close and several poses in one frame.
    assert(closeDelivery.applied===0 && closeDelivery.shown>.77);
    assert(lastOpen.at<=closeDelivery.at && closeDelivery.at<=firstAckAt && closeDelivery.at<=closed[0].at);
    assert(Math.abs(lastOpen.eye-closed[0].eye)<=.18001);
  } else assert(closed[0].eye>.77 && closed[0].applied===0);
  const margin=.30+spec.size[2]/2;
  assert(closed.every(d=>d.eye-margin>.002),'camera inside closed panel clearance');
  const contact=closed.find(d=>d.applied>=48 && d.eye<.33);
  assert(contact && closed.at(-1).at-contact.at>=300);
  assert(closed.filter(d=>d.at>=contact.at).every(d=>Math.abs(d.eye-margin-.003)<.001));
  const jump=Math.max(...draws.flatMap((d,i)=>(d.revision===3 || d.revision===5)?[Math.abs(d.eye-draws[i-1].eye)]:[]));
  assert.equal(peak,jump);
  assert(jump<=.18001,'reopening camera jump '+jump);
  if(pause) {
    assert(suspended.ms>=650 && suspended.steps>0);
    const resumed=reclose?frames(4):opened;
    const before=draws[draws.indexOf(resumed[0])-1];
    assert(before.at<=suspended.at && suspended.at+suspended.ms<=resumed[0].at);
    assert(resumed[0].applied>=suspended.applied+suspended.steps);
    if(reclose) {
      assert(Math.abs(before.eye-suspended.from)<.000001);
      if(worker) assert(suspended.offered<before.eye-.001);
      if(overlap) assert(before.eye>.10 && before.eye<.30);
      else assert(Math.abs(before.eye-margin-.003)<.001);
      assert(resumed.at(-1).at-resumed[0].at>=300);
      assert(resumed.every(d=>Math.abs(d.eye-before.eye)<.001),'moved through reclosed door');
    }
  } else assert.equal(suspended,undefined);
  assert(Math.abs(opened.at(-1).eye-confirmed)<.001);
  assert(Math.abs(frames(reclose?6:4)[0].eye-confirmed)<.001);
}

// A replacement is a new arrival. Independently measure its capsule
// distance to the finite current leaf in the authored hinge frame.
export function checkReplacement(row,spec,reopen=false) {
  const {grants,draws,fresh,offers}=row;
  assert.equal(grants.length,3);
  assert.deepEqual(grants.map(g=>g.actor),[offers.actor,null,fresh.actor]);
  assert.deepEqual(grants.map(g=>g.grant),[1,0,2]);
  assert(grants[0].at<grants[1].at && grants[1].at<grants[2].at);
  assert.notEqual(fresh.actor,offers.actor);
  assert.equal(grants[2].applied,0);
  assert.equal(fresh.transport,'webtransport');
  assert(fresh.neutral && fresh.first===1 && fresh.last>=48);
  const resumed=draws.filter(d=>d.actor===fresh.actor);
  assert(resumed.length>0);
  assert(draws.every(d=>d.at<grants[1].at?d.actor===offers.actor:d.at>=grants[2].at && d.actor===fresh.actor));
  const spawn=grants[2].feet,angle=reopen?spec.angle_deg:0;
  const acknowledged=resumed.findIndex(d=>d.applied>=48);
  assert(acknowledged>=0,'no rendered acknowledgement of the neutral history');
  for(const frame of resumed.slice(0,acknowledged+1)) {
    assert.equal(frame.revision,reopen?3:2);
    assert(Number.isFinite(frame.angle) && Math.abs(frame.angle-angle)<.001 && frame.calls>0);
    assert(frame.error<.000001 && Math.hypot(...frame.feet.map((x,i)=>x-spawn[i]))<.001);
  }
  const [dx,dy,dz]=spawn.map((x,i)=>x-spec.hinge[i]);
  function gap(rotation) {
    const yaw=(spec.frame_yaw_deg+rotation)*Math.PI/180;
    const along=dx*Math.cos(yaw)-dz*Math.sin(yaw),normal=dx*Math.sin(yaw)+dz*Math.cos(yaw);
    const [width,height,depth]=spec.size;
    return Math.hypot(Math.max(0,-along,along-width),Math.max(0,Math.abs(normal)-depth/2),
      Math.max(0,.30-1.74-dy,dy+.30-height))-.30;
  }
  const clearance=gap(angle);
  assert(clearance>=-.00001,'replacement inside current leaf by '+(-clearance)+' m');
  if(reopen) assert(gap(0)<0,'fixture no longer distinguishes a stale closed leaf');
  assert(row.advanced>.05);
  return clearance;
}

// A retained reliable stream can deliver the closure committed immediately
// before transfer. A replacement must start directly on the new authority.
// The queued trial transfers after 48 steps, or after 12 for an early reopening.
export function checkTransfer(draws, replaced, queued=false, reopenPending=false) {
  const lastSourceAck=reopenPending?12:queued?48:47;
  const phases=[];
  let destination=false, previous=-1, pending=0;
  for (const {revision,owner,epoch,applied} of draws) {
    if (revision<0) continue;
    assert(revision>=previous && revision<=4,'door revision rollback');
    previous=revision;
    if (owner==='bank') {
      assert(epoch==='2' && revision>=2,'invalid destination state');
      destination=true;
    } else {
      assert(!destination && owner==='courtyard' && epoch==='1' && revision<=2,'door authority rollback');
      if (revision===2) {
        assert(!replaced && applied<=lastSourceAck,'old authority at replacement or settled contact');
        pending++;
      }
    }
    const phase=revision+'/'+epoch;
    if (phases.at(-1)!==phase) phases.push(phase);
  }
  assert(destination,'no transferred door rendered');
  return {phases,pending};
}
