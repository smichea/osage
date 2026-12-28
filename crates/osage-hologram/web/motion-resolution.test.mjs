// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {motionBudget,motionResolution} from './motion-resolution.mjs';

const target=1000/60;
function feed(budget,duration,n=5){
  const changes=[];
  for(let i=1;i<=n;i++)if(budget.observe(typeof duration==='function'?duration(budget.scale,i):duration))
    changes.push([i,budget.scale]);
  return changes;
}

test('motion uses fresh blocks and reserves area headroom during recovery',()=>{
  const b=motionBudget(target);
  assert.equal(b.scale,1);
  assert.deepEqual(feed(b,(_,i)=>i%5<2?60:4,100),[]);
  assert.deepEqual(feed(b,s=>2+35*s*s,40),[[3,.65],[6,.5]]);
  // A single fast block and a block without headroom cannot recover.
  assert.deepEqual(feed(b,4,10),[]);
  assert.deepEqual(feed(b,9),[]);
  // Four samples from the previous block still precede the fast
  // sequence, so the first recovery observation completes that block.
  assert.deepEqual(feed(b,4,31),[[16,.65],[31,1]]);
  assert.deepEqual(feed(b,4,100),[]);
  for(const ms of [NaN,Infinity,-1,0,'20']){
    assert.throws(()=>motionBudget(ms),RangeError);
    assert.throws(()=>b.observe(ms),RangeError);
  }
});

test('only three consecutive misses at the beginning of a block can shorten it',()=>{
  const b=motionBudget(target);
  assert.deepEqual(feed(b,16,4),[]);
  assert.deepEqual(feed(b,16,1),[[1,.65]]);
  assert.deepEqual(feed(b,30,2),[]);
  assert.deepEqual(feed(b,8,3),[]);
  assert.deepEqual(feed(b,30,3),[[3,.5]]);
  assert.deepEqual(feed(b,8,5),[]);
  assert.deepEqual(feed(b,3,30),[[15,.65],[30,1]]);
});

test('a change in cost permits a retry after the first cooldown',()=>{
  const b=motionBudget(target);
  assert.deepEqual(feed(b,19,11),[[3,.65],[6,.5],[11,1]]);
  assert.deepEqual(feed(b,24,60),[]);
  assert.deepEqual(feed(b,24,5),[[5,.65]]);
});

test('a change in bottleneck at the same direct price is eventually detected',()=>{
  const b=motionBudget(target);
  assert.deepEqual(feed(b,19,11),[[3,.65],[6,.5],[11,1]]);
  // The new content has the same 19 ms full view but scales with area.
  assert.deepEqual(feed(b,s=>2+17*s*s,140),[[123,.65]]);
});

test('reject reductions with fixed overhead, including a partial trial at rest',()=>{
  const b=motionBudget(target);
  assert.deepEqual(feed(b,20,10),[[3,.65],[6,.5]]);
  b.clear();
  assert.equal(b.scale,1);
  assert.deepEqual(feed(b,20,11),[[3,.65],[6,.5],[11,1]]);
  assert.deepEqual(feed(b,20,60),[]);
  assert.equal(b.scale,1);
  b.reset();
  assert.deepEqual(feed(b,s=>16+5*s*s+(s<1 ? .5 : 0),11),[[3,.65],[6,.5],[11,.65]]);
  // A failed attempt at the floor must not penalise upward movement.
  assert.deepEqual(feed(b,4.61,15),[[15,1]]);
  assert.deepEqual(feed(b,20),[[3,.65]]);
  b.reset();
  assert.deepEqual(feed(b,s=>s===1?20:s===.65?21:13,20),[[3,.65],[6,.5]]);
  assert.equal(b.scale,.5);
});

const nonLinear=s=>s===1?32:s===.65?19:7;

test('a brief load increase can mask a persistent cost on the larger grid',()=>{
  for(const [hz,full,reduced,floor,burst,relieved] of [[60,19,5,3,3,9],[30,38,9,5,5,22]]){
    const b=motionBudget(1000/hz);
    let misses=0;
    const changes=feed(b,(s,i)=>{
      // The first block back at 65% is also expensive. An early retry
      // would fail just before the larger grid becomes affordable.
      const base=s===1?(i<45?full:relieved):s===.65?reduced:floor;
      const ms=base+(i>=19 && i<=26?burst:0);
      if(ms>1000/hz)misses++;
      return ms;
    },360);
    assert.equal(misses,6);
    assert.deepEqual(changes,[[3,.65],[18,1],[21,.65],[81,1]]);
  }
});

