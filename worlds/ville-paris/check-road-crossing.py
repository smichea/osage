#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Verify oriented displacement and all four wheel contacts against the source deck."""

import argparse
from hashlib import sha256
import json
import math
from pathlib import Path
import runpy

HERE = Path(__file__).resolve().parent
braking = runpy.run_path(str(HERE / "check-road-braking.py"))
require, minus, dot, triangle_error = (braking[k] for k in ("require", "minus", "dot", "triangle_error"))
project = runpy.run_path(str(HERE / "check-junction.py"))["project"]


def verify(data, manifest):
    raw = manifest.read_bytes()
    require(sha256(raw).hexdigest() == manifest.stem == data["manifest_sha256"], "wrong manifest")
    doc = json.loads(raw)

    def read(role):
        entry = doc["files"][role]
        path = Path(entry["path"])
        require(path.parent == Path("objects") and path.stem == entry["sha256"], "unexpected object path")
        raw = (manifest.parent.parent / path).read_bytes()
        require(
            sha256(raw).hexdigest() == entry["sha256"] and len(raw) == entry["bytes"], "wrong object digest"
        )
        return json.loads(raw)

    course, contact = read("roadVehicle"), read("contact")
    raw = (HERE / "visit/reference/deck-road.geojson").read_bytes()
    require(
        sha256(raw).hexdigest() == "12b2d3b71b236e6ec2ac7a2ddab7479c72eaf1eeccb97d0d5a4ead6c09f9fbaa",
        "road provenance",
    )
    (road,) = json.loads(raw)["features"]
    attrs = road["properties"]
    require(
        attrs["sens_de_circulation"] == "Sens inverse" and attrs["acces_vehicule_leger"] == "Libre",
        "vehicle direction",
    )
    end, origin = [project(p, doc["frame"]) for p in road["geometry"]["coordinates"]]
    length = math.dist(end, origin)
    along = [d / length for d in minus(end, origin)]
    right = [-along[1], along[0]]
    station = lambda p: dot(minus(p, origin), along)
    lateral = lambda p: dot(minus(p, origin), right)
    require(
        course["collider"] == "collider/road" and math.dist(course["forward_xz"], along) < 1e-6,
        "heading or geometry",
    )
    require(
        course["surface"] == data["material"] and data["material"] in ("dry-asphalt", "wet-asphalt"),
        "surface",
    )
    require(
        abs(station(course["spawn_xz"]) - 2.75) < 0.001 and abs(lateral(course["spawn_xz"])) < 0.001,
        "wrong station",
    )
    (shape,) = [s for s in contact["shapes"] if s["name"] == course["collider"]]
    points = list(zip(*[iter(shape["positions"])] * 3, strict=True))
    faces = list(zip(*[iter(shape["indices"])] * 3, strict=True))
    states, inputs, stop = data["states"], data["inputs"], data["stop_tick"]
    require(
        abs(data["step_s"] - 1 / 60) < 1e-8 and [s["tick"] for s in states] == list(range(len(states))),
        "step discontinuity",
    )
    require(len(inputs) == len(states) - 1 and len(states) == stop + 181 and stop > 120, "incomplete trace")
    require(inputs[:120] == [[0, 1, 0]] * 120 and inputs[stop:] == [[0, 1, 0]] * 180, "parking commands")
    require(
        all(
            0 <= throttle <= 1 and 0 <= brake <= 1 and throttle * brake == 0 and steer == 0
            for throttle, brake, steer in inputs
        )
        and any(i[0] > 0 for i in inputs),
        "expected bounded longitudinal drive",
    )
    require(
        math.dist(states[0]["center_m"][::2], course["spawn_xz"]) < 0.001
        and math.hypot(*states[0]["velocity_m_s"]) < 0.001,
        "wrong admission",
    )
    stations = []
    wheel_stations = []
    offsets = []
    loads = []
    triangles = set()
    max_error = 0.0
    require(
        all(
            len(s[field]) == dim and all(math.isfinite(v) for v in s[field])
            for s in states
            for field, dim in (("center_m", 3), ("velocity_m_s", 3), ("rotation_xyzw", 4))
        ),
        "invalid chassis state",
    )
    max_step_error = 0.0
    for a, b in zip(states, states[1:]):
        integrated = [
            (v + w) * 0.5 * data["step_s"] for v, w in zip(a["velocity_m_s"], b["velocity_m_s"], strict=True)
        ]
        max_step_error = max(max_step_error, math.dist(integrated, minus(b["center_m"], a["center_m"])))
    require(max_step_error < 0.001, "displacement inconsistent with integrated chassis velocity")
    for s in states:
        center = s["center_m"][::2]
        stations.append(station(center))
        x, y, z, w = s["rotation_xyzw"]
        require(dot([2 * (x * z + w * y), 1 - 2 * (x * x + y * y)], along) > 0.99, "chassis heading reversed")
        wheels = list(
            zip(
                s["wheel_contacts"],
                s["wheel_loads_n"],
                s["wheel_points_m"],
                s["support_triangles"],
                strict=True,
            )
        )
        require(len(wheels) == 4, "four wheels required")
        require(len({tuple(point) for _, _, point, _ in wheels}) == 4, "repeated wheel point")
        # The suspension rays were cast at the start of this step, before integration.
        frame = states[max(0, s["tick"] - 1)]
        x, y, z, w = frame["rotation_xyzw"]
        axle = [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)]
        forward = [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)]
        for i, (hit, load, point, face) in enumerate(wheels):
            require(
                hit is True
                and 0 < load
                and math.isfinite(load)
                and type(face) is int
                and 0 <= face < len(faces),
                "unsupported wheel",
            )
            require(len(point) == 3 and all(math.isfinite(v) for v in point), "invalid contact point")
            error = triangle_error(point, [points[v] for v in faces[face]])
            require(error < 0.001, "wheel point outside source triangle")
            offset = minus(point, frame["center_m"])
            require(
                abs(dot(axle, offset) - (-0.76 if i % 2 == 0 else 0.76)) < 0.001
                and abs(dot(forward, offset) - (1.28 if i < 2 else -1.28)) < 0.001,
                "contact on wrong wheel ray",
            )
            triangles.add(face)
            loads.append(load)
            max_error = max(max_error, error)
            wheel_stations.append(station(point[::2]))
            offsets.append(abs(lateral(point[::2])))
    start = stations[120]
    require(
        all(b >= a - 1.0e-4 for a, b in zip(stations[120:stop], stations[121 : stop + 1], strict=True)),
        "reversed in transit",
    )
    require(100 <= stations[stop] - start and 100 <= stations[-1] - start, "incomplete signed crossing")
    require(
        min(wheel_stations) >= 0 and max(wheel_stations) <= length and max(offsets) < 1.0,
        "wheel outside axis bounds",
    )
    speeds = [math.hypot(*s["velocity_m_s"]) for s in states]
    moving = next(i for i in range(121, stop) if speeds[i] >= 0.05)
    require(min(speeds[moving:stop]) >= 0.05 and max(speeds[stop:]) < 0.05, "interrupted crossing or hold")
    drift = max(math.dist(s["center_m"], states[stop]["center_m"]) for s in states[stop:])
    require(drift < 0.04, "parked drift")
    return dict(
        material=data["material"],
        manifest_sha256=manifest.stem,
        contact_sha256=doc["files"]["contact"]["sha256"],
        feature=attrs["cleabs"],
        axis_length_m=length,
        forward_xz=along,
        departure_station_m=start,
        stopped_station_m=stations[stop],
        final_station_m=stations[-1],
        signed_travel_to_stop_m=stations[stop] - start,
        signed_travel_after_hold_m=stations[-1] - start,
        stop_tick=stop,
        moving_tick=moving,
        ticks=len(states) - 1,
        peak_speed_m_s=max(speeds),
        hold_ticks=180,
        max_parked_drift_m=drift,
        wheel_samples=len(wheel_stations),
        wheel_station_range_m=[min(wheel_stations), max(wheel_stations)],
        max_wheel_offset_m=max(offsets),
        source_triangle_count=len(triangles),
        max_step_integration_error_m=max_step_error,
        wheel_load_range_n=[min(loads), max(loads)],
        max_wheel_to_triangle_m=max_error,
    )


