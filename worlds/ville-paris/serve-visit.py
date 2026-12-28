# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Serve the Bir-Hakeim visit and its shared door on the loopback interface."""

import argparse
import gzip
import hashlib
import ipaddress
import json
import os
import re
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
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
             "examples/jsm/loaders/GLTFLoader.js", "examples/jsm/objects/Reflector.js",
             "examples/jsm/utils/BufferGeometryUtils.js", "examples/jsm/utils/SkeletonUtils.js",
             "examples/jsm/controls/OrbitControls.js"):
    FILES["/three/" + name] = THREE / name
ROUTE_DEPENDENCIES_URL = "/route/visit-dependencies.js"
ROUTE = WORLD / "visit/route"
ROUTE_OUT = WORLD.parents[1] / "bench/out/grenelle-route"
FILES["/route.html"] = ROUTE / "route.html"
FILES["/descent.html"] = ROUTE / "descent.html"
FILES["/route/descent-webgpu.js"] = ROUTE / "descent-webgpu.js"
FILES["/route/descent-pages.js"] = ROUTE / "descent-pages.js"
FILES["/route/visual-pages.js"] = ROUTE / "visual-pages.js"
FILES["/route/descent.js"] = ROUTE / "descent.js"
FILES["/route/descent-physics.js"] = ROUTE / "descent-physics.js"
FILES["/route/viaduct-profiles.mjs"] = ROUTE / "viaduct-profiles.mjs"
FILES["/route/river-masonry.mjs"] = ROUTE / "river-masonry.mjs"
for name in ("surface.mjs", "surface-recipes.mjs", "surface-maps.mjs", "surface-worker.mjs",
             "surface-stream.mjs", "surface-view.mjs", "surface-budget.mjs", "surface-preview.mjs",
             "surface-preview-data.mjs", "surface-relief.mjs", "surface-masonry.mjs", "meadow.mjs",
             "paint-grain.mjs"):
    module = "crates/osage-procedural/web/" + name
    FILES["/" + module] = WORLD.parents[1] / module
for name in ("depth-views.mjs", "instance-detail.mjs", "reflection-detail.mjs", "reflection-worker.mjs",
             "reflection-window.mjs", "early-depth.mjs", "sample-filter.mjs", "sample-motion.mjs",
             "spatial-resolve.mjs", "turn-resolve.mjs", "motion-resolution.mjs",
             "indexed-replacement.mjs", "shadow-replacement.mjs",
             "directional-atlas.mjs", "directional-worker.mjs", "foliage-layout.mjs", "foliage-views.mjs",
             "sky-visibility.mjs", "sky-worker.mjs", "sky-layer.mjs",
             "sky-volume.mjs", "sky-volume-light.mjs", "sky-gloss.mjs", "sky-fog.mjs",
             "box-visibility.mjs", "box-worker.mjs", "box-layer.mjs", "box-pages.mjs", "box-batches.mjs"):
    module = "crates/osage-hologram/web/" + name
    FILES["/" + module] = WORLD.parents[1] / module
for name in ("meshopt_simplifier.js", "LICENSE.md"):
    FILES["/node_modules/meshoptimizer/" + name] = THREE.parent / "meshoptimizer" / name
for name in ("footsteps.js", "footsteps-worklet.js", "remote-footsteps-worklet.js"):
    FILES["/sound/" + name] = WORLD.parents[1] / "crates/osage-sound-web/web" / name
