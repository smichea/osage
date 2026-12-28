// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {checkTransfer} from './threshold-draws.mjs';

const original={revision:1,owner:'courtyard',epoch:'1',applied:0};
const closed={...original,revision:2};
const transferred={...closed,owner:'bank',epoch:'2'};
const open={...transferred,revision:3};

test('a retained connection may render the source closure before learning the new epoch',()=>{
  assert.deepEqual(checkTransfer([original,closed,transferred,open],false),
    {phases:['1/1','2/1','2/2','3/2'],pending:1});
  assert.throws(()=>checkTransfer([original,closed,transferred],true),/old authority/);
  assert.throws(()=>checkTransfer([original,{...closed,applied:48},transferred],false),/old authority/);
});

test('both reconnect paths require a destination and reject rollback',()=>{
  for(const replaced of [false,true]) {
    assert.equal(checkTransfer([original,open],replaced).pending,0);
    assert.throws(()=>checkTransfer([original],replaced),/no transferred/);
    assert.throws(()=>checkTransfer([transferred,closed],replaced),/authority rollback/);
    assert.throws(()=>checkTransfer([open,transferred],replaced),/revision rollback/);
    assert.throws(()=>checkTransfer([{...open,epoch:'1'}],replaced),/invalid destination/);
  }
});

test('preloaded steps can finish before the source publishes its last closure',()=>{
  const last={...closed,applied:48};
  assert.equal(checkTransfer([original,last,{...transferred,applied:48}],false,true).pending,1);
  assert.throws(()=>checkTransfer([last,transferred],true,true),/old authority/);
  assert.throws(()=>checkTransfer([{...last,applied:49},transferred],false,true),/old authority/);
  assert.throws(()=>checkTransfer([transferred,last],false,true),/rollback/);
});

test('reopening during movement requires the new door owner after step 12',()=>{
  const last={...closed,applied:12};
  assert.equal(checkTransfer([original,last,open],false,true,true).pending,1);
  assert.throws(()=>checkTransfer([{...last,applied:13},open],false,true,true),/old authority/);
  assert.throws(()=>checkTransfer([last,open],true,true,true),/old authority/);
});
