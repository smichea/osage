# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Serve the Bir-Hakeim visit and its shared door on the loopback interface."""

import argparse
import ipaddress
import json
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from urllib.parse import urlsplit


WORLD = Path(__file__).resolve().parent
BUILT = Path(os.environ.get("OSAGE_VISIT_BUILT_ROOT", WORLD.parents[1]))
THREE = BUILT / "node_modules" / "three"
FILES = {
    "/": WORLD / "visit/index.html",
    "/assets/bir-hakeim.glb": WORLD / "fixtures/bir-hakeim.glb",
}
for name in ("visit.js", "door-mesh.js", "visit.css", "door.json", "map-context.html", "block.html", "block.js",
             "reference/bridge-river.jpg", "reference/bridge-road.jpg",
             "reference/bridge.geojson", "reference/block.geojson"):
    FILES["/" + name] = WORLD / "visit" / name
for name in ("build/three.module.js", "build/three.core.js", "build/three.webgpu.js", "build/three.tsl.js",
             "examples/jsm/loaders/GLTFLoader.js",
             "examples/jsm/utils/BufferGeometryUtils.js", "examples/jsm/utils/SkeletonUtils.js",
             "examples/jsm/controls/OrbitControls.js"):
    FILES["/three/" + name] = THREE / name
ROUTE = WORLD / "visit/route"
ROUTE_OUT = WORLD.parents[1] / "bench/out/grenelle-route"
FILES["/route.html"] = ROUTE / "route.html"
FILES["/descent.html"] = ROUTE / "descent.html"
FILES["/route/descent-webgpu.js"] = ROUTE / "descent-webgpu.js"
FILES["/route/descent-pages.js"] = ROUTE / "descent-pages.js"
FILES["/route/visual-pages.js"] = ROUTE / "visual-pages.js"
FILES["/route/descent.js"] = ROUTE / "descent.js"
FILES["/route/descent-physics.js"] = ROUTE / "descent-physics.js"
for name in ("footsteps.js", "footsteps-worklet.js", "remote-footsteps-worklet.js"):
    FILES["/sound/" + name] = WORLD.parents[1] / "crates/osage-sound-web/web" / name
FILES["/sound/osage_sound_web.wasm"] = BUILT / "target/wasm32-unknown-unknown/release/osage_sound_web.wasm"
FILES["/route/bollard-motion.wasm"] = BUILT / "target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm"
FILES["/route/descent.wasm"] = BUILT / "target/wasm32-unknown-unknown/release/osage_grenelle_descent.wasm"
FILES["/rapier/rapier.es.js"] = THREE.parent / "@dimforge/rapier3d-compat/rapier.es.js"
# Serve the same compiled SDK as the other browser clients on the shared route.
for prefix, directory in (("/osage-sdk/", BUILT / "packages/sdk-ts/dist"),
                          ("/protobuf/", THREE.parent / "@bufbuild/protobuf/dist/esm")):
    for module in directory.rglob("*.js"):
        FILES[prefix + module.relative_to(directory).as_posix()] = module
for name in ("walker.js", "client.js", "shared.js", "content.js", "prediction.js", "tag.js", "tag-view.js", "district-walkers.js", "building-batches.js", "passer-scope.js", "passer-detail.js", "courtyard-guide.js", "courtyard-audio.js", "door-motion.js", "conditions.js", "bollard-view.js", "bollard-pose.js", "bollard-motion.js", "bollard-session.js", "walk-thread.js"):
    FILES["/route/" + name] = ROUTE / name
FILES["/route/walk-worker.bundle.js"] = BUILT / "bench/out/walk-worker/walk-worker.bundle.js"
FILES["/route/check-worker.bundle.js"] = BUILT / "bench/out/walk-worker/check-worker.bundle.js"
ROUTE_ARTIFACTS = ("route.glb", "route-path.json", "contact.json")
for name in ROUTE_ARTIFACTS:
    FILES["/route/data/" + name] = ROUTE_OUT / name

PAGE_SUFFIXES = {"json", "glb", "vpage", "coarse", "png", "jpg", "ktx2", "cpage", "zst", "model", "models"}
MIME = {".png": "image/png", ".ktx2": "image/ktx2",
        ".wasm": "application/wasm", ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
        ".css": "text/css", ".glb": "model/gltf-binary", ".json": "application/json",
        ".bin": "application/octet-stream", ".jpg": "image/jpeg", ".geojson": "application/geo+json"}


