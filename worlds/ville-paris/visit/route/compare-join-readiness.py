#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Replay one join capture, or compare complete modules and bundle captures cell by cell."""

import argparse
from collections import Counter
from hashlib import file_digest
import json
from pathlib import Path
import re
import runpy
from urllib.parse import parse_qs, urlsplit

HERE = Path(__file__).resolve().parent
ADJUDICATE = runpy.run_path(str(HERE / "check-join-readiness.py"))["adjudicate"]
CELLS = [(t,c) for t in ("websocket","webtransport") for c in ("cold","warm")]
BUNDLE = "/route/visit-dependencies.js"


def digest(path):
    with path.open("rb") as f:
        return file_digest(f,"sha256").hexdigest()


def dependency(path):
    return path == BUNDLE or path.startswith(("/osage-sdk/","/protobuf/"))


def read_pages(path):
    """The sequential browsers delimit each other at their authenticated route navigations."""
    visits = []
    for line in path.read_text().splitlines():
        m = re.search(r'"GET (\S+) HTTP/1\.[01]" (\d+)',line)
        if not m:
            continue
        url = urlsplit(m[1])
        if url.path == "/route.html" and url.query:
            query = parse_qs(url.query)
            assert len(visits) < len(CELLS) and query == {
                "transport":[CELLS[len(visits)][0]],"world":["ws://127.0.0.1:7878"]}
            assert m[2] == "200"
            visits.append(Counter())
        elif visits and url.path.endswith(".js"):
            assert m[2] == "200" and not url.query, m[1]
            visits[-1][url.path] += 1
    assert len(visits) == len(CELLS)
    return visits


def times(row):
    s = row["sample"]
    submit, hello = s["submit"], row["hello"]["atUnixMs"]
    manifest = row["objects"]["manifest"]["requestWallMs"]
    ready, fine = s["ready"]["renderReturned"], s["detail"]["renderReturned"]
    assert submit <= row["sdkRequestWallMs"]+2 and row["sdkRequestWallMs"] <= hello+2
    assert submit <= hello <= manifest+2 and manifest <= min(ready,fine)+2
    ticks = dict(submit_to_sdk_request=row["sdkRequestWallMs"]-submit, submit_to_hello=hello-submit,
                 hello_to_manifest_request=manifest-hello, manifest_request_to_supported_frame=ready-manifest,
                 submit_to_supported_frame=ready-submit, submit_to_fine_frame=fine-submit,
                 submit_to_moving_offer=row["wireOffer"]["atUnixMs"]-submit,
                 submit_to_acknowledged_frame=s["acceptedFrame"]["renderReturned"]-submit)
    return {k:round(v,3) for k,v in ticks.items()}


def module_summary(row, pages, report):
    served = {p:n for p,n in pages.items() if dependency(p)}
    assert all(n == 1 for n in served.values())
    mode = report.get("mode","modules")
    if mode == "modules":
        assert all(k in served for k in ("/osage-sdk/index.js","/protobuf/index.js")) and BUNDLE not in served
    else:
        assert mode == "bundle" and served == {BUNDLE:1}
    result = dict(requests=sum(served.values()),paths=sorted(served),body_sha256=None,body_bytes=None,encoded_bytes=None)
    if "mode" in report:
        assert mode == row["mode"]
        graph = row["graph"]
        assert Counter(f["path"] for f in graph) == served
        for entry in [*graph,row["sessionEntry"],row["wasm"]]:
            assert re.fullmatch("[0-9a-f]{64}",entry["sha256"]) and entry["durationMs"] >= 0
            if report.get("revalidate_wasm") and entry is row["wasm"]:
                validation = entry["validation"]
                assert entry["cacheControl"] == "no-cache" and validation["encoding"] == "gzip"
                assert 0 <= entry["encodedTransferBytes"] < entry["bodyBytes"]
                if validation["status"] == 304:
                    assert row["cache"] == "warm" and validation["ifNoneMatch"] == validation["etag"]
                else:
                    assert validation["status"] == 200 and validation["ifNoneMatch"] != validation["etag"]
            else:
                assert entry["cacheControl"] == "no-store" and 0 < entry["bodyBytes"] <= entry["encodedTransferBytes"]
            assert entry["requestWallMs"] >= row["sample"]["submit"]-2
        assert all(f["requestWallMs"]+f["durationMs"] <= row["hello"]["atUnixMs"]+2 for f in graph)
        assert row["sessionEntry"]["path"] == "/route/shared.js"
        assert row["sessionEntry"]["sha256"] == report["source_sha256"]["shared.js"]
        assert row["wasm"]["path"] == "/route/bollard-motion.wasm"
        if mode == "modules":
            assert row["routeDocument"]["sha256"] == report["source_sha256"]["route.html"]
        else:
            assert graph[0]["sha256"] == report["bundle_sha256"]
        result.update(body_sha256={f["path"]:f["sha256"] for f in graph},
                      body_bytes=sum(f["bodyBytes"] for f in graph),
                      encoded_bytes=sum(f["encodedTransferBytes"] for f in graph))
    return result


