#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Open and close the mapped courtyard threshold using authenticated ordinary visit clients."""
import argparse
from contextlib import ExitStack
import hashlib
from http.server import ThreadingHTTPServer
import json
import math
import os
from pathlib import Path
import runpy
import subprocess
import sys

from tempfile import TemporaryDirectory
from threading import Lock, Thread
from urllib.parse import urlsplit

from courtyard_door_network import DoorNetwork

HERE = Path(__file__).resolve().parent
S5 = runpy.run_path(str(HERE / "visit/route/check-s5.py"))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_button_timing(timing, record, writes):
    """Match rendered instructions, replies and accepted writes on the writer's clock."""
    clicks = timing["clicks"]
    assert len(clicks) == len(record["responses"]) == len(record["receipts"]) == len(writes)
    assert len(clicks) in (2, 42) and all(a < b for a, b in zip(clicks, clicks[1:]))
    if len(clicks) == 42:
        assert timing["arms"] == [False, True, True, False, True, False, False, True] * 5
    for i, (start, receipt, write, response) in enumerate(zip(clicks, record["receipts"], writes, record["responses"])):
        end = clicks[i+1] if i+1 < len(clicks) else math.inf
        paints = sorted((p for p in timing["paints"] if start <= p["atUnixMs"] < end),
                        key=lambda p: p["atUnixMs"])
        expected = "door-close" if write["desired"] else "door-open"
        assert [p["label"] for p in paints] in ([expected], ["door-pending", expected])
        assert all(p["width"] > 0 and p["height"] > 0 for p in paints)
        assert write["accepted"] and write["sequence"] == int(receipt["id"])
        assert receipt["status"] == 1 and receipt["open"] == write["desired"]
        assert start <= receipt["atUnixMs"] < end
        assert response["revision"] == receipt["revision"] == str(write["revision"])
        if i >= 2:
            assert response["yieldRequested"] == timing["arms"][i-2]
        panel = next(p for p in timing["panels"] if p["revision"] == str(i+1) and p["atUnixMs"] >= start)
        assert panel["atUnixMs"] < end
        assert math.isclose(response["panelSubmittedMs"], panel["atUnixMs"] - start, abs_tol=.001)
        assert response["firstCallbackDraws"] == timing["callbacks"][i]["draws"]
        assert response["clickUnixMs"] == start and response["firstLabel"] == paints[0]["label"]
        for field, stamp in (("authorityMs", receipt), ("firstVisibleMs", paints[0]), ("readyMs", paints[-1])):
            assert math.isclose(response[field], stamp["atUnixMs"] - start, abs_tol=.001)


def button_summary(responses):
    """Include every assigned click, even when a new scene revision cancelled the yield."""
    summary = {}
    for enabled in (False, True):
        group = [r for r in responses[2:] if r["yieldRequested"] is enabled]
        assert len(group) == 20 and sum(int(r["revision"]) % 2 for r in group) == 10
        row = dict(clicks=len(group), pending=sum(r["firstLabel"] == "door-pending" for r in group),
                   no_draw=sum(r["firstCallbackDraws"] == 0 for r in group))
        for key in ("firstVisibleMs", "readyMs", "authorityMs", "panelSubmittedMs"):
            values = sorted(r[key] for r in group)
            row[key] = dict(median=(values[9]+values[10])/2, p95=values[18], worst=values[-1])
        summary["yield" if enabled else "control"] = row
    return summary


