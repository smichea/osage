#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

"""Feed two trusted cached files to the native renderer. Emit RGB24 on stdout."""
import argparse
import ctypes as c
from hashlib import sha256
from pathlib import Path
import statistics
import sys
from time import perf_counter

root = Path(__file__).resolve().parents[3] / "bench/out/blood-pilot/build"


def floats(name):
    data = (root / name).read_bytes()
    if sys.byteorder != "little" or len(data) % 4:
        raise ValueError("Expected little-endian f32")
    return (c.c_float * (len(data) // 4)).from_buffer_copy(data)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--width", type=int, default=1280)
    parser.add_argument("--height", type=int, default=720)
    parser.add_argument("--start", type=float, default=69)
    parser.add_argument("--end", type=float, default=76)
    parser.add_argument("--frames", type=int, default=1)
    args = parser.parse_args()
    w, h = args.width, args.height
    if not (16 <= w <= 4096 and 16 <= h <= 4096 and 1 <= args.frames <= 1000
            and 66 <= args.start <= 77 and 66 <= args.end <= 77):
        parser.error("Use a supported resolution, frame count and Pinewood station (66..77)")
    track, kart = floats("track.bin"), floats("kart.bin")
    depth = (c.c_float * (w*h))()
    image = (c.c_uint8 * (w*h*3))()
    lib = c.CDLL(str(root / "libframe.so"))
    ptr, size = c.POINTER(c.c_float), c.c_size_t
    frame = lib.osage_frame
    frame.argtypes = [ptr, size, ptr, size, c.c_uint64, c.c_uint64, c.c_float,
                      ptr, size, c.POINTER(c.c_uint8), size]
    frame.restype = c.c_uint32

    def draw(at, length):
        status = frame(track, len(track), kart, len(kart), w, h, at,
                       depth, len(depth), image, length)
        if lib.blood_last_trap_code():
            raise RuntimeError("Renderer trapped")
        return status

    if lib.blood_thread_enter():
        raise RuntimeError("Blood thread registration failed")
    try:
        if draw(args.start, len(image) - 1) or draw(80, len(image)):
            raise ValueError("Renderer accepted invalid input")
        if not draw(args.start, len(image)):
            raise ValueError("Bad fixture")
        first = sha256(image).hexdigest()
        times = []
        for i in range(args.frames):
            t = args.start + (args.end - args.start) * i / max(1, args.frames - 1)
            start = perf_counter()
            status = draw(t, len(image))
            times.append((perf_counter() - start) * 1000)
            if status != 1 or (i == 0 and sha256(image).hexdigest() != first):
                raise ValueError("Frame failed or changed on replay")
            sys.stdout.buffer.write(image)
        print(f"{w}x{h} frames={args.frames} first_rgb_sha256={first} "
              f"median_ms={statistics.median(times):.2f} max_ms={max(times):.2f}", file=sys.stderr)
    finally:
        lib.blood_thread_leave()


if __name__ == "__main__":
    main()
