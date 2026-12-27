# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check the real neutral export; emit a machine-readable receipt."""
import hashlib
import json
import pathlib
import struct
import sys
import numpy as np


def main():
    path = pathlib.Path(sys.argv[1])
    raw = path.read_bytes()
    assert struct.unpack_from("<4sII", raw) == (b"glTF", 2, len(raw))
    size, tag = struct.unpack_from("<I4s", raw, 12)
    assert tag == b"JSON"
    doc = json.loads(raw[20:20+size])
    length, tag = struct.unpack_from("<I4s", raw, 20+size)
    assert tag == b"BIN\0" and length == len(raw)-28-size
    buf = memoryview(raw)[28+size:]
    def array(i, dtype, width):
        a = doc["accessors"][i]
        v = doc["bufferViews"][a["bufferView"]]
        return np.frombuffer(buf, dtype=dtype, count=a["count"]*width,
                             offset=v.get("byteOffset", 0)).reshape(-1,width)
    p = array(0, "<f4", 3)
    n = array(1, "<f4", 3)
    f = array(2, "<u4", 3)
    assert p.shape == n.shape == (37105,3) and f.shape == (74000,3)
    assert np.isfinite(p).all() and np.isfinite(n).all()
    assert int(f.max()) < len(p)
    assert np.max(np.abs(np.linalg.norm(n,axis=1)-1)) < 1e-5
    height = float(np.ptp(p[:,1]))
    assert abs(height-1.708) < 0.02, height
    assert abs(float(p[:,1].min())) < 0.02
    receipt = {"vertices":len(p), "triangles":len(f), "height_m":height,
               "bounds_min":p.min(axis=0).tolist(), "bounds_max":p.max(axis=0).tolist(),
               "bytes":len(raw), "glb_sha256":hashlib.sha256(raw).hexdigest(),
               "provenance":doc["extras"], "scope":"neutral static geometry only"}
    pathlib.Path("gnm-receipt.json").write_text(json.dumps(receipt,indent=2)+"\n")
    print(json.dumps(receipt,indent=2))


if __name__ == "__main__":
    main()
