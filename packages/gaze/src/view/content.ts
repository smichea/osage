// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// What the experiments show: a text written for this page, and a picture
// drawn by it, so that neither is fetched from anywhere.

const PARAGRAPHS = [
  "The osage orange is a small tree of the river country between the Red River and the Arkansas. Its wood is the colour of a ripe lemon when it is cut and turns to the brown of old leather within a year. No wood of the continent is harder to split or slower to rot: a post of it set in wet ground outlasts the man who set it, and often his children.",
  "Before wire was cheap, farmers planted the tree in rows, a foot apart, and cut the young shoots back every spring until the row was a wall of thorns that no bull would push through and no hog would crawl under. A mile of such a hedge cost a winter of work and nothing else. Thousands of miles of them were planted in the space of thirty years, and most were pulled out again when wire came.",
  "The fruit is a green ball the size of two fists, wrinkled like a brain, heavy, and full of a white sap that sticks to the hands for a day. Nothing alive today eats it whole. Horses will break one open for the seeds; squirrels tear them apart and leave the rest. It is thought that the animals the fruit was made for were the great sloths and the mastodons, and that the tree has gone on making it for ten thousand years after the last of them.",
  "Bowyers have always known the wood. A stave of it bends further than yew before it breaks and comes back faster. The people who lived where it grew traded staves north to the plains and west to the mountains, and a good bow of it was once worth a horse and a blanket. The French who met them called the tree the wood of the bow, and the name is still on the maps.",
  "The eye does not see a page all at once. It sees a small sharp place, about as wide as a thumb held at arm's length, and a wide soft field around it in which there are shapes and movements but no letters. Reading is that sharp place carried along the line in jumps, four or five to the second, each one landing a little ahead of the last, with the mind filling in the rest so well that the whole page seems clear.",
  "Around the sharp place there is a ring where a word can still be guessed from its length and its first letter. Readers use it without knowing: it tells the eye where to land next. Take it away and reading slows by a third, though every word looked at is as sharp as before. Take away the sharp place itself and leave the ring, and reading stops.",
  "How wide the sharp place is, and how wide the ring that helps, can be measured without any instrument but a screen that knows where the eye is. Blur everything but a disc around the place looked at, and make the disc smaller until reading becomes work. The radius at which it does is larger than the sharp place alone, by the ring, and by whatever the screen gets wrong about where the eye is.",
];

/** The text, as many times over as fills any screen. */
export function textHtml(): string {
  let out = "";
  for (let i = 0; i < 6; i++) for (const paragraph of PARAGRAPHS) out += `<p>${paragraph}</p>`;
  return `<div class="text">${out}</div>`;
}

/** The same text with each word in an element of its own, in a font of one width, so that swapping letters moves nothing. */
export function wordsHtml(): string {
  let out = "";
  for (let i = 0; i < 6; i++) {
    for (const paragraph of PARAGRAPHS) out += `<p>${paragraph.split(" ").map((word) => `<span>${word}</span>`).join(" ")}</p>`;
  }
  return `<div class="text words">${out}</div>`;
}

/** A picture with detail at every scale, drawn at the screen's own resolution. */
export function drawnPicture(width: number, height: number, ratio: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const pen = canvas.getContext("2d")!;
  pen.scale(ratio, ratio);
  let seed = 12345;
  const chance = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const sky = pen.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, "#1b2a49");
  sky.addColorStop(0.55, "#c9764a");
  sky.addColorStop(1, "#2b1d17");
  pen.fillStyle = sky;
  pen.fillRect(0, 0, width, height);
  // Stars: points of one pixel and less.
  for (let i = 0; i < 2500; i++) {
    pen.fillStyle = `rgba(255,255,255,${0.3 + 0.7 * chance()})`;
    const size = 0.4 + 1.2 * chance();
    pen.fillRect(chance() * width, chance() * height * 0.5, size, size);
  }
  // Hills of thin strokes, nearer and darker.
  for (let layer = 0; layer < 5; layer++) {
    const base = height * (0.5 + 0.1 * layer);
    pen.strokeStyle = `hsl(${20 + 8 * layer}, 35%, ${32 - 5 * layer}%)`;
    pen.lineWidth = 0.6;
    for (let x = 0; x < width; x += 1.5) {
      const top = base + 30 * Math.sin(x / (90 + 40 * layer) + layer) + 12 * Math.sin(x / 17 + 3 * layer) + 6 * chance();
      pen.beginPath();
      pen.moveTo(x, top);
      pen.lineTo(x + 2 * (chance() - 0.5), height);
      pen.stroke();
    }
  }
  // Trees: branching hairlines.
  const branch = (x: number, y: number, angle: number, length: number, depth: number): void => {
    if (depth === 0 || length < 1.5) return;
    const x2 = x + length * Math.cos(angle);
    const y2 = y + length * Math.sin(angle);
    pen.lineWidth = Math.max(0.3, depth * 0.35);
    pen.beginPath();
    pen.moveTo(x, y);
    pen.lineTo(x2, y2);
    pen.stroke();
    branch(x2, y2, angle - 0.25 - 0.3 * chance(), length * (0.62 + 0.15 * chance()), depth - 1);
    branch(x2, y2, angle + 0.25 + 0.3 * chance(), length * (0.62 + 0.15 * chance()), depth - 1);
  };
  pen.strokeStyle = "#0e0a08";
  for (let i = 0; i < 14; i++) branch(width * (0.04 + 0.92 * chance()), height * (0.72 + 0.26 * chance()), -Math.PI / 2 + 0.2 * (chance() - 0.5), height * (0.07 + 0.08 * chance()), 9);
  // Lines of letters from large to very small: what blur takes first.
  pen.fillStyle = "#f3e9d8";
  pen.textAlign = "left";
  let y = height * 0.08;
  for (const size of [34, 24, 17, 12, 9, 7, 5]) {
    pen.font = `${size}px Georgia, serif`;
    y += size * 1.5;
    pen.fillText("the wood of the bow outlasts the hand that set it in the ground · 0123456789 · ".repeat(Math.ceil(60 / size)), width * 0.05, y);
  }
  return canvas.toDataURL("image/png");
}