test('a failed attempt to enlarge the source delays only another attempt at that boundary',()=>{
  const b=motionBudget(target);
  assert.deepEqual(feed(b,nonLinear,360),[
    [3,.65],[6,.5],[21,.65],[24,.5],[84,.65],[87,.5],
    [207,.65],[210,.5],[330,.65],[333,.5],
  ]);
  // Only the price of the larger source has changed. A periodic trial
  // must still find it. Then normal recovery reaches the full display.
  assert.deepEqual(feed(b,s=>s===.5?7:4,108),[[93,.65],[108,1]]);
});

test('three genuinely cheaper blocks can end a retry delay immediately',()=>{
  const b=motionBudget(target);
  feed(b,nonLinear,24);
  // Roll back a short improvement, then resume after a pause.
  assert.deepEqual(feed(b,6,10),[]);
  assert.deepEqual(feed(b,6.7),[]);
  b.clear();
  assert.deepEqual(feed(b,7,15),[]);
  assert.deepEqual(feed(b,4,30),[[15,.65],[30,1]]);
  // Confirm the full-size view before timing a new slowdown.
  assert.deepEqual(feed(b,10),[]);
  assert.deepEqual(feed(b,19,3),[[3,.65]]);
  assert.deepEqual(feed(b,5,15),[[15,1]]);
});

test('rest, reset and further reductions cannot attach a rejection to another level',()=>{
  const b=motionBudget(target);
  const middle=s=>s===1?19:5;
  assert.deepEqual(feed(b,middle,21),[[3,.65],[18,1],[21,.65]]);
  b.clear();
  assert.equal(b.scale,.65);
  assert.deepEqual(feed(b,5,15),[]);
  // A heavier view still reaches the floor on three misses.
  assert.deepEqual(feed(b,19,3),[[3,.5]]);
  assert.deepEqual(feed(b,5,15),[[15,.65]]);
  b.reset();
  assert.deepEqual(feed(b,middle,21),[[3,.65],[18,1],[21,.65]]);
  b.reset();
  assert.deepEqual(feed(b,middle,18),[[3,.65],[18,1]]);
});

test('a successful first block or an abandoned promotion cannot arm the retry delay',()=>{
  for(const paused of [false,true]){
    const b=motionBudget(target);
    feed(b,nonLinear,21);
    if(paused)b.clear();
    else assert.deepEqual(feed(b,(_,i)=>i<3?30:10),[]);
    assert.deepEqual(feed(b,19,3),[[3,.5]]);
    assert.deepEqual(feed(b,7,15),[[15,.65]]);
  }
});

test('the five-sample decision also recognises a failed rise before a missed deadline',()=>{
  const b=motionBudget(target);
  const cost=s=>s===1?15:5;
  assert.deepEqual(feed(b,cost,85),[[5,.65],[20,1],[25,.65],[85,1]]);
});

// Model WebGL2 query ownership. An unready result read, duplicate delete,
// reuse before collection or ending a foreign query fails immediately.
function context(){
  const timer={TIME_ELAPSED_EXT:1,GPU_DISJOINT_EXT:2,QUERY_COUNTER_BITS_EXT:6};
  const live=new Set();
  return {
    CURRENT_QUERY:3,QUERY_RESULT_AVAILABLE:4,QUERY_RESULT:5,
    timer,live,active:null,ms:30,lost:false,disjoint:false,delay:1,now:0,reads:0,peak:0,
    getExtension(name){
      assert.equal(name,'EXT_disjoint_timer_query_webgl2');
      return this.timer;
    },
    isContextLost(){return this.lost;},
    getParameter(key){
      assert.equal(key,2);
      assert(!this.active && !this.lost);
      const value=this.disjoint;
      this.disjoint=false;
      return value;
    },
    getQuery(type,key){
      assert.equal(type,1);
      if(key===6)return this.bits??64;
      assert.equal(key,3);
      return this.active;
    },
    createQuery(){
      const q={};
      live.add(q);
      this.peak=Math.max(this.peak,live.size);
      return q;
    },
    deleteQuery(q){
      assert.notEqual(q,this.active);
      assert(live.delete(q));
    },
    beginQuery(type,q){
      assert.equal(type,1);
      assert(live.has(q) && !this.lost && !this.active && q.ready===undefined);
      this.active=q;
    },
    endQuery(type){
      assert.equal(type,1);
      const q=this.active;
      assert(q && live.has(q));
      q.ready=this.now+this.delay;
      q.ns=this.ms*1e6;
      this.active=null;
    },
    getQueryParameter(q,key){
      assert(!this.active && !this.lost && live.has(q));
      if(key===4)return q.ready<=this.now;
      assert.equal(key,5);
      assert(q.ready<=this.now);
      delete q.ready;
      this.reads++;
      return q.ns;
    },
  };
}
function fixture(){
  const gl=context(),motion=motionResolution(gl,target);
  function draw(w=800,h=600){
    gl.now++;
    const scale=motion.select(w,h);
    assert.equal(motion.draw(()=>17),17);
    return scale;
  }
  return {gl,motion,draw};
}

