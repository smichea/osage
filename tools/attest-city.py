#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check archived S6 route, camera and view evidence. A successful subset cannot qualify a release."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import runpy
import struct
import subprocess
import sys

PARIS = Path(__file__).resolve().parents[1]/"worlds/ville-paris"
DIGEST = re.compile("[0-9a-f]{64}")
MODES = (("physical", "eyes"), ("physical", "follow"), ("registered-grid", "eyes"))


def paired_checker():
    sys.path.insert(0, str(PARIS))
    try:
        return runpy.run_path(str(PARIS/"check-s6-city.py"))
    finally:
        sys.path.pop(0)


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def finite(value):
    return type(value) in (float, int) and math.isfinite(value)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read(path):
    data = path.read_bytes()
    return json.loads(data), sha(data)


def bundle(path):
    manifest, digest = read(path)
    require(path.stem == digest, "manifest digest mismatch")
    files = manifest["files"]
    objects, docs = {}, {}
    for role, record in files.items():
        relative, key = Path(record["path"]), record["sha256"]
        require(DIGEST.fullmatch(key) and relative.parent == Path("objects") and relative.stem == key,
                f"invalid object path for {role}")
        raw = (path.parents[1]/relative).read_bytes()
        require(type(record["bytes"]) is int and len(raw) == record["bytes"] and sha(raw) == key,
                f"invalid bytes for {role}")
        objects[key] = len(raw)
        if role in ("route", "contact", "courtyard", "bollard"):
            docs[role] = json.loads(raw)
    require(docs["route"]["scene_sha256"] == docs["contact"]["scene_sha256"] == files["visual"]["sha256"],
            "unbound contact or visual")
    require(docs["bollard"]["model_sha256"] == files["bollardModel"]["sha256"], "unbound bollard model")
    # Match the JS camera producer's number formatting exactly.
    shapes = subprocess.check_output(["node", "-e",
        "const doc=JSON.parse(require('fs').readFileSync(0));"
        "process.stdout.write(require('crypto').createHash('sha256').update(JSON.stringify(doc.shapes)).digest('hex'))",
    ], input=json.dumps(docs["contact"], allow_nan=False).encode()).decode()
    docs["shapes"] = shapes
    docs["manifest"] = digest
    docs["index"] = manifest
    return docs, dict(objects=len(objects), stored_bytes=sum(objects.values()), visual_bytes=files["visual"]["bytes"])


def targets(docs):
    route, court = docs["route"], docs["courtyard"]
    points = [s["xz"] for s in route["route"]]
    require(math.dist(points[4], court["route_xz"][0]) < .001, "courtyard junction differs")
    approach = points[1:5] + court["route_xz"][1:]
    require(len(approach) == 9 and approach[-1] == court["arrival_xz"], "unexpected courtyard route")
    passy = [[v-i*10*u for v, u in zip(points[0], route["bridge_direction_xz"], strict=True)] for i in range(1, 21)]
    require(math.dist(passy[-1], court["passy_xz"]) < .001, "Passy stop differs")
    return points[0], approach, passy


def excursion(points, start):
    return points + points[-2::-1] + [start]


