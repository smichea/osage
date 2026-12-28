# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Validate the packed skin layout consumed by the district walker cooker."""

import math
from struct import Struct, calcsize


def _item(items, index):
    if type(index) is not int or not 0 <= index < len(items):
        raise ValueError("invalid skin reference")
    return items[index]


def _rows(doc, data, index, count, formats, shape="VEC4"):
    accessor = _item(doc["accessors"], index)
    view = _item(doc["bufferViews"], accessor["bufferView"])
    fmt = formats.get(accessor["componentType"])
    if (fmt is None or accessor["type"] != shape or accessor.get("normalized", False)
            or "sparse" in accessor or accessor["count"] != count or view["buffer"] != 0):
        raise ValueError("unsupported skin accessor")
    row = Struct(fmt)
    base, size = view.get("byteOffset", 0), view["byteLength"]
    offset = accessor.get("byteOffset", 0)
    if (not all(type(n) is int and n >= 0 for n in (base, size, offset))
            or view.get("byteStride", row.size) != row.size or base + size > len(data)
            or (base + offset) % calcsize(fmt[-1]) or offset + row.size * count > size):
        raise ValueError("invalid skin buffer range")
    start = base + offset
    return row.iter_unpack(memoryview(data)[start:start + row.size * count])


def validate_skin(doc, data):
    """Return unique joint names for the browser's hair-to-body binding."""
    if len(doc["buffers"]) != 1 or doc["buffers"][0]["byteLength"] != len(data):
        raise ValueError("unexpected skin buffer size")
    if len(doc["skins"]) != 1 or not doc["meshes"]:
        raise ValueError("expected one district skin and a mesh")
    joints = [_item(doc["nodes"], i)["name"] for i in doc["skins"][0]["joints"]]
    if (not joints or any(not isinstance(n, str) or not n.strip() for n in joints)
            or len(set(joints)) != len(joints)):
        raise ValueError("missing or ambiguous bone name")
    bound = set()
    for node in doc["nodes"]:
        if "mesh" in node:
            _item(doc["meshes"], node["mesh"])
            _item(doc["skins"], node.get("skin"))
            bound.add(node["mesh"])
    if len(bound) != len(doc["meshes"]):
        raise ValueError("unbound district mesh")
    for mesh in doc["meshes"]:
        if not mesh["primitives"]:
            raise ValueError("empty district mesh")
        for primitive in mesh["primitives"]:
            attrs = primitive["attributes"]
            lanes = {key for key in attrs if key.startswith(("JOINTS_", "WEIGHTS_"))}
            if lanes != {"JOINTS_0", "WEIGHTS_0"}:
                raise ValueError("expected exactly one skin influence set")
            count = _item(doc["accessors"], attrs["POSITION"])["count"]
            if type(count) is not int or count < 1:
                raise ValueError("invalid skin vertex count")
            indices = _rows(doc, data, attrs["JOINTS_0"], count, {5121: "<4B", 5123: "<4H"})
            weights = _rows(doc, data, attrs["WEIGHTS_0"], count, {5126: "<4f"})
            for vertex, (bones, values) in enumerate(zip(indices, weights, strict=True)):
                if max(bones) >= len(joints):
                    raise ValueError(f"joint outside skin at vertex {vertex}")
                if not all(0 <= w <= 1 for w in values) or abs(sum(values) - 1) > 1e-6:
                    raise ValueError(f"invalid skin weights at vertex {vertex}")
                active = [b for b, w in zip(bones, values) if w]
                if len(set(active)) != len(active):
                    raise ValueError(f"duplicate skin influence at vertex {vertex}")
    return set(joints)


def validate_bindings(skins, bodies, hair):
    for style in hair:
        for body in bodies:
            missing = skins[style] - skins[body]
            if missing:
                raise ValueError(f"{style} cannot bind to {body}: {sorted(missing)}")


_IDENTITY = tuple(int(i % 5 == 0) for i in range(16))


def _product(a, b):
    """Multiply glTF column-major transforms."""
    return tuple(sum(a[k*4+r] * b[c*4+k] for k in range(4)) for c in range(4) for r in range(4))


