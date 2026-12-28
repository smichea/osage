// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Both paths draw the same synthetic population. Inject CPU contention
// once, independently of the population size or the destination.
export function draw(ctx, { snapshot, slow, detail }) {
  if (slow) {
    const until = performance.now() + 950;
    while (performance.now() < until) { /* deliberate long task */ }
  }
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.fillStyle = "#263451";
  for (let i = 0; i < snapshot.length; i += 2) {
    const x = snapshot[i], y = snapshot[i + 1];
    ctx.fillRect(x, y, 4, 8);
    if (detail) {
      ctx.fillRect(x, y - 5, 4, 4);
      ctx.fillRect(x, y + 8, 1, 4);
      ctx.fillRect(x + 3, y + 8, 1, 4);
    }
  }
}

if (typeof document === "undefined") {
  let ctx;
  self.onmessage = ({ data }) => {
    if (data.canvas) {
      ctx = data.canvas.getContext("2d");
      return;
    }
    draw(ctx, data);
    self.postMessage({ serial: data.serial, time: data.time, slow: data.slow });
  };
}
