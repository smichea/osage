# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Join a temporary Paris region and compare municipal feet with the Python cooker."""
import argparse
import base64
import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
from threading import Timer
import tempfile

import city_index
from city_polyhaven import verified_inputs
from pilot_scene import VisitFrame, read_manifest
from test_visit_wasm_http import host

WORLD = Path(__file__).resolve().parent


def check_approach(manifest, visit, live, crossing, retreat=None, reentry=None, arrival=None, departure=None):
    """Check the ordered approach independently of the browser's directions."""
    def recipe(role):
        digest = visit["files"][role]["sha256"]
        return read_manifest(manifest.parent.parent/"objects"/(digest+".json"))

    bridge = [node["xz"] for node in recipe("route")["route"]]
    court = recipe("courtyard")["route_xz"]
    fork = next(i for i, point in enumerate(bridge) if math.dist(point, court[0]) < .01)
    stops = bridge[:fork]+court[:-1]
    track = [(pose["x"], pose["z"]) for pose in live]
    hits = []
    for stop in stops:
        start = hits[-1]+1 if hits else 0
        hit = next((i for i in range(start, len(track)) if math.dist(track[i], stop) <= 1.1), None)
        if hit is None or (not hits and hit != 0):
            raise ValueError(f"Missed approach stop {stop}")
        hits.append(hit)
    acoustic = recipe("doorAcoustics")

    def crossed(corners, start, reverse=False):
        a, b = corners[:2]

        def side(point):
            return (b[0]-a[0])*(point[1]-a[2]) - (b[2]-a[2])*(point[0]-a[0])

        inside = side(court[-1])
        for i in range(start+1, len(track)):
            before, after = side(track[i-1]), side(track[i])
            left, right = (after, before) if reverse else (before, after)
            if left*inside < 0 <= right*inside:
                t = before/(before-after)
                point = [x+t*(y-x) for x, y in zip(track[i-1], track[i])]
                if math.dist(point, [a[0], a[2]])+math.dist(point, [b[0], b[2]]) <= math.dist(a, b)+1e-6:
                    return i
        raise ValueError("Missing passage crossing")

    if crossed(acoustic["panel_corners_m"]["closed"], hits[-1]) != crossing:
        raise ValueError("Door feedback does not match the observed crossing")
    if retreat is not None:
        panel = acoustic["panel_corners_m"]["closed"]
        if crossed(panel, crossing, reverse=True) != retreat or crossed(panel, retreat) != reentry:
            raise ValueError("Guide missed a retreat or re-entry")
    exit_batch = crossed(acoustic["exit"]["portal"]["corners_m"], reentry or crossing)
    result = {}
    if arrival is None:
        arrival = len(track)-1
    else:
        reverse_exit = crossed(acoustic["exit"]["portal"]["corners_m"], arrival, reverse=True)
        if crossed(acoustic["panel_corners_m"]["closed"], reverse_exit, reverse=True) != departure:
            raise ValueError("Return cue does not match the doorway")
        reverse_hits = []
        start = departure
        for stop in reversed(stops):
            hit = next((i for i in range(start, len(track)) if math.dist(track[i], stop) <= 1.1), None)
            if hit is None:
                raise ValueError(f"Missed return stop {stop}")
            reverse_hits.append(hit)
            start = hit+1
        bridge_error = math.dist(track[-1], bridge[0])
        if bridge_error >= .45 or math.dist(track[-2], bridge[0]) < .45:
            raise ValueError("Expected first return to the bridge")
        result.update(reverse_exit=reverse_exit, reverse_stops=reverse_hits, bridge_error_m=bridge_error)
    error = math.dist(track[arrival], court[-1])
    if error >= .45 or math.dist(track[arrival-1], court[-1]) < .45:
        raise ValueError("Expected first arrival at the authored point")
    return dict(result, stops=hits, exit_batch=exit_batch, arrival_error_m=error,
                walked_m=sum(math.dist(a, b) for a, b in zip(track, track[1:])))


def check_passy(manifest, visit, live, arrival):
    def recipe(role):
        digest = visit["files"][role]["sha256"]
        return read_manifest(manifest.parent.parent/"objects"/(digest+".json"))

    path = recipe("route")
    stops = [path["route"][0]["xz"], recipe("courtyard")["passy_xz"], *path["passy_walk_xz"]]
    track = [(pose["x"], pose["z"]) for pose in live]
    # The gateway offsets the initial grant from the authored centre.
    if math.dist(track[0], stops[0]) >= .9:
        raise ValueError("Passy trip did not start within reach of the bridge control")
    hits = [0]
    for stop in stops[1:]+stops[-2::-1]:
        start = hits[-1]+1
        hit = next((i for i in range(start, len(track)) if math.dist(track[i], stop) < .45), None)
        if hit is None:
            raise ValueError(f"Missed Passy waypoint {stop}")
        hits.append(hit)
    if hits[len(stops)-1] != arrival or hits[-1] != len(track)-1:
        raise ValueError("Unexpected Passy arrival")
    return dict(stops=hits, walked_m=sum(math.dist(a, b) for a, b in zip(track, track[1:])),
                shop_error_m=math.dist(track[arrival], stops[-1]), bridge_error_m=math.dist(track[-1], stops[0]))