def check_camera(row, docs, mode, backend="browser"):
    require(row["manifest"] == docs["manifest"] and row["contact_shapes_sha256"] == docs["shapes"],
            "camera belongs to another bundle or contact mesh")
    require((row["path_mode"], row["camera_mode"]) == mode and row["camera_backend"] == backend
            and row["hz"] == 60 and DIGEST.fullmatch(row["trajectory_sha256"]), "unexpected camera profile")
    require(type(row["samples"]) is int and type(row["ground"]["not_grounded"]) is int
            and 0 <= row["ground"]["not_grounded"] <= row["samples"], "invalid sample counts")
    require(row["ground"]["unsupported"] == 0 and row["ground"]["first_unsupported"] is None,
            "unsupported camera path")
    require(0 < row["max_step_m"] < .05 and finite(row["path_length_m"]) and row["path_length_m"] > 0,
            "invalid camera travel")
    require((row["near_m"], row["vertical_fov_deg"], row["aspect"], row["eye_height_m"]) ==
            (.1, 64, 16/9, 1.65), "unexpected lens")
    half = .1*math.tan(math.radians(32))
    radius = math.hypot(.1, half, half*16/9)
    margin = row["continuous_clearance_lower_bound_m"] - radius
    require(finite(margin) and margin > 0 and math.isclose(radius, row["near_corner_radius_m"])
            and math.isclose(margin, row["near_plane_margin_m"]), "invalid near-plane clearance")
    start, approach, _ = targets(docs)
    goals = excursion(approach, start) + [docs["courtyard"]["passy_xz"], start]
    legs = ["court"]*9 + ["court-return"]*9 + ["passy", "passy-return"]
    stops = row["stations"]
    previous = 0
    for i, (stop, goal, leg) in enumerate(zip(stops, goals, legs, strict=True)):
        sample = stop["sample"]
        require(type(sample) is int and previous < sample < row["samples"] and stop["leg"] == leg
                and stop["requested"] == goal and math.dist(stop["feet"][::2], goal) <= .018
                and stop["support"], f"invalid camera station {i}")
        previous = sample
    require(previous == row["samples"]-1, "camera samples end outside the route")
    if mode[0] == "registered-grid":
        require(all(stop["support"] == "visit walk grid" for stop in stops), "wrong grid support")
    if mode[0] == "physical":
        require(stops[8]["support"] == "collider/"+docs["courtyard"]["support_id"], "wrong courtyard floor")
    closed = row["closed_portal"]
    crossings = closed["intersected_segments"]
    require(all(type(n) is int and 0 < n < row["samples"] for n in crossings), "invalid crossing sample")
    require(0 <= closed["minimum_sample_m"] < radius and
            any(0 < n <= stops[8]["sample"] for n in crossings) and
            any(stops[8]["sample"] < n <= stops[17]["sample"] for n in crossings),
            "sealed portal did not block both passages")
    return margin


def check_walk(run, docs, context):
    court = docs["courtyard"]
    require(run["courtyard"] == dict(building=court["building"], street=court["street"],
            arrival=court["arrival_xz"], support=court["support_id"]), "wrong courtyard")
    _, approach, passy = targets(docs)
    spawn = run["first"][0]["pose"]
    start = [spawn["x"], spawn["z"]]
    goals = excursion(approach, start) + excursion(passy, start)
    previous = int(spawn["tick"])
    elapsed = 0
    maximum = camera_max = 0
    for i, (station, goal) in enumerate(zip(run["stations"], goals, strict=True)):
        pose = station["pose"]
        tick = int(pose["tick"])
        context.update(station=i, tick=tick)
        require(finite(pose["y"]), "invalid live height")
        require(tick > previous and finite(station["elapsed_ms"]) and station["elapsed_ms"] > elapsed,
                "nonmonotone live walk")
        error = math.dist(goal, [pose["x"], pose["z"]])
        require(math.dist(station["goal"], goal) < 1e-6 and error < .48, "missed live station")
        camera_error = math.dist(station["camera"]["eye"][::2], goal)
        require(camera_error < .72, "missed live camera station")
        camera_max = max(camera_max, camera_error)
        maximum = max(maximum, error)
        previous, elapsed = tick, station["elapsed_ms"]
    photo_errors = {}
    for label, i in (("courtyard", 8), ("passy", 37)):
        photo = run["photos"][label]
        tick = int(photo["pose"]["tick"])
        context.update(station=i, tick=tick)
        photo_errors[label] = math.dist(photo["camera"]["eye"][::2], goals[i])
        require(int(run["stations"][i]["pose"]["tick"]) <= tick < int(run["stations"][i+1]["pose"]["tick"])
                and math.dist(photo["lookAt"], goals[i-1]) < 1e-6
                and photo_errors[label] < .72,
                f"wrong {label} photo station")
    context.pop("tick")
    context.pop("station")
    sessions = [person["sessions"] for person in run["final"]]
    require(len(sessions) == 2 and all(len(s) == 1 for s in sessions) and sessions[0] != sessions[1],
            "expected two distinct visitor sessions")
    for visitors, count, visible in ((run["first"], 1, True), (run["committed"], 2, True),
                                    (run["away"]["courtyard"], 3, False), (run["away"]["passy"], 5, False),
                                    (run["final"], 6, True)):
        require(len(visitors) == 2, "missing visitor")
        for i, visitor in enumerate(visitors):
            final = run["final"][i]["states"]
            require(visitor["sessions"] == sessions[i] and visitor["states"] == final[:count if i == 0 else min(2, count)],
                    "divergent visitor history")
            mesh = visitor["mesh"]
            require(mesh["visible"] is (visible or i == 1) and mesh["revision"] == str(int(count > 1)),
                    "wrong bollard visibility or revision")
            if count > 1:
                require(mesh["rotation"] == docs["bollard"]["detached_rotation_xyzw"], "wrong detached pose")
    for person in run["final"]:
        for i, event in enumerate(person["states"]):
            if event["kind"] != "left":
                require(event["id"] == run["object"] and event["model"] == run["model_sha256"]
                        and event["revision"] == str(int(i > 0)) and event["detached"] is (i > 0),
                        "wrong bollard identity or state")
    return dict(last_tick=previous, max_error_m=maximum, max_camera_error_m=camera_max,
                photo_camera_error_m=photo_errors, elapsed_ms=elapsed, visitors=len(sessions))