def content_reader_origin(value):
    if not re.fullmatch(r"https?://(?:[A-Za-z0-9.-]+|\[[A-Fa-f0-9:]+\])(?::[0-9]+)?", value):
        raise argparse.ArgumentTypeError("Supply one HTTP(S) origin, for example https://visit.example.org")
    try:
        url = urlsplit(value)
        port = url.port
    except ValueError as exc:
        raise argparse.ArgumentTypeError(str(exc)) from exc
    host = f"[{ipaddress.IPv6Address(url.hostname)}]" if ":" in url.hostname else url.hostname
    suffix = "" if port is None or port == (443 if url.scheme == "https" else 80) else f":{port}"
    return f"{url.scheme}://{host.lower()}{suffix}"


class Door:
    def __init__(self, path):
        self.path = path
        self.lock = Lock()
        self.state = {"id": "grenelle-door", "open": False, "revision": 0}
        if path.exists():
            saved = json.loads(path.read_text(encoding="utf-8"))
            if (saved.get("id") != self.state["id"] or type(saved.get("open")) is not bool
                    or type(saved.get("revision")) is not int or saved["revision"] < 0):
                raise ValueError(f"Invalid door state in {path}")
            self.state = saved

    def update(self, opened=None):
        with self.lock:
            if opened is not None and opened != self.state["open"]:
                next_state = dict(self.state, open=opened, revision=self.state["revision"] + 1)
                self.path.parent.mkdir(parents=True, exist_ok=True)
                with NamedTemporaryFile(dir=self.path.parent, delete=False) as tmp:
                    temp_path = Path(tmp.name)
                try:
                    temp_path.write_text(json.dumps(next_state), encoding="utf-8")
                    os.replace(temp_path, self.path)
                finally:
                    temp_path.unlink(missing_ok=True)
                self.state = next_state
            return self.state


class Handler(BaseHTTPRequestHandler):
    def send_bytes(self, data, mime, cache_control="no-store", reader_origin=None):
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache_control)
        if reader_origin:
            self.send_header("Access-Control-Allow-Origin", reader_origin)
            self.send_header("Timing-Allow-Origin", reader_origin)
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/state":
            self.send_bytes(json.dumps(self.server.door.update()).encode(), MIME[".json"])
            return
        root = getattr(self.server, "content_dir", None)
        file = None
        if root and re.fullmatch(r"/(?:manifests/[0-9a-f]{64}\.json|objects/[0-9a-f]{64}\.(?:json|glb|bin))", path):
            file = root / path[1:]
        pages = getattr(self.server, "visual_pages", None)
        page = re.fullmatch(r"/pages/([0-9a-f]{64}\.([a-z0-9]+))", path)
        if pages and page and page[2] in PAGE_SUFFIXES:
            file = pages / page[1]
        if file is not None:
            if file.is_file():
                self.send_bytes(file.read_bytes(), MIME.get(file.suffix, "application/octet-stream"), "public, max-age=31536000, immutable",
                                getattr(self.server, "content_reader_origin", None))
            else:
                self.send_error(404)
            return
        file = FILES.get(path)
        if file is None or not file.is_file():
            self.send_error(404)
            return
        self.send_bytes(file.read_bytes(), MIME[file.suffix])

    def do_POST(self):
        if self.path != "/door":
            self.send_error(404)
            return
        origin = self.headers.get("Origin")
        if origin and origin != "http://" + self.headers.get("Host", ""):
            self.send_error(403)
            return
        if self.headers.get_content_type() != "application/json":
            self.send_error(415)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 256:
                raise ValueError
            payload = json.loads(self.rfile.read(length))
            if type(payload) is not dict or type(payload.get("open")) is not bool:
                raise ValueError
        except (ValueError, UnicodeError):
            self.send_error(400)
            return
        try:
            state = self.server.door.update(payload["open"])
        except OSError:
            self.send_error(500, "Could not save door state")
            return
        self.send_bytes(json.dumps(state).encode(), MIME[".json"])


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--port", type=int, default=8765)
    args.add_argument("--content-dir", type=Path, help="Serve a bundle made by visit_bundle.py")
    args.add_argument("--allow-content-origin", type=content_reader_origin, metavar="ORIGIN",
                      help="Allow this visit page origin to read and time immutable content")
    args.add_argument("--visual-pages", type=Path, help="Serve the published visual page directory under /pages/")
    args.add_argument("--route-dir", type=Path, help="Use a different cooked pedestrian route")
    args.add_argument("--state-file", type=Path,
                      default=WORLD.parents[1] / "bench/out/bir-hakeim-visit/door.json")
    options = args.parse_args()
    if options.route_dir:
        for name in ROUTE_ARTIFACTS:
            FILES["/route/data/" + name] = options.route_dir / name
    with ThreadingHTTPServer(("127.0.0.1", options.port), Handler) as server:
        server.visual_pages = options.visual_pages
        server.content_dir = options.content_dir
        server.content_reader_origin = options.allow_content_origin
        server.door = Door(options.state_file)
        print(f"Bir-Hakeim visit at http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()
