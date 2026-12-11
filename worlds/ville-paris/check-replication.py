#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare public and scoped Paris replication on the populated S3 quay control."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import runpy
import subprocess
import sys

HERE = Path(__file__).resolve().parent
JUNCTION = runpy.run_path(str(HERE / "check-junction.py"))
NETWORK = runpy.run_path(str(HERE / "visit/route/check-s5.py"))


def sha(data):
    return hashlib.sha256(data).hexdigest()


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def store(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def populated_visit(source, control_path, out):
    raw = source.read_bytes()
    manifest = json.loads(raw)
    control_raw = control_path.read_bytes()
    control = json.loads(control_raw)
    if (source.stem != sha(raw) or control["manifest_sha256"] != source.stem
            or control["seed"] != JUNCTION["SEED"] or control["requested"] != JUNCTION["COUNT"]
            or control["bridge_to_quay_control"]["crossed"] != JUNCTION["COUNT"]
            or control["radius_m"] != JUNCTION["RADIUS"]):
        raise ValueError("The S3 quay control must cover all patrols on the selected visit")
    objects = {}
    for role, meta in manifest["files"].items():
        path = Path(meta["path"])
        if path.parent != Path("objects") or path.stem != meta["sha256"]:
            raise ValueError(f"Unexpected immutable {role} path")
        data = (source.parent.parent / path).read_bytes()
        if sha(data) != meta["sha256"] or len(data) != meta["bytes"]:
            raise ValueError(f"Changed object {role}")
        objects[role] = data
    route = json.loads(objects["route"])
    header = json.loads(objects["walkHeader"])
    header["patrols"] = JUNCTION["quay_patrols"](route["route"])
    for role, data in objects.items():
        entry = manifest["files"][role]
        if role == "walkHeader":
            data = encoded(header)
            digest = sha(data)
            entry.update(path=f"objects/{digest}.json", sha256=digest, bytes=len(data))
        store(out / entry["path"], data)
    data = encoded(manifest)
    measured = out / "manifests" / f"{sha(data)}.json"
    store(measured, data)
    targets = out / "player-route.json"
    store(targets, encoded([node["xz"] for node in route["route"]]))
    return measured, targets, dict(source_manifest=source.stem, measured_manifest=measured.stem,
        control_sha256=sha(control_raw), seed=control["seed"], passers=control["requested"],
        quay_crossed=control["bridge_to_quay_control"]["crossed"], junction_crossed=control["junction_attempt"]["crossed"])


def run_cell(binary, manifest, route, profile, policy, transport, seconds, players, logfile):
    NETWORK["isolate_network"]()
    if profile == "s5":
        NETWORK["netem"]()
    else:
        subprocess.run(["ip", "link", "set", "lo", "up"], check=True)
    affinity = None
    load_before = os.getloadavg()
    command = [binary, manifest, route, policy, transport, str(seconds)]
    if players != 2:
        command.append(str(players))
    env = dict(os.environ, RUST_LOG="osage_server::outbox=debug", NO_COLOR="1")
    if os.getenv("OSAGE_PASSER_TRACE"):
        env["OSAGE_PASSER_TRACE"] = str(logfile.with_suffix(".poses.json"))
    with logfile.open("w") as log:
        if "OSAGE_CORRIDOR_CLIENT_CPUS" in env:
            audit = runpy.run_path(str(HERE / "corridor_affinity.py"))
            affinity = audit["run"](command, env, log, 2*seconds+120, env["OSAGE_CORRIDOR_SERVER_CPUS"], env["OSAGE_CORRIDOR_CLIENT_CPUS"])
        else:
            result = subprocess.run(command,env=env,stdout=log,stderr=subprocess.STDOUT,timeout=2*seconds+120)
            if result.returncode:
                raise RuntimeError(f"Cell {policy}/{transport}/{profile} failed. See {logfile}")

    lines = re.sub(r"\x1b\[[0-9;]*m", "", logfile.read_text()).splitlines()
    row, = (json.loads(line.removeprefix("CORRIDOR ")) for line in lines if line.startswith("CORRIDOR "))
    if os.getenv("OSAGE_CORRIDOR_FIXED_WALK") and not all(p.get("walk_physics") for p in row["timing"]):
        raise RuntimeError(f"Missing fixed walk substep measurements in {logfile}")
    outboxes = [dict((k, int(v)) for k, v in re.findall(r"(\w+)=(\d+)", line)) for line in lines
                if "scoped outbox at leave" in line]
    ids = {s["session"] for s in row["sessions"]}
    if (policy == "spatial" and {s["session"] for s in outboxes} != ids) or (policy == "public" and outboxes):
        raise RuntimeError(f"Unexpected scoped queue receipts in {logfile}")
    population = JUNCTION["COUNT"] + players + 2  # Globals are the scene and door.
    if len(ids) != players + 1 or sum(s["role"] == "Player" for s in row["sessions"]) != players:
        raise ValueError(f"Unexpected player or observer count in {logfile}")
    if players != 2:
        controlled = {s["controlled_entity"] for s in row["sessions"] if s["role"] == "Player"}
        if None in controlled or len(controlled) != players:
            raise ValueError(f"Players lack distinct controlled entities in {logfile}")
    for session in row["sessions"]:
        for phase in session["phases"]:
            if session["role"] == "Player" and any(phase[k] is None for k in ("from_xz", "to_xz")):
                raise ValueError(f"Missing player position in {logfile}")
            if policy == "public" and (phase["min_entities"] != population or phase["max_entities"] != population):
                raise ValueError(f"Public session lacks a member in {logfile}")
            if policy == "spatial" and session["role"] == "Observer" and phase["max_entities"] != 2:
                raise ValueError(f"Unanchored observer saw a nearby walker in {logfile}")
    return dict(row, profile=profile, affinity=affinity, outboxes=outboxes, qdiscs=NETWORK["qdiscs"](),
                loadavg_before=load_before, loadavg_after=os.getloadavg(), logical_cpus=len(os.sched_getaffinity(0)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("junction_receipt", type=Path)
    parser.add_argument("executable", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--players", type=int, default=2, help="number of player clients alongside one observer")
    parser.add_argument("--seconds", type=int, default=20, help="duration per phase")
    parser.add_argument("--policy", choices=["public", "spatial", "both"], default="both")
    parser.add_argument("--transport", choices=["ws", "wt", "both"], default="both")
    parser.add_argument("--profile", choices=["local", "s5", "both"], default="both")
    parser.add_argument("--server-cpus", help="Linux CPU list for region, Bevy and gateway")
    parser.add_argument("--client-cpus", help="Linux CPU list for SDK load generators")
    parser.add_argument("--fixed-walk", action="store_true", help="advance the authoritative walkers in two 60 Hz substeps per region tick")
    parser.add_argument("--profile-ticks", action="store_true", help="collect Linux thread CPU and runqueue times")
    parser.add_argument("--repetitions", type=int, default=1)
    args = parser.parse_args()
    if bool(args.server_cpus) != bool(args.client_cpus) or args.repetitions < 1:
        parser.error("supply both CPU masks and at least one repetition")
    if args.server_cpus:
        os.environ.update(OSAGE_CORRIDOR_SERVER_CPUS=args.server_cpus, OSAGE_CORRIDOR_CLIENT_CPUS=args.client_cpus)
    if args.fixed_walk:
        os.environ["OSAGE_CORRIDOR_FIXED_WALK"] = "1"
    if args.profile_ticks or args.server_cpus:
        os.environ["OSAGE_CORRIDOR_PROFILE_TICKS"] = "1"
    if args.players < 1:
        parser.error("--players must be positive")
    root = args.output.resolve()
    exe = args.executable.resolve()
    measured, route, content = populated_visit(args.manifest, args.junction_receipt, root / "bundle")
    report = dict(content=content, fixed_walk=bool(os.getenv("OSAGE_CORRIDOR_FIXED_WALK")), hostname=platform.node(), kernel=platform.release(), phase_seconds=args.seconds, players=args.players,
        binary_sha256=sha(exe.read_bytes()), rustc=subprocess.check_output(["rustc","--version"],text=True).strip(),
        source_commit=subprocess.check_output(["git","-C",HERE,"rev-parse","HEAD"],text=True).strip(),
        tracked_changes=subprocess.check_output(["git","-C",HERE,"status","--porcelain"],text=True).splitlines(),
        runs=[], complete=False)
    def save_report():
        tmp = root / "run.partial"
        store(tmp, json.dumps(report, indent=2, allow_nan=False).encode())
        tmp.replace(root / "run.json")
    save_report()
    for repetition in range(1, args.repetitions + 1):
        for profile in (("local","s5") if args.profile=="both" else (args.profile,)):
            for transport in (("ws","wt") if args.transport=="both" else (args.transport,)):
                for policy in (("public","spatial") if args.policy=="both" else (args.policy,)):
                    name = f"{profile}-{transport}-{policy}"
                    if args.repetitions>1:
                        name += f"-{repetition}"
                    log = root / f"{name}.log"
                    result = subprocess.run(["unshare", "--user", "--map-root-user",sys.executable,__file__,
                        "--cell",exe,measured,route,profile,policy,transport,str(args.seconds),str(args.players),log],
                        check=True, stdout=subprocess.PIPE, text=True)
                    report["runs"].append(dict(json.loads(result.stdout),repetition=repetition))
                    save_report()
                    print(f"{name} measured", flush=True)
    report["complete"] = True
    save_report()


if __name__ == "__main__":
    if sys.argv[1:2] == ["--cell"]:
        exe, manifest, route, profile, policy, transport, seconds, *player_arg, log = sys.argv[2:]
        players = int(player_arg[0]) if player_arg else 2
        print(json.dumps(run_cell(exe, manifest, route, profile, policy, transport, int(seconds), players, Path(log))))
    else:
        main()