def frame_summary(trace, visitor, stations, traveller):
    require(trace["actor"] == visitor["actor"], "draw trace belongs to another visitor")
    require(trace["interruptions"] == [] and not trace.get("overflow"), "interrupted draw trace")
    start, end = trace["start"], trace["end"]
    require(finite(start) and finite(end) and 0 <= start < end, "invalid draw clock")
    rows, stops = trace["rows"], trace["stops"]
    require(2 <= len(rows) <= 150000 and len(stops) == len(stations) >= 2, "missing draws or stops")
    previous, tick = start, 0
    for i, (stamp, mark) in enumerate(stops):
        require(finite(stamp) and previous < stamp <= end and tick <= int(mark), "invalid stop clock")
        if traveller:
            require(int(stations[i]["pose"]["tick"]) <= int(mark), "stop precedes observed arrival")
        previous, tick = stamp, int(mark)
    require(tick <= int(visitor["pose"]["tick"]), "stop after final visitor state")

    # Attribute an interval to the destination at its start, including
    # intervals spanning a stop. Never reset the clock after a stall.
    previous, tick, leg = start, 0, 0
    intervals, sizes = [], {}
    groups = [[] for _ in range(len(stops)+1)]
    for i, (stamp, sample, width, height) in enumerate(rows):
        require(finite(stamp) and previous < stamp <= end and tick <= int(sample), "invalid draw sequence")
        require(all(type(v) is int and v > 0 for v in (width, height)), "invalid draw buffer")
        size = f"{width}x{height}"
        sizes[size] = sizes.get(size, 0)+1
        while leg < len(stops) and stops[leg][0] <= previous:
            leg += 1
        if i:
            delta = stamp-previous
            intervals.append(delta)
            groups[leg].append(delta)
            if len(intervals) == 1 or delta > worst["ms"]:
                worst = dict(ms=delta, from_tick=tick, to_tick=int(sample), interval=i-1,
                             destination=leg if leg < len(stops) else None)
        previous, tick = stamp, int(sample)
    require(rows[0][0] <= stops[0][0] and rows[-1][0] >= stops[-2][0], "truncated walk coverage")
    # Compare marks with adjacent draw ticks on this page only.
    cursor = 0
    for stamp, mark in stops:
        while cursor < len(rows) and rows[cursor][0] < stamp:
            cursor += 1
        if cursor:
            require(int(rows[cursor-1][1]) <= int(mark), "draw tick ahead of stop")
        if cursor < len(rows) and rows[cursor][0] > stamp:
            require(int(mark) <= int(rows[cursor][1]), "draw tick behind stop")

    def distribution(values):
        if not values:
            return dict(intervals=0)
        ordered = sorted(values)
        def rank(percent):
            return ordered[(len(ordered)*percent+99)//100-1]
        return dict(intervals=len(values), p50_ms=rank(50), p95_ms=rank(95), p99_ms=rank(99),
                    max_ms=ordered[-1], over_1s=sum(value > 1000 for value in values))

    phases = {}
    if len(stops) == 58:
        for name, low, high in (("courtyard_out", 0, 9), ("courtyard_back", 9, 18),
                                ("passy_out", 18, 38), ("passy_back", 38, 58)):
            phases[name] = distribution([v for group in groups[low:high] for v in group])
    return dict(**distribution(intervals), worst=worst, buffers=sizes, duration_ms=end-start, phases=phases,
                before_first_ms=rows[0][0]-start, after_last_ms=end-rows[-1][0],
                legs=[distribution(group) for group in groups[:-1]], after_return=distribution(groups[-1]))


def draw_report(manifest, folder):
    docs, store = bundle(manifest)
    run, digest = read(folder/"receipt.json")
    paired_checker()["check_visit"](folder, run, manifest)
    walk = check_walk(run, docs, {})
    require(len(run["stations"]) == 58, "incomplete S6 itinerary")
    require(len({v["actor"] for v in run["final"]}) == 2, "duplicate actors")
    traces, key = read(folder/"frames.json")
    require(key == run["frames_sha256"] and len(traces) == 2, "wrong draw traces")
    require(len(set(run["browser_pids"])) == len(run["browser_pids"]) == 2, "expected separate processes")
    sources, other = run["pageSourceSha256"]
    require(sources == other and DIGEST.fullmatch(sources["/route/client.js"]), "different page sources")
    build = {k: run[k] for k in ("server_sha256", "controls_sha256", "probe_sha256")}
    require(all(DIGEST.fullmatch(v) for v in build.values()), "invalid build identity")
    pages = {}
    for i, role in enumerate(("traveller", "witness")):
        pages[role] = frame_summary(traces[i], run["final"][i], run["stations"], i == 0)
    return dict(format="osage.city.s6.draw/1", scene="S6", qualification="inconclusive",
                measurement="software-draw-return", manifest=manifest.stem, store=store, receipt=digest,
                frames_sha256=key, browser=run["browser"], build=build, sources=sources, walk=walk, pages=pages)


def positions(path, row, context):
    context.pop("sample", None)
    raw = Path(str(path)+".xyz").read_bytes()
    require(len(raw) == 24*row["samples"] and sha(raw) == row["trajectory_sha256"],
            "invalid eye trace length or digest")
    stops = {stop["sample"]: stop["eye"] for stop in row["stations"]}
    previous = None
    length = maximum = 0
    for i, point in enumerate(struct.iter_unpack("<3d", raw)):
        context["sample"] = i
        require(all(map(math.isfinite, point)), "non-finite eye")
        if i in stops:
            require(list(point) == stops[i], "station eye differs from trace")
        if previous is not None:
            step = math.dist(previous, point)
            length += step
            maximum = max(maximum, step)
        previous = point
        yield point
    context.pop("sample", None)
    require(math.isclose(length, row["path_length_m"], rel_tol=1e-12)
            and math.isclose(maximum, row["max_step_m"], rel_tol=1e-12), "wrong trace travel")


def compare_positions(browser_path, browser, native_path, native, context):
    require(browser["samples"] == native["samples"] and browser["ground"] == native["ground"],
            "different input samples")
    for a, b in zip(browser["stations"], native["stations"], strict=True):
        require({**a, "eye": None} == {**b, "eye": None}, "different camera anchors")
    peak, at = -1, None
    pairs = zip(positions(browser_path, browser, context), positions(native_path, native, context), strict=True)
    for i, (a, b) in enumerate(pairs):
        separation = math.dist(a, b)
        require(separation < .001, "camera difference reached one millimetre")
        if separation > peak:
            peak, at = separation, i
    context["sample"] = at
    require(math.isclose(peak, native["max_browser_difference_m"], abs_tol=1e-12, rel_tol=0),
            "wrong reported camera difference")
    return dict(peak_m=peak, sample=at)


def check_strikes(path, row, shapes, context):
    track = row["footsteps"]
    raw = Path(str(path)+".feet").read_bytes()
    require(len(raw) == 26*row["samples"] and sha(raw) == track["feet_sha256"], "invalid feet trace")
    stops = {stop["sample"]: stop for stop in row["stations"]}
    strikes = track["strikes"]
    require(isinstance(strikes, list) and strikes, "missing local strikes")
    previous = None
    remainder = airborne = count = 0
    voices = dict(asphalt=0, paving=0)
    pairs = zip(struct.iter_unpack("<3dH", raw), positions(path, row, context), strict=True)
    for i, ((x, y, z, flags), eye) in enumerate(pairs):
        require((x, y+1.65, z) == eye, "feet do not match first-person eye")
        require((flags & 32767) < len(shapes), "invalid support index")
        support = shapes[flags & 32767]
        if i in stops:
            require(stops[i]["feet"] == [x, y, z] and stops[i]["support"] == support["name"],
                    "station support differs from trace")
        here = (x, z)
        if previous is not None:
            distance = math.dist(previous, here)
            if flags & 32768:
                remainder += distance
                if remainder >= .75:
                    remainder -= .75
                    voice = support.get("footstepMaterial", "asphalt")
                    require(voice in voices and count < len(strikes), "invalid or absent footstep")
                    event = strikes[count]
                    require(type(event["id"]) is int and event["id"] == count+1
                            and type(event["sample"]) is int and event["sample"] == i
                            and event["material"] == voice and finite(event["speed"])
                            and math.isclose(event["speed"], 60*distance, rel_tol=1e-12),
                            "stride timing, speed or material mismatch")
                    voices[voice] += 1
                    count += 1
            else:
                airborne += 1
        previous = here
    require(count == len(strikes) and airborne == row["ground"]["not_grounded"], "unexpected stride or ground count")
    return voices


def contrast_attacks(control, variant, context):
    changed = 0
    for (sample, _, a), (other, material, b) in zip(control, variant, strict=True):
        context["sample"] = sample
        require(sample == other and (a != b) == (material == "paving"), "unexpected attack contrast")
        changed += a != b
    context.pop("sample", None)
    return changed


def sound_pair(paths, docs, wasm, context, attacks):
    script = PARIS.parents[1]/"crates/osage-sound-web/web/replay-footsteps.mjs"
    engine = sha(wasm.read_bytes())
    reports = []
    hashes = []
    for path, data in zip(paths, docs, strict=True):
        context.clear()
        context.update(revision=data["manifest"])
        row, digest = read(path)
        check_camera(row, data, MODES[0])
        voices = check_strikes(path, row, data["contact"]["shapes"], context)
        run = subprocess.run(["node", str(script), str(wasm), str(path)], capture_output=True, text=True)
        require(run.returncode == 0, "worklet replay failed: "+run.stderr[-600:])
        replay = json.loads(run.stdout)
        require(replay.pop("report_sha256") == digest and replay["sound_sha256"] == engine
                and replay["attacks"] == sum(voices.values()), "audio input or strike count changed")
        track = row["footsteps"]
        profile = {k: row[k] for k in ("trajectory_sha256", "walker_sha256", "wasm_sha256", "oracle_sha256")}
        profile.update(cadence_sha256=track["cadence_sha256"], feet_sha256=track["feet_sha256"])
        require(all(DIGEST.fullmatch(v) for v in profile.values()), "invalid movement fingerprint")
        reports.append(dict(**profile, **replay, voices=voices))
        hashes.append(digest)
    context.clear()
    require(reports[0] == reports[1], "decoration changed the walk or local audio")
    windows = reports[0].pop("windows")
    attacks.extend((event["sample"], event["material"], digest)
                   for event, digest in zip(track["strikes"], windows, strict=True))
    return dict(receipts=hashes, **reports[0])


def material_variant(base, variant):
    # Only the two authored finishes and references to their contact blob may change.
    original, modified = base["index"], variant["index"]
    files = modified["files"].copy()
    for role in ("contact", "bollard"):
        files[role] = original["files"][role]
    require({**modified, "files": files} == original, "unrelated material variant edit")
    for doc in (base, variant):
        require(doc["bollard"]["contact_sha256"] == doc["index"]["files"]["contact"]["sha256"],
                "unbound contact in bollard")
    require({**variant["bollard"], "contact_sha256": base["bollard"]["contact_sha256"]} == base["bollard"],
            "material variant changed bollard")
    finishes = {"collider/road": "asphalt", "collider/courtyard-floor": "paving"}
    expected = []
    for shape in base["contact"]["shapes"]:
        item = shape.copy()
        if item["name"] in finishes:
            item["footstepMaterial"] = finishes.pop(item["name"])
        expected.append(item)
    require(not finishes and {**base["contact"], "shapes": expected} == variant["contact"],
            "unexpected support or material change")


def recording_build(receipt, manifest, mode, trial, worker_hash):
    require(receipt["manifest_sha256"] == manifest and receipt["mode"] == mode, "wrong visit or predictor")
    bindings = {
        "/route/prediction.js": "cadence_sha256",
        "/route/walker.js": "walker_sha256",
        "/route/bollard-motion.wasm": "wasm_sha256",
        "/sound/osage_sound_web.wasm": "sound_sha256",
        "/sound/footsteps-worklet.js": "worklet_sha256",
    }
    for path, key in bindings.items():
        hashes = {item["sha256"] for item in receipt["sources"] if item["path"] == path}
        require(hashes == {trial[key]}, f"unexpected recording source {path}")
    bundles = {item["sha256"] for item in receipt["sources"] if item["path"] == "/route/walk-worker.bundle.js"}
    require(bundles == ({worker_hash} if mode == "worker" else set()), "wrong predictor bundle")
    require(DIGEST.fullmatch(receipt["server_sha256"]) and receipt["browser"], "missing recording environment")
    harness = receipt["harness_sha256"]
    require(receipt["probe_sha256"] == harness["check-footstep-page.mjs"]
            and all(DIGEST.fullmatch(harness[name]) for name in (
                "check-footstep-page.mjs", "footstep-timing.mjs", "footstep-materials.mjs",
                "s6-browser-controls.mjs", "browser-tab.mjs")), "missing probe fingerprints")
    clients = {item["sha256"] for item in receipt["sources"] if item["path"] == "/sound/footsteps.js"}
    require(len(clients) == 1 and DIGEST.fullmatch(next(iter(clients))), "missing or mixed audio client")
    return dict(server=receipt["server_sha256"], browser=receipt["browser"], harness=harness,
                audio_client=clients.pop())


def live_recordings(live, manifests, trial, context):
    build, *folders = live
    worker = sha((build/"bench/out/walk-worker/walk-worker.bundle.js").read_bytes())
    require(sha((build/"target/wasm32-unknown-unknown/release/osage_sound_web.wasm").read_bytes())
            == trial["sound_sha256"], "recording replay kernel differs from offline trial")
    script = PARIS/"visit/route/check-material-recording.mjs"
    records = []
    common = None
    for i, folder in enumerate(folders):
        path = manifests[i//2]
        mode = ("main", "worker")[i%2]
        context.update(revision=path.stem, predictor=mode)
        receipt, digest = read(folder/"receipt.json")
        env = recording_build(receipt, path.stem, mode, trial, worker)
        if common is None:
            common = env
        require(env == common, "different live sound environments")
        for name in ("material-steps.json", "materials.wav", "materials.json"):
            (folder/name).stat()
        run = subprocess.run(["node", str(script), str(folder), str(build), str(path), mode],
                             capture_output=True, text=True)
        require(run.returncode == 0, "recording replay failed: "+run.stderr[:500])
        report = json.loads(run.stdout)
        require(report["receipt"] == digest and report["mode"] == mode, "recording changed during check")
        records.append(dict(revision=path.stem, **report))
    context.clear()
    require(len(records) == 4, "expected both predictors per variant")
    return dict(environment=common, worker=worker, recordings=records,
                attacks=sum(row["attacks"] for row in records))


def attest(inputs, native=None, sound_wasm=None, material_test=None, live_footsteps=None):
    result = dict(format="osage.city.s6/1", scene="S6", qualification="inconclusive",
                  unassessed=["release_revision", "frame_pacing", "resident_bytes", "sound_cues",
                              "reference_masks", "live_population", "native_browser_parity"],
                  revisions=[paths[0].stem for paths in inputs], gates={})
    context = {}
    gates = result["gates"]
    errors = (OSError, ValueError, TypeError, KeyError, IndexError, ArithmeticError, struct.error, subprocess.SubprocessError)

    def gate(name, check):
        context.clear()
        try:
            details = check()
        except errors as error:
            status = "inconclusive" if isinstance(error, FileNotFoundError) else "fail"
            gates[name] = dict(status=status, reason=str(error), **context)
            return
        gates[name] = dict(status="pass", **details)

    docs = []
    manifests, live, views = ([paths[i] for paths in inputs] for i in range(3))

    def objects():
        sizes = []
        for path in manifests:
            context.update(revision=path.stem)
            data, counts = bundle(path)
            docs.append(data)
            sizes.append(counts)
        context.clear()
        require(manifests[0].stem != manifests[1].stem and docs[0]["shapes"] == docs[1]["shapes"],
                "expected distinct visits with identical contact geometry")
        require("dressing" not in docs[0]["courtyard"] and "dressing" in docs[1]["courtyard"],
                "wrong plain and dressed roles")
        return dict(stores=sizes, contact=docs[0]["shapes"])

    def walk():
        rows = []
        for folder, data in zip(live, docs, strict=True):
            context.update(revision=data["manifest"])
            run, digest = read(folder/"receipt.json")
            rows.append(dict(receipt=digest, **check_walk(run, data, context)))
        context.clear()
        stats = paired["walks"](live, manifests)
        require(DIGEST.fullmatch(run["server_sha256"]) and isinstance(run["browser"], str) and run["browser"],
                "missing browser or server identity")
        return dict(stations=stats["legs"], visits=rows, browser=run["browser"], server=run["server_sha256"])

    browser_rows = {}
    camera_build = {}

    def camera(index, mode, backend="browser"):
        margins, hashes, reports = [], [], []
        comparisons = []
        for j, (paths, data) in enumerate(zip(inputs, docs, strict=True)):
            context.clear()
            context.update(revision=data["manifest"])
            path = paths[3+index] if backend == "browser" else native[j][index]
            report, digest = read(path)
            margins.append(check_camera(report, data, mode, backend))
            if backend == "browser":
                browser_rows[index, j] = report
            else:
                browser = browser_rows[index, j]
                for field in ("walker_sha256", "oracle_sha256", "native_sha256", "wasm_sha256"):
                    if field == "wasm_sha256" and mode[0] != "physical":
                        continue
                    require(DIGEST.fullmatch(report[field]) and
                            (field == "native_sha256" or report[field] == browser[field]) and
                            report[field] == camera_build.setdefault(field, report[field]), f"inconsistent {field}")
                comparisons.append(compare_positions(paths[3+index], browser, path, report, context))
            hashes.append(digest)
            reports.append(report)
        context.clear()
        for field in ("trajectory_sha256", "samples", "path_length_m", "stations", "ground"):
            require(reports[0][field] == reports[1][field], f"different camera {field}")
        details = dict(receipts=hashes, samples=reports[0]["samples"], trajectory=reports[0]["trajectory_sha256"],
                    near_margin_m=margins, path_m=reports[0]["path_length_m"], ground=reports[0]["ground"])

        if comparisons:
            details.update(comparisons=comparisons, native_sha256=reports[0]["native_sha256"])
        return details

    control_attacks = []

    def materials():
        variants = []
        for path, source in zip(material_test[::2], docs, strict=True):
            context.update(revision=path.stem)
            data, _ = bundle(path)
            material_variant(source, data)
            variants.append(data)
        variant_attacks = []
        tagged = sound_pair(material_test[1::2], variants, sound_wasm, context, variant_attacks)
        base = gates["local_footsteps"]
        for key in ("trajectory_sha256", "feet_sha256", "walker_sha256", "oracle_sha256", "wasm_sha256",
                    "cadence_sha256", "sound_sha256", "worklet_sha256", "attacks", "frames"):
            require(base[key] == tagged[key], f"material trial changed {key}")
        require(not base["voices"]["paving"] and all(tagged["voices"].values())
                and base["mono_f32_sha256"] != tagged["mono_f32_sha256"], "missing audible material contrast")
        changed = contrast_attacks(control_attacks, variant_attacks, context)
        return dict(revisions=[doc["manifest"] for doc in variants], changed_attacks=changed, **tagged)

    def pictures():
        hashes = []
        for folder, live_folder in zip(views, live, strict=True):
            inputs, digest = read(folder/"inputs.json")
            run, _ = read(live_folder/"receipt.json")
            require(inputs["files"]["paris-server"] == run["server_sha256"]
                    and inputs["chromium"] == run["browser"], "view and walk environments differ")
            hashes.append(dict(inputs=digest, page=sha((folder/"page.json").read_bytes())))
        pairs = paired["score"](views, manifests)
        return dict(receipts=hashes, changed={name: row["changed"] for name, row in pairs.items()})

    gate("bundles", objects)
    if gates["bundles"]["status"] == "pass":
        paired = paired_checker()
        gate("two_visitors", walk)
        for i, mode in enumerate(MODES):
            name = "-".join(mode)
            gate(name, lambda: camera(i, mode))
            if native and gates[name]["status"] == "pass":
                gate("parity-"+name, lambda: camera(i, mode, "native"))
        if native and all(gates.get("parity-"+"-".join(mode), {}).get("status") == "pass" for mode in MODES):
            result["camera_build"] = camera_build
            result["unassessed"].remove("native_browser_parity")
            result["unassessed"].append("native_browser_render_parity")
        if sound_wasm and gates["physical-eyes"]["status"] == "pass":
            gate("local_footsteps", lambda: sound_pair([p[3] for p in inputs], docs, sound_wasm, context, control_attacks))
            if gates["local_footsteps"]["status"] == "pass":
                result["unassessed"].remove("sound_cues")
                result["unassessed"].extend(["live_sound_cues", "other_sound_cues"])
                if material_test:
                    gate("footstep_material_trial", materials)
                    trial = gates["footstep_material_trial"]
                    if live_footsteps and trial["status"] == "pass":
                        gate("live_material_crossings",
                             lambda: live_recordings(live_footsteps, material_test[::2], trial, context))
                        if gates["live_material_crossings"]["status"] == "pass":
                            result["unassessed"].remove("live_sound_cues")
                            result["unassessed"].append("live_sound_outside_material_crossing")
        gate("paired_views", pictures)
    states = {row["status"] for row in gates.values()}
    result["checks"] = "fail" if "fail" in states else "inconclusive" if "inconclusive" in states else "pass"
    if result["checks"] == "fail":
        result["qualification"] = "fail"
    return result


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__, epilog="For a single draw trace use s6-frames MANIFEST FOLDER.")
    if sys.argv[1:2] == ["s6-frames"]:
        cli.add_argument("scene", choices=["s6-frames"])
        cli.add_argument("manifest", type=Path)
        cli.add_argument("folder", type=Path)
        args = cli.parse_args()
        try:
            report = draw_report(args.manifest, args.folder)
            print(json.dumps(report, indent=2, allow_nan=False))
        except (OSError, ValueError, TypeError, KeyError, IndexError, ArithmeticError, subprocess.SubprocessError) as error:
            cli.exit(2 if isinstance(error, FileNotFoundError) else 1, f"invalid draw evidence: {error}\n")
        sys.exit(0)
    cli.add_argument("scene", choices=["s6"])
    for name in ("plain", "dressed"):
        cli.add_argument("--"+name, type=Path, required=True, nargs=6,
                         metavar=("MANIFEST", "LIVE_DIR", "VIEWS_DIR", "EYES", "FOLLOW", "GRID"))
        cli.add_argument("--native-"+name, type=Path, nargs=3, metavar=("EYES", "FOLLOW", "GRID"))
    cli.add_argument("--sound-wasm", type=Path, help="replay both physical first-person footstep tracks")
    cli.add_argument("--material-test", type=Path, nargs=4,
                     metavar=("PLAIN_MANIFEST", "PLAIN_EYES", "DRESSED_MANIFEST", "DRESSED_EYES"))
    cli.add_argument("--live-footsteps", type=Path, nargs=5,
                     metavar=("BUILD", "PLAIN_MAIN", "PLAIN_WORKER", "DRESSED_MAIN", "DRESSED_WORKER"))
    args = cli.parse_args()
    if args.live_footsteps and not args.material_test:
        cli.error("--live-footsteps requires --material-test")
    if args.material_test and not args.sound_wasm:
        cli.error("--material-test requires --sound-wasm")
    if bool(args.native_plain) != bool(args.native_dressed):
        cli.error("--native-plain and --native-dressed must be supplied together")
    traces = (args.native_plain, args.native_dressed) if args.native_plain else None
    receipt = attest((args.plain, args.dressed), traces, args.sound_wasm, args.material_test, args.live_footsteps)
    print(json.dumps(receipt, indent=2, allow_nan=False))
    sys.exit({"pass": 0, "fail": 1, "inconclusive": 2}[receipt["checks"]])
