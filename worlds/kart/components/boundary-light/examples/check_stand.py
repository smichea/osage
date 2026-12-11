# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Compare a baked 32-section stand with independently placed static glTF meshes."""
import argparse
import json
import struct
import subprocess
import tempfile
from pathlib import Path


def face_samples(directory, width):
    count = width * width
    for face in range(6):
        data = (directory / f"face-{face}.mask-rgba32f").read_bytes()
        offset = (count + 7) // 8
        for index in range(count):
            if data[index // 8] & (1 << (index % 8)):
                yield data[offset:offset + 16]
                offset += 16
            else:
                yield None
        assert offset == len(data)


def pose_data(field, count, groups, records):
    with (field / "groups.kgt").open("rb") as stream:
        def word():
            return struct.unpack("<I", stream.read(4))[0]

        def node():
            bit = word()
            if bit == 0xffffffff:
                rgba = stream.read(16)
                return None if struct.unpack_from("<f", rgba, 12)[0] == -1 else rgba
            assert bit < groups
            return bit, node(), node()

        assert stream.read(4) == b"KGT1" and word() == count and word() == groups
        trees = {}
        for _ in range(records):
            index = word()
            trees[index] = node()
        assert len(trees) == records and not stream.read(1)
        return trees


def check(baker, scene, field):
    header = json.loads((field / "field.json").read_text())
    layout = header["layout"]
    width = layout["positions"] * layout["directions"]
    cells = layout["cell"]
    groups = [json.loads((scene / name).read_text()) for name in
              json.loads((scene / "stand-groups.json").read_text())["groups"]]
    assert len(groups) == 32
    base = list(face_samples(field, width))
    trees = pose_data(field, len(base), len(groups), header["zone_groups"]["records"])
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        (root / "chunk").mkdir()
        (root / "chunks.txt").write_text("chunk\n")
        for mask in (0, 0x80000000, 0x55555555, 0xa3c51f08, 0xffffffff):
            geometry = json.loads((scene / "stand/chunk/scene.json").read_text())
            for i, group in enumerate(groups):
                raised = (mask >> i) & 1
                model = group["second_model"] if raised else group["model"]
                geometry["models"].append({"path": model, "variants": False, "places": [group["poses"][raised]]})
            (root / "chunk/scene.json").write_text(json.dumps(geometry))
            dest = root / f"pose-{mask:08x}"
            subprocess.run([baker, root, scene, dest, ",".join(map(str, cells["min"])), str(cells["side"]),
                            str(layout["positions"]), str(layout["directions"]), "1000000", "-1,-0.1,0",
                            "--atlas-only"], check=True)
            for index, expected in enumerate(face_samples(dest, width)):
                sample = trees.get(index, base[index])
                while isinstance(sample, tuple):
                    bit, calm, raised = sample
                    sample = raised if mask & (1 << bit) else calm
                if sample != expected:
                    raise ValueError(f"sample {index} differs for mask {mask:08x}: {sample!r} vs {expected!r}")
            print(f"{len(base)} exact surface values or sky misses for mask {mask:08x}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("baker", "scene", "field"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    check(args.baker.resolve(), args.scene, args.field)
