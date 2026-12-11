#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Run the shared route oracle on impaired loopback in a disposable Linux network namespace."""

import argparse
import asyncio
import ctypes
import hashlib
import json
import os
from pathlib import Path
import platform
import socket
import statistics
import subprocess
import sys
import tempfile
import time
from contextlib import ExitStack
from urllib.request import urlopen


WEB, ASSETS, WS, WT, DEBUG = 8765, 8766, 7878, 7879, 9222
SITE = f"http://127.0.0.1:{WEB}"
DEBUGGER = f"http://127.0.0.1:{DEBUG}"
GATEWAY = f"ws://127.0.0.1:{WS}"
SERVICES = [("tcp", (WEB, ASSETS), 2), ("tcp", (WS,), 3), ("udp", (WT,), 4)]


def run(*args, **kwargs):
    return subprocess.run(args, check=True, text=True, **kwargs)


def netem(services=SERVICES, seed=42):
    run("ip", "link", "set", "lo", "up")
    run("tc", "qdisc", "add", "dev", "lo", "root", "handle", "1:", "prio",
        "bands", "4", "priomap", *(["0"] * 16))
    for protocol, ports, band in services:
        settings = []
        if WEB in ports:
            settings = ["rate", "20mbit"]
        if WT in ports:
            settings = ["loss", "random", "2%"]
        run("tc", "qdisc", "add", "dev", "lo", "parent", f"1:{band}", "handle",
            f"{band}0:", "netem", "delay", "40ms", "10ms", *settings, "seed", str(seed))
        for port in ports:
            for direction in ("src_port", "dst_port"):
                run("tc", "filter", "add", "dev", "lo", "parent", "1:", "protocol", "ip",
                    "pref", str(band + 10), "flower", "ip_proto", protocol, direction, str(port),
                    "classid", f"1:{band}")


def qdiscs():
    return json.loads(run("tc", "-j", "-s", "qdisc", "show", "dev", "lo", capture_output=True).stdout)


def blackout():
    # Input hook runs after loopback netem so it drops in-flight delayed replies as well.
    filters = ["table inet visit_cut {", "chain cut {", "type filter hook input priority 0; policy accept;"]
    for protocol, ports, _ in SERVICES:
        for port in ports:
            for direction in ("sport", "dport"):
                filters.append(f"{protocol} {direction} {port} counter drop")
    run("nft", "-f", "-", input="\n".join([*filters, "}", "}"]))
    started = time.monotonic()
    time.sleep(2)
    counts = json.loads(run("nft", "-j", "list", "table", "inet", "visit_cut", capture_output=True).stdout)
    run("nft", "delete", "table", "inet", "visit_cut")
    drops = sum(expr["counter"]["packets"] for row in counts["nftables"]
                for expr in row.get("rule", {}).get("expr", []) if "counter" in expr)
    return {"duration_ms": round(1000 * (time.monotonic() - started)), "packets_dropped": drops}


def wait_http(url, proc):
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            raise RuntimeError(f"{proc.args[0]} exited with {proc.returncode}")
        try:
            with urlopen(url, timeout=1) as response:
                if response.status == 200:
                    return
        except OSError:
            pass
        time.sleep(.05)
    raise RuntimeError(f"service did not start at {url}")


def managed(stack, log, *args, **kwargs):
    stream = stack.enter_context(log.open("wb"))
    proc = subprocess.Popen(args, stdout=stream, stderr=subprocess.STDOUT, **kwargs)

    def stop():
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=4)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()

    stack.callback(stop)
    return proc


def start_browser(stack, args, tmp, profile, extra_args=(), *, software=True):
    driver = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] if software else ['--enable-gpu']
    chrome = managed(stack, args.output / f"chrome-{profile}.log", args.browser,
                     "--headless=new", "--no-sandbox", "--disable-dev-shm-usage",
                     "--disable-background-networking", "--no-first-run",
                     *driver,
                     "--window-size=640,480", f"--remote-debugging-port={DEBUG}",
                     "--remote-debugging-address=127.0.0.1", f"--user-data-dir={tmp / profile}",
                     *extra_args, "about:blank")
    wait_http(DEBUGGER + "/json/version", chrome)
    return chrome


