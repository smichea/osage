// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {readFile} from 'node:fs/promises';

// Linux only. The test runner and static server are siblings of Chromium.
async function processTree(root) {
  const {stdout}=await promisify(execFile)('ps',['-e','-o','pid=,ppid=']);
  const children=new Map();
  for(const row of stdout.trim().split('\n')) {
    const [pid,parent]=row.trim().split(/\s+/).map(Number);
    if(!children.has(parent)) children.set(parent,[]);
    children.get(parent).push(pid);
  }
  const pids=[root];
  for(const pid of pids) pids.push(...children.get(pid)??[]);
  return pids.sort((a,b)=>a-b);
}

export async function browserSample(root,epoch) {
  const start=performance.now();
  const pids=await processTree(root);
  const processes=await Promise.all(pids.map(async pid=>{
    const base='/proc/'+pid+'/';
    const [rollup,args]=await Promise.all(['smaps_rollup','cmdline'].map(name=>readFile(base+name,'utf8')));
    const role=pid===root?'browser':args.match(/[\0 ]--type=([\w-]+)/)?.[1]??'other';
    function kib(key) {
      const match=rollup.match(new RegExp('^'+key+': +([0-9]+) kB$', 'm'));
      assert.ok(match,key);
      return +match[1];
    }
    return {pid,role,rss:kib('Rss'),pss:kib('Pss'),anon:kib('Pss_Anon')};
  }));
  assert.deepEqual(await processTree(root),pids);
  assert.ok(processes.some(p=>p.role==='renderer'),JSON.stringify(processes));
  const total=key=>processes.reduce((sum,p)=>sum+p[key],0);
  return {at:start-epoch,cost:performance.now()-start,processes,
    rss:total('rss'),pss:total('pss'),anon:total('anon')};
}