def capture(directory):
    report = json.loads((directory/"receipt.json").read_bytes())
    assert report["complete"] and report["software"] and report["cut"] is False
    assert len(report["visits"]) == len(CELLS)
    assert digest(directory/"region.log") == report["region_log_sha256"]
    pages = read_pages(directory/"page.log")
    if report.get("revalidate_wasm"):
        wire = re.findall(r'"GET /route/bollard-motion\.wasm HTTP/1\.[01]" (\d+)', (directory/"page.log").read_text())
        assert list(map(int,wire)) == [row["wasm"]["validation"]["status"] for row in report["visits"]]
    if "mode" in report:
        assert digest(directory/"page.log") == report["page_log_sha256"]
    region = (directory/"region.log").read_text().split("session joined")[1:]
    assert len(region) == len(CELLS)
    cells = {}
    for i,(transport,cache) in enumerate(CELLS):
        row = report["visits"][i]
        assert (row["transport"],row["cache"]) == (transport,cache) and row["manifest"] == report["manifest"]
        label = transport+"-"+cache
        raw = json.loads((directory/(label+".json")).read_bytes())
        counters = directory/(label+"-qdisc.json")
        assert digest(counters) == row["qdisc_samples_sha256"]
        ADJUDICATE(raw,"session joined"+region[i],"join-"+transport,json.loads(counters.read_bytes()))
        assert all(row[k] == v for k,v in raw.items())
        assert set(row["objects"]) == {"manifest","route","contact","door","visual"}
        for obj in row["objects"].values():
            assert obj["disk"] == (cache == "warm")
            if cache == "warm":
                assert obj["encodedTransferBytes"] == 0
            else:
                assert obj["encodedTransferBytes"] >= obj["bodyBytes"]
        graph = module_summary(row,pages[i],report)
        wasm = None
        if "wasm" in row:
            w = row["wasm"]
            start = w["requestWallMs"]-row["sample"]["submit"]
            wasm = dict(request_since_submit_ms=round(start,3),duration_ms=round(w["durationMs"],3),
                        finish_since_submit_ms=round(start+w["durationMs"],3),encoded_bytes=w["encodedTransferBytes"],
                        body_bytes=w["bodyBytes"],sha256=w["sha256"])
        byte_bounds = row["qdisc_bytes_since_submit"]["first_offer"].values()
        cells[label] = dict(phases_ms=times(row),regional_application_ms=row["since_submit_ms"]["regional_application_bounds"],
                            first_offer_bytes=[sum(pair[j] for pair in byte_bounds) for j in (0,1)],graph=graph,wasm=wasm,
                            other_scripts={k:v for k,v in pages[i].items() if not dependency(k)})
    graph0 = next(iter(cells.values()))["graph"]
    assert all(c["graph"]["paths"] == graph0["paths"] and c["graph"]["body_sha256"] == graph0["body_sha256"]
               for c in cells.values())
    first = report["visits"][0]["sample"]["submit"]
    last = max(report["visits"][-1]["sample"][k]["readback"] for k in ("ready","acceptedFrame","detail"))
    for prev, nxt in zip(report["visits"],report["visits"][1:]):
        assert max(prev["sample"][k]["readback"] for k in ("ready","acceptedFrame","detail")) < nxt["sample"]["submit"]
    return report,dict(mode=report.get("mode","modules"),receipt_sha256=digest(directory/"receipt.json"),
                       browser_interval_unix_ms=[first,last],cells=cells)


