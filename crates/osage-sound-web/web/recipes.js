// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Quick start for experiences without an acoustic scene. Existing scenes
// can pass a recipes map directly to the osage-sound worklet instead.
export async function openSounds(context, module, sounds, destination = context.destination) {
  if (context.sampleRate !== 48000) throw new Error('Osage requires 48 kHz');
  const entries = Object.entries(sounds);
  const names = new Map();
  const recipes = {};
  const nodes = [
    { children: [1], extras: { osage: { id: 'world' } } },
    { extras: { osage: { id: 'listener' } } }
  ];
  for (const [name, recipe] of entries) {
    const id = 'source-' + names.size;
    const path = 'world / ' + id;
    names.set(name, path);
    recipes[path + ' : sound'] = recipe;
    nodes[0].children.push(nodes.length);
    nodes.push({
      translation: [0, 0, -1],
      extras: { osage: { id }, osageSound: {
        emitters: [{ id: 'sound', voice: 'tone', params: { level: 0 } }]
      } }
    });
  }
  const scene = JSON.stringify({
    asset: { version: '2.0', extras: {
      osageObject: { version: 1, id: 'sounds', collisionMaterials: {}, acousticMaterials: {} },
      osageSound: { version: 0, contactSounds: {} }
    } },
    scene: 0,
    scenes: [{ nodes: [0], extras: { osageSound: {
      seconds: 1, seed: 1, listener: { node: ['world', 'listener'] },
      reverb: { secondsT60: [0.4, 0.3, 0.2] }, air: { celsius: 20, humidityPercent: 50 }
    } } }],
    nodes
  });
  await context.audioWorklet.addModule(new URL('./osage-sound-worklet.js', import.meta.url));
  const node = new AudioWorkletNode(context, 'osage-sound', {
    numberOfInputs: 0, outputChannelCount: [2],
    processorOptions: { module, scene, recipes }
  });
  const indices = new Map();
  let listener;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    node.port.postMessage({ close: true });
    node.disconnect();
    node.port.close();
  }
  try {
    await new Promise((resolve, reject) => {
      node.onprocessorerror = () => reject(new Error('Could not prepare Osage sounds'));
      node.port.onmessage = ({ data }) => {
        if (data.ready) {
          listener = data.listener;
          for (const path of names.values()) node.port.postMessage({ node: path });
        }
        if (data.node) indices.set(data.node, data.index);
        if (listener !== undefined && indices.size === names.size) resolve();
      };
      node.connect(destination);
    });
  } catch (error) {
    close();
    throw error;
  }
  node.port.onmessage = null;
  node.onprocessorerror = null;
  function pathOf(name) {
    if (!names.has(name)) throw new Error('Unknown sound: ' + name);
    return names.get(name);
  }
  function send(data) {
    if (closed) throw new Error('Sounds closed');
    node.port.postMessage(data);
  }
  const perform = (name, action, params) => send({ perform: [pathOf(name) + ' : sound', action, params] });
  const place = (index, position, velocity = [0, 0, 0], rotation = [0, 0, 0, 1]) =>
    send({ drive: [index, position, rotation, velocity] });
  return {
    node,
    play: (name, params) => perform(name, 'play', params),
    control: (name, params) => perform(name, 'control', params),
    release: (name, note) => perform(name, 'release', { note }),
    stop: name => perform(name, 'stop'),
    move: (name, position, velocity) => place(indices.get(pathOf(name)), position, velocity),
    listen: (position, rotation, velocity) => place(listener, position, velocity, rotation),
    close
  };
}
