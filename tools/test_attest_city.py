# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Fast evidence checks for the paired S6 attester, with no city assets or renderer."""

import math
from pathlib import Path
import runpy
import struct
import tempfile
import unittest

city = runpy.run_path(str(Path(__file__).with_name("attest-city.py")))


def route():
    return dict(manifest="a"*64, shapes="b"*64,
                courtyard=dict(building="gate", street="street", arrival_xz=[9, 0], support_id="floor",
                               passy_xz=[0, -200], route_xz=[[i, 0] for i in range(4, 10)]),
                route=dict(route=[dict(xz=[i, 0]) for i in range(5)], bridge_direction_xz=[0, 1]))


def camera():
    half = .1*math.tan(math.radians(32))
    radius = math.hypot(.1, half, half*16/9)
    stops = []
    for leg, goals in (("court", [[i, 0] for i in range(1, 10)]),
                       ("court-return", [[i, 0] for i in reversed(range(9))]),
                       ("passy", [[0, -200]]), ("passy-return", [[0, 0]])):
        for x, z in goals:
            stops.append(dict(leg=leg, requested=[x, z], feet=[x, 0, z], sample=(1+len(stops))*1000,
                              support="collider/floor"))
    return dict(manifest="a"*64, contact_shapes_sha256="b"*64, trajectory_sha256="c"*64,
                camera_backend="browser", path_mode="physical", camera_mode="eyes", hz=60,
                ground=dict(unsupported=0, first_unsupported=None, not_grounded=0),
                path_length_m=418, max_step_m=.04, near_m=.1, vertical_fov_deg=64,
                aspect=16/9, eye_height_m=1.65, near_corner_radius_m=radius,
                near_plane_margin_m=.5-radius, continuous_clearance_lower_bound_m=.5,
                stations=stops, samples=20001,
                closed_portal=dict(intersected_segments=[8500, 9500], minimum_sample_m=.01))


