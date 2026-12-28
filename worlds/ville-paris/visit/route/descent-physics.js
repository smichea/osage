// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Each player owns a separate Wasm instance. Read its memory again after any
// simulation call because building the meshes or stepping can grow the heap.
export async function descentEngine(contactBytes, signal) {
  const response = await fetch('/route/descent.wasm', {signal});
  if (!response.ok) throw Error('Le moteur de descente est indisponible.');
  const {instance} = await WebAssembly.instantiateStreaming(response);
  const engine = instance.exports;
  const offset = engine.input_buffer(contactBytes.byteLength);
  new Uint8Array(engine.memory.buffer, offset, contactBytes.byteLength).set(new Uint8Array(contactBytes));
  if (!engine.load_contacts()) throw Error('Maillages de collision invalides.');
  function pose() {
    return new Float32Array(engine.memory.buffer, engine.sample(), 10);
  }
  return {
    start(replay, route) {
      if (!engine.start(replay.tick_hz, replay.gravity_m_s2, replay.terminal_m_s,
                        ...route.start_m, ...route.velocity_m_s)) throw Error('Départ physique invalide.');
    },
    advance() {
      const surface = engine.advance();
      if (surface < -1) throw Error('La simulation physique a échoué.');
      return surface;
    },
    pose
  };
}
