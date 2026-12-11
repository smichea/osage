#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
"""Compare explicit footfalls through the native and browser synthesis ABIs, without an audio device."""
import argparse
from array import array
import ctypes
import hashlib
import json
import math
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

RATE = 48_000
BLOCK = 128


def render_native(library, blocks, events):
    sound = ctypes.CDLL(str(library.resolve()))
    sound.footsteps_strike.argtypes = [ctypes.c_uint32, ctypes.c_float]
    sound.footsteps_strike.restype = ctypes.c_uint32
    sound.footsteps_render.restype = ctypes.POINTER(ctypes.c_float * BLOCK)
    sound.footsteps_onset.restype = ctypes.c_int32
    sound.footsteps_reset.restype = None
    samples = array('f')
    onsets = []
    sound.footsteps_reset()
    for block in range(blocks):
        event = events.get(block, {})
        if event.get('reset'):
            sound.footsteps_reset()
        if 'id' in event and not sound.footsteps_strike(event['id'], event['speed']):
            raise ValueError(f"native engine refused step {event['id']}")
        samples.frombytes(bytes(sound.footsteps_render().contents))
        onset = sound.footsteps_onset()
        if onset >= 0:
            onsets.append([block, onset])
    return samples, onsets


def assert_quiet(samples, first, last):
    if any(samples[first * BLOCK:last * BLOCK]):
        raise ValueError(f'expected digital silence between blocks {first} and {last}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('native', type=Path, help='native osage-sound-web shared library')
    parser.add_argument('wasm', type=Path, help='osage_sound_web.wasm served to the visit')
    parser.add_argument('--output', type=Path, help='save the JSON receipt')
    args = parser.parse_args()
    # Ten 0.75 m steps at 1.5 m/s. Restart after the tail has died away, then
    # reset during a sounding step. Repeat the same ID to check deterministic restart.
    events = {round(i * 0.5 * RATE / BLOCK): {'id': i, 'speed': 1.5} for i in range(1, 11)}
    restart = round(6.5 * RATE / BLOCK)
    events[restart] = {'id': 0xFFFF_FFFE, 'speed': 1.25}
    events[restart + 3] = {'reset': True}
    events[restart + 40] = events[restart]
    events[restart + 48] = {'id': 0xFFFF_FFFF, 'speed': 2.0}
    events[restart + 75] = {'reset': True, 'id': 0xFFFF_FFFE, 'speed': 2.0}
    blocks = restart + 480
    native, onsets = render_native(args.native, blocks, events)
    with TemporaryDirectory() as tmp:
        plan = Path(tmp) / 'plan.json'
        pcm = Path(tmp) / 'wasm.f32le'
        plan.write_text(json.dumps({'events': events, 'blocks': blocks}))
        run = subprocess.run(['node', Path(__file__).with_name('render-footstep-pcm.mjs'),
                              args.wasm, plan, pcm], capture_output=True, text=True, check=True)
        wasm = array('f')
        wasm.frombytes(pcm.read_bytes())
        if sys.byteorder != 'little':
            wasm.byteswap()
    expected_blocks = sorted(b for b, e in events.items() if 'id' in e)
    if json.loads(run.stdout) != onsets or [b for b, _ in onsets] != expected_blocks:
        raise ValueError(f'native/Wasm onset sequence differs from the scheduled steps: {onsets}')
    for samples in (native, wasm):
        if len(samples) != blocks * BLOCK or not all(math.isfinite(v) and abs(v) <= 1 for v in samples):
            raise ValueError('invalid normalized PCM')
        assert_quiet(samples, 0, expected_blocks[0])
        assert_quiet(samples, restart - 40, restart)
        assert_quiet(samples, restart + 3, restart + 40)
        assert_quiet(samples, blocks - 20, blocks)
        for block, offset in onsets:
            if not 0 <= offset < BLOCK:
                raise ValueError('onset outside the rendered block')
            if block != restart + 48:
                part = samples[block * BLOCK:(block + 1) * BLOCK]
                if any(part[:offset]) or part[offset] == 0:
                    raise ValueError(f'onset {offset} does not identify the first PCM sample at block {block}')
        def phrase(start):
            return samples[start * BLOCK:(start + 3) * BLOCK]

        if phrase(expected_blocks[1]) == phrase(expected_blocks[2]):
            raise ValueError('alternating step IDs produced the same onset')
        if phrase(restart) == phrase(restart + 75):
            raise ValueError('changing the speed left the step unchanged')
        if phrase(restart) != phrase(restart + 40):
            raise ValueError('reset changed the sound for the same step ID')
    diff = max(abs(a - b) for a, b in zip(native, wasm))
    # One signed 16-bit PCM quantization interval in normalized amplitude.
    if diff > 1 / 32768:
        raise ValueError(f'native/Wasm peak sample difference {diff} exceeds one 16-bit PCM interval')
    report = {'rate_hz': RATE, 'block_frames': BLOCK, 'samples_compared': len(native),
              'onsets': onsets, 'max_abs_difference': diff,
              'native_sha256': hashlib.sha256(args.native.read_bytes()).hexdigest(),
              'wasm_sha256': hashlib.sha256(args.wasm.read_bytes()).hexdigest()}
    result = json.dumps(report, indent=2)
    if args.output:
        args.output.write_text(result + '\n')
    print(result)


if __name__ == '__main__':
    main()
