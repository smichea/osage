// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Each block describes one source size. A long first draw (for example
// allocating the copy texture) cannot move the median on its own.
const scales=[1,.65,.5];

/** Feed completed colour-pass durations in milliseconds, in draw order.
 * A true result invalidates all older measurements still in flight. */
export function motionBudget(targetMs){
  if(!(targetMs>0 && Number.isFinite(targetMs)))throw new RangeError('Invalid frame budget');
  const block=new Float64Array(5);
  const firstThree=block.subarray(0,3);
  let level=0,count=0,fast=0,hold=0,restoredMs=0,best=0,bestMs=Infinity;
  let promotionMs=0,rejectedMs=0,retry=0;
  function clear(){
    // On a partial descent, resume the best completed level. After a
    // failed promotion the smaller source already has a verified cost.
    if(bestMs!==Infinity && !retry)level=best;
    if(promotionMs)rejectedMs=0;
    promotionMs=count=fast=0;
    bestMs=Infinity;
  }
  function reset(){
    clear();
    level=hold=retry=rejectedMs=0;
  }
  function move(next){
    level=next;
    fast=0;
    return true;
  }
  function observe(ms){
    if(!(ms>0 && Number.isFinite(ms)))throw new RangeError('Invalid GPU duration');
    block[count++]=ms;
    // Three genuine overruns already determine which side of the
    // deadline the median falls on. Spend all five samples otherwise.
    const early=count===3 && !hold && level+1<scales.length &&
      block[0]>targetMs && block[1]>targetMs && block[2]>targetMs;
    if(!early && count!==block.length)return false;
    count=0;
    const cost=early?firstThree.sort()[1]:block.sort()[2];
    // After an unsuccessful reduction delay only a new reduction.
    // A lighter scene can still recover on its first three blocks.
    const cooling=hold>12 || (hold>0 && Math.abs(cost-restoredMs)<=.05*restoredMs);
    if(cooling)hold--;
    if(cost>.86*targetMs){
      // Lowering resolution can add a full-screen filter. Compare all
      // the way to the floor before rejecting an unhelpful reduction.
      fast=0;
      if(cooling)return false;
      hold=0;
      // Only a rejection in the very first block after a rise matters.
      // Include three ordinary confirmation blocks in the 12/24 limit.
      // An unrelated descent leaves this boundary and forgets the cost.
      const repeated=rejectedMs>0 && Math.abs(promotionMs-rejectedMs)<=.05*rejectedMs;
      retry=promotionMs ? (repeated?24:12)-3 : 0;
      rejectedMs=promotionMs;
      promotionMs=0;
      if(cost<bestMs*.95){
        best=level;
        bestMs=cost;
      }
      if(level+1<scales.length)return move(level+1);
      restoredMs=bestMs;
      bestMs=Infinity;
      if(best===level)return false;
      hold=24;
      return move(best);
    }
    bestMs=Infinity;
    if(promotionMs)promotionMs=rejectedMs=0;
    const cheaper=!retry || cost<.95*rejectedMs;
    if(retry)retry--;
    // Reserve room as if all the work grew with the number of pixels.
    if(level && cheaper && cost<.8*targetMs*(scales[level]/scales[level-1])**2){
      if(++fast===3){
        hold=retry=0;
        promotionMs=cost;
        return move(level-1);
      }
    }else fast=0;
    return false;
  }
  return {get scale(){return scales[level];},observe,clear,reset};
}

/** Optional WebGL2 controller for one moving colour pass. Own the context's
 * timer extension exclusively (the disjoint flag is shared). Call select
 * before choosing detail, then draw once with that scale. Pause at rest.
 * Reset on context loss, restoration or a new scene. No scheduled polls. */
export function motionResolution(gl,targetMs){
  const budget=motionBudget(targetMs);
  const pending=[],free=[];
  let ext,disposed=false,active=false,armed=false,epoch=0,serial=0,width,height;
  const stats={issued:0,accepted:0,changes:0,disjoint:0,conflicts:0,expired:0};

  function remove(q){
    if(!gl.isContextLost())gl.deleteQuery(q);
  }
  function discard(){
    armed=false;
    epoch++;
    for(const entry of pending)remove(entry.query);
    pending.length=0;
  }
  function pause(){
    discard();
    budget.clear();
  }
  function reset(){
    discard();
    for(const q of free)remove(q);
    free.length=0;
    budget.reset();
    ext=undefined;
  }
  function disable(){
    reset();
    ext=null;
  }
  function busy(){
    if(!gl.getQuery(ext.TIME_ELAPSED_EXT,gl.CURRENT_QUERY))return false;
    stats.conflicts++;
    pause();
    return true;
  }

  function collect(){
    while(pending.length){
      const {query,frame}=pending[0];
      if(serial-frame>8){
        stats.expired++;
        disable();
        return;
      }
      const ready=gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE);
      // A disjoint interval invalidates even the other, unready queries.
      if(gl.getParameter(ext.GPU_DISJOINT_EXT)){
        stats.disjoint++;
        pause();
        return;
      }
      if(!ready)return;
      const ns=gl.getQueryParameter(query,gl.QUERY_RESULT);
      if(!(ns>0 && Number.isFinite(ns))){
        disable();
        return;
      }
      pending.shift();
      free.push(query);
      stats.accepted++;
      if(budget.observe(ns/1e6)){
        stats.changes++;
        discard();
        return;
      }
    }
  }

  function select(w,h){
    if(active || disposed)return budget.scale;
    armed=false;
    if(gl.isContextLost()){
      reset();
      return .65;
    }
    if(w!==width || h!==height){
      reset();
      width=w;
      height=h;
    }
    if(!(w>0 && h>0))return .65;
    if(ext===undefined){
      ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
      if(ext && !(gl.getQuery(ext.TIME_ELAPSED_EXT,ext.QUERY_COUNTER_BITS_EXT)>0))ext=null;
    }
    if(!ext)return .65;
    if(busy())return .65;
    serial++;
    collect();
    if(!ext)return .65;
    armed=pending.length<4;
    return budget.scale;
  }

  function draw(render){
    if(!armed || active || disposed)return render();
    armed=false;
    if(gl.isContextLost() || busy())return render();
    const query=free.pop()??gl.createQuery();
    if(!query){
      disable();
      return render();
    }
    const target=ext.TIME_ELAPSED_EXT,stamp=epoch;
    let completed=false;
    active=true;
    try{
      gl.beginQuery(target,query);
      stats.issued++;
      const value=render();
      completed=true;
      return value;
    }finally{
      active=false;
      // A callback can dispose the controller during a nested render.
      if(!gl.isContextLost() && gl.getQuery(target,gl.CURRENT_QUERY)===query){
        gl.endQuery(target);
        if(completed && stamp===epoch)pending.push({query,frame:serial});
        else remove(query);
      }else{
        remove(query);
        if(stamp===epoch)disable();
      }
    }
  }
  return {select,draw,pause,reset,stats,dispose(){
    disposed=true;
    reset();
  }};
}
