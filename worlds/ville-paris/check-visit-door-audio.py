#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Render a mapped visit door's three observed revisions through the native room/portal audio engine."""

import argparse
import hashlib
import json
import math
import runpy
import subprocess
from pathlib import Path

from pilot_scene import read_manifest
from visit_bundle import valid_digest, verified_size

HERE = Path(__file__).resolve().parent
ROOM_AUDIO = runpy.run_path(str(HERE / "check-room-audio.py"))
GLB = runpy.run_path(str(HERE / "check-impact-transmission.py"))
RATE = 48_000
BANDS = [250, 1000, 4000]


def require(check, message):
    if not check:
        raise ValueError(message)


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def checked_asset(manifest, files, role):
    row = files[role]
    path = manifest.parent.parent / row["path"]
    require(
        valid_digest(row["sha256"])
        and row["path"] == f"objects/{row['sha256']}{path.suffix}",
        f"invalid content address for {role}",
    )
    require(
        verified_size(path, row["sha256"], row["bytes"]) is not None,
        f"{role} content mismatch",
    )
    return path


def disconnect(profile, out):
    doc, data = GLB["read_glb"](profile)
    portals = [
        node["extras"]["osage"]["acousticPortal"]
        for node in doc["nodes"]
        if "acousticPortal" in node.get("extras", {}).get("osage", {})
    ]
    require(
        len(portals) == 1 and portals[0].get("closureFraction", 0) == 0,
        "expected one permeable aperture",
    )
    portals[0]["closureFraction"] = 1.0
    GLB["write_glb"](out, doc, data)


def aperture_crossing(corners, start, end):
    """Return the segment hit on the recipe's rectangular leaf/aperture in world metres."""
    origin, across, _, top = corners

    def difference(a, b):
        return [x - y for x, y in zip(a, b, strict=True)]

    def dot(a, b):
        return sum(x * y for x, y in zip(a, b, strict=True))

    u, v = difference(across, origin), difference(top, origin)
    normal = [
        u[(i + 1) % 3] * v[(i + 2) % 3] - u[(i + 2) % 3] * v[(i + 1) % 3]
        for i in range(3)
    ]
    ray = difference(end, start)
    denom = dot(normal, ray)
    if abs(denom) < 1.0e-9:
        return None
    t = dot(normal, difference(origin, start)) / denom
    if not 0 < t < 1:
        return None
    hit = [x + t * d for x, d in zip(start, ray, strict=True)]
    offset = difference(hit, origin)
    if not all(0 <= dot(offset, edge) <= dot(edge, edge) for edge in (u, v)):
        return None
    return hit


def validate_receipt(receipt, recipe, label):
    path = receipt["roomPath"]
    require(
        receipt["sample_rate"] == RATE
        and receipt["input_frames"] == 2 * RATE
        and receipt["listening"] == "speakers"
        and receipt["output_format"] == "pcm16"
        and receipt["clipped_samples"] == 0
        and path["search_complete"],
        f"{label}: render incomplete or clipped",
    )
    if label == "disconnected":
        require(
            path["status"] == "disconnected"
            and receipt["path_sound"] is None
            and receipt["first_nonzero_pcm_frame"] is None,
            "blocked portal produced an arrival",
        )
        return
    require(
        path["status"] == "connected"
        and path["portals"] == [recipe["portal"]["id"]]
        and path["rooms"] == recipe["portal"]["rooms"]
        and set(path["rooms"]) == {room["id"] for room in recipe["rooms"]},
        "not the authored two-room route",
    )
    require(
        len(path["points_m"]) == 3
        and math.dist(path["points_m"][0], recipe["source_m"]) < 1e-4
        and math.dist(path["points_m"][-1], recipe["listener_m"]) < 1e-4,
        "wrong endpoints or missing aperture",
    )
    src, dst = recipe["source_m"], recipe["listener_m"]
    aperture = aperture_crossing(recipe["portal"]["corners_m"], src, dst)
    require(
        aperture is not None and math.dist(aperture, path["points_m"][1]) < 0.0002,
        "graph missed the authored aperture",
    )
    acoustic = receipt["path_sound"]
    crossings = [
        hit for leg in acoustic["leg_transmission"] for hit in leg["crossings"]
    ]
    closed = label != "open"
    require(
        acoustic["bends"] == 0 and len(crossings) == int(closed),
        f"{label}: unexpected geometric crossing: {crossings}",
    )
    pose = "closed" if closed else "open"
    leaf = aperture_crossing(recipe["panel_corners_m"][pose], src, dst)
    require(
        (leaf is not None) == closed,
        "authored leaf does not intercept the expected ray",
    )
    if closed:
        hit = crossings[0]
        require(
            abs(math.dist(src, leaf) - hit["distance_m"]) < 0.0002,
            "renderer crossing differs from the authored leaf",
        )
        require(
            hit["material"] == recipe["material"]["id"]
            and hit["id"] == "grenelle-door-panel",
            f"closed ray crossed wrong object: {hit}",
        )
    energy = recipe["material"]["transmission"] if closed else [1.0, 1.0, 1.0]
    require(
        all(
            math.isclose(a, b, rel_tol=1.0e-6)
            for a, b in zip(acoustic["material_energy"], energy, strict=True)
        ),
        "traced transmission does not match intervening material",
    )


