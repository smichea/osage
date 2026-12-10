# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Drop the native Rapier capsule at the original roof replay point before and after correction."""
import argparse
import csv
import hashlib
import json
import math
from pathlib import Path
import subprocess


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def landing(binary, scene, replay, destination, datum, reference, *, historical=False):
    command = [binary, "--scene", scene, "--replay", replay, "--physics", "rapier", "--actor", "capsule"]
    destination.mkdir(parents=True, exist_ok=True)
    with (destination / "capture.log").open("w", encoding="utf8") as capture:
        subprocess.run([*command, "--bench", destination], stdout=capture, stderr=subprocess.STDOUT, check=True)
    with (destination / "replay.log").open("w", encoding="utf8") as verify:
        subprocess.run([*command, "--verify", destination], stdout=verify, stderr=subprocess.STDOUT, check=True)
    run = json.loads((destination / "dynamics.json").read_text())["run"]
    trace = destination / "dynamics.csv"
    route = json.loads(replay.read_text())["routes"][0]
    support = route["expected_support"]
    if (run["inputs"] != {"replay_sha256": digest(replay), "scene_sha256": digest(scene)}
            or run["trace_sha256"] != digest(trace) or len(run["outcomes"]) != 1):
        raise ValueError("Replay, trajectory or scene identity changed")
    outcome = run["outcomes"][0]
    with trace.open(encoding="utf8", newline="") as source:
        rows = list(csv.DictReader(source))
    if len(rows) != route["ticks"] + 1:
        raise ValueError("Incomplete native contact trace")
    first = next(iter(outcome["first_contacts"]), None)
    first_hit = None
    if first:
        row = next(r for r in rows if int(r["tick"]) == first["tick"])
        first_hit = next(c["point"] for c in json.loads(row["contacts_json"])
                         if run["surfaces"][c["surface"]] == first["surface"])
    final = rows[-1]
    contacts = [c for c in json.loads(final["contacts_json"]) if c["normal"][1] > .9]
    settled = bool(contacts) and max(abs(float(final[k])) for k in ("vx", "vy", "vz")) <= .02
    point = contacts[0]["point"] if contacts else None
    final_support = run["surfaces"][contacts[0]["surface"]] if contacts else None
    drift = math.hypot(point[0] - route["start_m"][0], point[2] - route["start_m"][2]) if point else None
    local_landing = settled and final_support == support and drift <= .1
    if first and first["tick"] <= 1:
        raise ValueError("Capsule touched geometry at release")
    if historical and not (local_landing and first and first["surface"] == support):
        raise ValueError("Capsule did not settle at the historical drop site")
    return dict(scene_sha256=digest(scene), trace_sha256=digest(trace), ticks=route["ticks"],
                first_contact_tick=first["tick"] if first else None, first_contact_xyz_m=first_hit,
                first_support=first["surface"] if first else None, settled=settled,
                actual_support=final_support, contact_xyz_m=point,
                contact_displacement_xz_m=round(drift, 4) if point else None,
                settled_contact_IGN69_m=round(datum + point[1], 4) if settled else None,
                contact_minus_reference_m=round(datum + point[1] - reference, 4) if local_landing else None)



def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("previous", "corrected", "replay", "binary"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--heights", type=Path, help="Original height receipt defining the common vertical datum")
    parser.add_argument("--sites", nargs="+", help="Limit independent drops to these observation names")
    parser.add_argument("--surface-check", type=Path, help="Also drop the capsule on independent road and roof sites")
    args = parser.parse_args()
    heights = json.loads((args.heights or args.previous / "heights.json").read_text())
    datum = heights["collider_check"]["anchor_datum_IGN69_m"]
    roof = heights["patches"]["roof-drop"]["MNS"]["median_m"]
    results = {}
    for key, folder in [("before", args.previous), ("after", args.corrected)]:
        results[key] = landing(args.binary, folder / "route.glb", args.replay,
                               args.corrected / ("roof-" + key), datum, roof, historical=True)
    report = dict(physics="native Rapier capsule", binary_sha256=digest(args.binary),
                  replay_sha256=digest(args.replay), datum_IGN69_m=datum, roof_lidar_IGN69_m=roof,
                  source_role="Original drop site. Its elevation was provided to the correction.",
                  runs=results)
    if args.surface_check:
        survey = json.loads(args.surface_check.read_text())
        road_sites = survey["groups"].get("covered_road", [])
        sites = args.sites or [*road_sites, *survey["groups"]["roof"]]
        # A sphere can overlap a nearby parapet even when its axis clears the
        # local triangle. Release all roof controls from above both roof profiles.
        roof_sites = [survey["observations"][k] for k in survey["groups"]["roof"]]
        roof_release_y = max(v[k]["local_y_m"] for v in roof_sites for k in ("before", "after")) + 4
        tests = {}
        for site in sites:
            obs = survey["observations"][site]
            x, z = obs["local_xz_m"]
            road = site in road_sites
            settings = json.loads(args.replay.read_text())
            route = settings["routes"][0]
            # Start above either known version of this surface. The road release
            # stays below the overhead viaduct. Both versions get the same input.
            start_y = max(obs[k]["local_y_m"] for k in ("before", "after")) + 1 if road else roof_release_y
            if not road:
                route["ticks"] = 5 * settings["tick_hz"]
                route["camera"][-1]["tick"] = route["ticks"]
            route.update(id=site, expected_support="road" if road else route["expected_support"],
                         start_m=[x, start_y, z])
            q = args.corrected / "support-trials" / site
            q.mkdir(parents=True, exist_ok=True)
            replay = q / "replay.json"
            replay.write_text(json.dumps(settings), encoding="utf8")
            reference = obs["reference_NGF_IGN69_m"]
            tests[site] = dict(reference_IGN69_m=reference, requested_xz_m=[x,z], release_foot_y_m=start_y)
            for key, folder in [("before", args.previous), ("after", args.corrected)]:
                if survey["scene_sha256"][key] != digest(folder / "route.glb"):
                    raise ValueError("Survey and replay scene differ")
                tests[site][key] = landing(args.binary, folder / "route.glb", replay,
                                           q / key, datum, reference)
        report["independent_drops"] = tests
    (args.corrected / "roof-landing.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
