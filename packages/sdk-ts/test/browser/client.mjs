// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import { connect, hello, LatestFrame, scenario, v0, WalkingPoses, World } from "@osage/sdk";
import { draw } from "./draw.mjs";

function timings(samples) {
  const values = samples.sort((a, b) => a - b);
  return [0.5, 0.95, 1].map((p) => Math.round(values[Math.ceil(values.length * p) - 1] * 10) / 10);
}

// The same gateway carries reliable private actions and public positions.
// Only independent samples of the public replica cross the worker boundary.
function regionalCrowd(session) {
  const hz = session.welcome.world.tickRateHz;
  const world = new World(session.welcome);
  const poses = new WalkingPoses({
    tickRateHz: hz, cycleMetres: 0.979 * 40 / 30, maxGapTicks: 5, maxSpeed: 3, delayTicks: 2,
    include: (id) => id >= 1n && id <= 512n,
    initialPhase: (id) => Number((id - 1n) * 197n % 512n) / 512,
  });
  const result = { hz, entered: 0, updated: 0, heldMs: 0, resumed: false };
  const intake = [], sampling = [], age = [];
  session.onMessage((packet) => {
    const start = performance.now();
    const events = world.apply(packet);
    if (!events.length) return;
    poses.observe(world, events, start);
    for (const event of events) {
      if (event.kind === "entered") ++result.entered;
      else if (event.kind === "changed") ++result.updated;
    }
    if (packet.message.case === "state") intake.push(performance.now() - start);
  });
  let previous, since, pending;
  return {
    sample(time) {
      if (poses.size !== 512) return;
      const snapshot = poses.sample(time);
      sampling.push(performance.now() - time);
      return snapshot;
    },
    complete({ observed, time, renderMs }, now) {
      if (!age.length) {
        result.firstDrawMs = Math.round(renderMs * 10) / 10;
        result.firstAgeMs = Math.round((now - time) * 10) / 10;
      }
      age.push(now - time);
      // Only a completed stop counts. A terminal frame held while
      // the socket closes cannot replace a stop followed by motion.
      if (observed && previous && observed.every((x, i) => x === previous[i])) {
        if (time - since > (pending?.heldMs ?? result.heldMs)) {
          pending = { heldMs: time - since, position: observed.slice(0, 3), phase: observed[3] };
        }
      } else {
        since = time;
        if (observed && pending && observed[3] !== pending.phase &&
            Math.hypot(observed[0] - pending.position[0], observed[2] - pending.position[2]) > 0.2) {
          Object.assign(result, pending, { resumed: true });
          pending = undefined;
        }
      }
      previous = observed;
    },
    report() {
      if (!intake.length || !sampling.length || !age.length) throw new Error("empty regional crowd");
      return { ...result, intakeMs: timings(intake), sampleMs: timings(sampling), ageMs: timings(age) };
    },
  };
}

