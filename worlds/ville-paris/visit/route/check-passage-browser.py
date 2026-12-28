# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Run the visit's streaming Wasm loader and SDK controls on loopback."""
import argparse
import json
from pathlib import Path
import re
import runpy
import subprocess
import tempfile
from threading import Thread

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("descriptors", type=Path)
parser.add_argument("arrival", type=Path, nargs="?")
parser.add_argument("--heels", type=Path, nargs=2, metavar=("DELIVERY", "NATIVE_PCM"))
args = parser.parse_args()
route = Path(__file__).resolve().parent
visit = runpy.run_path(str(route.parents[1] / "serve-visit.py"))
files = visit["FILES"]
imports = re.search(r'<script type="importmap">.*?</script>', files["/route.html"].read_text(), re.S)[0]
page = """<!doctype html>""" + imports + """<body><pre>pending</pre><script type=module>
const sink=document.querySelector('pre');
const keep=setInterval(()=>{},1);
try {
  const {checkPassages,checkFootfalls}=await import('/route/check-road-passages.js');
  const ok=value=>{if(!value) throw Error('Failed passage control')};
  const equal=(a,b)=>{if(a!==b) throw Error(String(a)+' differs from '+String(b))};
  const deepEqual=(a,b)=>equal(JSON.stringify(a),JSON.stringify(b));
  const read=async name=>new Uint8Array(await (await fetch('/'+name+'.bin')).arrayBuffer());
  const replay=location.search.includes('mapped') ? await (await fetch('/replay.json')).json() : undefined;
  const paths=await checkPassages({ok,equal,deepEqual},read,undefined,replay);
  const rows=paths.map(p=>p.energy);
  if(location.search.includes('heels')) {
    const {observeDoorAudio}=await import('/route/live-door-pcm.js');
    observeDoorAudio();
    const report=await checkFootfalls({ok,equal,deepEqual},await (await fetch('/heels.json')).json(),
      new Float32Array((await read('native')).buffer));
    const track=doorAudioTape.tracks.remote;
    if(track.error) throw Error(track.error);
    equal(track.events.length,report.steps);
    equal(track.commands.length,report.steps);
    ok(track.destination && !track.gap && !track.overflow);
    for(const [i,event] of track.events.entries()) {
      equal(event.id,101+i);
      equal(event.sequence,i+1);
      equal(event.material,event.relative[0]>0?'paving':'asphalt');
    }
    rows.push({...report,receipts:track.events.length});
  }
  sink.textContent=JSON.stringify(rows);
} catch(error) {sink.textContent=error.stack??String(error);}
clearInterval(keep);
</script>"""

with tempfile.TemporaryDirectory() as work, visit["ThreadingHTTPServer"](("127.0.0.1", 0), visit["Handler"]) as server:
    files["/trial.html"] = Path(work) / "trial.html"
    files["/trial.html"].write_text(page)
    files["/route/check-road-passages.js"] = route / "check-road-passages.js"
    for name in ("impact", "paris"):
        files[f"/{name}.bin"] = args.descriptors / f"{name}_descriptors.bin"
    query = ""
    if args.arrival:
        files["/replay.json"] = args.arrival
        query = "?mapped"
    if args.heels:
        files["/route/live-door-pcm.js"] = Path(work) / "probe.js"
        files["/route/live-door-pcm.js"].write_bytes((route / "live-door-pcm.mjs").read_bytes())
        files["/heels.json"] = args.heels[0]
        files["/native.bin"] = Path(work) / "native.bin"
        files["/native.bin"].write_bytes(args.heels[1].read_bytes())
        query += "&heels" if query else "?heels"
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        result = subprocess.run([
            "chromium", "--headless", "--disable-gpu", "--disable-background-networking", "--disable-extensions",
            "--disable-sync", "--no-first-run", "--no-default-browser-check", "--mute-audio",
            "--host-resolver-rules=EXCLUDE 127.0.0.1, MAP * ~NOTFOUND", "--user-data-dir="+work+"/profile",
            "--virtual-time-budget=120000", "--dump-dom", f"http://127.0.0.1:{server.server_port}/trial.html{query}"
        ], text=True, capture_output=True, timeout=40, check=True)
    finally:
        server.shutdown()
    text = result.stdout.partition("<pre>")[2].partition("</pre>")[0]
    print(text[:400])
    if not text.startswith("["):
        raise RuntimeError(result.stdout[:300] + result.stderr[-350:])
    bands = [.25, .04, .0025]
    expected = [[x*x for x in bands], bands, bands, [1]*3, [1]*3]
    if args.arrival:
        expected.extend([bands, [1]*3, bands])
    rows = json.loads(text)
    if args.heels:
        report = rows.pop()
        assert report["steps"] >= 2 and report["messages"] > report["steps"]
        assert report["samples"] == report["steps"] * 40960 and report["peak"] < 1e-5
    assert rows == expected
