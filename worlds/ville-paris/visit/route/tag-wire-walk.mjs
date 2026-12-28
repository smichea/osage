// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

export async function walkToWaypoint(goal, relativeOffset, actorFeet, targetFeet, sendStroll) {
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const initial = targetFeet();
  if (relativeOffset) {
    const a = actorFeet();
    goal = [a[0] + relativeOffset[0], a[2] + relativeOffset[1]];
  }
  const deadline = performance.now() + (relativeOffset ? 80000 : 22000);
  for (;;) {
    const [x, , z] = targetFeet();
    const dx = goal[0] - x, dz = goal[1] - z;
    const gap = Math.hypot(dx,dz);
    if (gap < (relativeOffset ? .035 : .55)) break;
    if (performance.now() > deadline)
      throw Error('Target did not reach mapped waypoint: ' + JSON.stringify({initial, x, z, goal}));
    sendStroll(relativeOffset ? Math.min(1,gap/2) : 1, Math.atan2(-dx, -dz));
    await wait(60);
  }
  for (let i = 0; i < 8; i++) {
    sendStroll(0, 0);
    await wait(60);
  }
  const feet = targetFeet();
  return {initial, goal, feet, movedM: Math.hypot(...feet.map((v,k) => v-initial[k]))};
}