async function display(mode, detail, workload) {
  const canvas = document.querySelector("canvas");
  const frames = [], gaps = [], poses = [];
  let summary, lastLines, regional;
  let worker, ctx, id, latest, previous, lastDraw, recovering = false;
  let delay = false, serial = 0n, outstanding = 0, peak = 0, replaced = 0, stalls = 0, recovered;
  if (mode === "main") {
    ctx = canvas.getContext("2d");
  } else {
    worker = new Worker(workload || "/draw.mjs", { type: "module" });
    const target = canvas.transferControlToOffscreen();
    if (workload) {
      summary = await new Promise((resolve, reject) => {
        worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data);
        worker.onerror = (error) => reject(new Error(error.message));
        worker.postMessage({ canvas: target, mode, detail }, [target]);
      });
      if (summary.moving) {
        canvas.style.width = summary.width + "px";
        canvas.style.height = summary.height + "px";
      }
    } else worker.postMessage({ canvas: target }, [target]);
    worker.onmessage = ({ data }) => complete(data);
    worker.onerror = (error) => { throw new Error(error.message); };
    if (workload || mode === "latest") latest = new LatestFrame(send);
  }

  function send({ snapshot, time }, serial) {
    const job = { snapshot, serial, time, detail, slow: delay };
    delay = false;
    ++outstanding;
    peak = Math.max(peak, outstanding);
    if (worker) worker.postMessage(job, regional ? [] : [snapshot.buffer]);
    else {
      draw(ctx, job);
      complete(job);
    }
  }

  function complete(job) {
    if (job.error) throw new Error(job.error);
    if (workload) poses.push(job.renderMs ?? job.poseMs);
    if (job.counts) {
      if (job.counts.lines) {
        const { lines } = job.counts;
        const draws = summary.drawsByHeight ??= {};
        draws[lines] = (draws[lines] ?? 0) + 1;
        if (lines !== lastLines) {
          if (lastLines !== undefined) summary.resizes = (summary.resizes ?? 0) + 1;
          lastLines = lines;
          if (canvas.clientHeight !== summary.height || canvas.clientWidth !== summary.width) {
            throw new Error("drawing scale changed the display size");
          }
        }
      }
      const ranges = summary.ranges ??= {};
      summary.sumFull = (summary.sumFull ?? 0) + job.counts.full;
      summary.sumMeshes = (summary.sumMeshes ?? 0) + job.counts.meshes;
      for (const [key, count] of Object.entries(job.counts)) {
        const bounds = ranges[key] ??= [count, count];
        bounds[0] = Math.min(bounds[0], count);
        bounds[1] = Math.max(bounds[1], count);
      }
    }
    --outstanding;
    const now = performance.now();
    regional?.complete(job, now);
    if (lastDraw !== undefined) frames.push(now - lastDraw);
    lastDraw = now;
    if (recovering) {
      // Age of the first replacement at completion, measured on the page clock.
      recovered = Math.round((now - job.time) * 10) / 10;
      recovering = false;
    }
    if (job.slow) {
      ++stalls;
      recovering = true;
    }
    latest?.complete(job.serial);
  }

  function frame() {
    const time = performance.now();
    if (previous !== undefined) gaps.push(time - previous);
    previous = time;
    let snapshot;
    if (summary?.moving === "regional") {
      snapshot = regional?.sample(time);
    } else {
      snapshot = new Float32Array(512 * 2);
      for (let i = 0; i < 512; i++) {
        snapshot[2 * i] = (20 * (i % 32) + time / 22) % 636;
        snapshot[2 * i + 1] = 9 + 21 * (i >> 5);
      }
    }
    id = requestAnimationFrame(frame);
    if (!snapshot) return;
    if (latest) {
      if (latest.submit({ snapshot, time })) ++replaced;
      peak = Math.max(peak, latest.outstanding);
    } else send({ snapshot, time }, ++serial);
  }
  id = requestAnimationFrame(frame);
  return {
    attach(session) {
      if (summary?.moving === "regional") regional = regionalCrowd(session);
      return Boolean(regional);
    },
    stall() { if (!workload) delay = true; },
    finish() {
      cancelAnimationFrame(id);
      latest?.close();
      worker?.terminate();
      const metric = summary?.calls ? "renderMs" : "poseMs";
      return { ...summary, public: regional?.report(), [metric]: workload ? timings(poses) : undefined, peak, replaced, stalls, recovered,
        frames: frames.length, drawMs: timings(frames), uiMs: timings(gaps) };
    },
  };
}

export async function run() {
  const { url, mode, tier, worker } = Object.fromEntries(new URLSearchParams(location.search));
  const detail = tier === "T4";
  const scene = await display(mode, detail, worker);
  const capabilities = detail ? v0.Tier.T4_ULTRA : v0.Tier.T1_MINIMAL;
  const session = await connect(url, hello("browser-test", "1", v0.Role.PLAYER, capabilities), { transport: "websocket" });
  const regional = scene.attach(session);
  let atEnd;
  const button = document.querySelector("button");
  let next = 0n, order, received, sent, confirmed, scheduled = false;
  let terminal = false;
  const role = scenario.follow(session, () => ++next, ({ current, observations }, finished) => {
    if (finished) {
      terminal = true;
      // Stop timing the regional crowd before the socket close handshake.
      if (regional) atEnd = scene.finish();
      session.close();
    }
    // Align the stress interval to a routine heartbeat. The only source
    // of the destination is this player's reliable observation stream.
    if (!scheduled && current && current.tick >= 36n) {
      scheduled = true;
      scene.stall();
    }
    for (const { input } of observations) {
      if (!("received" in input)) continue;
      if (received !== undefined) throw new Error("duplicate cue");
      received = performance.now();
      const destination = input.received.content.value;
      button.textContent = String(destination);
      button.disabled = false;
      button.onclick = () => {
        button.disabled = true;
        sent = performance.now();
        order = role.choose({ destination });
      };
      // Exercise the first UI opportunity. This is a scripted response.
      requestAnimationFrame(() => button.click());
    }
  }, (error) => { throw error; });
  session.onMessage(({ message }) => {
    if (message.case !== "actionResult" || message.value.requestId !== order) return;
    if (message.value.status !== v0.ActionStatus.OK) throw new Error("order rejected");
    confirmed = performance.now();
  });
  await session.closed();
  role.stop();
  return {
    ...(atEnd ?? scene.finish()), terminal, confirmed: confirmed !== undefined,
    cueToInputMs: Math.round((sent - received) * 10) / 10,
    inputToReplyMs: Math.round((confirmed - sent) * 10) / 10,
  };
}