def _local(node):
    if "matrix" in node:
        raise ValueError("expected separate joint transforms")
    x, y, z, w = node.get("rotation", (0, 0, 0, 1))
    tx, ty, tz = node.get("translation", (0, 0, 0))
    a, b, c = node.get("scale", (1, 1, 1))
    if (not all(math.isfinite(v) for v in (x, y, z, w, tx, ty, tz, a, b, c))
            or abs(math.hypot(x, y, z, w)-1) > 1e-5 or max(abs(s-1) for s in (a, b, c)) > 1e-5):
        raise ValueError("invalid joint transform or scale")
    return ((1-2*(y*y+z*z))*a, 2*(x*y+z*w)*a, 2*(x*z-y*w)*a, 0,
            2*(x*y-z*w)*b, (1-2*(x*x+z*z))*b, 2*(y*z+x*w)*b, 0,
            2*(x*z+y*w)*c, 2*(y*z-x*w)*c, (1-2*(x*x+y*y))*c, 0,
            tx, ty, tz, 1)


def _identity_error(matrix):
    if not all(map(math.isfinite, matrix)):
        raise ValueError("nonfinite bind transform")
    return max(abs(x-y) for x, y in zip(matrix, _IDENTITY, strict=True))


def _bind_error(doc, data):
    scene = _item(doc["scenes"], doc.get("scene", 0))
    pending = [(i, _IDENTITY) for i in scene["nodes"]]
    world = {}
    while pending:
        i, parent = pending.pop()
        node = _item(doc["nodes"], i)
        if i in world:
            raise ValueError("repeated node in skin hierarchy")
        world[i] = _product(parent, _local(node))
        if "mesh" in node and _identity_error(world[i]) > 1e-5:
            raise ValueError("unexpected district mesh transform")
        pending.extend((child, world[i]) for child in node.get("children", []))
    if len(world) != len(doc["nodes"]):
        raise ValueError("disconnected skin hierarchy")
    skin = doc["skins"][0]
    inverse = _rows(doc, data, skin["inverseBindMatrices"], len(skin["joints"]), {5126: "<16f"}, "MAT4")
    return max(_identity_error(_product(world[i], inv)) for i, inv in zip(skin["joints"], inverse, strict=True))


def _bounds(doc, data, index):
    accessor = _item(doc["accessors"], index)
    positions = _rows(doc, data, index, accessor["count"], {5126: "<3f"}, "VEC3")
    low, high = [math.inf]*3, [-math.inf]*3
    for point in positions:
        for i, value in enumerate(point):
            if not math.isfinite(value):
                raise ValueError("nonfinite district position")
            low[i] = min(low[i], value)
            high[i] = max(high[i], value)
    vector = Struct("<3f")
    for key, actual in (("min", low), ("max", high)):
        declared = accessor.get(key)
        if (not isinstance(declared, list) or len(declared) != 3
                or any(type(v) not in (int, float) or not abs(v) <= 3.4028234663852886e38 for v in declared)
                or vector.unpack(vector.pack(*declared)) != tuple(actual)):
            raise ValueError(f"incorrect position {key} bounds")
    return low, high


def validate_geometry(doc, data, *, hair):
    """Check the archived district rest pose after validating skin references."""
    boxes = [_bounds(doc, data, primitive["attributes"]["POSITION"])
             for mesh in doc["meshes"] for primitive in mesh["primitives"]]
    low = [min(lo[i] for lo, _ in boxes) for i in range(3)]
    high = [max(hi[i] for _, hi in boxes) for i in range(3)]
    width, height, depth = (b-a for a, b in zip(low, high))
    if hair:
        fits = (1.4 <= low[1] and 1.7 <= high[1] <= 1.95 and .1 <= width <= .4
                and .1 <= depth <= .4 and .1 <= height <= .4)
    else:
        fits = (abs(low[1]) <= .03 and 1.65 <= height <= 1.95
                and 1.5 <= width <= 2 and .2 <= depth <= .4)
    if not fits or not all(low[i] < 0 < high[i] for i in (0, 2)):
        raise ValueError("unexpected district metre scale or origin")
    error = _bind_error(doc, data)
    if error > 1e-5:
        raise ValueError(f"invalid inverse bind transform ({error})")
    return low, high, error