def comparable(control, candidate, a, b):
    wasm_trial = candidate.get("revalidate_wasm", False)
    assert not control.get("revalidate_wasm")
    assert a["mode"] == ("bundle" if wasm_trial else "modules") and b["mode"] == "bundle"
    assert "mode" in control, "use a contemporary measured-body control for a paired comparison"
    for key in ("server_sha256","manifest","browser","software","cut","source_sha256","probe_sha256"):
        assert control[key] == candidate[key], key
    def options(report):
        return {q["handle"]:(q["kind"],q.get("parent"),q["options"]) for q in report["qdiscs"]}
    assert options(control) == options(candidate)
    deltas = {}
    for i,(transport,cache) in enumerate(CELLS):
        label = transport+"-"+cache
        left, right = a["cells"][label], b["cells"][label]
        old, new = control["visits"][i], candidate["visits"][i]
        assert {k:(v["sha256"],v["bodyBytes"],v["disk"]) for k,v in old["objects"].items()} == {
               k:(v["sha256"],v["bodyBytes"],v["disk"]) for k,v in new["objects"].items()}
        assert old["routeDocument"]["normalizedSha256"] == new["routeDocument"]["normalizedSha256"]
        if wasm_trial:
            assert old["routeDocument"] == new["routeDocument"] and left["graph"] == right["graph"]
        else:
            assert old["routeDocument"]["imports"] == ["/osage-sdk/index.js","/protobuf/index.js"]
            assert left["graph"]["requests"] > right["graph"]["requests"]
        assert new["routeDocument"]["imports"] == [BUNDLE,BUNDLE]
        assert left["other_scripts"] == right["other_scripts"]
        # The browser chooses when to request its favicon. Compare all code, styles and the document.
        assert sorted(p for p in old["naturalPrejoinRequests"] if p!="/favicon.ico") == sorted(
               p for p in new["naturalPrejoinRequests"] if p!="/favicon.ico")
        for field in ("sha256","body_bytes"):
            assert left["wasm"][field] == right["wasm"][field]
        for field in ("width","height","support","projection"):
            assert old["sample"]["ready"][field] == new["sample"]["ready"][field]
        assert old["sample"]["movement"]["forward"] == new["sample"]["movement"]["forward"]
        deltas[label] = {k:round(v-left["phases_ms"][k],3) for k,v in right["phases_ms"].items()}
    return deltas


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("control",type=Path)
    cli.add_argument("candidate",type=Path,nargs="?")
    cli.add_argument("--route-dependencies",type=Path,help="also verify the candidate against this compiled bundle")
    args = cli.parse_args()
    control, a = capture(args.control)
    output = {"control":a}
    if args.candidate:
        candidate, b = capture(args.candidate)
        if args.route_dependencies:
            assert digest(args.route_dependencies) == candidate["bundle_sha256"]
        c0,c1 = a["browser_interval_unix_ms"]
        b0,b1 = b["browser_interval_unix_ms"]
        assert c1 < b0 or b1 < c0, "the two measured arms overlap"
        output.update(candidate=b,observed_order="control-first" if c1<b0 else "candidate-first",
                      candidate_minus_control_ms=comparable(control,candidate,a,b))
    elif args.route_dependencies:
        cli.error("--route-dependencies requires a candidate capture")
    print(json.dumps(output,indent=2,allow_nan=False))