def run(binary, manifest, observations, out):
    out.mkdir(parents=True, exist_ok=True)
    files = read_manifest(manifest)["files"]
    recipe_path = checked_asset(manifest, files, "doorAcoustics")
    recipe = json.loads(recipe_path.read_bytes())
    door = json.loads(checked_asset(manifest, files, "door").read_bytes())
    state = json.loads(observations.read_bytes())
    require(
        state["manifest_sha256"] == manifest.stem
        and state["acoustics_sha256"] == recipe_path.stem
        and state["door_sha256"] == files["door"]["sha256"]
        and state["journal_sha256"] == digest(observations.with_name("journal.json"))
        and state["id"] == door["id"] == recipe["door_id"]
        and int(state["entity"]) > 0
        and state["region"],
        "DoorState belongs to another manifest, door or entity",
    )
    states = state["states"]
    require(
        [row["open"] for row in states] == [False, True, False]
        and [int(row["revision"]) for row in states] == [0, 1, 2],
        "need closed/open/reclosed DoorState revisions",
    )
    for row, witness in zip(states, state["witness"]["states"], strict=True):
        require(
            row["entity"] == state["entity"]
            and row["owner"] == state["region"]
            and all(
                witness[k] == row[k]
                for k in ("id", "revision", "epoch", "entity", "owner", "open")
            ),
            "regional observations disagree on actor, authority or pose",
        )
        expected_angle = recipe["open_angle_deg"] if row["open"] else 0
        require(
            math.isclose(row["angle_deg"], expected_angle, abs_tol=1.0e-5),
            "door pose and received state disagree",
        )
    require(
        recipe["version"] == 1 and recipe["material"]["bands_hz"] == BANDS,
        "unsupported acoustic recipe",
    )
    targets = [-10 * math.log10(f) for f in recipe["material"]["transmission"]]
    profiles = {
        pose: checked_asset(manifest, files, role)
        for pose, role in recipe["profiles"].items()
    }
    blocked = out / "disconnected.glb"
    disconnect(profiles["open"], blocked)

    poses = {
        label: profiles["open" if row["open"] else "closed"]
        for label, row in zip(("closed", "open", "reclosed"), states, strict=True)
    }
    poses["disconnected"] = blocked
    tone_hashes, results = {}, {}
    for hz in BANDS:
        tone = out / f"source-{hz}.wav"
        values = [
            round(8192 * math.sin(2 * math.pi * hz * frame / RATE))
            for frame in range(2 * RATE)
        ]
        ROOM_AUDIO["wav"](tone, values)
        tone_hashes[str(hz)] = digest(tone)
        gains = {}
        for label, profile in poses.items():
            wav = out / f"{label}-{hz}.wav"
            cmd = ROOM_AUDIO["commands"](
                binary,
                profile,
                tone,
                recipe["source_m"],
                recipe["listener_m"],
                wav,
                emit=0,
            )
            receipt = json.loads(subprocess.check_output(cmd, text=True))
            (out / f"{label}-{hz}.json").write_text(
                json.dumps(receipt, indent=2) + "\n"
            )
            validate_receipt(receipt, recipe, label)
            stereo = ROOM_AUDIO["ears"](wav)
            require(
                all(len(ear) == receipt["frames"] for ear in stereo), "incomplete WAV"
            )
            if label == "disconnected":
                require(
                    not any(any(ear) for ear in stereo), "disconnected PCM is nonzero"
                )
            else:
                power = sum(
                    sum(s * s for s in ear[RATE // 2 : 3 * RATE // 2]) for ear in stereo
                )
                require(power > 0, f"{label}: silent connected route")
                gains[label] = math.sqrt(power / (2 * RATE))
            if label == "reclosed":
                require(
                    digest(wav) == digest(out / f"closed-{hz}.wav"),
                    "reclosed waveform differs from first closure",
                )
        measured = 20 * math.log10(gains["open"] / gains["closed"])
        target = targets[BANDS.index(hz)]
        require(
            abs(measured - target) <= 3.0,
            f"{hz} Hz: measured {measured:.3f} dB, target {target:.3f}",
        )
        results[str(hz)] = {
            "target_db": target,
            "attenuation_db": measured,
            "stereo_rms_pcm16": gains,
        }
    result = {
        "manifest_sha256": manifest.stem,
        "recipe_sha256": recipe_path.stem,
        "door_states_sha256": digest(observations),
        "entity": state["entity"],
        "states": states,
        "source_m": recipe["source_m"],
        "listener_m": recipe["listener_m"],
        "material": recipe["material"],
        "profiles": {key: path.stem for key, path in profiles.items()},
        "source_sha256": tone_hashes,
        "binary_sha256": digest(binary),
        "bands": results,
    }
    (out / "render.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(results))


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    for arg in ("binary", "manifest", "door_states", "output"):
        ap.add_argument(arg, type=Path)
    args = ap.parse_args()
    run(args.binary.resolve(), args.manifest, args.door_states, args.output)
