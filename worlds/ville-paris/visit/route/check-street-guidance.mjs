// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {follow,guide,gridPaths} from './street-prediction.mjs';

function commands(line,forward,run,guided){
  const cases=[];
  for(const d of [false,true])for(const r of [false,true])
    follow(cases,'test','street',line,d,r);
  if(guided)assert.equal(guide(cases).corrected,true);
  return cases.find(c=>c.forward===forward && c.run===run);
}

// A long diagonal crosses several float32 exponent boundaries.
const path=[[1,-1,15],[1,-1,15],[-120,-4,145],[-465,-4,514],[-478,-4,527]];
for(const forward of [false,true])for(const run of [false,true]){
  test(`Guidance keeps every scheduled target, forward=${forward} run=${run}`,()=>{
    const control=commands(path,forward,run,false);
    const guided=commands(path,forward,run,true);
    assert.deepEqual(guided.targets,control.targets);
    assert.deepEqual(guided.session.feet,control.session.feet);
    assert.equal(guided.goal,control.goal);
    assert.equal(guided.session.steps.length,control.session.steps.length);
    assert.deepEqual(guided.session.steps,commands(path,forward,run,true).session.steps);
    function drift({session,targets}){
      let [x,,z]=session.feet.map(Math.fround),peak=0;
      for(const [i,[amount,heading]] of session.steps.entries()){
        assert.ok(amount>=0 && amount<=1 && Number.isFinite(heading));
        assert.equal(Math.fround(amount),amount);
        assert.equal(Math.fround(heading),heading);
        const stride=amount*(run?4:1.4)/60;
        x=Math.fround(x-stride*Math.sin(heading));
        z=Math.fround(z-stride*Math.cos(heading));
        peak=Math.max(peak,Math.hypot(x-targets[i][0],z-targets[i][1]));
      }
      return peak;
    }
    const before=drift(control),after=drift(guided);
    assert.ok(after<.005 && after<before,`${before} to ${after}`);
  });
}

test('Short paths preserve the fixed commands exactly',()=>{
  const cases=[];
  for(const d of [false,true])for(const r of [false,true])
    follow(cases,'test','street',[[1,-1,15],[-2,-1.2,19]],d,r);
  const control=structuredClone(cases);
  const choice=guide(cases);
  assert.ok(choice.peak>0 && choice.peak<.025);
  assert.equal(choice.corrected,false);
  assert.deepEqual(cases,control);
});

test('grid batches carry observed positions across cuts without changing session order',()=>{
  const sessions=[0,5,3,0,9,1,0].map((n,i)=>({
    run:Boolean(i%2),feet:[i,0,-1],steps:Array.from({length:n},(_,j)=>[j+1,i]),
  }));
  function apply(batch){
    return batch.map(({feet:[x,y,z],run,steps})=>steps.map(([amount,h])=>{
      // A deliberately non-linear update makes guessed restart positions observable.
      x=Math.fround(x*.75+amount);
      z=Math.fround(z-.2*h);
      return [x,y+=run?2:1,z];
    }));
  }
  const expected=apply(sessions);
  const original=structuredClone(sessions);
  for(const size of [1,2,3,4,5,8,9,17,18,19,160000]){
    let calls=0;
    const paths=gridPaths(sessions,batch=>{
      calls++;
      assert(batch.reduce((n,s)=>n+s.steps.length,0)<=size);
      return apply(batch);
    },size);
    assert.deepEqual(paths,expected);
    assert.deepEqual(sessions,original);
    if(size>18)assert.equal(calls,1);
  }
  assert.deepEqual(gridPaths([],()=>assert.fail()),[]);
  assert.throws(()=>gridPaths(sessions,apply,0));
  assert.throws(()=>gridPaths(sessions,()=>[]),/incomplete grid batch/);
  assert.throws(()=>gridPaths(sessions,batch=>batch.map(()=>[])),/incomplete grid path/);
  assert.throws(()=>gridPaths([sessions[5]],()=>[[[NaN,0,0]]]),/invalid grid position/);
});