def stop_browser(proc):
    with urlopen(DEBUGGER+'/json/version') as response:
        ws = json.load(response)['webSocketDebuggerUrl']
    # A normal shutdown flushes the Simple Cache and its index.
    subprocess.run(['node', '-e',
        'const s=new WebSocket(process.argv[1]);s.onopen=()=>s.send(JSON.stringify({id:1,method:"Browser.close"}));',
        ws], check=True, timeout=10, capture_output=True)
    if proc.wait(timeout=10) != 0:
        raise RuntimeError('Chromium did not shut down normally')


def handshake_samples():
    values = []
    for _ in range(8):
        t = time.monotonic()
        with socket.create_connection(("127.0.0.1", WEB), timeout=3):
            values.append(round((time.monotonic() - t) * 1000, 1))
    return values


def trial(args, world_state, credential, transport, cache, content_site):
    log = args.output / f"{transport}-{cache}.log"
    before = json.loads(world_state.read_text())["revision"] if world_state.exists() else 0
    deadline = time.monotonic() + 135
    cut = None
    start_queues = qdiscs()
    with ExitStack() as stack:
        proc = managed(stack, log, "node", args.source / "worlds/ville-paris/visit/route/check-shared-live.mjs",
                       DEBUGGER, SITE, GATEWAY, transport, content_site,
                       env={**os.environ, "OSAGE_VISIT_CREDENTIAL": credential, "OSAGE_VISIT_CACHE_STATE": cache})
        while proc.poll() is None:
            if time.monotonic() > deadline:
                raise TimeoutError(f"{transport} timed out")
            if cut is None and world_state.exists() and json.loads(world_state.read_text())["revision"] > before:
                cut = blackout()
            time.sleep(.005)
        if proc.returncode:
            raise RuntimeError(f"browser oracle failed; see {log}")
    if cut is None or not cut["packets_dropped"]:
        raise RuntimeError(f"{transport} did not exercise the network cut")
    browser = json.loads(log.read_text().splitlines()[-1])
    if browser["transport"] != transport or int(browser["confirmed"]["revision"]) != before + 1:
        raise RuntimeError("unexpected transport or revision")
    if (cache == "cold" and browser["assetBytes"] <= 0) or (cache == "warm" and browser["assetBytes"] != 0):
        raise RuntimeError(f"{transport} {cache} content transfer was {browser['assetBytes']} bytes")
    return {"transport": transport, "cache": cache, "cut": cut, "oracle": browser,
            "queues_before": start_queues, "queues_after": qdiscs()}


def file_digest(path):
    with path.open("rb") as src:
        return hashlib.file_digest(src, "sha256").hexdigest()


def isolate_network():
    # Create a fresh network namespace even on direct invocation of the internal entry point.
    previous = os.readlink("/proc/self/ns/net")
    if hasattr(os, "unshare"):
        os.unshare(os.CLONE_NEWNET)
    else:
        # Linux UAPI CLONE_NEWNET; Python added os.unshare() in 3.12.
        if ctypes.CDLL(None, use_errno=True).unshare(0x40000000) != 0:
            number = ctypes.get_errno()
            raise OSError(number, os.strerror(number))
    if os.readlink("/proc/self/ns/net") == previous or socket.if_nameindex() != [(1, "lo")]:
        raise RuntimeError("the S5 oracle needs its own network namespace")


def revision_store(directory, manifests):
    """Expose only the immutable inputs from the two local visits."""
    for manifest in manifests:
        if file_digest(manifest) != manifest.stem:
            raise ValueError(f"Invalid revision manifest {manifest}")
        paths = [Path("manifests") / manifest.name]
        for entry in json.loads(manifest.read_bytes())["files"].values():
            path = Path(entry["path"])
            if path.parent != Path("objects") or path.stem != entry["sha256"]:
                raise ValueError(f"Invalid object path in {manifest}")
            paths.append(path)
        for path in paths:
            source = manifest.parent.parent / path
            if file_digest(source) != path.stem:
                raise ValueError(f"Unexpected input bytes at {source}")
            dest = directory / path
            dest.parent.mkdir(exist_ok=True, parents=True)
            if not dest.exists():
                dest.symlink_to(source)
    return directory


