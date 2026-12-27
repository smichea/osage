#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Export a static GNM Body v4 evaluation to GLB (no network access)."""
import argparse
import hashlib
import json
import math
import pathlib
import struct


def glb(positions, triangles, provenance):
    """Build a position-only triangular mesh; input coordinates are glTF metres."""
    positions = [tuple(map(float, p)) for p in positions]
    if not positions or any(len(p) != 3 or not all(map(math.isfinite, p)) for p in positions):
        raise ValueError("invalid positions")
    triangles = [tuple(t) for t in triangles]
    if not triangles or any(len(t) != 3 or any(int(i) != i or not 0 <= i < len(positions) for i in t) for t in triangles):
        raise ValueError("invalid triangle indices")
    pos = b"".join(struct.pack("<3f", *p) for p in positions)
    # Accessor bounds describe the actual float32 values in the buffer.
    stored = list(struct.iter_unpack("<3f", pos))
    indices = b"".join(struct.pack("<3I", *map(int, t)) for t in triangles)
    normals = [[0.0, 0.0, 0.0] for _ in stored]
    for tri in triangles:
        i, j, k = map(int, tri)
        a, b, c = stored[i], stored[j], stored[k]
        u = [b[n] - a[n] for n in range(3)]
        v = [c[n] - a[n] for n in range(3)]
        cross = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]]
        for index in (i, j, k):
            for n in range(3):
                normals[index][n] += cross[n]
    normal_bytes = b""
    for n in normals:
        length = math.hypot(*n)
        normal_bytes += struct.pack("<3f", *(x/length for x in n)) if length else struct.pack("<3f", 0, 1, 0)
    binary = pos + normal_bytes + indices
    doc = {
        "asset": {"version": "2.0", "generator": "osage GNM static exporter"},
        "scene": 0, "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1}, "indices": 2}]}],
        "buffers": [{"byteLength": len(binary)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": len(pos), "target": 34962},
            {"buffer": 0, "byteOffset": len(pos), "byteLength": len(normal_bytes), "target": 34962},
            {"buffer": 0, "byteOffset": len(pos)+len(normal_bytes), "byteLength": len(indices), "target": 34963}],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": len(stored), "type": "VEC3",
             "min": [min(p[n] for p in stored) for n in range(3)],
             "max": [max(p[n] for p in stored) for n in range(3)]},
            {"bufferView": 1, "componentType": 5126, "count": len(stored), "type": "VEC3"},
            {"bufferView": 2, "componentType": 5125, "count": len(triangles)*3, "type": "SCALAR"}],
        "extras": provenance,
    }
    encoded = json.dumps(doc, separators=(",", ":"), allow_nan=False).encode()
    encoded += b" " * (-len(encoded) % 4)
    return (struct.pack("<4sII", b"glTF", 2, 28+len(encoded)+len(binary))
            + struct.pack("<I4s", len(encoded), b"JSON") + encoded
            + struct.pack("<I4s", len(binary), b"BIN\0") + binary)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=pathlib.Path, help="local GNM Body v4 NPZ")
    parser.add_argument("output", type=pathlib.Path)
    parser.add_argument("--sha256", required=True, help="approved model SHA-256")
    parser.add_argument("--source-up", choices=("y", "z", "auto"), required=True,
                        help="verified source up-axis, or infer from the neutral standing template")
    args = parser.parse_args()
    digest = hashlib.file_digest(args.model.open("rb"), "sha256").hexdigest()
    if digest != args.sha256.lower():
        parser.error("model SHA-256 mismatch")
    from gnm.shape import gnm_numpy
    import numpy as np
    model = gnm_numpy.GNM.from_custom_file(str(args.model))
    if (model.identity_dim, model.expression_dim, model.num_joints) != (352, 383, 64):
        parser.error("not the expected GNM Body v4 dimensions")
    vertices = np.asarray(model(
        identity=np.zeros(model.identity_dim, dtype=np.float32),
        expression=np.zeros(model.expression_dim, dtype=np.float32),
        rotations=np.zeros((model.num_joints, 3), dtype=np.float32),
        translation=np.zeros(3, dtype=np.float32)))
    faces = np.asarray(model.triangles)
    if vertices.shape != (37105, 3) or faces.shape != (74000, 3):
        parser.error("unexpected Body v4 topology")
    if args.source_up == "auto":
        extent = np.ptp(vertices, axis=0)
        axis = int(np.argmax(extent))
        if axis not in (1, 2) or abs(float(extent[axis])-1.708) > 0.02 or abs(float(vertices[:, axis].min())) > 0.02:
            parser.error("cannot establish upright ground-planted neutral template")
        args.source_up = ("x", "y", "z")[axis]
    if args.source_up == "z":
        vertices = vertices[:, [0, 2, 1]] * np.array([1, 1, -1])
    args.output.write_bytes(glb(vertices, faces, {
        "model": "GNM Body v4", "sha256": digest, "sourceUp": args.source_up,
        "source": "https://github.com/google/GNM", "staticNeutral": True}))


if __name__ == "__main__":
    main()
