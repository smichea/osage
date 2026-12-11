# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""S5 paths for two clients of one gateway inside check-courtyard-door's private netns."""
from contextlib import ExitStack, closing
import hashlib
import json
import re
from http.client import HTTPConnection
from pathlib import Path
import socket
import statistics
import subprocess
import time


HOST = {"walker": "127.0.0.2", "operator": "127.0.0.1"}
CUT_SECONDS = 2


def publish(path, value):
    pending = path.with_suffix(".pending")
    pending.write_text(json.dumps(value, indent=2) + "\n")
    pending.replace(path)


def nft(*args, source=None):
    result = subprocess.run(["nft", *args], input=source, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(f"nft {args}: {result.stderr}")
    return result.stdout


def fingerprint(path):
    with Path(path).open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def clock_anchor():
    left = time.monotonic_ns()
    unix = time.time_ns()
    return dict(before_ns=left, unix_ns=unix, after_ns=time.monotonic_ns())


def count(table):
    rules = json.loads(nft("-j", "list", "table", "inet", table))["nftables"]
    return {
        rule["comment"]: next(expr["counter"] for expr in rule["expr"] if "counter" in expr)
        for entry in rules if (rule := entry.get("rule"))
    }


class DoorNetwork:
    def __init__(self, s5, output, transport, server, manifest):
        self.s5 = s5
        self.out = output
        self.transport = transport
        self.track = "door_traffic"
        self.cut = "door_outage"
        self.protocol, self.port = ("tcp", s5["WS"]) if transport == "websocket" else ("udp", s5["WT"])
        for name in ("network.json", "cut-request.json", "cut-ended.json", "cut-held.json", "network-client.json"):
            if (output / name).exists():
                raise FileExistsError(f"{output/name}: use a fresh network cell")
        self.report = dict(
            complete=False, transport=transport, roles=HOST, service_port=self.port, protocol=self.protocol,
            clock="time.monotonic_ns on the local Linux host", namespace=Path("/proc/self/ns/net").readlink().as_posix(),
            start_ns=time.monotonic_ns(), profile=dict(one_way_delay_ms=40, jitter_ms=10, seed=42,
                asset_mbit_s=20, quic_udp_loss_percent=2, walker_cut_requested_s=CUT_SECONDS,
                cut_scope="selected game protocol and walker gateway address, both directions"),
            manifest_sha256=fingerprint(manifest), server_sha256=fingerprint(server),
            network_helper_sha256=fingerprint(__file__),
        )

    def gateway(self, who):
        return f"ws://{HOST[who]}:{self.s5['WS']}"

    def install(self, stack, table, roles, drop):
        rules = [f"table inet {table} {{", "chain path {",
                 f"type filter hook input priority {0 if drop else -5}; policy accept;"]
        for role in roles:
            for label, ip, port in (("to", "daddr", "dport"), ("from", "saddr", "sport")):
                rules.append(f'ip {ip} {HOST[role]} {self.protocol} {port} {self.port} counter '
                             f'{"drop " if drop else ""}comment "{role}_{label}"')
        nft("-f", "-", source="\n".join([*rules, "}", "}"]))
        stack.callback(nft, "delete", "table", "inet", table)

    def ready(self, stack, process):
        self.install(stack, self.track, HOST, False)
        self.report["queues_before"] = self.s5["qdiscs"]()
        self.report["endpoints"] = {}
        for role, host in HOST.items():
            samples = []
            end = time.monotonic() + 30
            while True:
                try:
                    with closing(HTTPConnection(host, self.s5["WS"], timeout=3)) as http:
                        http.request("GET", "/.well-known/osage/webtransport")
                        response = http.getresponse()
                        if response.status != 200:
                            raise RuntimeError(f"discovery returned HTTP {response.status}")
                        advert = json.loads(response.read())
                    break
                except OSError:
                    if time.monotonic() >= end or process.poll() is not None:
                        raise
                    time.sleep(0.05)
            if advert["url"] != f"https://{host}:{self.s5['WT']}/" or len(advert["certificateHashes"]) != 1:
                raise RuntimeError(f"discovery bypassed the selected gateway address: {advert}")
            for _ in range(5):
                start = time.monotonic_ns()
                with socket.create_connection((host, self.s5["WS"]), timeout=3):
                    samples.append((time.monotonic_ns() - start) / 1e6)
            self.report["endpoints"][role] = dict(gateway=self.gateway(role), discovery=advert,
                tcp_handshake_ms=samples, median_tcp_handshake_ms=statistics.median(samples))
        self.report["counts_before_probe"] = count(self.track)
        publish(self.out / "network.json", self.report)

    def hold(self, journal):
        def state():
            raw = journal.read_bytes()
            record = json.loads(raw)
            return dict(revision=record["door"]["revision"], open=record["door"]["open"],
                        journal_sha256=hashlib.sha256(raw).hexdigest(), read_ns=time.monotonic_ns())

        with ExitStack() as cut:
            window = dict(request_seen_ns=time.monotonic_ns(), before=state(), counts_before=count(self.track))
            self.report["outage"] = window
            if window["before"]["revision"] != 2 or window["before"]["open"]:
                raise RuntimeError("walker outage must start against the closed revision 2")
            window["install_start_ns"] = time.monotonic_ns()
            self.install(cut, self.cut, ["walker"], True)
            window["installed_ns"] = time.monotonic_ns()
            window["clock_after_install"] = clock_anchor()
            window["before_operator_allowed"] = state()
            if window["before_operator_allowed"]["revision"] != 2 or window["before_operator_allowed"]["open"]:
                raise RuntimeError("opening preceded the confirmed installation of the visitor cut")
            publish(self.out / "cut-held.json", {"installed_ns": window["installed_ns"]})
            end = window["installed_ns"] + CUT_SECONDS * 10**9
            while time.monotonic_ns() < end:
                if "operator_decision" not in window:
                    current = state()
                    if current["revision"] == 3 and current["open"]:
                        window["operator_decision"] = current
                time.sleep(.005)
            window["dropped"] = count(self.cut)
            window["counts_before_removal"] = count(self.track)
            window["remove_start_ns"] = time.monotonic_ns()
        window["removed_ns"] = time.monotonic_ns()
        window["clock_after_removal"] = clock_anchor()
        publish(self.out / "cut-ended.json", {"removed_ns": window["removed_ns"], **window["clock_after_removal"]})
        publish(self.out / "network.json", self.report)
        if "operator_decision" not in window:
            raise RuntimeError("no durable operator opening was observed during the measured cut")
        for direction in ("to", "from"):
            label = f"operator_{direction}"
            if (window["dropped"][f"walker_{direction}"]["packets"] <= 0 or
                    window["counts_before_removal"][label]["packets"] <= window["counts_before"][label]["packets"]):
                raise RuntimeError(f"missing evidence of drop and surviving peer traffic {direction} gateway")

    def run(self, stack, probe, argv, env, journal):
        self.report["probe_sha256"] = fingerprint(probe)
        self.report["probe_start_ns"] = time.monotonic_ns()
        proc = self.s5["managed"](stack, self.out / "network-probe.log", "node", probe, *argv, env=env)
        end = time.monotonic() + 480
        try:
            while proc.poll() is None:
                if time.monotonic() >= end:
                    raise TimeoutError("S5 door browser timed out")
                if "outage" not in self.report and (self.out / "cut-request.json").exists():
                    self.hold(journal)
                time.sleep(.005)
            if proc.returncode or "outage" not in self.report:
                raise RuntimeError(f"incomplete Chromium door trial ({proc.returncode}); see network-probe.log")
            clients = json.loads((self.out / "network-client.json").read_bytes())
            if clients["transports"] != dict.fromkeys(HOST, self.transport):
                raise RuntimeError(f"unexpected SDK transports: {clients['transports']}")
            self.report["network_client_sha256"] = fingerprint(self.out / "network-client.json")
            self.report["transports"] = clients["transports"]
            self.report["entity"] = clients["entity"]
            if int(clients["revision"]) != 4:
                raise RuntimeError("missing final close")
        finally:
            self.report.update(probe_end_ns=time.monotonic_ns(), counts_after=count(self.track),
                               queues_after=self.s5["qdiscs"]())
            publish(self.out / "network.json", self.report)

    def finish(self, journal, states, region_log, served):
        participants = {"courtyard-walker": "walker", "courtyard-operator": "operator"}
        sessions = {key: [] for key in HOST}
        joined = re.compile(r'session joined session=(\d+) who=([^ ]+).* transport="([^"]+)"')
        with region_log.open() as stream:
            for line in stream:
                match = joined.search(line)
                if match and match[2] in participants:
                    if match[3] != self.transport:
                        raise RuntimeError(f"gateway admitted {match[2]} over {match[3]}")
                    sessions[participants[match[2]]].append(match[1])
        if not all(sessions.values()) or set(sessions["walker"]) & set(sessions["operator"]):
            raise RuntimeError(f"missing distinct authenticated gateway sessions: {sessions}")
        assets = {}
        for line in served.read_text().splitlines():
            row = json.loads(line)
            path, digest = row["path"], row["sha256"]
            if path in assets and assets[path] != digest:
                raise RuntimeError(f"served body changed during trial: {path}")
            assets[path] = digest
        self.report.update(gateway_sessions=sessions, served_sha256=fingerprint(served), served_assets=assets)
        self.report.update(complete=True, journal_sha256=fingerprint(journal), states_sha256=fingerprint(states),
                           region_log_sha256=fingerprint(region_log))
        publish(self.out / "network.json", self.report)