def measure(args):
    isolate_network()
    netem()
    digest = hashlib.sha256(args.manifest.read_bytes()).hexdigest()
    addr = platform.uname()
    report = {"scene": "grenelle-ground", "manifest_sha256": digest,
              "kernel": addr.release, "machine": addr.node, "source_commit": run(
                  "git", "-C", args.source, "rev-parse", "HEAD", capture_output=True).stdout.strip(),
              "browser": run(args.browser, "--version", capture_output=True).stdout.strip(),
              "seed": 42, "runs": [], "complete": False}
    report["source_has_local_changes"] = bool(run(
        "git", "-C", args.source, "status", "--porcelain", capture_output=True).stdout)
    content_site = f"http://127.0.0.1:{ASSETS}" if args.split_content_origin else SITE
    report["scope"] = {
        "route": "cooked Grenelle ground route",
        "page_origin": SITE, "content_origin": content_site,
        "region_interest": None if args.static_replay else ("spatial" if args.spatial_interest else "public"),
        "fixed_walk_substeps": 2 if args.fixed_walk else None,
        "deadline_clock": args.deadline_clock, "long_walk": args.long_walk,
        "absolute_region_deadlines": args.absolute_region_deadlines,
        "confirmed_idle": args.confirmed_idle, "walk_start_stop": args.walk_start_stop,
        "join_ms": "from form submission to loaded visual; page navigation precedes this interval",
        "asset_bytes": "Chromium Resource Timing transferSize for manifests and objects",
        "udp_loss": "all gateway QUIC UDP packets, including stream and datagram packets",
        "contact_delay": "one initial contact resource held at the response boundary",
    }
    if args.tag_course:
        report["scope"]["tag_course_sha256"] = file_digest(args.tag_course)
        route = args.source / "worlds/ville-paris/visit/route"
        report["route_sources_sha256"] = {name: file_digest(route / name) for name in
                                          ("client.js", "route.html", "shared.js", "tag.js", "tag-view.js")}
        report["tag_probe_sha256"] = file_digest(Path(__file__).with_name("check-tag-live.mjs"))
    if args.prediction or args.prediction_baseline:
        route = args.source / "worlds/ville-paris/visit/route"
        report["scope"]["walk_worker"] = args.walk_worker
        if args.walk_worker:
            report["worker_bundle_sha256"] = file_digest(args.source / "bench/out/walk-worker/check-worker.bundle.js")
        report["route_sources_sha256"] = {
            name: file_digest(route / name) for name in ("client.js", "walker.js", "shared.js", "prediction.js", "walk-thread.js", "walk-worker.js", "check-worker-entry.js")
            if (route / name).is_file()}
        report["walking_probe_sha256"] = file_digest(Path(__file__).with_name("check-prediction.mjs"))
        report["scope"]["walking"] = "trusted key events on the ordinary route; server and browser clocks on one host"
    receipt = args.output / "receipt.json"
    try:
        with tempfile.TemporaryDirectory() as tmp, ExitStack() as stack:
            tmp = Path(tmp)
            world_state = tmp / "authority.json"
            content_dir = args.manifest.parent.parent
            if args.replace_with:
                if args.replace_with.stem == digest:
                    raise ValueError("The replacement must have a distinct content revision")
                content_dir = revision_store(tmp / "public", (args.manifest, args.replace_with))
            http_host = args.source / "worlds/ville-paris/serve-visit.py"
            site_content = [] if args.split_content_origin else ["--content-dir", content_dir]
            site_proc = managed(stack, args.output / "site.log", sys.executable, http_host,
                                "--port", str(WEB), *site_content,
                                "--state-file", tmp / "http.json")
            wait_http(SITE + "/route.html", site_proc)
            if args.split_content_origin:
                assets = managed(stack, args.output / "assets.log", sys.executable, http_host,
                                 "--port", str(ASSETS), "--content-dir", content_dir,
                                 "--allow-content-origin", SITE, "--state-file", tmp / "assets-state.json")
                wait_http(f"{content_site}/manifests/{digest}.json", assets)
            if args.static_replay:
                start_browser(stack, args, tmp, "static")
                check = args.source / "worlds/ville-paris/visit/route/check-static-replay.mjs"
                result = run("node", check, DEBUGGER, SITE, f"{content_site}/manifests/{digest}.json",
                             capture_output=True, timeout=150)
                report["runs"].append(json.loads(result.stdout))
                report["complete"] = True
                return

            # Cargo may replace target executables between the first join and a
            # region restart. Hash and run the same private copies in every trial.
            binaries = Path(stack.enter_context(tempfile.TemporaryDirectory(dir=args.output, prefix=".executables-")))
            names = ["paris-server", "osage-dev-credential"]
            if args.observers:
                names.extend(("ville-paris", "osage-agent-mcp"))
            run("cp", "--reflink=auto", "--", *(args.bin_dir / name for name in names), binaries)
            report["server_binary_sha256"] = file_digest(binaries / "paris-server")
            def start_region(manifest, log):
                tag_args = ["--visit-tag-course", args.tag_course, "--visit-tag-store", tmp / "sport.json"] if args.tag_course else []
                server = managed(stack, log, binaries / "paris-server", *tag_args,
                                 *(["--visit-spatial-interest"] if args.spatial_interest else []),
                                 *(["--visit-fixed-walk"] if args.fixed_walk else []),
                                 *(["--visit-absolute-deadlines"] if args.absolute_region_deadlines else []),
                                 "--visit-manifest", manifest, "--content-url", content_site+"/",
                                 *([] if args.tag_course else ["--visit-door-store", world_state]), "--trust-dev-issuer",
                                 "--listen", f"127.0.0.1:{WS}", "--webtransport", f"127.0.0.1:{WT}")
                wait_http(f"http://127.0.0.1:{WS}/.well-known/osage/webtransport", server)
                return server

            current = args.manifest
            server = start_region(current, args.output / "gateway.log")
            credential = run(binaries / "osage-dev-credential", "s5-writer", "A2", "osage-paris", "60",
                             capture_output=True).stdout.strip()
            compare = None
            if args.observers:
                report["observer_binary_sha256"] = {name: file_digest(binaries / name)
                                                    for name in ("ville-paris", "osage-agent-mcp")}
                grant = subprocess.run([binaries / "osage-agent-mcp", "delegate", "--world", GATEWAY,
                                        "--credential", credential], capture_output=True, text=True, timeout=30)
                if grant.returncode or not grant.stdout.strip():
                    raise RuntimeError("The S5 gateway did not issue an observer delegation")
                sys.path.insert(0, str(args.source / "worlds/ville-paris"))
                from visit_observers import observe
                runner = stack.enter_context(asyncio.Runner())
                observers = observe(binaries, GATEWAY, grant.stdout.strip())
                compare = runner.run(observers.__aenter__())
                stack.callback(lambda: runner.run(observers.__aexit__(None, None, None)))
            values = handshake_samples()
            report["tcp_handshake_ms"] = {"samples": values, "median": statistics.median(values)}
            for transport in ("websocket", "webtransport"):
                with ExitStack() as browser_stack:
                    start_browser(browser_stack, args, tmp, transport)
                    if args.tag_course:
                        probe = Path(__file__).with_name("check-tag-live.mjs")
                        peer = run(binaries / "osage-dev-credential", "sport-peer-"+transport, "A2", "osage-paris", "60",
                                   capture_output=True).stdout.strip()
                        gates = len(json.loads(args.tag_course.read_text())["gates"])
                        log_path = args.output / (transport+"-tag.log")
                        with log_path.open("w") as stream:
                            run("node", probe, DEBUGGER, SITE, GATEWAY, transport, str(gates),
                                stdout=stream, stderr=subprocess.STDOUT, timeout=180,
                                env={**os.environ, "OSAGE_VISIT_CREDENTIAL": credential, "OSAGE_TAG_PEER": peer})
                        report["runs"].append(json.loads(log_path.read_text().splitlines()[-1]))
                        receipt.write_text(json.dumps(report, indent=2)+"\n")
                        continue
                    if args.prediction or args.prediction_baseline:
                        marker = tmp / (transport + "-moving")
                        log = args.output / (transport + "-prediction.log")
                        samples = args.output / (transport + "-poses.json")
                        walking = "sustained" if args.sustained_recovery else "controlled"
                        proc = managed(browser_stack, log, "node", Path(__file__).with_name("check-prediction.mjs"),
                                       DEBUGGER, SITE, GATEWAY, transport, digest, marker, samples,
                                       "baseline" if args.prediction_baseline else walking,
                                       *(["--worker"] if args.walk_worker else []),
                                       *(["--worker-checks"] if args.worker_checks or args.walk_worker else []),
                                       *(["--start-stop"] if args.walk_start_stop else []),
                                       *(["--confirmed-idle"] if args.confirmed_idle else []),
                                       *(["--deadline-clock"] if args.deadline_clock else []),
                                       *(["--long-walk"] if args.long_walk else []),
                                       env={**os.environ, "OSAGE_VISIT_CREDENTIAL": credential})
                        limit = time.monotonic() + 90
                        while not marker.exists():
                            if proc.poll() is not None or time.monotonic() > limit:
                                raise RuntimeError(f"Browser walking input failed; see {log}")
                            time.sleep(.02)
                        cut = blackout()
                        Path(str(marker) + ".restored").touch()
                        if proc.wait(timeout=45) or not cut["packets_dropped"]:
                            raise RuntimeError(f"Browser walking recovery failed; see {log}")
                        report["runs"].append(dict(oracle=json.loads(log.read_text()), cut=cut,
                                                   queues=qdiscs(), samples_sha256=file_digest(samples)))
                        receipt.write_text(json.dumps(report, indent=2) + "\n")
                        continue
                    if args.replace_with:
                        replacement = args.replace_with if current == args.manifest else args.manifest
                        old_visual = json.loads(current.read_text())["files"]["visual"]["path"]
                        marker = tmp / f"{transport}-pending"
                        test_log = args.output / f"{transport}-revision.log"
                        proc = managed(browser_stack, test_log, "node", args.source / "worlds/ville-paris/visit/route/check-revision.mjs",
                                       DEBUGGER, SITE, GATEWAY, transport, current.stem, replacement.stem,
                                       f"{content_site}/{old_visual}", marker,
                                       env={**os.environ, "OSAGE_VISIT_CREDENTIAL": credential})
                        limit = time.monotonic() + 60
                        while not marker.exists():
                            if proc.poll() is not None or time.monotonic() > limit:
                                raise RuntimeError(f"Old visual request did not start; see {test_log}")
                            time.sleep(.05)
                        server.terminate()
                        server.wait(timeout=10)
                        current = replacement
                        server = start_region(current, args.output / f"{transport}-replacement-gateway.log")
                        if proc.wait(timeout=110):
                            raise RuntimeError(f"Revision replacement failed; see {test_log}")
                        report["runs"].append(json.loads(test_log.read_text().splitlines()[-1]))
                        receipt.write_text(json.dumps(report, indent=2) + "\n")
                        continue
                    if args.graphics:
                        viewer = run(binaries / "osage-dev-credential", "s5-viewer", "A2", "osage-paris", "60",
                                     capture_output=True).stdout.strip()
                        entry = json.loads(args.manifest.read_text())["files"]["door"]
                        door = json.loads((args.manifest.parent.parent / entry["path"]).read_bytes())
                        probe = args.source / "worlds/ville-paris/visit/route/check-graphics.mjs"
                        result = run("node", probe, DEBUGGER, SITE, GATEWAY, transport, digest, str(door["angle_deg"]),
                                     env={**os.environ, "OSAGE_VISIT_CREDENTIAL": credential, "OSAGE_GRAPHICS_VIEWER": viewer},
                                     capture_output=True, timeout=180)
                        report["runs"].append(json.loads(result.stdout))
                        receipt.write_text(json.dumps(report, indent=2) + "\n")
                        continue
                    if args.content_only:
                        entry = json.loads(args.manifest.read_text())["files"]["contact"]
                        for fault in ("delay", "corrupt"):
                            probe = Path(__file__).with_name("check-s5-content.mjs")
                            result = run("node", probe, DEBUGGER, SITE, GATEWAY, transport, f"{content_site}/{entry['path']}",
                                         fault, capture_output=True, timeout=80)
                            report["runs"].append(json.loads(result.stdout))
                            receipt.write_text(json.dumps(report, indent=2) + "\n")
                        continue
                    for cache in ("cold", "warm"):
                        row = trial(args, world_state, credential, transport, cache, content_site)
                        if row["oracle"]["confirmed"]["manifest"] != digest:
                            raise RuntimeError(f"{transport} {cache} loaded a different manifest")
                        if report["runs"]:
                            reference = report["runs"][0]["oracle"]["walk"]
                            for field in ("input_sha256", "trace_sha256"):
                                if row["oracle"]["walk"][field] != reference[field]:
                                    raise RuntimeError(f"{transport} {cache} walk differs at {field}")
                        if compare:
                            row.update(runner.run(compare(row["oracle"])))
                        report["runs"].append(row)
                        receipt.write_text(json.dumps(report, indent=2) + "\n")
            report["complete"] = True
    except Exception as err:
        report["error"] = str(err)
        if isinstance(err, subprocess.CalledProcessError) and err.stderr:
            report["stderr"] = err.stderr
        raise
    finally:
        head = subprocess.run(["git", "-C", args.source, "rev-parse", "HEAD"], capture_output=True, text=True)
        status = subprocess.run(["git", "-C", args.source, "status", "--porcelain"], capture_output=True, text=True)
        report["source_commit_at_exit"] = head.stdout.strip() if head.returncode == 0 else None
        report["source_has_local_changes_at_exit"] = bool(status.stdout) if status.returncode == 0 else None
        receipt.write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("source", "manifest", "output"):
        parser.add_argument("--"+name, required=True, type=lambda path: Path(path).resolve())
    parser.add_argument("--bin-dir", type=lambda p: Path(p).resolve(), help="Built executables for the live region")
    parser.add_argument("--browser", default="chromium", help="Chromium executable name or path (e.g. google-chrome)")
    parser.add_argument("--spatial-interest", action="store_true", help="Use the scoped Paris replication policy")
    parser.add_argument("--absolute-region-deadlines", action="store_true",
                        help="Use the experimental absolute region clock with fixed walking")
    parser.add_argument("--deadline-clock", action="store_true", help="try a phase-corrected 60 Hz input timer")
    parser.add_argument("--walk-worker", action="store_true", help="Exercise the worker-owned session and capsule on the shared route")
    parser.add_argument("--worker-checks", action="store_true", help="Add the stall and visibility control to the ordinary producer")
    parser.add_argument("--long-walk", action="store_true", help="measure two eight-second walks before the cut")
    parser.add_argument("--walk-start-stop", action="store_true", help="exercise an intermediate stop and restart in the live prediction trial")
    parser.add_argument("--confirmed-idle", action="store_true", help="try suppression of stable acknowledged neutral inputs in the browser")
    parser.add_argument("--fixed-walk", action="store_true", help="Run two 60 Hz Paris walking substeps per live region tick")
    parser.add_argument("--sustained-recovery", action="store_true",
                        help="Keep walking until 60 distinct post-recovery poses arrive in a prediction trial")
    parser.add_argument("--split-content-origin", action="store_true", help="Serve immutable assets on a separate HTTP origin")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--tag-course", type=lambda p: Path(p).resolve(), help="Exercise sporting feedback and receipt recovery in Chromium")
    mode.add_argument("--static-replay", action="store_true", help="Walk a pinned manifest without starting a gateway or region")
    mode.add_argument("--prediction-baseline", action="store_true", help="Measure the camera-only implementation supplied by --source")
    mode.add_argument("--prediction", action="store_true", help="Exercise the controlled browser walker and network recovery")
    mode.add_argument("--content-only", action="store_true", help="Run contact delay and integrity cases")
    mode.add_argument("--replace-with", type=lambda p: Path(p).resolve(), metavar="MANIFEST",
                      help="Replace the live region while its visual is in flight, then rejoin")
    mode.add_argument("--graphics", action="store_true", help="Recover a live browser scene after graphics loss and cache eviction")
    mode.add_argument("--observers", action="store_true", help="Compare each browser visit with native and MCP observers")
    parser.add_argument("--inside", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if not args.static_replay and not args.bin_dir:
        parser.error("--bin-dir is required for live visits")
    if args.deadline_clock:
        client = args.source / "worlds/ville-paris/visit/route/client.js"
        if "function scheduleDeadline()" not in client.read_text():
            parser.error("--deadline-clock needs the experimental browser source (commit 16cd4f3) in --source")
    if args.long_walk and not args.walk_start_stop:
        parser.error("--long-walk requires --walk-start-stop")
    if (args.walk_worker or args.worker_checks or args.deadline_clock or args.sustained_recovery or args.walk_start_stop or args.confirmed_idle) and not args.prediction:
        parser.error("the walk timing options require --prediction")
    if args.absolute_region_deadlines and not args.fixed_walk:
        parser.error("--absolute-region-deadlines requires --fixed-walk")
    if args.static_replay and args.fixed_walk:
        parser.error("--fixed-walk requires a live region")
    if args.inside:
        measure(args)
    else:
        args.output.mkdir(parents=True, exist_ok=True)
        run("unshare", "--user", "--map-root-user", sys.executable, __file__, *sys.argv[1:], "--inside")