def network(trace, frames, along):
    """The SDK fixture starts its regional clock at 100, then advances two physics steps per tick."""
    states = trace["states"]
    final_tick = 100 + (trace["stop_tick"] + 1) // 2 + 100
    require([r["tick"] for r in frames] == list(range(103, final_tick + 1)), "incomplete recipient trace")
    public_samples = 0
    spatial_ticks = set()
    car_ids = set()
    spatial_ids = set()
    for frame in frames:
        tick = frame["tick"]
        require(
            len(frame["public"]) == 2 and frame["public"][0] == frame["public"][1], "public sockets disagree"
        )
        for sample in frame["public"]:
            car_ids.add(sample["id"])
            require(sample["tick"] == tick, "public transform missing on tick")
        samples = [frame["public"][0]]
        if frame["spatial"]:
            sample = frame["spatial"]
            require(100 < sample["tick"] <= tick, "invalid spatial pose stamp")
            spatial_ids.add(sample["id"])
            spatial_ticks.add(sample["tick"])
            samples.append(sample)
        for sample in samples:
            step = (sample["tick"] - 100) * 2
            if step < len(states):
                require(
                    all(sample[k] == states[step][k] for k in ("center_m", "rotation_xyzw")),
                    "SDK pose differs from the original native step",
                )
        public_samples += int((tick - 100) * 2 < len(states))
    require(
        len(car_ids) == len(spatial_ids) == 1 and len(spatial_ticks) > 100,
        "vehicle identity or spatial coverage",
    )
    held = [f["public"][0]["center_m"] for f in frames if 2 * (f["tick"] - 100) >= trace["stop_tick"]]
    start = next(f["public"][0]["center_m"] for f in frames if f["tick"] == 160)
    signed = dot(minus(held[-1][::2], start[::2]), along)
    require(signed >= 100, "network trajectory short of 100 m along the source road")
    require((max(spatial_ticks) - 100) * 2 >= trace["stop_tick"], "spatial reader missed the parked vehicle")
    drift = max(math.dist(p, held[0]) for p in held)
    require(len(held) >= 91 and drift < 0.04, "network hold")
    return dict(
        signed_travel_after_hold_m=signed,
        public_samples_each=public_samples,
        public_frames_each=len(frames),
        public_id=car_ids.pop(),
        spatial_id=spatial_ids.pop(),
        spatial_unique_ticks=len(spatial_ticks),
        hold_samples=len(held),
        max_drift_m=drift,
        last_center_m=held[-1],
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("receipt", type=Path)
    parser.add_argument("manifest", type=Path)
    parser.add_argument(
        "--sdk-frames",
        type=Path,
        help="check the two public and one spatial regional readers against native steps",
    )
    args = parser.parse_args()
    trace = json.loads(args.receipt.read_bytes())
    report = verify(trace, args.manifest)
    if args.sdk_frames:
        with args.sdk_frames.open() as rows:
            report["network"] = network(trace, [json.loads(line) for line in rows], report["forward_xz"])
    print(json.dumps(report, indent=2))
