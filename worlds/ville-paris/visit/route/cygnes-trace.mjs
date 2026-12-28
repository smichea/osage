// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

export function checkTrace(out,result,visit=()=>{},name='cygnes'){
  const hash=createHash('sha256');
  let count=0,ack=0;
  for(const line of readFileSync(join(out,name+'.log'),'utf8').split('\n')){
    if(!line.includes('osage_door_motion') || !line.includes('stage="step"'))continue;
    const val=key=>Number(line.match(new RegExp('(?:^| )'+key+'=([^ ]+)'))?.[1]);
    assert.equal(val('actor'),Number(result.actor));
    assert.equal(val('seq'),++count);
    assert.equal(val('tick'),101+Math.ceil(count/2));
    const xyz=['x','y','z'].map(k=>Math.fround(val(k)));
    assert(xyz.every(Number.isFinite));
    visit(count,xyz);
    hash.update(JSON.stringify(xyz)+'\n');
    if(result.poses[ack]?.[1]===count)assert.deepEqual(xyz,result.poses[ack++].slice(2,5));
  }
  assert.equal(count,result.seq);
  assert.equal(ack,result.poses.length);
  return hash.digest('hex');
}