def asphalt_reference():
    root = WORLD.parents[1]
    source = "assets/polyhaven/asphalt_02/asphalt_02_diff_2k.jpg"
    _, data = verified_inputs(root, [source])[source]
    return subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", "pipe:0", "-frames:v", "1",
        "-vf", "scale=1024:1024:flags=area,format=yuvj444p,format=rgb24",
        "-threads", "1", "-f", "image2pipe", "-vcodec", "png", "pipe:1"], input=data)


def encode_trial(reference, codec):
    """The two size-screened still image controls, never published in an inventory."""
    command = ["ffmpeg", "-v", "error", "-i", "pipe:0", "-frames:v", "1", "-threads", "1"]
    if codec == "webp":
        command += ["-c:v", "libwebp", "-quality", "77", "-compression_level", "6", "-pix_fmt", "bgra"]
    elif codec == "avif":
        command += ["-c:v", "libaom-av1", "-crf", "26", "-cpu-used", "4", "-still-picture", "1",
                    "-vf", "scale=out_range=full:out_color_matrix=bt601,format=yuv444p",
                    "-color_range", "pc", "-colorspace", "bt470bg"]
    else:
        raise ValueError("Invalid trial codec")
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp)/("trial."+codec)
        subprocess.run([*command, path], input=reference, check=True)
        return path.read_bytes()


def asphalt_probe(inventory, candidate):
    """Pin all non-colour data and reference the pre-JPEG 1K resample."""
    def read_map(path, item):
        key = item["sha256"]
        if not re.fullmatch("[a-f0-9]{64}", key) or item["path"] != f"objects/{key}.bin":
            raise ValueError("Invalid road map")
        data = (path.parent/item["path"]).read_bytes()
        if len(data) != item["bytes"] or hashlib.sha256(data).hexdigest() != key:
            raise ValueError("Road map digest mismatch")
        return data

    original = read_manifest(inventory)
    old = original["asphalt"].pop("roadAlbedo")
    control = read_map(inventory, old)
    reference = asphalt_reference()
    if isinstance(candidate, Path):
        edited = read_manifest(candidate)
        new = edited["asphalt"].pop("roadAlbedo")
        if original != edited or old == new:
            raise ValueError("Expected only a road albedo edit")
        trial = read_map(candidate, new)
        mime = "image/jpeg"
    else:
        trial = encode_trial(reference, candidate)
        mime = "image/"+candidate
    return json.dumps(dict(reference=base64.b64encode(reference).decode(),
                           candidate=base64.b64encode(trial).decode(),
                           mime=mime, sizes=[len(control), len(trial)])).encode()


