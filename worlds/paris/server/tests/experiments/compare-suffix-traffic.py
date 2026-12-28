#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Summarize the four Grenelle density receipts (off-1, mixed-1, mixed-2, off-2)."""
import hashlib
import json
import sys
from pathlib import Path

directory = Path(sys.argv[1])
receipt = {"sha256": {}, "cells": []}
for name in ("off-1", "mixed-1", "mixed-2", "off-2"):
    data = (directory / f"{name}.json").read_bytes()
    receipt["sha256"][name] = hashlib.sha256(data).hexdigest()
    report = json.loads(data)
    assert report["turn_every_eight_ticks"] and report["suffix_encoding"] == name.split("-")[0]
    for cell in report["cells"]:
        ticks = cell["ticks"]
        sockets = cell["sockets"]
        assert all(s["complete_frames"] == ticks for s in sockets)
        for s in sockets:
            for channel, wire in s["wire_breakdown"].items():
                component_bytes = sum(sum(fields.values()) for types in wire["entities"].values() for fields in types.values())
                assert component_bytes + sum(wire["packet_fields"].values()) == s[channel + "_bytes"]["sum"]
            if s["role"] == "player":
                assert len(s["received_quaternion_bits"]) == 3
        recipients = {}
        for compact in (False, True):
            players = [s for s in sockets if s["role"] == "player" and s["compact"] == compact]
            if not players:
                continue
            recipients["compact" if compact else "legacy"] = {
                "players": len(players),
                "reliable": sum(s["reliable_bytes"]["sum"] for s in players) / (ticks * len(players)),
                "state": sum(s["state_bytes"]["sum"] for s in players) / (ticks * len(players)),
                "suffix_messages": sum(s["suffix_messages"] for s in players),
            }
        receipt["cells"].append({
            "run": name, "players": cell["players"], "scope": cell["scope"], "recipients": recipients,
            "complete": len(sockets) * ticks, "p95_us": {r: t["p95"] for r, t in cell["server_update_us"].items()},
        })
print(json.dumps(receipt, indent=2))
