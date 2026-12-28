# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Compare the streamed quay with the original PNG in software WebGL, offline."""
import argparse
import base64
import json
import math
from pathlib import Path
import subprocess
import tempfile

import city_crossing as crossing
from city_skyline import visit_geometry
from pilot_scene import read_manifest

HERE = Path(__file__).resolve().parent


def encoded(data):
    return base64.b64encode(data).decode("ascii")


def walk_views(path, visit, inventory, report, stalls=False):
    trace = read_manifest(path)
    manifests = report["manifests"]
    if (trace["format"] != "osage.paris.walk-trace/2" or trace["visit"] != visit.stem
            or trace["contact"] != read_manifest(visit)["files"]["contact"]["sha256"]
            or any(trace[k] != manifests[k]["sha256"] for k in ("footprint","streets"))):
        raise ValueError("incompatible walk trace")
    pages = [p for k in ("buildings","crossing")
             for p in read_manifest(inventory.parent/k/(manifests[k]["sha256"]+".json"))["pages"]]

    def selection(x,z):
        x0,z0,x1,z1 = x-70,z-70,x+70,z+70
        chosen = [math.floor(v/729) for v in (x0,z0,x1,z1)]
        for page in pages:
            l,_,t,r,_,b = page["bounds"]
            if page.get("kind") == "landmark":
                inside = math.hypot(max(0,l-x1,x0-r),max(0,t-z1,z0-b)) <= 1458
            else:
                inside = l <= x1 and r >= x0 and t <= z1 and b >= z0
            if inside:
                chosen.append(page["sha256"])
        return chosen

    poses = []
    for run in trace["runs"]:
        points, heights = run["xz"], run["feet_ign69_m"]
        n = run["ticks"]
        if len(points) != n+1 or len(heights) != n+1 or n < 1:
            raise ValueError("invalid walk trace length")
        samples = {0,n,*range(0,n,3000)}
        last = selection(*points[0])
        for i in range(1,n+1):
            current = selection(*points[i])
            if last != current:
                samples.update((i-1,i))
            last = current
        if stalls:
            poses.append([])
        for i in range(n+1) if stalls else sorted(samples):
            x,z = points[i]
            a,b = points[max(0,i-3)],points[min(n,i+3)]
            dx,dz = b[0]-a[0],b[1]-a[1]
            if not math.hypot(dx,dz) > 0:
                raise ValueError("undefined walking direction")
            (poses[-1] if stalls else poses).append([x,heights[i]+1.65,z,dx,dz])
    if not poses:
        raise ValueError("empty walk trace")
    return poses


def check(visit, inventory, survey=False, walk=None, stalls=None):
    report = read_manifest(inventory)
    if report["visit"] != visit.stem:
        raise ValueError("unrelated inventory")
    _, _, doc, meshes, textures = visit_geometry(visit, with_textures=True)
    png = textures.bitmap(3)
    if png.sha256 != crossing.MASONRY:
        raise ValueError("unexpected pilot image")
    keys, files = {}, {}
    if walk or stalls:
        keys["runs" if stalls else "poses"] = walk_views(walk or stalls,visit,inventory,report,bool(stalls))
    if survey:
        if "landmark" in report["layers"]:
            node, = (n for n in doc["nodes"] if n.get("name") == "visual/Eiffel")
            part, = meshes[node["mesh"]]
            channel = part.channels["COLOR_0"]
            if channel.component != 5121 or len(channel.values[0]) != 4:
                raise ValueError("expected RGBA8 landmark")
            keys["reference"] = dict(positions=part.positions, normals=part.normals,
                                     colours=channel.values,
                                     indices=part.indices, decks=node["extras"]["platformsM"])
        keys["inventory"] = inventory.stem
        files[inventory.name] = encoded(inventory.read_bytes())
    for layer in ("footprint", "buildings", "crossing", "streets"):
        if not survey and layer == "streets":
            continue
        keys[layer] = key = report["manifests"][layer]["sha256"]
        path = inventory.parent/layer/(key+".json")
        files[path.name] = encoded(path.read_bytes())
        if layer != "footprint":
            for page in read_manifest(path)["pages"]:
                obj = path.parent/(page["sha256"]+".z")
                files[obj.name] = encoded(obj.read_bytes())

    three = HERE.parents[1]/"node_modules/three/build"
    modules = {"core": (three/"three.core.js").read_text(),
               "three": (three/"three.module.js").read_text().replace("./three.core.js", "core"),
               "eiffel": (HERE/"visit/route/eiffel-night.mjs").read_text(),
               "city": (HERE/"visit/route/city-skyline.mjs").read_text()}
    imports = {key: "data:text/javascript;base64,"+encoded(value.encode()) for key,value in modules.items()}
    document = '<script type="importmap">'+json.dumps({"imports": imports})+'</script><body><script type="module">'
    document += 'const [keys,files,png]='+json.dumps([keys,files,encoded(png.data)])+';'
    script = "check-city-survey.mjs" if survey else "check-city-masonry.mjs"
    if walk or stalls:
        script = "check-city-walk-views.mjs"
    document += (HERE/"visit/route"/script).read_text()+'</script>'
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp)/"test.html"
        path.write_text(document)
        result = subprocess.run(["chromium", "--headless", "--no-first-run", "--disable-background-networking",
                                 "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
                                 "--user-data-dir="+tmp+"/profile", "--virtual-time-budget=60000" if stalls else "--virtual-time-budget=12000",
                                 "--dump-dom", path.as_uri()], capture_output=True, timeout=180 if stalls else 60, check=True)
        status = result.stdout.decode().split("<body>")[-1].split("</body>")[0]
        if not status.startswith("PASS "):
            raise RuntimeError(status[:160]+" "+result.stderr.decode()[-320:])
        print(status)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("visit", type=Path)
    parser.add_argument("inventory", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--survey", action="store_true")
    mode.add_argument("--walk", type=Path, help="version two controller trace")
    mode.add_argument("--stalls", type=Path, help="delay page reads during controller replay")
    args = parser.parse_args()
    check(args.visit, args.inventory, args.survey, args.walk, args.stalls)
