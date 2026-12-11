#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
"""Compare explicit footfalls through the native and browser synthesis ABIs, without an audio device."""
import argparse
from array import array
import ctypes
import hashlib
import json
from itertools import chain
import math
from pathlib import Path
import subprocess
import sys
import wave
from tempfile import TemporaryDirectory

RATE = 48_000
BLOCK = 128


def render_native(library, blocks, events):
    sound = ctypes.CDLL(str(library.resolve()))
    sound.footsteps_strike.argtypes = [ctypes.c_uint32, ctypes.c_float]
    sound.footsteps_strike.restype = ctypes.c_uint32
    if any('material' in event for event in events.values()):
        sound.footsteps_strike_material.argtypes = [ctypes.c_uint32, ctypes.c_float, ctypes.c_uint32]
        sound.footsteps_strike_material.restype = ctypes.c_uint32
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
        if 'id' in event:
            args = (event['id'], event['speed'])
            started = (sound.footsteps_strike_material(*args, event['material'])
                       if 'material' in event else sound.footsteps_strike(*args))
            if not started:
                raise ValueError(f"native engine refused step {event['id']}")
        samples.frombytes(bytes(sound.footsteps_render().contents))
        onset = sound.footsteps_onset()
        if onset >= 0:
            onsets.append([block, onset])
    return samples, onsets


def render_wasm(module, blocks, events):
    with TemporaryDirectory() as tmp:
        plan = Path(tmp) / 'plan.json'
        pcm = Path(tmp) / 'wasm.f32le'
        plan.write_text(json.dumps({'events': events, 'blocks': blocks}))
        run = subprocess.run(['node', Path(__file__).with_name('render-footstep-pcm.mjs'),
                              module, plan, pcm], capture_output=True, text=True, check=True)
        samples = array('f')
        samples.frombytes(pcm.read_bytes())
        if sys.byteorder != 'little':
            samples.byteswap()
        return samples, json.loads(run.stdout)


def write_wav(path, samples):
    pcm = array('h', (round(value * 32767) for value in samples))
    if sys.byteorder != 'little':
        pcm.byteswap()
    with wave.open(str(path), 'wb') as out:
        out.setparams((1, 2, RATE, 0, 'NONE', 'not compressed'))
        out.writeframes(pcm.tobytes())


def material_comparison(args):
    # 0.75 m per step at 1.5625 m/s gives exactly 180 render quanta.
    starts = [90 + 180 * i for i in range(8)]
    blocks = starts[-1] + 180
    plan = {b: {'id': i + 1, 'speed': 1.5625} for i, b in enumerate(starts)}
    out = args.materials
    out.mkdir(parents=True, exist_ok=True)
    takes = []
    report = {}
    for code, name in enumerate(('asphalt', 'paving')):
        events = {b: {**e, 'material': code} for b, e in plan.items()}
        native, onsets = render_native(args.native, blocks, events)
        wasm, browser_onsets = render_wasm(args.wasm, blocks, events)
        if onsets != browser_onsets or [b for b, _ in onsets] != starts:
            raise ValueError(f'{name} strike onsets disagree')
        if len(native) != len(wasm) or len(wasm) != blocks * BLOCK:
            raise ValueError('incomplete PCM')
        if not all(math.isfinite(v) and abs(v) <= 1.0 for v in chain(native, wasm)):
            raise ValueError('invalid PCM')
        diff = max(abs(a - b) for a, b in zip(native, wasm))
        if diff > 1 / 32768:
            raise ValueError(f'{name} native/Wasm error {diff}')
        for block in starts:
            assert_quiet(wasm, block + 150, block + 180)
        path = out / f'{name}.wav'
        write_wav(path, wasm)
        report[name] = {'frames': len(wasm), 'native_wasm_peak_error': diff, 'onsets': onsets,
                        'wav_sha256': hashlib.sha256(path.read_bytes()).hexdigest()}
        takes.append(wasm)
    for module in [args.wasm] + ([args.legacy_wasm] if args.legacy_wasm else []):
        legacy, onsets = render_wasm(module, blocks, plan)
        if legacy.tobytes() != takes[0].tobytes() or onsets != report['asphalt']['onsets']:
            raise ValueError(f'legacy asphalt differs: {module}')
    if args.legacy_wasm:
        report['compared_legacy_wasm_sha256'] = hashlib.sha256(args.legacy_wasm.read_bytes()).hexdigest()
    # Check both contacts on every step. Normalized correlation detects a change of
    # waveform independent of overall gain. Time windows straddle the timed foot roll.
    for contact, (lo, hi) in {'heel': (0, 3840), 'sole': (4320, 11520)}.items():
        correlations = []
        for start in starts:
            a, b = (take[start * BLOCK + lo:start * BLOCK + hi] for take in takes)
            aa, bb = sum(x*x for x in a), sum(y*y for y in b)
            if min(aa, bb) < 1.e-4:
                raise ValueError(f'inaudible {contact} at block {start}')
            corr = sum(x*y for x, y in zip(a, b)) / math.sqrt(aa * bb)
            if corr >= .995:
                raise ValueError(f'indistinguishable {contact} waveform at block {start}: {corr}')
            correlations.append(corr)
        report[f'{contact}_correlation_range'] = [min(correlations), max(correlations)]
    write_wav(out / 'asphalt-then-paving.wav', takes[0] + takes[1])
    return report


def assert_quiet(samples, first, last):
    if any(samples[first * BLOCK:last * BLOCK]):
        raise ValueError(f'expected digital silence between blocks {first} and {last}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('native', type=Path, help='native osage-sound-web shared library')
    parser.add_argument('wasm', type=Path, help='osage_sound_web.wasm served to the visit')
    parser.add_argument('--output', type=Path, help='save the JSON receipt')
    parser.add_argument('--materials', type=Path, help='write matched asphalt, paving and consecutive A/B WAVs')
    parser.add_argument('--legacy-wasm', type=Path, help='also compare the A take to a pre-materials Wasm')
    args = parser.parse_args()
    if args.legacy_wasm and not args.materials:
        parser.error('--legacy-wasm requires --materials')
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
    wasm, wasm_onsets = render_wasm(args.wasm, blocks, events)
    expected_blocks = sorted(b for b, e in events.items() if 'id' in e)
    if wasm_onsets != onsets or [b for b, _ in onsets] != expected_blocks:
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
    if args.materials:
        report['materials'] = material_comparison(args)
    result = json.dumps(report, indent=2)
    if args.output:
        args.output.write_text(result + '\n')
    print(result)


if __name__ == '__main__':
    main()