FILES["/sound/osage_sound_web.wasm"] = BUILT / "target/wasm32-unknown-unknown/release/osage_sound_web.wasm"
BOLLARD_WASM_URL = "/route/bollard-motion.wasm"
FILES[BOLLARD_WASM_URL] = BUILT / "target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm"
FILES["/route/passages.wasm"] = BUILT / "target/wasm32-unknown-unknown/release/osage_paris_passage_web.wasm"
FILES["/route/descent.wasm"] = BUILT / "target/wasm32-unknown-unknown/release/osage_grenelle_descent.wasm"
FILES["/rapier/rapier.es.js"] = THREE.parent / "@dimforge/rapier3d-compat/rapier.es.js"
# Serve the same compiled SDK as the other browser clients on the shared route.
for prefix, directory in (("/osage-sdk/", BUILT / "packages/sdk-ts/dist"),
                          ("/protobuf/", THREE.parent / "@bufbuild/protobuf/dist/esm")):
    for module in directory.rglob("*.js"):
        FILES[prefix + module.relative_to(directory).as_posix()] = module
for name in ("walker.js", "client.js", "frame-stats.js", "shared.js", "content.js", "prediction.js", "walk-drain-view.js", "walk-idle-sweep.js", "walk-projection-timer.js", "walk-chord-view.js", "walk-restart-view.js", "tag.js", "tag-view.js", "district-walkers.js", "building-batches.js", "passer-scope.js", "passer-detail.js", "passer-pose.js", "courtyard-guide.js", "cygnes-path.mjs", "cygnes-girders.js", "cygnes-lanterns.js", "cygnes-stairs.js", "cygnes-legs.js", "recovery-skin.mjs", "courtyard-audio.js", "door-motion.js", "conditions.js","sun-capsules.mjs","river-slopes.mjs","eiffel-night.mjs", "regional-weather.js", "passy-weather.js","passy-stance.js","passy-shops.js", "cygnes-cards.js","cygnes-raster.js","cygnes-card-worker.js", "detail-view.js", "bollard-view.js", "bollard-pose.js", "bollard-motion.js", "bollard-session.js", "road-audio.js", "road-view.js","road-body.js","road-contacts.js", "road-pose.js", "recovery-view.js", "sound-cues.js", "walk-thread.js"):
    FILES["/route/" + name] = ROUTE / name
FILES["/route/walk-worker.bundle.js"] = BUILT / "bench/out/walk-worker/walk-worker.bundle.js"
FILES["/route/check-worker.bundle.js"] = BUILT / "bench/out/walk-worker/check-worker.bundle.js"
ROUTE_ARTIFACTS = ("route.glb", "route-path.json", "contact.json")
for name in ROUTE_ARTIFACTS:
    FILES["/route/data/" + name] = ROUTE_OUT / name