class CityEvidence(unittest.TestCase):
    def test_live_material_recording_identity(self):
        names = ("check-footstep-page.mjs", "footstep-timing.mjs", "footstep-materials.mjs",
                 "s6-browser-controls.mjs", "browser-tab.mjs")
        hashes = {name: "c"*64 for name in names}
        sources = [dict(path=path, sha256="d"*64) for path in (
            "/route/prediction.js", "/route/walker.js", "/route/bollard-motion.wasm",
            "/sound/osage_sound_web.wasm", "/sound/footsteps-worklet.js", "/sound/footsteps.js")]
        trial = {name+"_sha256": "d"*64 for name in ("walker", "cadence", "wasm", "sound", "worklet")}
        receipt = dict(manifest_sha256="a"*64, mode="main", server_sha256="b"*64, browser="Chromium",
                       sources=sources, harness_sha256=hashes, probe_sha256="c"*64)

        def verify(mode):
            return city["recording_build"](receipt, "a"*64, mode, trial, "e"*64)

        self.assertEqual(verify("main")["server"], "b"*64)
        with self.assertRaisesRegex(ValueError, "predictor"):
            verify("worker")
        receipt["mode"] = "worker"
        with self.assertRaisesRegex(ValueError, "bundle"):
            verify("worker")
        sources.append(dict(path="/route/walk-worker.bundle.js", sha256="e"*64))
        self.assertEqual(verify("worker")["browser"], "Chromium")
        sources.append(dict(path="/sound/osage_sound_web.wasm", sha256="a"*64))
        with self.assertRaisesRegex(ValueError, "source"):
            verify("worker")
        receipt["manifest_sha256"] = "b"*64
        with self.assertRaisesRegex(ValueError, "visit"):
            verify("worker")

    def test_grounded_strike_replay(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/"eyes.json"
            # One airborne interval postpones the first strike to sample 31.
            points = [(n/40, 0., 0., (0 if n == 4 else 32768) + int(n == 31)) for n in range(32)]
            raw = b"".join(struct.pack("<3dH", *point) for point in points)
            xyz = b"".join(struct.pack("<3d", x, 1.65, z) for x, _, z, _ in points)
            Path(str(path)+".feet").write_bytes(raw)
            Path(str(path)+".xyz").write_bytes(xyz)
            shapes = [dict(name="road"), dict(name="court", footstepMaterial="paving")]
            hit = dict(sample=31, id=1, speed=1.5, material="paving")
            track = dict(feet_sha256=city["sha"](raw), strikes=[hit])
            row = dict(samples=32, trajectory_sha256=city["sha"](xyz), path_length_m=31/40,
                       max_step_m=.025, stations=[], footsteps=track, ground=dict(not_grounded=1))
            context = {}

            def replay():
                return city["check_strikes"](path, row, shapes, context)

            self.assertEqual(replay(), dict(asphalt=0, paving=1))
            for change in (dict(sample=30), dict(id=2), dict(speed=1), dict(material="asphalt")):
                track["strikes"] = [{**hit, **change}]
                with self.assertRaisesRegex(ValueError, "stride timing"):
                    replay()
                self.assertEqual(context["sample"], 31)
            track["strikes"] = [hit, hit]
            with self.assertRaisesRegex(ValueError, "stride or ground"):
                replay()
            track["strikes"] = [hit]
            Path(str(path)+".feet").write_bytes(raw[:-1])
            with self.assertRaisesRegex(ValueError, "feet trace"):
                replay()
            Path(str(path)+".feet").unlink()
            with self.assertRaises(FileNotFoundError):
                replay()

    def test_material_contrast_per_attack(self):
        before = [(33, "asphalt", "a"), (65, "asphalt", "b")]
        after = [before[0], (65, "paving", "c")]
        context = {}
        compare = city["contrast_attacks"]
        self.assertEqual(compare(before, after, context), 1)
        for material, digest in (("asphalt", "c"), ("paving", "b")):
            with self.assertRaisesRegex(ValueError, "contrast"):
                compare(before, [before[0], (65, material, digest)], context)
            self.assertEqual(context["sample"], 65)

    def test_archived_position_comparison(self):
        with tempfile.TemporaryDirectory() as tmp:
            left, right = Path(tmp)/"browser.json", Path(tmp)/"native.json"

            def write(path, offset):
                data = struct.pack("<6d", 0, offset, 0, .02, offset, 0)
                Path(str(path)+".xyz").write_bytes(data)
                return dict(trajectory_sha256=city["sha"](data), samples=2, ground={},
                            max_step_m=.02, path_length_m=.02, max_browser_difference_m=offset,
                            stations=[dict(sample=1, eye=[.02, offset, 0])])

            context = {}
            browser = write(left, 0)

            def compare(row):
                return city["compare_positions"](left, browser, right, row, context)

            with self.assertRaises(FileNotFoundError):
                compare(browser)
            native = write(right, .0005)
            self.assertEqual(compare(native), dict(peak_m=.0005, sample=0))
            with self.assertRaisesRegex(ValueError, "reported"):
                compare(dict(native, max_browser_difference_m=0))
            with self.assertRaisesRegex(ValueError, "travel"):
                compare(dict(native, path_length_m=.03))
            with self.assertRaisesRegex(ValueError, "station eye"):
                compare(dict(native, stations=browser["stations"]))
            self.assertEqual(context["sample"], 1)
            write(right, .0006)
            with self.assertRaisesRegex(ValueError, "digest"):
                compare(native)
            with self.assertRaisesRegex(ValueError, "millimetre"):
                compare(write(right, .001))
            self.assertEqual(context["sample"], 0)
            with self.assertRaisesRegex(ValueError, "non-finite"):
                compare(write(right, float("nan")))

    def test_camera_failures(self):
        def check(row):
            return city["check_camera"](row, route(), ("physical", "eyes"))
        self.assertGreater(check(camera()), 0)
        for mutate in (lambda r: r["ground"].update(unsupported=1),
                       lambda r: r.update(near_plane_margin_m=.7),
                       lambda r: r.update(contact_shapes_sha256="d"*64),
                       lambda r: r["stations"][8].update(support="street"),
                       lambda r: r["stations"][2].update(requested=[3, 10]),
                       lambda r: r["closed_portal"].update(intersected_segments=[8500, 8600]),
                       lambda r: r.update(max_step_m=float("nan"))):
            row = camera()
            mutate(row)
            with self.subTest(line=mutate.__code__.co_firstlineno), self.assertRaises(ValueError):
                check(row)

    def test_live_goal_is_independent_of_the_other_run(self):
        run = dict(courtyard=dict(building="gate", street="street", arrival=[9, 0], support="floor"),
                   first=[dict(pose=dict(x=0, z=0, tick="1"))],
                   stations=[dict(goal=[2, 0], pose=dict(x=2, y=0, z=0, tick="9"), elapsed_ms=15)])
        context = {}
        with self.assertRaisesRegex(ValueError, "missed live station"):
            city["check_walk"](run, route(), context)
        self.assertEqual(context, dict(station=0, tick=9))
        run["stations"][0].update(goal=[1, 0], pose=dict(x=1, y=0, z=0, tick="9"), camera=dict(eye=[2, 1.65, 0]))
        with self.assertRaisesRegex(ValueError, "camera station"):
            city["check_walk"](run, route(), context)

    def test_missing_and_damaged_are_distinct(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/("a"*64+".json")
            inputs = ([path]*6, [path]*6)
            self.assertEqual(city["attest"](inputs)["checks"], "inconclusive")
            path.write_text("{}")
            result = city["attest"](inputs)
            self.assertEqual(result["checks"], "fail")
            self.assertEqual(result["gates"]["bundles"]["revision"], path.stem)

    def test_draw_intervals_include_stalls(self):
        # 100 intervals of 1..99 and 1100 ms. One stall spans a mark.
        rows = [[1, "1", 480, 360]]
        for i in range(1, 101):
            rows.append([rows[-1][0]+(i if i < 100 else 1100), str(i+1), 240, 180])
        trace = dict(start=0, end=6100, stops=[[50, "10"], [5000, "100"], [6099, "101"]],
                     rows=rows, actor="a", interruptions=[])
        visitor = dict(actor="a", pose=dict(tick="101"))
        stations = [dict(pose=dict(tick=str(i))) for i in (10, 100, 101)]
        def summarize(**changes):
            return city["frame_summary"](dict(trace, **changes), visitor, stations, True)
        result = summarize()
        self.assertEqual([result[k] for k in ("p50_ms", "p95_ms", "p99_ms", "max_ms")], [50, 95, 99, 1100])
        self.assertEqual(result["over_1s"], 1)
        self.assertEqual(result["worst"]["destination"], 1)
        self.assertEqual(result["buffers"], {"480x360": 1, "240x180": 100})
        self.assertEqual(sum(r["intervals"] for r in result["legs"])+result["after_return"]["intervals"], 100)
        for changes in (dict(interruptions=["visibilitychange"]), dict(overflow=True), dict(actor="b"),
                        dict(stops=trace["stops"][:-1]), dict(rows=rows[:-1]),
                        dict(rows=rows[:2]+rows[1:]), dict(rows=[[1, "3", 1, 1]]+rows[1:]),
                        dict(rows=[[1, "1", 0, 1]]+rows[1:]), dict(end=math.nan),
                        dict(stops=[[50, "12"], *trace["stops"][1:]])):
            with self.subTest(changes=list(changes)), self.assertRaises(ValueError):
                summarize(**changes)

    def test_draw_phases_keep_boundary_intervals(self):
        rows = [[1+10*i, str(i+1), 427, 252] for i in range(59)]
        stops = [[6+10*i, str(i+1)] for i in range(58)]
        trace = dict(start=0, end=583, stops=stops, rows=rows, actor="w", interruptions=[])
        visitor = dict(actor="w", pose=dict(tick="60"))
        result = city["frame_summary"](trace, visitor, [{}]*58, False)
        self.assertEqual({name: row["intervals"] for name, row in result["phases"].items()},
                         dict(courtyard_out=9, courtyard_back=9, passy_out=20, passy_back=20))
        self.assertEqual(result["phases"]["passy_back"]["p95_ms"], 10)
