// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// node check-door-relay-retry.mjs BIN_DIRECTORY COOKED_MANIFEST
import assert from 'node:assert/strict';
import {execFile, spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {create, toBinary} from '@bufbuild/protobuf';
import {connect, v0} from '@osage/sdk';
import {joinVisit} from './shared.js';

const [bin, input] = process.argv.slice(2);
if (!bin || !input) throw Error('Supply the Paris binary directory and a cooked manifest.');
const server = resolve(bin, 'paris-server');
const manifest = resolve(input);
const base = ['--visit-manifest', manifest, '--content-url', 'http://127.0.0.1/'];
const run = promisify(execFile);
const directory = await mkdtemp(join(tmpdir(), 'osage-relay-retry-'));
const ledger = join(directory, 'region.ids');
const door = join(directory, 'door.json');
const processes = new Set();
let visit;

async function waitFor(condition, description) {
  const until = performance.now() + 12000;
  while (performance.now() < until) {
    if (condition()) return;
    await delay(20);
  }
  throw Error('Timed out waiting for ' + description);
}

async function start(name) {
  const child = spawn(server, [...base, '--entity-id-ledger', ledger, '--visit-door-store', door,
    '--door-region', name, '--visit-route-door-actions', '--trust-dev-issuer', '--visit-fixed-walk',
    '--listen', '127.0.0.1:0', '--webtransport', 'off'],
    {env:{...process.env, RUST_LOG:'info'}, stdio:['ignore','pipe','pipe']});
  processes.add(child);
  let output = '';
  for (const stream of [child.stdout,child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', data => { output = (output + data).slice(-16384); });
  }
  let address;
  await waitFor(() => {
    if (child.exitCode !== null || child.signalCode !== null) throw Error(name + ' exited: ' + output);
    address = output.replace(/\x1b\[[0-9;]*m/g, '').match(/gateway listening \(WebSocket\).*?(127\.0\.0\.1:\d+)/)?.[1];
    return address;
  }, 'gateway ' + name);
  return {child, gateway:'ws://' + address};
}

async function kill(child) {
  if (child.exitCode === null && child.signalCode === null) {
    const stopped = once(child, 'exit');
    child.kill('SIGKILL');
    await stopped;
  }
  processes.delete(child);
}

try {
  await run(server, [...base, '--create-entity-id-ledger', ledger, '1000', '32']);
  const {stdout:token} = await run(resolve(bin, 'osage-dev-credential'), ['relay-visitor', 'A1', 'osage-paris', '5']);
  const a = await start('A');
  const sent = [], receipts = [];
  let connections = 0, view;
  async function observeSession(...args) {
    const session = await connect(...args);
    connections++;
    // Attach the audit after the visit subscribes so the visit receives the buffered initial snapshot.
    const subscribe = session.onMessage.bind(session);
    session.onMessage = listener => subscribe(envelope => {
      const message = envelope.message;
      if (message.case === 'actionResult') receipts.push(message.value);
      listener(envelope);
    });
    const send = session.send.bind(session);
    session.send = message => {
      if (message.case === 'actionRequest') sent.push(toBinary(v0.ActionRequestSchema, create(v0.ActionRequestSchema, message.value)));
      send(message);
    };
    return session;
  }
  visit = joinVisit(a.gateway, 'websocket', token.trim(), next => { view = next; }, observeSession);
  await waitFor(() => view?.digest, 'visit manifest');
  assert.equal((await visit.descriptor).digest, basename(manifest, '.json'));
  visit.ready();
  await waitFor(() => view.enabled && view.state?.ownerRegion === 'A', 'initial writer');
  const id = view.entity;
  async function startB(owner) {
    const region = await start('B');
    let replica;
    const reader = joinVisit(region.gateway, 'websocket', '', next => { replica = next; });
    reader.ready();
    try {
      await waitFor(() => replica?.entity === id && replica.state?.ownerRegion === owner, 'B publishing the door');
    } finally {
      reader.stop();
    }
    return region.child;
  }
  const b = await startB('A');
  assert.equal((await run(server, ['transfer-door', door, 'A', 'B', '1'])).stdout.trim(), '2');
  await waitFor(() => view.state?.ownerRegion === 'B', 'transfer replication to A');
  await kill(b);
  visit.submit();
  await waitFor(() => receipts.length > 0, 'reply from A while B is down');
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].status, v0.ActionStatus.UNKNOWN, receipts[0].reason);
  assert(view.receipt && view.enabled, 'the original click can be retried');
  assert.equal(view.state.revision, 0n);
  await startB('B');
  visit.submit();
  await waitFor(() => !view.pending && view.state?.open && view.state.revision === 1n, 'commit after B restarted');
  assert.deepEqual(receipts.map(result => result.status), [v0.ActionStatus.UNKNOWN,v0.ActionStatus.OK]);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], sent[0]);
  assert.equal(connections, 1);
  assert.equal(view.entity, id);
  assert.equal(view.state.ownerEpoch, 2n);
  console.log(JSON.stringify({manifest:basename(manifest, '.json'), gatewayConnections:connections, entity:String(id),
    owner:view.state.ownerRegion, epoch:String(view.state.ownerEpoch), revision:String(view.state.revision),
    statuses:receipts.map(result => v0.ActionStatus[result.status]), identicalRequestBytes:sent[0].length}));
} finally {
  visit?.stop();
  await Promise.all([...processes].map(kill));
  await rm(directory, {recursive:true, force:true});
}