PAGE_SUFFIXES = {"json", "glb", "vpage", "coarse", "png", "jpg", "ktx2", "cpage", "zst", "model", "models"}
MIME = {".mjs": "text/javascript; charset=utf-8", ".png": "image/png", ".ktx2": "image/ktx2",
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


CITY_MODULES = ("city-replay.mjs", "city-skyline.mjs", "city-trace.mjs", "city-finish.mjs", "city-water.mjs")


def city_replay(inventory, trace, *, prepared_only=False):
    """Expose just the selected roots and their render and boundary objects."""
    def pinned(path):
        data = path.read_bytes()
        if path.name != hashlib.sha256(data).hexdigest()+".json":
            raise ValueError(f"City digest mismatch in {path}")
        return json.loads(data)

    import city_trace
    report, walk = pinned(inventory), pinned(trace) if trace else None
    if prepared_only and (not walk or walk["format"] != "osage.paris.walk-pages/1"):
        raise ValueError("Static replay requires a prepared trace directory")
    roots = report["manifests"]
    if report["format"] != "osage.paris.inventory/3":
        raise ValueError("Incompatible city inventory")
    if walk is not None and (walk["format"] not in ("osage.paris.walk-trace/2", "osage.paris.walk-pages/1")
            or walk["visit"] != report["visit"] or walk["step_s"] != 1/60
            or any(walk[k] != roots[k]["sha256"] for k in ("footprint", "streets"))):
        raise ValueError("Incompatible city replay")
    files = {"/city/"+inventory.name: inventory}
    for layer in ("footprint", "buildings", "crossing"):
        def register(key, suffix):
            if not re.fullmatch("[0-9a-f]{64}", key):
                raise ValueError("Invalid city object key")
            path = inventory.parent / layer / (key+suffix)
            files[f"/city/{layer}/{path.name}"] = path
            return path

        header = pinned(register(roots[layer]["sha256"], ".json"))
        if layer == "crossing" and "passy_walk" in report:
            for page in report["passy_walk"]["pages"]:
                register(page["sha256"], ".z")
        if layer == "crossing" and "courtyard" in report:
            register(report["courtyard"]["sha256"], ".z")
        if layer == "crossing" and "canopy" in report:
            register(report["canopy"]["sha256"], ".z")
            if "coarse" in report["canopy"]:
                register(report["canopy"]["coarse"]["sha256"], ".z")
        for page in header["pages"]:
            if layer == "footprint":
                register(page[4], ".json")
            else:
                register(page["sha256"], ".z")
    objects = []
    if "daylight" in report:
        objects.append(report["daylight"]["image"])
        if "overcast" in report["daylight"]:
            objects.append(report["daylight"]["overcast"]["image"])
    if "asphalt" in report:
        maps = report["asphalt"]
        if set(maps) != {"roadAlbedo", "roadNormal", "roadArm"}:
            raise ValueError("Incomplete bridge finish")
        objects.extend(maps.values())
    for item in objects:
        key = item["sha256"]
        name = f"objects/{key}.bin"
        if not re.fullmatch(r"[a-f0-9]{64}",key) or item["path"] != name:
            raise ValueError("Invalid city object")
        path = inventory.parent / name
        if path.stat().st_size != item["bytes"]:
            raise ValueError("Invalid city object size")
        files["/city/"+name] = path
    if trace is None:
        return files, json.dumps(dict(inventory=inventory.stem, live=True)).encode()
    files["/city/"+trace.name] = trace
    if walk["format"] == "osage.paris.walk-pages/1":
        city_trace.register(walk, trace.parent, files)
        directory, source = trace.stem, walk["source"]
    else:
        def emit(name, data):
            files["/city/"+name] = data
        directory = city_trace.trace_pages(walk, trace.stem, emit)
        source = trace.stem
    return files, json.dumps(dict(inventory=inventory.stem, trace=source, directory=directory)).encode()


def export_city(inventory, trace, destination, *, city_origin=None):
    """Build a reproducible origin root without starting a server."""
    if destination.exists() or destination.is_symlink():
        raise FileExistsError(destination)
    files, descriptor = city_replay(inventory, trace, prepared_only=True)
    if city_origin is not None:
        descriptor = json.dumps(dict(json.loads(descriptor), city_origin=content_reader_origin(city_origin))).encode()
    files["/city.json"] = descriptor
    files["/city.html"] = ROUTE / "city.html"
    for name in (*CITY_MODULES, "prediction.js", "content.js", "river-slopes.mjs"):
        files["/route/"+name] = ROUTE / name
    for name in ("build/three.module.js", "build/three.core.js", "examples/jsm/objects/Reflector.js", "LICENSE"):
        files["/three/"+name] = THREE / name
    files["/LICENSES/Apache-2.0.txt"] = WORLD.parents[1] / "LICENSES/Apache-2.0.txt"
    destination.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=destination.parent) as temp:
        site = Path(temp) / "site"
        entries = {}
        for url, source in sorted(files.items()):
            data = source if isinstance(source, bytes) else source.read_bytes()
            digest = hashlib.sha256(data).hexdigest()
            if url.startswith("/city/") and digest != Path(url).stem:
                raise ValueError(f"City digest mismatch in {url}")
            target = site / url[1:]
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            entries[url] = {"sha256":digest, "bytes":len(data)}
        receipt = json.dumps(entries, sort_keys=True, separators=(",", ":")).encode()
        (site / "city-files.json").write_bytes(receipt)
        site.rename(destination)
    return dict(files=len(entries), bytes=sum(e["bytes"] for e in entries.values()),
                receipt=hashlib.sha256(receipt).hexdigest())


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