def check_remote_draws(changes, record, writes, spec):
    """Match by revision. A different socket can see the component before the writer gets its receipt."""
    operator = record["witness"]
    assert record["operatorSession"] == operator["session"] != record["session"]
    assert len(changes) == len(writes) == len(record["receipts"]) == 4
    assert len(record["history"]) == len(operator["history"]) == 5
    results = []
    for revision, (row, write, answer) in enumerate(zip(changes, writes, record["receipts"]), 1):
        draw, replica = row["draw"], row["replica"]
        assert replica == record["history"][revision] and answer == row["answer"]
        assert write["accepted"] and write["expected"] == revision - 1
        assert write["revision"] == revision and write["sequence"] == int(answer["id"])
        assert answer["status"] == 1 and answer["open"] == write["desired"]
        assert answer["revision"] == draw["revision"] == str(revision)
        for state in (replica, operator["history"][revision]):
            assert state["entity"] == record["entity"] and state["id"] == spec["id"]
            assert state["revision"] == str(revision) and state["open"] == write["desired"]
            assert state["owner"] == write["owner_region"] and int(state["epoch"]) == write["owner_epoch"]
        assert math.dist(draw["hinge"], spec["hinge"]) < .001
        assert abs(draw["angle"] - (spec["angle_deg"] if write["desired"] else 0)) < .001
        pose = draw["pose"]
        error = math.dist(draw["eye"], (pose["x"], pose["y"] + 1.65, pose["z"]))
        assert error < .06 and draw["atUnixMs"] >= replica["atUnixMs"]
        results.append(dict(revision=revision, applied=int(pose["applied"]), eye_error_m=error,
                            replica_to_draw_ms=draw["atUnixMs"] - replica["atUnixMs"],
                            receipt_minus_replica_ms=answer["atUnixMs"] - replica["atUnixMs"]))
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("built_root", "server", "manifest", "output"):
        parser.add_argument(key, type=lambda value: Path(value).resolve())
    trial = parser.add_mutually_exclusive_group()
    trial.add_argument("--button-timing", action="store_true", help="compare 20 control and 20 yielded door responses after the ordinary pair")
    trial.add_argument("--collision", choices=("page", "worker"), help="measure physical door contacts and region acknowledgements")
    trial.add_argument("--live-audio", action="store_true", help="capture the remote and local worklet outputs at the passage")
    trial.add_argument("--nearby-audio", action="store_true", help="capture nearby-player footsteps with a stationary listener")
    trial.add_argument("--browser-guidance", action="store_true", help="walk from spawn by following only the visible courtyard arrow")
    trial.add_argument("--pair-guidance", action="store_true", help="walk the visible arrow in one browser while a second player operates the door from spawn")
    parser.add_argument("--observed-recovery", action="store_true",
                        help="enable observed recovery for the walker and operate the door from the other visit")
    parser.add_argument("--s5", choices=("websocket", "webtransport"),
                        help="impair two authenticated clients and cut only the visitor pressing against the leaf")
    parser.add_argument("--walk-send", choices=("two-packets", "paced-suffix", "paced-full-prefix", "admitted-prefix"), help="select the S5 walker’s bounded resend policy")
    parser.add_argument("--walk-admission-hint", action="store_true",
                        help="include the server hint when running an ordinary S5 sender control")
    parser.add_argument("--private-opening", action="store_true",
                        help="observe controller-only openings on spatial S5 page WebTransport")
    parser.add_argument("--moving-operator", action="store_true",
                        help="walk the second client to the street side and move during the return")
    parser.add_argument("--operator-quality", choices=("default", "motion", "fixed"),
                        help="record the moving operator's drawing buffer at the selected resolution")
    parser.add_argument("--browser", default="chromium")
    parser.add_argument("--inside", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.observed_recovery and (not args.collision or args.s5):
        parser.error("--observed-recovery requires a local --collision page or worker trial")
    if args.operator_quality and not args.moving_operator:
        parser.error("--operator-quality requires --moving-operator")
    if args.moving_operator and not args.private_opening:
        parser.error("--moving-operator requires --private-opening")
    if args.private_opening and (args.s5 != "webtransport" or args.collision != "page"):
        parser.error("--private-opening requires --s5 webtransport --collision page")
    if args.s5 and not args.collision:
        parser.error("--s5 requires --collision page or worker")
    if (args.walk_send or args.walk_admission_hint) and not args.s5:
        parser.error("--walk-send requires an S5 collision trial")
    if not args.inside:
        subprocess.run(["unshare", "--user", "--map-root-user", sys.executable, __file__, *sys.argv[1:], "--inside"], check=True)
        return
    S5["isolate_network"]()
    if args.s5:
        S5["netem"]()
    else:
        subprocess.run(["ip", "link", "set", "lo", "up"], check=True)
    args.output.mkdir(parents=True, exist_ok=True)
    assert args.manifest.stem == sha(args.manifest)
    files = json.loads(args.manifest.read_bytes())["files"]
    store = args.manifest.parents[1]
    acoustic = json.loads((store / files["doorAcoustics"]["path"]).read_bytes())
    door_role = json.loads((store / files["door"]["path"]).read_bytes())
    assert acoustic["door_sha256"] == files["door"]["sha256"] and acoustic["door_id"] == door_role["id"]
    region_name = "courtyard"
    network = DoorNetwork(S5, args.output, args.s5, args.server, args.manifest) if args.s5 else None
    with TemporaryDirectory() as stage, ExitStack() as stack:
        tmp = Path(stage)
        if args.live_audio or args.collision or args.nearby_audio or args.browser_guidance:
            # AudioWorklet's module fetches can live outside the page CDP target.
            # Record the exact HTTP bodies at the ordinary authenticated visit's asset host.
            os.environ["OSAGE_VISIT_BUILT_ROOT"] = str(args.built_root)
            ordinary = runpy.run_path(str(HERE / "serve-visit.py"))
            delivered = stack.enter_context((args.output / ("nearby-served.ndjson" if args.nearby_audio else "live-served.ndjson")).open("w"))
            log_lock = Lock()

            class Observed(ordinary["Handler"]):
                def send_bytes(self, data, mime, *rest, **kwargs):
                    path = urlsplit(self.path).path
                    if path.endswith((".js", ".wasm")):
                        row = dict(path=path, bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
                        with log_lock:
                            delivered.write(json.dumps(row) + "\n")
                            delivered.flush()
                    return super().send_bytes(data, mime, *rest, **kwargs)

                def log_message(self, *args):
                    pass

            http = stack.enter_context(ThreadingHTTPServer(("127.0.0.1", S5["WEB"]), Observed))
            http.content_dir = store
            http.door = ordinary["Door"](tmp / "http-door.json")
            Thread(target=http.serve_forever, daemon=True).start()
            stack.callback(http.shutdown)
        else:
            host = S5["managed"](stack, args.output / "host.log", sys.executable, HERE / "serve-visit.py",
                                  "--port", str(S5["WEB"]), "--content-dir", args.manifest.parents[1],
                                  env=dict(os.environ, OSAGE_VISIT_BUILT_ROOT=str(args.built_root)))
            S5["wait_http"](S5["SITE"]+"/route.html", host)
        ledger, journal = tmp / "ids", tmp / "door.json"
        server = args.server
        if network:
            server = tmp / "paris-server"
            subprocess.run(["cp", "--reflink=auto", "--", args.server, server], check=True)
            if network.report["server_sha256"] != sha(server):
                raise RuntimeError("server changed during staging")
        flags = [server, "--visit-manifest", args.manifest, "--content-url", S5["SITE"]+"/"]
        subprocess.run([*flags,"--create-entity-id-ledger",ledger,"1000","32"], check=True, capture_output=True)
        bind = "0.0.0.0" if network else "127.0.0.1"
        region_env = os.environ.copy()
        if network:
            baseline_log = region_env.get("RUST_LOG") or "info"
            region_env.update(RUST_LOG=f"{baseline_log},osage_door_motion=trace,osage_server::gateway=info", NO_COLOR="1")
            network.report["region_log_filter"] = region_env["RUST_LOG"]
        advisory = ["--visit-walk-admission-hint"] if args.walk_admission_hint or args.walk_send == "admitted-prefix" else []
        if args.private_opening:
            advisory = ["--visit-walk-admission-hint", "--visit-spatial-interest", "--visit-private-opening"]
            network.report["private_opening"] = True
        region = S5["managed"](stack, args.output/"region.log", *flags, "--visit-fixed-walk", *advisory, "--trust-dev-issuer",
                               "--entity-id-ledger", ledger, "--visit-door-store", journal, "--door-region", region_name,
                               "--visit-bollard-store", tmp/"bollard.json", "--webtransport", f"{bind}:{S5['WT']}" if network else "off",
                               "--listen", f"{bind}:{S5['WS']}", env=region_env)
        if network:
            if advisory:
                network.report["walk_admission_hint"] = True
            network.report["walker_send_query"] = args.walk_send
            network.ready(stack, region)
        principals = ["courtyard-walker","courtyard-operator"] if network else ["courtyard-writer","courtyard-reader"]
        creds = [subprocess.check_output([args.built_root/"target/debug/osage-dev-credential",p,"A1","osage-paris","60"],
                                          text=True).strip() for p in principals]
        browser = S5["start_browser"](stack, args, tmp, "door",
                                      ["--mute-audio", "--disable-audio-output"] if args.live_audio else [])
        nearby_debugger = S5["DEBUGGER"]
        if args.nearby_audio or args.pair_guidance or args.moving_operator:
            nearby_port = 9223
            nearby_debugger = f"http://127.0.0.1:{nearby_port}"
            second = S5["managed"](stack, args.output / "chrome-nearby-walker.log", args.browser,
                "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--disable-background-networking",
                "--no-first-run", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=640,480",
                f"--remote-debugging-port={nearby_port}", "--remote-debugging-address=127.0.0.1",
                f"--user-data-dir={tmp / ('pair-player' if args.pair_guidance else 'nearby-walker')}", "about:blank")
            S5["wait_http"](nearby_debugger + "/json/version", second)
        probe = HERE / ("visit/route/check-nearby-audio.mjs" if args.nearby_audio else "visit/route/check-courtyard-pair-guidance.mjs" if args.pair_guidance else "visit/route/check-courtyard-arrow.mjs" if args.browser_guidance else "visit/route/check-courtyard-door.mjs")
        probe_sha = sha(probe)
        env = dict(os.environ, OSAGE_BUTTON_TIMING="1" if args.button_timing else "", OSAGE_SCOPE_CREDS=json.dumps(creds), OSAGE_DOOR_COLLISION=args.collision or "",
                   OSAGE_DOOR_RECOVERY="1" if args.observed_recovery else "",
                   OSAGE_LIVE_DOOR_AUDIO=str(args.built_root) if args.live_audio else "")
        walker_gateway = network.gateway("walker") if network else S5["GATEWAY"]
        probe_args = [S5["DEBUGGER"], S5["SITE"], walker_gateway, args.manifest, args.output, region_name]
        if args.pair_guidance:
            subprocess.run(["node", probe, *probe_args[:5], nearby_debugger, walker_gateway], timeout=240, check=True, env=env)
            assert region.poll() is None
            S5["stop_browser"](browser)
            record = json.loads((args.output / "courtyard-pair-guidance.json").read_bytes())
            record.update(server_sha256=sha(server), manifest_sha256=sha(args.manifest),
                          browser=subprocess.check_output([args.browser,"--version"],text=True).strip(), probe_sha256=probe_sha)
            (args.output/"courtyard-pair-guidance.json").write_text(json.dumps(record,indent=2)+"\n")
            print(f"Paired courtyard guidance walk completed after {record['elapsed_ms']} ms.")
            return
        if args.browser_guidance:
            subprocess.run(["node", probe, *probe_args[:5]], timeout=180, check=True, env=env)
            assert region.poll() is None
            S5["stop_browser"](browser)
            record = json.loads((args.output / "courtyard-arrow.json").read_bytes())
            record.update(server_sha256=sha(server), manifest_sha256=sha(args.manifest),
                          browser=subprocess.check_output([args.browser,"--version"],text=True).strip(),
                          probe_sha256=probe_sha)
            (args.output/"courtyard-arrow.json").write_text(json.dumps(record,indent=2)+"\n")
            print(f"Courtyard arrow walk arrived after {record['elapsed_ms']} ms.")
            return
        if args.nearby_audio:
            subprocess.run(["node", probe, S5["DEBUGGER"], nearby_debugger, S5["SITE"], walker_gateway, args.manifest, args.output],
                           timeout=180, check=True, env=env)
            assert region.poll() is None
            S5["stop_browser"](browser)
            record = json.loads((args.output / "nearby-audio.json").read_bytes())
            served = [json.loads(line) for line in (args.output / "nearby-served.ndjson").read_text().splitlines()]
            record.update(server_sha256=sha(server), manifest_sha256=sha(args.manifest),
                          served_sources=served, browser=subprocess.check_output([args.browser,"--version"],text=True).strip())
            (args.output/"nearby-audio.json").write_text(json.dumps(record,indent=2)+"\n")
            print(f"Nearby audio captured: {record.get('remote_strikes', 0)} remote strikes.")
            return
        if network:
            env.update(OSAGE_DOOR_NETWORK=args.collision, OSAGE_DOOR_TRANSPORT=args.s5,
                       OSAGE_OPERATOR_GATEWAY=network.gateway("operator"), OSAGE_WALK_SEND=args.walk_send or "")
            env["OSAGE_DOOR_PRIVATE_OPENING"] = "1" if args.private_opening else "0"
            env.pop("OSAGE_MOVING_OPERATOR_DEBUGGER", None)
            env.pop("OSAGE_OPERATOR_QUALITY", None)
            if args.operator_quality:
                network.report["operator_quality"] = args.operator_quality
                env["OSAGE_OPERATOR_QUALITY"] = args.operator_quality
            if args.moving_operator:
                env["OSAGE_MOVING_OPERATOR_DEBUGGER"] = nearby_debugger
                network.report["moving_operator"] = True
            network.run(stack, probe, probe_args, env, journal)
        else:
            subprocess.run(["node", probe, *probe_args], timeout=540 if args.button_timing else 360, check=True, env=env)
        assert region.poll() is None
        S5["stop_browser"](browser)
        record = json.loads((args.output / ("network-client.json" if network else "page-states.json")).read_bytes())
        persisted = json.loads(journal.read_bytes())
        assert bytes(persisted["manifest_sha256"]).hex()==args.manifest.stem and persisted["owner"]==region_name
        door = persisted["door"]
        final_revision = 42 if args.button_timing else 6 if args.live_audio else (4 if args.collision else 2)
        assert str(door["identity"]["entity"])==record["entity"] and door["revision"]==final_revision and not door["open"]
        principal = principals[1] if network or args.observed_recovery else principals[0]
        assert list(door["writers"])==[principal]
        incarnations = list(door["writers"][principal].values())
        assert len(incarnations)==1
        assert [(r["sequence"],r["revision"],r["desired"],r["accepted"]) for r in incarnations[0]]==[
            (r,r,r%2==1,True) for r in range(1,final_revision+1)]
        if not (network or args.collision or args.live_audio):
            timing = args.output / "door-timing.json"
            check_button_timing(json.loads(timing.read_bytes()), record, incarnations[0])
            record.update(door_timing_sha256=sha(timing))
            if args.button_timing:
                record["button_summary"] = button_summary(record["responses"])
                print(json.dumps(record["button_summary"]))
        if args.observed_recovery:
            changes = args.output / "door-recovery.json"
            record.update(recovery_sha256=sha(changes),
                          observed_recovery=check_remote_draws(json.loads(changes.read_bytes()), record,
                                                                incarnations[0], door_role))
        (args.output/"journal.json").write_bytes(journal.read_bytes())
        record.update(server_sha256=sha(server),journal_sha256=sha(journal),probe_sha256=probe_sha,
                      browser=subprocess.check_output([args.browser,"--version"],text=True).strip())
        if args.collision and not network:
            proof = json.loads((args.output / "door-contact.json").read_bytes())
            served = map(json.loads, (args.output / "live-served.ndjson").read_text().splitlines())
            assets = {row["path"]: row["sha256"] for row in served}
            script, key = ("prediction.js", "predictor_sha256") if args.collision == "page" else ("walk-worker.bundle.js", "worker_sha256")
            assert proof["observer"][key] == assets["/route/" + script]
            record.update(contact_sha256=sha(args.output / "door-contact.json"),
                          movement_wasm_sha256=assets["/route/bollard-motion.wasm"],
                          prediction_script_sha256=proof["observer"][key])
        if args.live_audio:
            subprocess.run(["node", probe.with_name("live-door-audio.mjs"), args.output], check=True)
            audio = json.loads((args.output / "live-audio.json").read_bytes())
            assert audio["manifest_sha256"] == args.manifest.stem
            required_flags = ["--use-angle=swiftshader", "--mute-audio", "--disable-audio-output"]
            assert set(required_flags) <= set(browser.args)
            record.update(audio_backend_flags=required_flags, live_audio_sha256=sha(args.output / "live-audio.json"),
                          live_bands_sha256=sha(args.output / "live-bands.json"))
        (args.output/"door-states.json").write_text(json.dumps(record,indent=2)+"\n")
        if network:
            region.terminate()
            region.wait(timeout=5)
            network.report.update(launcher_sha256=sha(Path(__file__)), s5_profile_sha256=sha(HERE / "visit/route/check-s5.py"))
            network.finish(journal, args.output / "door-states.json", args.output / "region.log",
                           args.output / "live-served.ndjson")
        print(f"Two clients confirmed door {record['entity']} through closed revision {final_revision}.")


if __name__=="__main__":
    main()
