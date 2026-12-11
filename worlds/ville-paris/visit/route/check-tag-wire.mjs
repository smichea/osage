// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';

import {openTab} from './browser-tab.mjs';
import {walkToWaypoint} from './tag-wire-walk.mjs';

const [debug, site, gateway, transport, routeFile, journalFile] = process.argv.slice(2);
const route = JSON.parse(await readFile(routeFile, 'utf8'));
const tab = await openTab(debug);
const tracingQuic = process.env.OSAGE_TAG_QUIC_TRACE === '1';
const credentials = JSON.parse(process.env.OSAGE_TAG_CREDENTIALS);
const nft = (...args) => execFileSync('nft', args, {encoding: 'utf8'});

async function tcpRetransmits() {
  const snmp = await readFile('/proc/net/snmp', 'utf8');
  const rows = snmp.split('\n').filter(line => line.startsWith('Tcp:')).map(line => line.trim().split(/\s+/));
  const index = rows[0].indexOf('RetransSegs');
  assert.ok(index > 0 && rows.length === 2);
  return Number(rows[1][index]);
}

function socketInfo(from, to) {
  const raw = execFileSync('ss', ['-Htni', 'sport', '=', ':' + from, 'and', 'dport', '=', ':' + to],
                           {encoding: 'utf8'});
  assert.equal(raw.trim().split('\n').length, 2, 'one established TCP socket and its statistics');
  const rtt = raw.match(/\brtt:([\d.]+)\//);
  assert.ok(rtt, 'Linux smoothed RTT for the connected socket');
  const counters = {};
  for (const key of ['bytes_sent', 'bytes_received', 'bytes_retrans', 'segs_out', 'segs_in',
                     'data_segs_out', 'data_segs_in']) {
    const field = raw.match(new RegExp('\\b' + key + ':(\\d+)'));
    if (key !== 'bytes_retrans') assert.ok(field, 'missing socket counter ' + key);
    counters[key] = field ? Number(field[1]) : 0;
  }
  return {srttMs: Number(rtt[1]), counters};
}

function socketWindow(actorPort, wsPort) {
  return {elapsedMs: performance.now(), client: socketInfo(actorPort, wsPort), server: socketInfo(wsPort, actorPort)};
}

// These are ordinary sessions of the production TS SDK. The probe owns no renderer.
async function openClients(gateway, transport, credentials, playground, peerGateway, walkToWaypoint) {
  const {components, connect, frame, hello, types, v0, withIdentity, World} = await import('@osage/sdk');
  const {create, createFileRegistry, fromBinary, toBinary} = await import('@bufbuild/protobuf');
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const timeout = async (check, label, duration = 8000) => {
    const deadline = performance.now() + duration;
    while (performance.now() < deadline) {
      const result = check();
      if (result) return result;
      await wait(10);
    }
    throw Error('Timed out: ' + label);
  };
  const xyz = p => p && [p.x, p.y, p.z];
  const point = ([x, y, z]) => ({x, y, z});
  const norm = p => Math.hypot(...p);
  const sub = (a, b) => a.map((v, k) => v - b[k]);
  const equal = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const peers = {};
  const schemaName =
      {player: 'TagPlayer', gate: 'TagGate', attempt: 'TagAttempt', result: 'TagResult', stroll: 'Stroll'};
  const open = async (name, credential, role) => {
    let greeting = hello('paris-tag-wire', '0.1', role, v0.Tier.T1_MINIMAL);
    if (credential) greeting = withIdentity(greeting, credential);
    const session = await connect(name === 'a' ? gateway : (peerGateway ?? gateway), greeting, {transport});
    if (session.transport !== transport) throw Error('Unexpected negotiated transport');
    const world = new World(session.welcome), desc = session.welcome.schemas.descriptors;
    const registry =
        createFileRegistry(desc.file.find(f => f.package === 'paris.v1'), n => desc.file.find(f => f.name === n));
    const schemas =
        Object.fromEntries(Object.entries(schemaName).map(([k, n]) => [k, registry.getMessage('paris.v1.' + n)]));
    if (Object.values(schemas).some(v => !v)) throw Error('Sporting descriptor missing');
    if (peerGateway) {
      schemas.display = registry.getMessage('paris.v1.TagDisplay');
      schemas.world = registry.getMessage('paris.v1.World');
      if (!schemas.display || !world.typeId('paris.tag_display/1')) throw Error('Regional sporting display absent');
    }
    const peer = {
      session,
      world,
      schemas,
      id: session.welcome.identity?.perWorldId,
      results: new Map(),
      replyCounts: new Map(),
      mismatchedReplies: new Set(),
      pings: new Map(),
      samples: new Map(),
      poses: new Map(),
      scoreArrivals: new Map()
    };
    peers[name] = peer;
    const position = e => xyz(world.get(e, types.transform, components.TransformSchema)?.translation);
    peer.position = position;
    peer.player = id => world.get(id, 'paris.tag_player/1', schemas.player);
    const save = sample => {
      peer.samples.set(sample.tick, sample);
      if (!peer.latest || peer.latest.tick < sample.tick) peer.latest = sample;
      if (peer.samples.size > 500) peer.samples.delete(peer.samples.keys().next().value);
    };
    // Take one complete public view from this socket. Each object's component authenticates its own tick.
    function regionalView(at) {
      const ids = Array.from(world.entities());
      const playerIds = ids.filter(id => peer.player(id));
      const target = name === 'a' ? playerIds.find(id => id !== peer.mine) : world.controlledBy(peers.b?.id);
      const actor = name === 'a' ? peer.mine : playerIds.find(id => id !== target);
      const gate = ids.find(id => world.get(id, 'paris.tag_gate/1', schemas.gate));
      const region = ids.find(id => world.get(id, 'paris.world/1', schemas.world));
      if (!actor || !target || !gate || !region || playerIds.length !== 2) return;
      const display = id => world.get(id, 'paris.tag_display/1', schemas.display);
      const marker = display(region);
      if (!marker?.complete || peer.samples.has(Number(marker.tick))) return;
      const subjects = [actor,target,gate].map(display);
      if (subjects.some(d => !d?.complete || !d.pose?.translation || d.tick !== marker.tick)) return;
      const [a,b,g] = subjects.map(d => xyz(d.pose.translation));
      const half = xyz(world.get(gate, 'paris.tag_gate/1', schemas.gate).halfExtents);
      save({tick:Number(marker.tick),arrival:at,a,b,g,half,actor:String(actor),target:String(target),gate:String(gate)});
    }
    session.onMessage(msg => {
      const m = msg.message, at = performance.now();
      if (m.case === 'timeSync') peer.pings.set(m.value.clientTimeUs, at);
      if (m.case === 'actionResult') {
        const a = m.value;
        const decoded = a.status === v0.ActionStatus.OK ? fromBinary(schemas.result, a.result) : null;
        const previous = peer.results.get(a.requestId);
        if (previous && (previous.status !== a.status || previous.reason !== a.reason ||
                         !equal(previous.bytes, a.result))) peer.mismatchedReplies.add(a.requestId);
        peer.replyCounts.set(a.requestId, (peer.replyCounts.get(a.requestId) ?? 0) + 1);
        peer.results.set(a.requestId, {
          at,
          status: a.status,
          reason: a.reason,
          bytes: Array.from(a.result),
          revision: decoded && Number(decoded.revision),
          commitTick: decoded && Number(decoded.commitTick),
          decision: decoded?.decision,
          target: decoded && String(decoded.target)
        });
      }
      const events = world.apply(msg);
      peer.mine = peer.id && world.controlledBy(peer.id);
      if (peerGateway) {
        for (const event of events) {
          if (event.kind !== 'entered' && !(event.kind === 'changed' && event.typeName === 'paris.tag_player/1')) continue;
          const score = peer.player(event.entity);
          if (!score) continue;
          for (const [key,value] of [['action',score.lastActionRevision],['target',score.lastTagRevision]]) {
            const receipt = [event.entity,key,value].join('/');
            if (!peer.scoreArrivals.has(receipt)) peer.scoreArrivals.set(receipt, performance.timeOrigin + at);
          }
        }
        if (events.length) regionalView(at);
        return;
      }
      if (m.case !== 'state' || !peers.b?.id) return;
      const target = world.controlledBy(peers.b.id);
      if (!target) return;
      const ids =
          new Set(events.filter(e => e.kind === 'changed' && e.typeName === types.transform).map(e => e.entity));
      if (playground && ids.has(target)) peer.poses.set(Number(m.value.tick), position(target));
      if (name !== 'a' || !peer.mine) return;
      const gate = Array.from(world.entities()).find(e => world.get(e, 'paris.tag_gate/1', schemas.gate));
      if (!gate) return;
      if (![peer.mine, target, gate].every(id => ids.has(id))) return;
      const a = position(peer.mine), b = position(target), g = position(gate);
      const half = xyz(world.get(gate, 'paris.tag_gate/1', schemas.gate).halfExtents);
      if (!a || !b || !g || !half) return;
      const sample = {tick: Number(m.value.tick), arrival: at, a, b, g, half, target: String(target)};
      save(sample);
    });
    return peer;
  };
  await open('a', credentials[0], v0.Role.PLAYER);
  window.tagFirstConnected = true;
  await timeout(() => window.tagContinueAdmission, 'identifying first transport socket');
  await open('b', credentials[1], v0.Role.PLAYER);
  await open('o', null, v0.Role.OBSERVER);
  await timeout(
      () => peers.a.latest && peers.b.mine && peers.o.world.controlledBy(peers.b.id), 'three live replicas');

  let movement = 0n, sequence = 0n, request = 0n;
  const sendStroll = (forward, heading) => {
    const b = peers.b;
    b.session.sendIntent(++movement, b.mine, b.world.typeId('paris.stroll/1'),
                         toBinary(b.schemas.stroll, create(b.schemas.stroll, {forward, heading, run: true})));
  };
  const walkTo = (goal, offset) => walkToWaypoint(goal, offset, () => peers.a.position(peers.a.mine),
      () => peers.b.position(peers.b.mine), sendStroll);
  let timer, sent = 0, turns = 0;
  function beginMotion() {
    const b = peers.b, centre = b.position(b.mine)[0];
    let sign = 1;
    const step = () => {
      const x = b.position(b.mine)[0];
      if ((x - centre) * sign >= 1.5) {
        sign = -sign;
        turns++;
      }
      sendStroll(1, -sign * Math.PI / 2);
      sent++;
    };
    step();
    timer = setInterval(step, 60);
  }
  async function endMotion() {
    clearInterval(timer);
    for (let i = 0; i < 8; i++) {
      sendStroll(0, 0);
      await wait(60);
    }
    return {strolls: sent, turns};
  }
  function observedPose(tick) {
    return Object.fromEntries(Object.entries(peers).map(([name, peer]) => [name, peer.poses.get(tick) ?? null]));
  }
  function aim(sample, mode) {
    const origin = sample.a.slice(), target = sample.b.slice();
    origin[1] += 1.65;
    target[1] += 1.65;
    const d = sub(target, origin), length = norm(d);
    const unit = mode === 'miss' ? [0, 1, 0] : d.map(x => x / length);
    // Intersect the finite view segment with the replicated course box. The player
    // positions and gate centre must have arrived together for this exact tick.
    let lo = 0, hi = length;
    for (let k = 0; k < 3; k++) {
      const min = sample.g[k] - sample.half[k], max = sample.g[k] + sample.half[k];
      if (Math.abs(unit[k]) < 1e-8) {
        if (origin[k] < min || origin[k] > max) hi = -1;
      } else {
        const a = (min - origin[k]) / unit[k], b = (max - origin[k]) / unit[k];
        lo = Math.max(lo, Math.min(a, b));
        hi = Math.min(hi, Math.max(a, b));
      }
    }
    return {origin, unit, rangeM: length, expected: lo <= hi ? 2 : mode === 'miss' ? 3 : 1};
  }
  async function ping() {
    const a = peers.a, start = performance.now(), token = BigInt(Math.round(start * 1000));
    a.session.send({case: 'timeSync', value: {clientTimeUs: token}});
    const end = await timeout(() => a.pings.get(token), 'TimeSync');
    return end - start;
  }
  async function prepare(mode, desired, crossing = false) {
    const a = peers.a;
    const s = await timeout(() => {
      const v = a.latest;
      if (!v || performance.now() - v.arrival >= 70 || (desired && aim(v, mode).expected !== desired))
        return false;
      if (crossing) {
        const prior = a.samples.get(v.tick - 1);
        if (!prior) return false;
        const next = v.g.map((position, k) => position + crossing * (position - prior.g[k]));
        if (aim({...v, g: next}, mode).expected === desired) return false;
      }
      return v;
    }, 'recent joint actor, target and gate snapshot');
    const geometry = aim(s, mode), epoch = a.player(a.mine).epoch;
    const op = {
      epoch,
      sequence: ++sequence,
      viewTick: BigInt(mode === 'expired' ? Math.max(1, s.tick - 30) : s.tick),
      origin: point(geometry.origin),
      direction: point(geometry.unit)
    };
    return {
      args: toBinary(a.schemas.attempt, create(a.schemas.attempt, op)),
      actor: a.mine,
      op,
      geometry,
      sample: s
    };
  }
  function issue(op, repeatId) {
    const id = repeatId ?? ++request;
    const message = {
      case: 'actionRequest',
      value: {requestId: id, target: op.actor, action: 'paris.tag/1', arguments: op.args}
    };
    const framedBytes = frame(toBinary(v0.ClientMessageSchema, create(v0.ClientMessageSchema, {message}))).length;
    const start = performance.now();
    peers.a.session.send(message);
    return {id, start, framedBytes};
  }
  async function answer(op, submitted) {
    const a = peers.a, r = await timeout(() => a.results.get(submitted.id), 'action reply');
    if (r.commitTick && !a.samples.has(r.commitTick)) await wait(80);
    const committed = a.samples.get(r.commitTick);
    return {
      status: r.status,
      reason: r.reason,
      decision: r.decision,
      target: r.target,
      revision: r.revision,
      commitTick: r.commitTick,
      expected: op.geometry.expected,
      expectedTarget: op.sample.target,
      rangeM: op.geometry.rangeM,
      viewTick: Number(op.op.viewTick),
      eyes: op.geometry.origin,
      otherFeet: op.sample.b,
      gateAtView: op.sample.g,
      sequence: Number(op.op.sequence),
      actionMs: r.at - submitted.start,
      requestFrameBytes: submitted.framedBytes,
      startUnixMs: performance.timeOrigin + submitted.start,
      endUnixMs: performance.timeOrigin + r.at,
      ageAtSendMs: submitted.start - op.sample.arrival,
      gateAtCommit: committed?.g,
      bytes: r.bytes
    };
  }
  async function play(mode, desired, duplicate = false, crossing = false) {
    const rttMs = await ping(), op = await prepare(mode, desired, crossing), submitted = issue(op);
    if (duplicate) issue(op, submitted.id);
    const copy = duplicate ? issue(op) : null;
    const pending = !peers.a.results.has(submitted.id);
    const first = await answer(op, submitted);
    if (copy) {
      await timeout(() => peers.a.replyCounts.get(submitted.id) === 2, 'two replies for the identical envelope');
      if (peers.a.mismatchedReplies.has(submitted.id)) throw Error('Identical envelope had divergent replies');
      const again = await answer(op, copy);
      if (!equal(first.bytes, again.bytes) || first.reason !== again.reason) throw Error('Duplicate differs');
    }
    return {
      ...first,
      rttMs,
      pending,
      duplicate,
      crossing:Boolean(crossing),
      expectedAtCommit: playground !== 'moving' && first.gateAtCommit ? aim({...op.sample, g: first.gateAtCommit}, mode).expected : undefined
    };
  }
  const scores = async (revision, tags, targetRevision) => {
    const target = peers.b.mine, a = peers.a;
    await timeout(
        () => [a, peers.b, peers.o].every(
            p => Number(p.player(a.mine)?.lastActionRevision) === revision &&
                 (tags === undefined || Number(p.player(target)?.timesTagged) === tags) &&
                 (targetRevision === undefined || Number(p.player(target)?.lastTagRevision) === targetRevision)),
        'last action on all replicas');
    return Object.fromEntries(Object.entries(peers).map(([k, p]) => {
      const s = p.player(target);
      return [
        k, {
          actorId: String(a.mine),
          targetId: String(target),
          timesTagged: Number(s.timesTagged),
          targetRevision: Number(s.lastTagRevision),
          actorRevision: Number(p.player(a.mine).lastActionRevision)
        }
      ];
    }));
  };
  let lost, old;
  return {
    walkTo,
    beginMotion,
    endMotion,
    observedPose,
    scoreTimes: async (revision, tags, targetRevision) => {
      await scores(revision,tags,targetRevision);
      const ts = p => ({
        action:p.scoreArrivals.get([peers.a.mine,'action',revision].join('/')),
        target:p.scoreArrivals.get([peers.b.mine,'target',targetRevision].join('/'))
      });
      return Object.fromEntries(Object.entries(peers).map(([key,p]) => [key,ts(p)]));
    },
    displays: tick => Object.fromEntries(Object.entries(peers).map(([name,p]) => {
      const s = p.samples.get(tick);
      return [name,s && {a:s.a,b:s.b,g:s.g,actor:s.actor,target:s.target,gate:s.gate}];
    })),
    duringCut: async (revision,tags) => {
      await timeout(() => [peers.b,peers.o].every(p => {
        const s = p.player(peers.b.mine);
        return Number(s?.timesTagged) === tags && Number(s?.lastTagRevision) === revision;
      }), 'B target and observer see score while A remains disconnected');
      old.session.send({case:'timeSync',value:{clientTimeUs:42n}});
      return {pending:!old.results.has(lost.submitted.id),score:tags,revision};
    },
    play,
    scores,
    ids: () => Object.fromEntries(Object.entries(peers).map(([k, p]) => [k, p.mine ? String(p.mine) : null])),
    prepareCut: async () => {
      lost = await prepare('aim', 1);
    },
    sendCut: () => {
      old = peers.a;
      lost.submitted = issue(lost);
      return Number(lost.op.sequence);
    },
    closeCut: () => {
      if (old.results.has(lost.submitted.id)) throw Error('Reply arrived before disconnect');
      old.session.close();
      return String(old.mine);
    },
    restore: async () => {
      await old.session.closed();
      const start = performance.now();
      let a, duplicateSessionRefusals = 0;
      for (;;) {
        try {
          a = await open('a', credentials[0], v0.Role.PLAYER);
          break;
        } catch (e) {
          // A transport close lost in the outage can leave the previous gateway session alive to its idle timeout.
          if (!peerGateway || e.reason !== v0.GoodbyeReason.DUPLICATE_SESSION || performance.now() - start > 15000) throw e;
          duplicateSessionRefusals++;
          await wait(350);
        }
      }
      await timeout(() => a.mine && a.player(a.mine), 'rejoined');
      if (a.mine === lost.actor) throw Error('Rejoin reused old entity');
      return {newActor: String(a.mine), priorActor: String(lost.actor), duplicateSessionRefusals,
        admissionWaitMs:performance.now()-start, answer: await answer(lost, issue(lost))};
    },
    stop: () => Object.values(peers).forEach(p => p.session.close())
  };
}

try {
  await tab.call('Network.enable');
  await tab.call('Network.setBlockedURLs', {urls: ['*/route/client.js']});
  await tab.call('Page.navigate', {url: site + '/route.html'});
  await tab.waitFor('Boolean(document.querySelector(\'script[type=importmap]\'))');
  const joining = tab.evaluate(
      '(async()=>{window.tag = await (' + openClients.toString() + ')(' +
      [gateway, transport, credentials, route.playground ?? null, route.peerGateway ?? null].map(x => JSON.stringify(x)).join(',') + ',' + walkToWaypoint.toString() + '); return true;})()');
  await tab.waitFor('window.tagFirstConnected');
  const wsPort = new URL(gateway).port;
  let actorPort;
  if (transport === 'websocket') {
    const sockets = execFileSync('ss', ['-Htn', 'state', 'established', 'dport', '=', ':' + wsPort],
                                 {encoding: 'utf8'}).trim().split('\n');
    assert.equal(sockets.length, 1, 'only the first participant has connected to the game');
    actorPort = sockets[0].match(/127\.0\.0\.1:(\d+)\s+127\.0\.0\.1:/)?.[1];
    assert.ok(actorPort, 'the actor socket has a loopback source port');
  }
  await tab.evaluate('window.tagContinueAdmission=true');
  await joining;
  const subjects = await tab.evaluate('tag.ids()');
  assert.ok(subjects.a && subjects.b && subjects.a !== subjects.b && subjects.o === null);
  if (route.peerGateway) console.log(JSON.stringify({stage:'joined',transport,subjects}));
  const walk = await tab.evaluate(
      'tag.walkTo(' + [route.goal, route.relativeOffset ?? route.bridgeOffset ?? null].map(v => JSON.stringify(v)).join(',') + ')');
  if (route.peerGateway) console.log(JSON.stringify({stage:'positioned',walk}));
  const moving = route.playground === 'moving';
  if (moving) await tab.evaluate('tag.beginMotion()');
  const rounds = [], expiredDuringPlay = [];
  const windowStart = actorPort && socketWindow(actorPort, wsPort);
  for (let i = 0; i < 24; i++) {
    const mode = i % 6 === 5 ? 'miss' : 'aim', desired = mode === 'miss' ? 0 : i % 2 === 0 ? 1 : 2;
    const before = actorPort && await tcpRetransmits();
    const round = await tab.evaluate('tag.play(' + [
      JSON.stringify(mode), desired, i === 0, [2,3,8,9].includes(i) ? (route.loopback ? 1 : 3) : 0
    ].join(',') + ')');
    if (actorPort) {
      round.namespaceTcpRetransmits = await tcpRetransmits() - before;
      round.socketSrttMs = socketInfo(actorPort, wsPort).srttMs;
    }
    if ((tracingQuic || route.playground || route.peerGateway) && round.status === 2 && /expired/.test(round.reason) && expiredDuringPlay.length < 4) {
      expiredDuringPlay.push(round);
      i--;
      await sleep(125);
      continue;
    }
    if (round.status !== 1) throw Error('Unexpected refusal ' + JSON.stringify(round));
    assert.equal(round.decision, round.expected);
    assert.equal(round.pending, true);
    if (route.peerGateway) {
      const images = await tab.evaluate('tag.displays(' + round.viewTick + ')');
      assert.equal(images.a.actor, subjects.a);
      assert.equal(images.a.target, subjects.b);
      for (const image of [images.b, images.o].filter(Boolean)) assert.deepEqual(image, images.a);
      round.displayReplicas = Object.keys(images).filter(p => images[p]);
      const hits = [...rounds,round].filter(r => r.decision === 1);
      const stamps = await tab.evaluate('tag.scoreTimes(' + [round.revision,hits.length,hits.at(-1).revision] + ')');
      round.scoreConvergenceMs = Math.max(...Object.values(stamps).map(p => p.action)) - round.startUnixMs;
      if (round.decision === 1) {
        round.targetConvergenceMs = Math.max(...Object.values(stamps).map(p => p.target)) - round.startUnixMs;
        assert.ok(round.targetConvergenceMs >= 0);
      }
      assert.ok(round.scoreConvergenceMs >= 0);
      round.viewToCommitTicks = round.commitTick - round.viewTick;
      assert.ok(round.viewToCommitTicks >= 0);
    }
    if (round.decision === 1) assert.equal(round.target, subjects.b);
    if (i) assert.equal(round.revision, rounds.at(-1).revision + 1);
    rounds.push(round);
    if (route.peerGateway) console.log(JSON.stringify({stage:'resolved',sequence:round.sequence,viewTick:round.viewTick,
      decision:round.decision,revision:round.revision,commitTick:round.commitTick,replicas:round.displayReplicas}));
    await sleep(125);
  }
  const windowEnd = actorPort && socketWindow(actorPort, wsPort);
  const motion = moving && await tab.evaluate('tag.endMotion()');
  if (route.playground) {
    for (const round of rounds) {
      round.viewReplicas = await tab.evaluate('tag.observedPose(' + round.viewTick + ')');
      round.commitReplicas = await tab.evaluate('tag.observedPose(' + round.commitTick + ')');
      assert.deepEqual(round.viewReplicas.a, round.otherFeet);
      for (const poses of [round.viewReplicas, round.commitReplicas]) {
        const reported = Object.values(poses).filter(Boolean);
        for (const feet of reported) assert.deepEqual(feet, reported[0]);
      }
    }
    const xs = rounds.map(r => r.otherFeet[0]);
    const span = Math.max(...xs) - Math.min(...xs);
    assert.ok(moving ? span > 2 && motion.strolls > 20 && motion.turns > 3 : span < 0.001);
    assert.ok(rounds.filter(r => Object.values(r.commitReplicas).every(Boolean)).length >= 8);
    assert.ok(rounds.filter(r => Object.values(r.viewReplicas).every(Boolean)).length >= 8);
    assert.ok(rounds.every(r => Math.abs(r.rangeM - 100) < 0.12));
    if (moving) assert.ok(rounds.some(r => r.commitReplicas.a &&
        Math.abs(r.commitReplicas.a[0] - r.otherFeet[0]) > 0.2));
  }
  const stale = await tab.evaluate('tag.play(\'expired\',0)');
  assert.notEqual(stale.status, 1);
  assert.match(stale.reason, /expired/);
  const last = rounds.at(-1).revision, hits = rounds.filter(r => r.decision === 1);
  const before = await tab.evaluate('tag.scores(' + [last,hits.length,hits.at(-1).revision].join(',') + ')');
  if (route.peerGateway) assert.ok(rounds.filter(r => r.displayReplicas.length === 3).length >= 8,
      'at least eight exact selection views independently received on all three regional sockets');
  await sleep(140);
  await tab.evaluate('tag.prepareCut()');
  const serverPort = new URL(gateway).port, proto = transport === 'websocket' ? 'tcp' : 'udp';
  const cutPort = transport === 'websocket' ? serverPort : route.wtPort;
  execFileSync('nft', ['-f', '-'], {
    input: `table inet tag_cut {\nchain incoming {\ntype filter hook input priority 0; policy accept;\n${
        proto} sport ${cutPort} counter drop\n}\n}\n`
  });
  let drops, oldActor, committed, heldMs, pendingAtB, upstreamDrops;
  try {
    const seq = await tab.evaluate('tag.sendCut()');
    const deadline = Date.now() + 3000;
    do {
      const durable = JSON.parse(await readFile(journalFile, 'utf8'));
      const j = route.peerGateway ? durable.score : durable;
      if (j.revision === last + 1) {
        const o = Object.values(j.players).flatMap(p => p.outcomes).find(o => o.sequence === seq);
        if (o) {
          committed = o.result;
          break;
        }
      }
      await sleep(3);
    } while (Date.now() < deadline);
    assert.ok(committed?.length, 'The disconnected request must first commit');
    if (tracingQuic) await sleep(550);  // Give QUIC recovery a positive control while every server reply is dropped.
    if (route.peerGateway) {
      execFileSync('nft',['-f','-'],{input:`table inet tag_uplink {
chain incoming {
type filter hook input priority 1; policy accept;
${proto} dport ${cutPort} counter drop
}
}
`});
      try {
        const outage = performance.now();
        pendingAtB = await tab.evaluate('tag.duringCut(' + [last+1,hits.length+1].join(',') + ')');
        assert.equal(pendingAtB.pending, true);
        while (performance.now() - outage < 2000) await sleep(Math.ceil(2000 - (performance.now() - outage)));
        heldMs = performance.now()-outage;
        upstreamDrops = JSON.parse(nft('-j','list','table','inet','tag_uplink')).nftables
          .flatMap(entry => entry.rule?.expr ?? []).reduce((n,e) => n+(e.counter?.packets ?? 0),0);
        assert.ok(upstreamDrops > 0, 'uplink actually dropped a packet');
      } finally {
        nft('delete','table','inet','tag_uplink');
      }

    }
    oldActor = await tab.evaluate('tag.closeCut()');
    await sleep(150);
    drops = JSON.parse(nft('-j', 'list', 'table', 'inet', 'tag_cut'))
                .nftables.flatMap(entry => entry.rule?.expr ?? [])
                .reduce((n, e) => n + (e.counter?.packets ?? 0), 0);
  } finally {
    nft('delete', 'table', 'inet', 'tag_cut');
  }
  assert.ok(drops > 0);
  const retry = await tab.evaluate('tag.restore()');
  assert.deepEqual(retry.answer.bytes, committed);
  assert.equal(retry.answer.revision, last + 1);
  assert.equal(retry.answer.decision, 1);
  const final = await tab.evaluate('tag.scores(' + [retry.answer.revision,hits.length+1,last+1].join(',') + ')');
  for (const p of Object.keys(final)) {
    assert.equal(final[p].timesTagged, before[p].timesTagged + 1);
    assert.equal(final[p].targetRevision, last + 1);
    assert.equal(final[p].timesTagged, rounds.filter(r => r.decision === 1).length + 1);
  }
  if (!moving) assert.ok(
      rounds.some(r => r.expectedAtCommit !== undefined && r.expected !== r.expectedAtCommit),
      'At least one real result must distinguish historic and commit-time visibility');
  if (route.bridgeOffset) assert.ok(rounds.every(r => Math.abs(r.rangeM-100)<.12), 'both assigned players must finish 100 m apart');
  const durable = JSON.parse(await readFile(journalFile, 'utf8'));
  const journal = route.peerGateway ? durable.score : durable;
  assert.equal(journal.revision, last + 1);
  console.log(JSON.stringify({
    transport,
    subjects,
    regionalEndpoints:route.peerGateway && {A:'127.0.0.1:'+route.wtPort,B:'127.0.0.1:'+route.wtPortB},
    tcpWindow: windowStart && {start: windowStart, end: windowEnd},
    walk,
    motion,
    rounds,
    expiredDuringPlay,
    stale,
    before,
    cut: {oldActor, drops, upstreamDrops, committed, heldMs, pendingAtB, replySeenBeforeDisconnect: false},
    retry,
    final,
    journalRevision: journal.revision
  }));
} finally {
  try {
    await tab.evaluate('tag?.stop()');
  } catch {
  }
  await tab.close();
  if (tracingQuic) {
    const {webSocketDebuggerUrl} = await (await fetch(debug + '/json/version')).json();
    const browser = new WebSocket(webSocketDebuggerUrl);
    await new Promise((done, fail) => {
      const timer = setTimeout(() => fail(Error('Chromium failed to close its NetLog')), 8000);
      let closing = false;
      browser.onopen = () => {closing = true; browser.send(JSON.stringify({id: 1, method: 'Browser.close'}));};
      browser.onclose = () => {clearTimeout(timer); done();};
      browser.onerror = e => {clearTimeout(timer); closing ? done() : fail(e);};
    });
  }
}
