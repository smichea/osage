// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

const refreshUs=16667,copyBudgetUs=Math.floor(refreshUs*2/3),timerUs=1000;

// One instance per opening. The caller owns the timer and passes its
// original ticket back on delivery. All times are integer microseconds.
export class WalkProjectionTimer {
  #history=[];
  #frame;
  #ticket;
  #closed=false;
  #clock=-Infinity;

  #observe(at){
    if(!Number.isSafeInteger(at) || at<this.#clock)throw new Error('invalid projection event clock');
    this.#clock=at;
  }

  invalidate(at,release=false){
    this.#observe(at);
    const ticket=this.#ticket;
    this.#frame=this.#ticket=undefined;
    if(release)this.#closed=true;
    if(ticket)return {...ticket,at,outcome:'cancel'};
  }

  projected(after,start,stamp,done,foot,target){
    this.#observe(done);
    if(this.#closed)return;
    if(this.#ticket || this.#frame || !Number.isSafeInteger(start) ||
       !Number.isSafeInteger(stamp) || start>stamp || stamp>done || done<=start)
      throw new Error('invalid projection frame');
    const work=done-start;
    if(work<=copyBudgetUs && Math.hypot(foot[0]-target[0],foot[2]-target[2])>=.0001)
      this.#frame={after,work_us:work,ready:Math.max(stamp+refreshUs,done+timerUs)};
  }

  sent(at,pending){
    this.#observe(at);
    if(this.#closed)return;
    if(!Number.isSafeInteger(pending) || pending<0)throw new Error('invalid projection backlog');
    this.#history.push({at,pending});
    if(this.#history.length>4)this.#history.shift();
    if(!this.#frame || at<this.#frame.ready || this.#ticket)return;
    const {after,work_us}=this.#frame;
    this.#ticket=Object.freeze({after,work_us,due_us:at+timerUs});
    return this.#ticket;
  }

  deliver(ticket,at){
    if(!ticket || ticket!==this.#ticket)return;
    this.#observe(at);
    if(at<ticket.due_us)throw new Error('early projection timer');
    this.#closed=true;
    this.#ticket=this.#frame=undefined;
    const calls=this.#history,last=calls.at(-1);
    const intervals_us=calls.slice(1).map((call,i)=>call.at-calls[i].at);
    const available_us=calls.length===4?Math.floor(Math.min(...intervals_us)*2/3)-(at-last.at):null;
    const cadence={pending:last.pending,intervals_us,available_us};
    const fits=last.at+timerUs===ticket.due_us && last.pending>=4 &&
      available_us!==null && available_us>=ticket.work_us;
    return {...ticket,at,cadence,outcome:fits?'dispatch':'veto'};
  }
}

// Observe browser-style timers without drawing, moving the camera or
// retaining a mutable prediction in the emitted records.
export class WalkProjectionScheduler {
  #timer=new WalkProjectionTimer();
  #clock;
  #read;
  #record;
  #visibility;
  #signal;
  #owner;
  #grant;
  #opening;
  #alarm;
  #closed=false;

  constructor({clock,read,record,visibility,signal}){
    this.#clock=clock;
    this.#read=read;
    this.#record=record;
    this.#visibility=visibility;
    this.#signal=signal;
    const {prediction,grant}=read();
    this.#owner=prediction;
    this.#grant=grant;
    visibility.addEventListener('visibilitychange',this.#visibilityChanged);
    signal.addEventListener('abort',this.#abort);
    this.#live();
  }

  #visibilityChanged=()=>{
    if(this.#visibility.hidden)this.close();
  };
  #abort=()=>this.close();

  #live(){
    if(this.#closed)return false;
    const {prediction:p,grant,opening,graphicsLost}=this.#read();
    const bound=this.#opening;
    const panel=p?.walker?.doorPanel?.pose;
    if(!p || p!==this.#owner || !grant || grant!==this.#grant || graphicsLost ||
       this.#visibility.hidden || this.#signal.aborted ||
       (bound && (opening!==bound.state || opening.p!==p || !p.draining || p.resumeAt!==0 ||
        panel!==bound.panel || !panel.open || opening.panel!==panel ||
        panel.revision!==bound.revision || panel.ownerEpoch!==bound.epoch ||
        opening.head!==bound.head || p.applied+BigInt(p.pending.length)!==bound.head))){
      this.close();
      return false;
    }
    return true;
  }

  #clear(){
    const alarm=this.#alarm;
    this.#alarm=undefined;
    if(alarm)this.#clock.clearTimeout(alarm.handle);
  }

  #detach(){
    this.#closed=true;
    this.#clear();
    this.#visibility.removeEventListener('visibilitychange',this.#visibilityChanged);
    this.#signal.removeEventListener('abort',this.#abort);
    this.#opening=this.#owner=this.#grant=undefined;
  }

  close(){
    if(this.#closed)return;
    const cancelled=this.#timer.invalidate(this.#clock.nowUs(),true);
    this.#detach();
    if(cancelled)this.#record(cancelled);
  }

  // Call on entry even if this frame subsequently skips rendering.
  beginFrame(){
    if(!this.#live())return;
    const cancelled=this.#timer.invalidate(this.#clock.nowUs());
    this.#clear();
    if(cancelled)this.#record(cancelled);
  }

  projected(after,start,row,done=this.#clock.nowUs()){
    if(!this.#live() || row?.phase!=='projected' || row.trigger)return;
    const {opening}=this.#read(),panel=opening?.panel;
    const target=opening?.path[row.index];
    if(!panel?.open || !target)return;
    this.#opening??={state:opening,panel,head:opening.head,revision:panel.revision,epoch:panel.ownerEpoch};
    if(!this.#live())return;
    const {foot}=row;
    this.#timer.projected(after,start,row.nowUs,done,
      [foot.x,foot.y,foot.z],[target.x,target.y,target.z]);
  }

  sent(at=this.#clock.nowUs()){
    if(!this.#live())return;
    const ticket=this.#timer.sent(at,this.#owner.pending.length);
    if(ticket)this.#schedule(ticket);
    return ticket;
  }

  #schedule(ticket){
    const alarm=this.#alarm={};
    const delay=Math.max(1,Math.ceil((ticket.due_us-this.#clock.nowUs())/1000));
    alarm.handle=this.#clock.setTimeout(()=>{
      if(this.#alarm!==alarm || !this.#live())return;
      this.#alarm=undefined;
      const at=this.#clock.nowUs();
      // A coarse host clock may report a wake before the deadline.
      if(at<ticket.due_us)return this.#schedule(ticket);
      const decision=this.#timer.deliver(ticket,at);
      this.#detach();
      // A slow send cadence must not extend the refresh budget.
      // Charge the requested delay and any overshoot exactly once.
      const refresh_us=copyBudgetUs-timerUs-(at-ticket.due_us);
      const outcome=refresh_us<ticket.work_us?'veto':decision.outcome;
      this.#record({...decision,refresh_us,outcome});
    },delay);
  }
}

// Page observer only. Do not retain frame objects or expose a drawing
// callback. All reported timestamps use the same origin as walkFrames.
export function observeProjectionTimers({
  mark=()=>{}, visibility=document, page=globalThis, canvas=visibility.querySelector('#walk'),
  clock={nowUs:()=>Math.round((performance.timeOrigin+performance.now())*1000),
    setTimeout:(fn,ms)=>setTimeout(fn,ms),clearTimeout:id=>clearTimeout(id)}
}={}){
  if(!canvas)throw new Error('missing walking canvas');
  const controller=new AbortController(),arms=[],events=[],frames=[];
  let scheduler,owner,session,opening,lastCycle,error,ended=false;
  const close=()=>{
    if(ended)return;
    ended=true;
    controller.abort();
    page.removeEventListener('pagehide',close);
    canvas.removeEventListener('webglcontextlost',close);
    visibility.removeEventListener('visibilitychange',hidden);
    scheduler=owner=session=opening=undefined;
  };
  const hidden=()=>{if(visibility.hidden)close();};
  page.addEventListener('pagehide',close);
  canvas.addEventListener('webglcontextlost',close);
  visibility.addEventListener('visibilitychange',hidden);
  hidden();
  const probe={
    sent(p,visit,cycle,done){
      if(ended)return;
      if(!scheduler){
        if(!visit?.walkGrant)return;
        owner=p;
        session=visit;
        scheduler=new WalkProjectionScheduler({clock,visibility,signal:controller.signal,
          read:()=>({prediction:owner,grant:session.walkGrant,opening}),
          record:row=>{
            events.push({...row,last_cycle:lastCycle});
            if(row.outcome!=='cancel'){
              try{mark(row.after);}catch(e){error=e;}
            }
          }});
      }
      if(owner!==p || session!==visit)return close();
      lastCycle=cycle;
      const ticket=scheduler.sent(done);
      if(ticket)arms.push({...ticket,cycle});
    },
    path(state){
      if(ended || !state.panel?.open || state.panel.revision!==3n)return;
      if(opening && opening!==state)return close();
      opening=state;
    },
    begin(p){
      if(owner && owner!==p)return close();
      scheduler?.beginFrame();
    },
    frame(i,start,done,sample){
      if(ended || sample.phase!=='projected' || sample.trigger || sample.restart)return;
      if(!scheduler || !opening || opening.p!==owner || !opening.path[sample.index])
        throw new Error('unbound projection timer frame');
      const [x,y,z]=sample.foot;
      frames.push(i);
      scheduler.projected(i,start,{phase:sample.phase,nowUs:sample.nowUs,index:sample.index,foot:{x,y,z}},done);
    },
    reconciled(p){
      if(opening && (owner!==p || !p.draining))close();
    },
    panelChanged(){
      if(opening)close();
    },
    stop(){
      close();
      if(error)throw error;
      return {version:1,frames,arms,events};
    }
  };
  // Surface a bad measurement at collection, outside prediction and drawing.
  for(const name of ['sent','path','begin','frame','reconciled','panelChanged']){
    const observe=probe[name];
    probe[name]=(...args)=>{
      if(ended)return;
      try{observe(...args);}catch(e){error=e;close();}
    };
  }
  return probe;
}
