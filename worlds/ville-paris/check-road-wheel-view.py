#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Replay Paris wheel witnesses against the visible GLB and save software-rendered views."""

import argparse
from contextlib import ExitStack
from functools import partial
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import tempfile
import threading


HERE = Path(__file__).resolve().parent


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_object(manifest, role):
    record = manifest["files"][role]
    path = Path(record["path"])
    if path.parent != Path("objects") or path.stem != record["sha256"]:
        raise ValueError(f"{role}: expected a local, hash-addressed object")
    return path, record


def load_manifest(path):
    raw = path.read_bytes()
    if digest(raw) != path.stem:
        raise ValueError("incorrect manifest digest")
    manifest = json.loads(raw)
    inputs = {}
    for role in ("visual", "contact", "roadVehicle"):
        relative, record = read_object(manifest, role)
        data = (path.parents[1] / relative).read_bytes()
        if len(data) != record["bytes"] or digest(data) != record["sha256"]:
            raise ValueError(f"invalid {role} content")
        inputs[role] = data
    if json.loads(inputs["contact"])["scene_sha256"] != digest(inputs["visual"]):
        raise ValueError("contact is bound to a different visual GLB")
    return inputs


def main():
    args = argparse.ArgumentParser(description=__doc__)
    for name in ("dry_manifest", "wet_manifest", "braking_json", "output"):
        args.add_argument(name, type=Path)
    args.add_argument(
        "--three", type=Path, default=HERE.parents[1] / "node_modules/three"
    )
    args.add_argument("--sdk-manifest", type=Path)
    args.add_argument(
        "--sdk-receipt", type=Path, help="One public road_vehicle SDK trial as JSON"
    )
    args.add_argument("--browser", default="chromium")
    opt = args.parse_args()
    source = opt.braking_json.read_bytes()
    trials = json.loads(source)
    manifests = [opt.dry_manifest, opt.wet_manifest]
    roles = [load_manifest(p) for p in manifests]
    if any(roles[0][key] != roles[1][key] for key in ("visual", "contact")):
        raise ValueError("different dry and wet road geometry")
    recipes = {}
    for mode, manifest, bundle in zip(("dry", "wet"), manifests, roles, strict=True):
        recipe = json.loads(bundle["roadVehicle"])
        if (
            trials[mode]["manifest_sha256"] != manifest.stem
            or recipe["surface"] != mode + "-asphalt"
        ):
            raise ValueError("braking trace belongs to another admission")
        recipes[mode] = recipe
    sdk = None
    image_sets = ["dry", "wet"]
    if bool(opt.sdk_manifest) != bool(opt.sdk_receipt):
        args.error("--sdk-manifest and --sdk-receipt must be supplied together")
    if opt.sdk_receipt:
        sdk_bytes = opt.sdk_receipt.read_bytes()
        records = json.loads(sdk_bytes)
        (sdk,) = [r for r in records if r.get("scope") == "public"]
        sdk_roles = load_manifest(opt.sdk_manifest)

        def road(bundle):
            return [
                s
                for s in json.loads(bundle["contact"])["shapes"]
                if s["name"] == "collider/road"
            ]

        if (
            sdk["scope"] != "public"
            or sdk["manifest_sha256"] != opt.sdk_manifest.stem
            or sdk_roles["roadVehicle"] != roles[0]["roadVehicle"]
            or road(sdk_roles) != road(roles[0])
        ):
            raise ValueError(
                "SDK trial must identify the same dry course and visual geometry"
            )
        image_sets.append("sdk")
    if not opt.three.joinpath("examples/jsm/loaders/GLTFLoader.js").is_file():
        raise ValueError("pass --three PATH to the installed Three.js package")
    opt.output.mkdir(exist_ok=True, parents=True)
    with ExitStack() as stack:
        stage = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        (stage / "scene.glb").write_bytes(roles[0]["visual"])
        if sdk:
            (stage / "sdk-scene.glb").write_bytes(sdk_roles["visual"])
        (stage / "wheels.json").write_bytes(source)
        (stage / "recipes.json").write_text(json.dumps(recipes))
        (stage / "sdk.json").write_text(json.dumps(sdk))
        (stage / "three").symlink_to(opt.three.resolve(), target_is_directory=True)
        probe = HERE / "visit/route/check-road-wheel-view.mjs"
        (stage / "view.mjs").write_bytes(probe.read_bytes())
        (stage / "index.html").write_text("""<!doctype html><meta charset=utf-8>
<script type=importmap>{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type=module>import('/view.mjs').catch(error => fetch('/result.json', {method:'POST',body:JSON.stringify({error:String(error.stack||error)})}));</script>""")
        done = threading.Event()
        result = {}

        class Handler(SimpleHTTPRequestHandler):
            def log_message(self, fmt, *args):
                with (opt.output / "requests.log").open("a") as log:
                    print(fmt % args, file=log)

            def do_POST(self):
                name = self.path.removeprefix("/")
                allowed = {
                    f"{name}-{pose}.png"
                    for name in image_sets
                    for pose in ("before", "after")
                }
                length = int(self.headers["Content-Length"])
                if name not in allowed | {"result.json"} or not 0 < length <= 8_000_000:
                    self.send_error(400)
                    return
                body = self.rfile.read(length)
                if name == "result.json":
                    result.update(json.loads(body))
                elif body.startswith(b"\x89PNG\r\n\x1a\n"):
                    (stage / name).write_bytes(body)
                else:
                    self.send_error(400)
                    return
                self.send_response(204)
                self.end_headers()
                if name == "result.json":
                    done.set()

        http = stack.enter_context(
            ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=stage))
        )
        thread = threading.Thread(target=http.serve_forever, daemon=True)
        thread.start()
        stack.callback(http.shutdown)
        browser = subprocess.Popen(
            [
                opt.browser,
                "--headless",
                "--no-sandbox",
                "--disable-dev-shm-usage",
                "--disable-background-networking",
                "--no-first-run",
                "--use-angle=swiftshader",
                "--enable-unsafe-swiftshader",
                "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost",
                f"--user-data-dir={stage}/profile",
                f"http://127.0.0.1:{http.server_port}/",
            ],
            stdout=subprocess.DEVNULL,
            stderr=stack.enter_context((opt.output / "chromium.log").open("w")),
        )
        try:
            if not done.wait(45) or result.get("error"):
                raise RuntimeError(result.get("error", "renderer timed out"))
        finally:
            browser.terminate()
            try:
                browser.wait(timeout=5)
            except subprocess.TimeoutExpired:
                browser.kill()
                browser.wait()
        pngs = {}
        for mode in image_sets:
            for pose in ("before", "after"):
                name = f"{mode}-{pose}.png"
                data = (stage / name).read_bytes()
                (opt.output / name).write_bytes(data)
                pngs[name] = digest(data)
        if sdk:
            result.update(
                sdk_receipt_sha256=digest(sdk_bytes),
                sdk_manifest_sha256=opt.sdk_manifest.stem,
                sdk_visual_sha256=digest(sdk_roles["visual"]),
            )
        result.update(
            trace_sha256=digest(source),
            visual_sha256=digest(roles[0]["visual"]),
            manifest_sha256=[p.stem for p in manifests],
            png_sha256=pngs,
            probe_sha256=digest(probe.read_bytes()),
            chromium=subprocess.check_output(
                [opt.browser, "--version"], text=True
            ).strip(),
        )
        (opt.output / "road-wheel-view.json").write_text(
            json.dumps(result, indent=2, allow_nan=False) + "\n"
        )
        print(
            json.dumps(
                {
                    mode: result[mode]["checked_wheel_contacts"]
                    for mode in ("dry", "wet")
                }
            )
        )


if __name__ == "__main__":
    main()