def check(server, inventory, manifest, trace, browser=False, door_peer=False, compare_asphalt=None, stride_evidence=False):
    visit = read_manifest(manifest)
    walk = read_manifest(trace) if trace else None
    if read_manifest(inventory)["visit"] != manifest.stem or (walk and walk["visit"] != manifest.stem):
        raise ValueError("Mixed visit revisions")
    frame = VisitFrame(visit["frame"])
    height = visit["frame"]["origin_height_m"]
    east, north = city_index.ORIGIN
    points = []
    for run in walk["runs"] if walk else ():
        for (u, v), h in zip(run["xz"], run["feet_ign69_m"], strict=True):
            x, z = frame.en_to_scene(east+u, north-v)
            points.append([x, h-height, z, u, h, v])
    with tempfile.TemporaryDirectory() as tmp, host(WORLD.parents[1], "--content-dir", manifest.parent.parent, "--city-live", inventory) as port:
        control = Path(tmp)/"points.json"
        control.write_text(json.dumps(points, allow_nan=False))
        base = f"http://127.0.0.1:{port}/"
        cmd = [server, "--visit-manifest", manifest, "--content-url", base, "--visit-fixed-walk",
               "--visit-door-store", Path(tmp)/"door.json", "--visit-spatial-interest", "--listen", "127.0.0.1:0", "--webtransport", "off"]
        if stride_evidence:
            cmd.append("--visit-stride-evidence")
        if os.getenv("OSAGE_CITY_CONVOY") == "1":
            cmd.append("--visit-passy-encounter" if os.getenv("OSAGE_CITY_ENCOUNTER") == "1"
                       else "--visit-passy-convoy")
        round_trip = os.getenv("OSAGE_CITY_RETURN") == "1"
        writer = asphalt_probe(inventory, compare_asphalt) if compare_asphalt else None
        if door_peer:
            cmd.append("--trust-dev-issuer")
            writer = subprocess.check_output(
                [server.with_name("osage-dev-credential"), "city-door-peer", "A1", "osage-paris", "12" if round_trip else "5"])
            if round_trip and os.getenv("OSAGE_CITY_RECLOSE") == "1":
                writer = writer.strip()+b"\n"+subprocess.check_output(
                    [server.with_name("osage-dev-credential"), "city-door-neighbour", "A1", "osage-paris", "12"])
        with subprocess.Popen(cmd, stdout=subprocess.PIPE, text=True,
                              env=dict(os.environ, NO_COLOR="1", RUST_LOG="osage_server::gateway=info")) as region:
            limit = 920 if os.getenv("OSAGE_CITY_PASSY") == "1" or os.getenv("OSAGE_CITY_CONVOY") == "1" else 115
            if door_peer:
                if os.getenv("OSAGE_CITY_GUIDE") == "1":
                    limit += 560 if round_trip else 300
                limit += 95*sum(os.getenv(name) == "1" for name in ("OSAGE_CITY_LIGHT_WALK", "OSAGE_CITY_EYE_WALK"))
            deadline = Timer(limit+10, region.kill)
            deadline.start()
            try:
                for line in region.stdout:
                    match = re.search(r"gateway listening \(WebSocket\).*address=(127\.0\.0\.1:\d+)", line)
                    if match:
                        break
                else:
                    raise RuntimeError("Paris gateway did not start")
                args = ["node", WORLD/"visit/route/check-city-walker.mjs", inventory, control, "ws://"+match[1], base]
                if browser:
                    args = ["node", WORLD/"visit/route/check-city-live.mjs", "ws://"+match[1], base, manifest.stem]
                if door_peer:
                    args.append("--door-peer")
                if compare_asphalt:
                    args.append("--compare-asphalt")
                if stride_evidence:
                    args.append("--stride-evidence")
                row = json.loads(subprocess.check_output(args, input=writer, timeout=limit if browser else 30))
            finally:
                deadline.cancel()
                region.terminate()
        live = row.pop("live")
        if browser and os.getenv("OSAGE_CITY_PASSY") == "1":
            row.update(check_passy(manifest, visit, live, row["arrival"]))
        elif browser and os.getenv("OSAGE_CITY_GUIDE") == "1":
            row.update(check_approach(manifest, visit, live, row["crossing"], row.get("retreat"), row.get("reentry"),
                                      row.get("arrival"), row.get("departure")))
        peak = 0
        for pose in live:
            e, n = frame.scene_to_en(pose["x"], pose["z"])
            peak = max(peak, math.dist(pose["xz"], [e-east, north-n]))
            if abs(pose["feet"]-height-pose["y"]) > 1e-10:
                raise ValueError("Vertical mismatch")
        if peak >= 1e-6:
            raise ValueError("Horizontal mismatch")
        return dict(row, updates=len(live), live_error_m=peak, applied=live[-1]["applied"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("server", "inventory", "manifest"):
        parser.add_argument(name, type=Path)
    parser.add_argument("trace", type=Path, nargs="?")
    parser.add_argument("--browser", action="store_true")
    parser.add_argument("--stride-evidence", action="store_true", help="enable unimpeded steps and check SDK reversals")
    parser.add_argument("--door-peer", action="store_true", help="test the door with --browser (normal bridge spawn for OSAGE_CITY_GUIDE=1)")
    comparison = parser.add_mutually_exclusive_group()
    comparison.add_argument("--compare-asphalt", type=Path, help="Compare against a JPEG albedo-only inventory edit")
    comparison.add_argument("--trial-codec", dest="compare_asphalt", choices=("webp", "avif"),
                            help="Encode a temporary D-739 candidate from the pinned asphalt source")
    args = parser.parse_args()
    if args.compare_asphalt and (not args.browser or args.door_peer or os.getenv("OSAGE_CITY_GUIDE") == "1"):
        parser.error("The asphalt comparison needs a browser bridge start without the door or guided scenario")
    if args.door_peer and not args.browser:
        parser.error("--door-peer requires --browser")
    if not args.browser and not args.trace and not args.stride_evidence:
        parser.error("Provide a trace for the SDK comparison or use --browser")
    print(json.dumps(check(**vars(args))))