if(process.env.OSAGE_GRID_STRESS)test('twenty uninterrupted Passy legs match a large one-shot grid trace',async()=>{
  const {readFileSync}=await import('node:fs');
  const {dirname,join,basename}=await import('node:path');
  const {createHash}=await import('node:crypto');
  const {spawnSync}=await import('node:child_process');
  const {manifest,points,ground}=JSON.parse(readFileSync(process.env.OSAGE_GRID_STRESS));
  const read=(file,digest)=>{
    const bytes=readFileSync(file);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),digest);
    return bytes;
  };
  const {files}=JSON.parse(read(manifest,basename(manifest,'.json')));
  const args=['walkHeader','walkHeights'].map(key=>{
    const file=join(dirname(dirname(manifest)),files[key].path);
    read(file,files[key].sha256);
    return file;
  });
  const line=points.map(([x,z])=>[x,ground,z]),back=line.toReversed();
  const tour=[line[0]];
  for(let i=0;i<20;i++)tour.push(...(i%2?back:line).slice(1));
  const metres=tour.slice(1).reduce((sum,[x,,z],i)=>sum+Math.hypot(x-tour[i][0],z-tour[i][2]),0);
  assert(metres>24000 && metres<25000);
  const layout=process.env.OSAGE_GRID_LAYOUT;
  const start=performance.now(),cases=[];
  for(const forward of [true,false])for(const run of [false,true])
    follow(cases,'loop','street',tour,forward,run,layout==='packed');
  const guidance=guide(cases);
  const sessions=cases.map(c=>c.session);
  function measure(budget,limit){
    let calls=0,maxInput=0,maxOutput=0;
    const start=performance.now();
    function exchange(batch){
      const input=JSON.stringify(batch);
      const child=spawnSync(process.env.OSAGE_GRID_TRACE,args,{input,encoding:'utf8',maxBuffer:limit});
      if(child.status!==0)throw child.error ?? Error(child.stderr);
      calls++;
      maxInput=Math.max(maxInput,input.length);
      maxOutput=Math.max(maxOutput,child.stdout.length);
      return JSON.parse(child.stdout);
    }
    const paths=budget===null?exchange(sessions):gridPaths(sessions,exchange,budget);
    console.log(JSON.stringify({metres,calls,maxInput,maxOutput,ms:performance.now()-start}));
    return {paths,calls,maxOutput};
  }
  if(layout){
    assert(['arrays','packed'].includes(layout));
    const {paths}=measure(undefined,32*1024*1024);
    const ms=performance.now()-start,peakKiB=process.resourceUsage().maxRSS;
    const hash=createHash('sha256');
    hash.update(JSON.stringify(guidance));
    const block=Buffer.alloc(64*1024);
    let offset=0;
    for(const [i,c] of cases.entries()){
      for(const rows of [c.session.steps,c.targets,paths[i]]){
        for(const row of rows)for(const value of row){
          block.writeDoubleLE(value,offset);
          offset+=8;
          if(offset===block.length){hash.update(block);offset=0;}
        }
      }
    }
    hash.update(block.subarray(0,offset));
    console.log(JSON.stringify({layout,peakKiB,ms,digest:hash.digest('hex')}));
    return;
  }
  const whole=measure(null,256*1024*1024);
  assert(whole.calls===1 && whole.maxOutput>32*1024*1024);
  const split=measure(undefined,32*1024*1024);
  assert(split.calls>1 && split.maxOutput<32*1024*1024);
  let samples=0;
  for(const [i,path] of whole.paths.entries()){
    for(const [j,point] of path.entries()){
      for(let k=0;k<3;k++)assert.equal(split.paths[i][j][k],point[k]);
      samples++;
    }
  }
  console.log({samples});
});

test('packed street replay preserves float32 commands and float64 positions at block boundaries',()=>{
  const line=[[0,0,0],[103.2,-1,-83.3],[212.6,1,-127.123456789]];
  const cases=packed=>{
    const rows=[];
    for(const forward of [true,false])for(const run of [false,true])
      follow(rows,'packed','street',line,forward,run,packed);
    return rows;
  };
  const expected=cases(false),actual=cases(true);
  assert.deepEqual(guide(actual),guide(expected));
  for(const [i,{targets,session}] of actual.entries()){
    assert.deepEqual([...targets],expected[i].targets);
    assert.deepEqual([...session.steps],expected[i].session.steps);
  }
  const exchange=batch=>batch.map(({feet:[x,y,z],steps})=>steps.map(([amount,heading])=>{
    x+=amount/7;
    z+=heading/13;
    return [x,y,z];
  }));
  const sessions=rows=>rows.map(c=>c.session);
  const control=gridPaths(sessions(expected),exchange);
  const paths=gridPaths(sessions(actual),exchange,4097);
  for(const [i,points] of paths.entries()){
    assert.deepEqual([...points],control[i]);
    assert.deepEqual(points.at(-1),control[i].at(-1));
    assert.deepEqual(points.at(4096),control[i][4096]);
  }
});