test('delayed results obey the scale boundary and the four-query cap',()=>{
  const {gl,motion,draw}=fixture();
  gl.delay=4;
  for(let i=0;i<6;i++)assert.equal(draw(),1);
  gl.ms=10;
  assert.equal(draw(),.65);
  assert.equal(gl.reads,3);
  // The other three old results must not join the new block.
  for(let i=0;i<14;i++)assert.equal(draw(),.65);
  assert.equal(motion.stats.changes,1);
  assert.equal(gl.peak,4);
  motion.dispose();
  assert.equal(gl.live.size,0);
});

test('the first observation after a pause, disjoint or resize starts a new block',()=>{
  for(const event of ['pause','resize','disjoint','loss']){
    const {gl,motion,draw}=fixture();
    gl.ms=16;
    for(let i=0;i<5;i++)draw();
    assert.equal(gl.reads,4);
    if(event==='pause')motion.pause();
    if(event==='disjoint')gl.disjoint=true;
    if(event==='loss'){
      gl.lost=true;
      gl.live.clear();
      assert.equal(draw(),.65);
      gl.lost=false;
      motion.reset();
    }
    const width=event==='resize'?801:800;
    for(let i=0;i<5;i++)assert.equal(draw(width),1);
    assert.equal(draw(width),.65);
    assert.equal(gl.reads,9);
    motion.dispose();
    assert.equal(gl.live.size,0);
  }
});

test('unavailable, stalled and invalid timers fall back without waiting',()=>{
  for(const fault of ['absent','bits','create','start','expired','zero','invalid']){
    const {gl,motion,draw}=fixture();
    if(fault==='absent')gl.timer=null;
    if(fault==='bits')gl.bits=0;
    if(fault==='create')gl.createQuery=()=>null;
    if(fault==='start')gl.beginQuery=()=>{};
    if(fault==='expired')gl.delay=10;
    if(fault==='zero')gl.ms=0;
    if(fault==='invalid')gl.ms=NaN;
    const n=fault==='expired'?9:fault==='absent'?0:1;
    for(let i=0;i<n;i++)draw();
    assert.equal(draw(),.65,fault);
    assert.equal(gl.live.size,0);
    assert(gl.peak<=4);
    assert.equal(motion.stats.accepted,0);
    if(fault==='expired'){
      assert.equal(gl.reads,0);
      assert.equal(motion.stats.issued,4);
      assert.equal(motion.stats.expired,1);
    }
    motion.dispose();
  }
});

test('nested rendering, interruption and disposal never steal an elapsed query',()=>{
  const {gl,motion,draw}=fixture();
  const foreign={};
  gl.active=foreign;
  assert.equal(draw(),.65);
  assert.equal(gl.active,foreign);
  assert.equal(motion.stats.issued,0);
  gl.active=null;
  motion.select(800,600);
  assert.throws(()=>motion.draw(()=>{
    assert(gl.active);
    const outer=gl.active;
    assert.equal(draw(),1);
    assert.equal(gl.active,outer);
    throw Error('draw failed');
  }),/draw failed/);
  assert.equal(gl.active,null);
  assert.equal(gl.live.size,0);
  draw();
  gl.now++;
  motion.select(800,600);
  motion.draw(()=>{motion.dispose();});
  assert.equal(gl.active,null);
  assert.equal(gl.live.size,0);
  assert.equal(motion.stats.accepted,1);
  motion.dispose();
});

test('a pause during a direct fallback discards the wrong-size sample',()=>{
  const {gl,motion,draw}=fixture();
  for(let i=0;i<3;i++)draw();
  gl.now++;
  assert.equal(motion.select(800,600),.65);
  motion.draw(()=>motion.pause());
  assert.equal(gl.active,null);
  assert.equal(motion.stats.accepted,3);
  assert.equal(draw(),1);
  assert.equal(gl.reads,3);
  motion.dispose();
});

test('the same observed duration can require different output budgets',()=>{
  for(const [hz,scale] of [[30,1],[60,.65]]){
    const b=motionBudget(1000/hz);
    feed(b,25,3);
    assert.equal(b.scale,scale);
  }
});
