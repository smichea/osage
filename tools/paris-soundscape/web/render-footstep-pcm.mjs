// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
import {readFile, writeFile} from 'node:fs/promises';

const [wasm, planFile, output] = process.argv.slice(2);
const {blocks, events} = JSON.parse(await readFile(planFile, 'utf8'));
const {instance} = await WebAssembly.instantiate(await readFile(wasm), {});
const sound = instance.exports;
const pcm = Buffer.alloc(blocks * 128 * 4);
const onsets = [];
sound.footsteps_reset();
for (let block = 0; block < blocks; block++) {
  const event = events[block];
  if (event?.reset) sound.footsteps_reset();
  if (event?.id !== undefined) {
    const started = event.material === undefined ? sound.footsteps_strike(event.id, event.speed)
      : sound.footsteps_strike_material(event.id, event.speed, event.material);
    if (!started) throw new Error('Wasm refused step ' + event.id);
  }
  const address = sound.footsteps_render();
  const samples = new Uint8Array(sound.memory.buffer, address, 128 * 4);
  pcm.set(samples, block * samples.length);
  const onset = sound.footsteps_onset();
  if (onset >= 0) onsets.push([block, onset]);
}
await writeFile(output, pcm);
console.log(JSON.stringify(onsets));