def wasm_coding(accept_encoding):
    weights = {}
    for entry in accept_encoding.lower().split(","):
        match = re.fullmatch(r"(gzip|identity|\*)\s*(?:;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?",
                             entry.strip())
        if match:
            weights[match[1]] = float(match[2] or 1)
    compressed = weights.get("gzip", weights.get("*", 0))
    if compressed > 0 and compressed >= weights.get("identity", 0):
        return "gzip"
    if weights.get("identity", weights.get("*", 1)) > 0:
        return "identity"
    return None


@lru_cache(maxsize=2)
def wasm_representation(source, coding):
    # Key by actual bytes so replacing a build, even with the same size and timestamp, invalidates both variants.
    data = gzip.compress(source, compresslevel=6, mtime=0) if coding == "gzip" else source
    return data, '"' + hashlib.sha256(data).hexdigest() + '"'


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

    def send_bollard_wasm(self, file):
        # Chromium revalidates ETags on HTTP/1.1 responses. Keep the host's one-response connection lifetime.
        self.protocol_version = "HTTP/1.1"
        self.close_connection = True
        coding = wasm_coding(",".join(self.headers.get_all("Accept-Encoding", [])))
        if coding is None:
            self.send_response(406)
            self.send_header("Connection", "close")
            self.send_header("Vary", "Accept-Encoding")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        data, tag = wasm_representation(file.read_bytes(), coding)
        condition = ",".join(self.headers.get_all("If-None-Match", [])).strip()
        # GET uses weak comparison. A comma inside a quoted opaque tag is part of that tag.
        matched = condition == "*" or tag in re.findall(r'(?:W/)?("[^"]*")', condition)
        self.send_response(304 if matched else 200)
        self.send_header("Connection", "close")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Vary", "Accept-Encoding")
        self.send_header("ETag", tag)
        if not matched:
            self.send_header("Content-Type", MIME[".wasm"])
            self.send_header("Content-Length", str(len(data)))
            if coding == "gzip":
                self.send_header("Content-Encoding", coding)
        self.end_headers()
        if not matched:
            self.wfile.write(data)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/state":
            self.send_bytes(json.dumps(self.server.door.update()).encode(), MIME[".json"])
            return
        replay = getattr(self.server, "city_replay", None)
        if replay and path == "/city.json":
            self.send_bytes(replay[1], MIME[".json"])
            return
        root = getattr(self.server, "content_dir", None)
        file = replay[0].get(path) if replay else None
        if root and re.fullmatch(r"/(?:manifests/[0-9a-f]{64}\.json|objects/[0-9a-f]{64}\.(?:json|glb|bin))", path):
            file = root / path[1:]
        pages = getattr(self.server, "visual_pages", None)
        page = re.fullmatch(r"/pages/([0-9a-f]{64}\.([a-z0-9]+))", path)
        if pages and page and page[2] in PAGE_SUFFIXES:
            file = pages / page[1]
        if isinstance(file, bytes):
            self.send_bytes(file, MIME.get(Path(path).suffix, "application/octet-stream"),
                            "public, max-age=31536000, immutable")
            return
        if file is not None:
            if file.is_file():
                data = file.read_bytes()
                if path.startswith("/city/") and hashlib.sha256(data).hexdigest() != file.stem:
                    self.send_error(500, "City digest mismatch")
                    return
                self.send_bytes(data, MIME.get(file.suffix, "application/octet-stream"), "public, max-age=31536000, immutable",
                                getattr(self.server, "content_reader_origin", None))
            else:
                self.send_error(404)
            return
        bundle = getattr(self.server, "route_dependencies", None)
        if bundle and path == "/route.html":
            page = FILES[path].read_text()

            def map_dependencies(match):
                import_map = json.loads(match[1])
                for package in ("@osage/sdk", "@bufbuild/protobuf"):
                    import_map["imports"][package] = ROUTE_DEPENDENCIES_URL
                return '<script type="importmap">' + json.dumps(import_map, separators=(",", ":")) + "</script>"

            page, count = re.subn(r'<script type="importmap">(.*?)</script>', map_dependencies, page, flags=re.DOTALL)
            if count != 1:
                self.send_error(500, "Expected one visit import map")
                return
            self.send_bytes(page.encode(), MIME[".html"])
            return
        file = bundle if bundle and path == ROUTE_DEPENDENCIES_URL else FILES.get(path)
        if file is None or not file.is_file():
            self.send_error(404)
            return
        if path == BOLLARD_WASM_URL and getattr(self.server, "cache_bollard_wasm", False):
            self.send_bollard_wasm(file)
            return
        self.send_bytes(file.read_bytes(), MIME[".js"] if path == ROUTE_DEPENDENCIES_URL else MIME[file.suffix])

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
    city = args.add_mutually_exclusive_group()
    city.add_argument("--city-live", type=Path, metavar="INVENTORY", help="Serve the live municipal camera without a trace")
    city.add_argument("--city-replay", type=Path, nargs=2, metavar=("INVENTORY", "TRACE"),
                      help="Serve a matching municipal inventory and controller trace or page directory at /city.html")
    args.add_argument("--city-origin", metavar="ORIGIN", type=content_reader_origin,
                      help="Read static /city/ payloads from this separate origin in the exported player")
    args.add_argument("--export-city", type=Path, metavar="NEW_DIRECTORY",
                      help="Export --city-replay with prepared pages as a static site and exit")
    args.add_argument("--visual-pages", type=Path, help="Serve the published visual page directory under /pages/")
    args.add_argument("--route-dir", type=Path, help="Use a different cooked pedestrian route")
    args.add_argument("--state-file", type=Path,
                      default=WORLD.parents[1] / "bench/out/bir-hakeim-visit/door.json")
    args.add_argument("--route-dependencies", type=Path, metavar="FILE",
                      help="Serve a locally built shared SDK and protobuf module on the pedestrian route")
    args.add_argument("--cache-bollard-wasm", action="store_true",
                      help="Negotiate gzip and revalidate the pedestrian bollard motion WebAssembly module by ETag")
    options = args.parse_args()
    if options.city_origin and not options.export_city:
        args.error("--city-origin requires --export-city")
    if options.export_city:
        if not options.city_replay:
            args.error("--export-city requires --city-replay INVENTORY DIRECTORY")
        print(json.dumps(export_city(*options.city_replay, options.export_city, city_origin=options.city_origin)))
        raise SystemExit
    if options.route_dependencies and not options.route_dependencies.is_file():
        args.error("--route-dependencies requires a built JavaScript file")
    if options.route_dir:
        for name in ROUTE_ARTIFACTS:
            FILES["/route/data/" + name] = options.route_dir / name
    with ThreadingHTTPServer(("127.0.0.1", options.port), Handler) as server:
        if options.city_replay or options.city_live:
            server.city_replay = city_replay(*(options.city_replay or (options.city_live, None)))
            if options.city_live:
                for name in ("city-live.mjs", "city-exposure.mjs", "city-passage-light.mjs", "city-steps.mjs", "city-footsteps.mjs"):
                    FILES["/route/"+name] = ROUTE / name
            FILES["/city.html"] = ROUTE / "city.html"
            for name in CITY_MODULES:
                FILES["/route/"+name] = ROUTE / name
        server.cache_bollard_wasm = options.cache_bollard_wasm
        server.route_dependencies = options.route_dependencies.resolve() if options.route_dependencies else None
        server.visual_pages = options.visual_pages
        server.content_dir = options.content_dir
        server.content_reader_origin = options.allow_content_origin
        server.door = Door(options.state_file)
        print(f"Bir-Hakeim visit at http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()
