# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Prepare grade profiles for an offline bidirectional visit controller replay."""
import argparse
import bisect
import itertools
import json
import math
from pathlib import Path
import subprocess

import city_trace
from city_index import encode
from city_streets import Streets, Search, island_chain, ISLAND
from city_support import VisitSupport, BLOCK, EPS, SENSITIVITY, FLOORS, longest_fragment, trace

GUIDANCE = "drift-f32-v1"
REPLAY = Path(__file__).parent / "visit/route/city-walk.mjs"


def profile(support, points):
    return scene_profile(support, support.scene_line(points))


def scene_profile(support, line, *, through=False):
    result = support.index.audit(line, include_profile=True)
    if not result["sensitivity_continuous"]:
        return None
    return witness_profile(support,line,result["profile"],result["continuous"],through=through)


def witness_profile(support, line, witness, strict, *, through=False, partial=False):
    stations = [0.]
    for a,b in itertools.pairwise(line):
        stations.append(stations[-1]+math.dist(a,b))

    def position(s):
        i = min(len(line)-2,bisect.bisect_right(stations,s)-1)
        if s >= stations[-1]:
            return line[-1]
        t = (s-stations[i])/(stations[i+1]-stations[i])
        return tuple(a+(b-a)*t for a,b in zip(line[i],line[i+1]))

    path = []
    for _,_,start,end,y0,y1 in witness:
        # Include every original bend even if an accepted numerical seam spans it.
        cuts = [start,*stations[bisect.bisect_right(stations,start):bisect.bisect_left(stations,end)],end]
        for s in cuts:
            x,z = position(s)
            y = y0 if end == start else y0+(y1-y0)*(s-start)/(end-start)
            point = [s,x,y-support.origin,z]
            if not path or path[-1] != point:
                path.append(point)
    if partial:
        lo,hi = path[0][0],path[-1][0]
        bends = [[0.,*position(lo)]]
        bends.extend([s-lo,*p] for s,p in zip(stations,line) if lo < s < hi)
        bends.append([hi-lo,*position(hi)])
        return dict(strict=strict,path=[[s-lo,x,y,z] for s,x,y,z in path],bends=bends)
    if path[-1][0] < stations[-1]:
        path.append([stations[-1],line[-1][0],path[-1][2],line[-1][1]])
    route = dict(strict=strict, path=path, bends=[[s,*p] for s,p in zip(stations,line)])
    if len(witness) == 1 and len(path) == 2:
        name, face, start, end, *_ = witness[0]
        if start == 0 and end == stations[-1]:
            route["plane"] = [name,face]
    if through:
        route["supportPlanes"] = sorted({(name,face) for name,face,*_ in witness})
    return route


def inset_profile(route, start, end):
    """Retain the original grade, clipping only inside the two endpoint segments."""
    if not 0 <= start < end <= route["path"][-1][0]:
        raise ValueError("invalid fragment interval")

    def clip(points):
        result = []
        for a,b in itertools.pairwise(points):
            if start <= a[0] <= end:
                result.append([a[0]-start,*a[1:]])
            for cut in (start,end):
                if a[0] < cut < b[0]:
                    t = (cut-a[0])/(b[0]-a[0])
                    result.append([cut-start,*(x+t*(y-x) for x,y in zip(a[1:],b[1:]))])
        if end == points[-1][0]:
            result.append([end-start,*points[-1][1:]])
        return result

    return dict(strict=route["strict"],path=clip(route["path"]),bends=clip(route["bends"]))


def fragment_passes(row):
    return bool(row["witness"]) and all(precision_passed(row[d]) for d in ("forward","reverse"))


def fragments(graph, manifest):
    """Report partial evidence separately from all complete-axis search classes."""
    if graph.header["source"].get("block") != BLOCK:
        raise ValueError("unexpected street block")
    support = VisitSupport(manifest)
    paths, axes, complete = {}, {}, []
    for page in range(len(graph.members)):
        for key,points in graph.page(page).items():
            line = support.scene_line(points)
            spans,length,_,_ = support.index.intersections(line)
            strict = trace(spans,length)
            if strict["continuous"] or trace(spans,length,SENSITIVITY)["continuous"]:
                complete.append(key)
                continue
            search = longest_fragment(spans)
            fragment = search["fragment"]
            if fragment:
                paths[key] = witness_profile(support,line,fragment["witness"],True,partial=True)
            reason = ("no_length" if not strict["projected_m"] else
                      "coverage_gap" if any(b-a > SENSITIVITY for a,b in strict["gaps_m"]) else
                      "grade_discontinuity")
            axes[key] = dict(**search,reason=reason,length_m=length,gaps_m=strict["gaps_m"],
                             projected_m=strict["projected_m"],prefix_m=strict["prefix_m"])
    replay = replay_profiles(graph,manifest,support,paths,[]) if paths else None
    summary = {k:sum(row[k] for row in axes.values()) for k in
               ("length_m","projected_m","prefix_m","seeds","searches")}
    summary.update(complete=len(complete),excluded=len(axes),fragments=len(paths),
                   fragment_m=math.fsum(row["fragment"]["length_m"] for row in axes.values() if row["fragment"]))
    retries = {}
    if replay:
        replay["partial"] = True
        margin = replay["capsule"]["radius"]+replay["capsule"]["skin"]
        for key,row in replay["results"].items():
            axis = axes[key]
            axis["passed"] = fragment_passes(row)
            if axis["passed"] or not row["witness"]:
                continue
            fragment = axis["fragment"]
            lo,hi = 0.,fragment["length_m"]
            for direction in ("forward","reverse"):
                run = row[direction]
                if run["failure"] == "support" and run["ticks"] == 0:
                    if direction == "forward" and fragment["start_m"] > EPS:
                        lo += margin
                    if direction == "reverse" and fragment["end_m"] < axis["length_m"]-EPS:
                        hi -= margin
            if (lo > 0 or hi < fragment["length_m"]) and hi-lo > .05:
                retries[key] = inset_profile(paths[key],lo,hi)
                axis["inset"] = dict(start_m=fragment["start_m"]+lo,end_m=fragment["start_m"]+hi,length_m=hi-lo)
    inset = replay_profiles(graph,manifest,support,retries,[]) if retries else None
    if inset:
        inset["partial"] = True
        for key,row in inset["results"].items():
            axes[key]["inset"]["passed"] = fragment_passes(row)
    passed = [a["fragment"]["length_m"] for a in axes.values() if a.get("passed")]
    recovered = [a["inset"]["length_m"] for a in axes.values() if a.get("inset",{}).get("passed")]
    summary.update(replayed=len(passed),replayed_m=math.fsum(passed),inset_attempts=len(retries),
                   recovered=len(recovered),recovered_m=math.fsum(recovered))
    return dict(format="osage.paris.street-fragments/1",directory=graph.digest,visit=support.visit,
                contact=support.contact,complete=sorted(complete),axes=axes,replay=replay,inset=inset,summary=summary)


def pedestrian_gaps(graph, selected):
    """Report only documented directions on the selected links, leaving the query unchanged."""
    missing = {"forward": [], "reverse": []}
    for key,direction in selected["links"]:
        permission = graph.header["edges"][key][3].get("pedestrian")
        opposite = "reverse" if direction=="forward" else "forward"
        if permission not in ("both",direction):
            missing["forward"].append(key)
        if permission not in ("both",opposite):
            missing["reverse"].append(key)
    missing["reverse"].reverse()
    return missing


def grid_schedules(rows,key):
    """Check full schedule membership before aggregating any physical results."""
    expected = set(itertools.product((False,True),(False,True),(0,4)))
    if (len(rows)!=len(expected) or any(row["id"]!=key for row in rows) or
            {(r["forward"],r["run"],r["lag"]) for r in rows}!=expected):
        raise ValueError("incomplete grid schedules")
    lengths,errors = {},{}
    limits = {"deviation":.05,"lateral":.05,"vertical":.03,"clearance":.09,"height":.02}
    for row in rows:
        mode = row["forward"],row["run"]
        lag = row["lag"]
        if (any(type(flag) is not bool for flag in mode) or type(lag) is not int
                or any(type(row.get(k)) is not int or row[k]<0
                       for k in ("changes","replayed","updates","unsupported"))):
            raise ValueError("invalid grid counters")
        steps = row["changes"]+1
        periodic = max(0,(steps-lag)//2)
        drain = int(2*periodic < steps)
        if (lengths.setdefault(mode,steps)!=steps or row["replayed"]!=lag*periodic
                or row["updates"]!=periodic+drain):
            raise ValueError("inconsistent grid cadence")
        if any(type(row.get(k)) not in (int,float) or not 0<=row[k]<math.inf for k in limits):
            raise ValueError("invalid grid measurements")
        error = row.get("gridError")
        if (type(error) not in (int,float) or not 0<=error<=row["deviation"]
                or errors.setdefault(mode,error)!=error):
            raise ValueError("inconsistent grid error")
        passed = row["unsupported"]==0 and all(row[k]<=limit for k,limit in limits.items())
        if row["pass"] is not passed:
            raise ValueError("inconsistent grid measurements")
    return all(r["pass"] for r in rows)


def grid_endpoints(manifest, grid_trace, route):
    return grid_samples(manifest,grid_trace,[route["bends"][i][1:] for i in (0,-1)])


def grid_samples(manifest, grid_trace, points):
    from city_streets import verified
    from pilot_scene import read_manifest
    files = read_manifest(manifest)["files"]
    command = [str(grid_trace.resolve(strict=True))]
    for role,suffix in (("walkHeader",".json"),("walkHeights",".bin")):
        entry = files[role]
        digest = entry["sha256"]
        if len(digest)!=64 or any(c not in "0123456789abcdef" for c in digest) or entry["path"]!="objects/"+digest+suffix:
            raise ValueError("invalid grid path")
        file = manifest.parents[1]/entry["path"]
        if len(verified(file,digest))!=entry["bytes"]:
            raise ValueError("grid size mismatch")
        command.append(str(file))
    samples = json.loads(subprocess.check_output(command,input=encode(dict(points=points))))
    return [dict(xz=point,holds=holds,ground=ground) for point,(holds,ground) in zip(points,samples,strict=True)]


def kerb_replay(graph, manifest, selected=None, *, grid_trace=None, grid_inset=False, guided=False, capture=False):
    """Keep stepped candidates out of all continuous search classes."""
    from city_kerbs import crossings, load_kerbs, rounded_profile, stepped_trace
    if grid_inset and selected is None:
        raise ValueError("grid inset requires a selected chain")
    if grid_inset and grid_trace is None:
        raise ValueError("grid inset requires a trace binary")
    if graph.header["source"].get("block") != BLOCK:
        raise ValueError("unexpected street block")
    support = VisitSupport(manifest)
    strips,edges = load_kerbs(manifest)
    paths, axes, excluded, continuous = {}, {}, [], []
    if selected is None:
        lines = (item for page in range(len(graph.members)) for item in graph.page(page).items())
    else:
        lines = [("chain",graph.geometry(selected))]
    for key,points in lines:
        line = support.scene_line(points)
        spans,length,_,_ = support.index.intersections(line)
        if trace(spans,length,SENSITIVITY)["continuous"]:
            continuous.append(key)
            continue
        hits = list(crossings(line,strips,support.origin))
        for gap in (EPS,SENSITIVITY):
            found = stepped_trace(spans,length,hits,gap)
            if found:
                witness,stations = found
                route = witness_profile(support,line,witness,gap==EPS)
                route["path"] = rounded_profile(route["path"],strips,edges)
                paths[key] = route
                axes[key] = dict(length_m=length,gap_m=gap,steps_m=stations,segments=len(route["path"])-1)
                break
        else:
            excluded.append(key)
    if grid_trace is not None and selected is None:
        # Never pass the stepped result to the continuous inventory reader.
        points = [route["bends"][i][1:] for route in paths.values() for i in (0,-1)]
        samples = grid_samples(manifest,grid_trace,points) if paths else []
        replay = replay_profiles(graph,manifest,support,paths,excluded,kerbs=True,
                                 grid_trace=grid_trace,guided=guided) if paths else {"grid":[],"results":{}}
        replay["stepped"] = True
        inventory = summarize_grid(graph,support,paths,excluded,samples,replay)
        inventory.update(format="osage.paris.grid-kerbs/1",continuous=sorted(continuous))
        for key,axis in inventory["axes"].items():
            axis.update(axes[key])
        return inventory
    endpoints = None
    if paths and grid_trace is not None:
        endpoints = grid_endpoints(manifest,grid_trace,paths["chain"])
    replay = replay_profiles(graph,manifest,support,paths,excluded,kerbs=True,
                             grid_trace=None if grid_inset else grid_trace,guided=guided,capture=capture) if paths else None
    if replay:
        replay["stepped"] = True
        for key,row in replay["results"].items():
            axes[key]["passed"] = fragment_passes(row)
    summary = dict(continuous=len(continuous),excluded=len(excluded),candidates=len(paths),
                   passed=sum(a["passed"] for a in axes.values()))
    report = dict(format="osage.paris.stepped-streets/1",directory=graph.digest,visit=support.visit,
                continuous=sorted(continuous),excluded=sorted(excluded),axes=axes,replay=replay,summary=summary)
    if grid_trace is not None:
        report["endpoints"] = endpoints
        checks = replay.get("grid",[]) if replay else []
        summary.update(grid_runs=len(checks),grid_passed=sum(r["pass"] for r in checks))
        report["full_grid_passed"] = bool(not grid_inset and endpoints and all(p["holds"] for p in endpoints)
                                          and axes["chain"]["passed"] and grid_schedules(checks,"chain"))
        if grid_inset and endpoints:
            if all(p["holds"] for p in endpoints):
                raise ValueError("no unsupported grid endpoint to trim")
            axis = axes["chain"]
            start = 0. if endpoints[0]["holds"] else .308
            end = axis["length_m"]-(0. if endpoints[1]["holds"] else .308)
            trial = inset_profile(paths["chain"],start,end)
            stops = grid_endpoints(manifest,grid_trace,trial)
            inset = dict(start_m=start,end_m=end,length_m=end-start,endpoints=stops,passed=False)
            report["inset"] = inset
            if all(p["holds"] for p in stops):
                checked = replay_profiles(graph,manifest,support,{"chain":trial},[],kerbs=True,grid_trace=grid_trace)
                checked.update(partial=True,stepped=True)
                runs = checked["grid"]
                local = fragment_passes(checked["results"]["chain"])
                inset.update(replay=checked,local=local,passed=local and grid_schedules(runs,"chain"))
                summary.update(inset_runs=len(runs),inset_passed=sum(r["pass"] for r in runs))
    if selected is not None:
        report["chain"] = dict(selected,links=list(selected["links"]))
        report["missing_pedestrian"] = pedestrian_gaps(graph,selected)
    return report


def grid_inventory(graph,manifest,support,lines,binary,*,guided=False):
    paths,excluded = line_profiles(support,lines)
    points = [route["bends"][i][1:] for route in paths.values() for i in (0,-1)]
    samples = grid_samples(manifest,binary,points)
    replay = replay_profiles(graph,manifest,support,paths,excluded,grid_trace=binary,guided=guided)
    return summarize_grid(graph,support,paths,excluded,samples,replay)


def summarize_grid(graph,support,paths,excluded,samples,replay):
    if len(samples)!=2*len(paths):
        raise ValueError("incomplete endpoint samples")
    groups = {key:[] for key in paths}
    for row in replay["grid"]:
        if row["id"] not in groups:
            raise ValueError("unexpected grid axis")
        groups[row["id"]].append(row)
    checks = {}
    for i,(key,rows) in enumerate(groups.items()):
        complete = grid_schedules(rows,key)
        endpoints = samples[2*i:2*i+2]
        local = fragment_passes(replay["results"][key])
        passed = local and all(s["holds"] for s in endpoints) and complete
        checks[key] = dict(endpoints=endpoints,local=local,passed=passed,strict=paths[key]["strict"],
                           pedestrian=graph.header["edges"][key][3].get("pedestrian"))
    return dict(format="osage.paris.grid-streets/1",directory=graph.digest,visit=support.visit,
                axes=checks,excluded=excluded,replay=replay,
                summary=dict(axes=len(checks),excluded=len(excluded),passed=sum(c["passed"] for c in checks.values()),
                             grid_runs=len(replay["grid"]),grid_passed=sum(r["pass"] for r in replay["grid"])))


def check_guidance(replay,keys,guided):
    if not guided:
        if "guided" in replay or "guidance" in replay:
            raise ValueError("unexpected grid guidance")
        return
    choices = replay.get("guidance")
    if replay.get("guided")!=GUIDANCE or not isinstance(choices,dict) or set(choices)!=set(keys):
        raise ValueError("grid guidance mismatch")
    for choice in choices.values():
        peak = choice.get("peak") if isinstance(choice,dict) else None
        if type(peak) not in (int,float) or not 0<=peak<math.inf or choice.get("corrected") is not (peak>.025):
            raise ValueError("invalid grid guidance choice")


def grid_candidates(graph,manifest,binary,report,*,guided=False):
    """Treat a prior inventory as a search filter only. Replay the selected chain anew."""
    support = VisitSupport(manifest)
    replay = report["replay"]
    check_guidance(replay,replay["results"],guided)
    if (report.get("format")!="osage.paris.grid-streets/1" or replay["directory"]!=graph.digest
            or replay["contact"]!=support.contact or replay["visit"]!=support.visit):
        raise ValueError("grid inventory revision mismatch")
    lines = {k:v for i in range(len(graph.members)) for k,v in graph.page(i).items()}
    paths,excluded = line_profiles(support,lines)
    if set(paths)!=set(replay["results"]) or excluded!=replay["excluded"]:
        raise ValueError("grid inventory grade mismatch")
    points = [route["bends"][i][1:] for route in paths.values() for i in (0,-1)]
    samples = grid_samples(manifest,binary,points)
    if report!=summarize_grid(graph,support,paths,excluded,samples,replay):
        raise ValueError("inconsistent grid inventory")
    return frozenset(k for k,axis in report["axes"].items() if axis["passed"] and axis["strict"])


def run(graph, manifest, selected=None, *, grid_trace=None, guided=False, capture=False):
    if graph.header["source"].get("block") != BLOCK:
        raise ValueError("unexpected street block")
    support = VisitSupport(manifest)
    if selected is None:
        lines = {k:v for i in range(len(graph.members)) for k,v in graph.page(i).items()}
    else:
        lines = {"chain":graph.geometry(selected)}
    if grid_trace is not None:
        if not selected:
            return grid_inventory(graph,manifest,support,lines,grid_trace,guided=guided)
        route = profile(support,lines["chain"])
        if not route:
            raise ValueError("grid replay requires a continuous grade")
        stops = grid_endpoints(manifest,grid_trace,route)
        report = replay_profiles(graph,manifest,support,{"chain":route},[],grid_trace=grid_trace,guided=guided,capture=capture)
        local = fragment_passes(report["results"]["chain"])
        runs = report["grid"]
        report.update(partial=True,endpoints=stops,missing_pedestrian=pedestrian_gaps(graph,selected),
                      full_grid_passed=local and all(s["holds"] for s in stops)
                      and grid_schedules(runs,"chain"))
        report["summary"].update(grid_runs=len(runs),grid_passed=sum(r["pass"] for r in runs))
    else:
        report = replay_lines(graph, manifest, support, lines)
    if selected:
        report["chain"] = dict(selected,links=list(selected["links"]))
    return report


def line_profiles(support, lines, *, connectors=False):
    paths, excluded = {}, []
    for key,line in sorted(lines.items()):
        route = profile(support,line)
        if route:
            if connectors:
                route["connector"] = True
            paths[key] = route
        else:
            excluded.append(key)
    return paths,excluded


def replay_lines(graph, manifest, support, lines, *, connectors=False):
    paths,excluded = line_profiles(support,lines,connectors=connectors)
    return replay_profiles(graph, manifest, support, paths, excluded)


def replay_profiles(graph, manifest, support, paths, excluded, *, kerbs=False, grid_trace=None, guided=False, capture=False):
    request = dict(visit=support.visit,contact=support.contact,paths=paths,floors=sorted(FLOORS))
    if capture:
        request["captureGrid"] = True
        if capture == "areas":
            request["paths"] = {key:dict(path, trace=True) for key,path in paths.items()}
    if guided:
        request["guided"] = GUIDANCE
    if kerbs:
        request["kerbs"] = True
    command = ["node", str(REPLAY), str(manifest)]
    if grid_trace is not None:
        command.append(str(grid_trace.resolve(strict=True)))
    checked = subprocess.run(command, input=encode(request),
                             stdout=subprocess.PIPE, check=True)
    report = json.loads(checked.stdout)
    check_guidance(report,paths,guided)
    if report["results"].keys() != paths.keys():
        raise ValueError("incomplete replay")
    report.update(visit=support.visit,contact=support.contact,directory=graph.digest,
                  strict_gap_m=EPS,sensitivity_gap_m=SENSITIVITY,excluded=excluded)
    return report


def projection(point, a, b):
    """Return horizontal distance, segment fraction and closest centreline point."""
    dx,dz = b[0]-a[0], b[1]-a[1]
    square = dx*dx+dz*dz
    along = (point[0]-a[0])*dx + (point[1]-a[1])*dz
    if along <= 0:
        t, hit = 0., a
    elif along >= square:
        t, hit = 1., b
    else:
        t = along/square
        hit = [a[0]+t*dx,a[1]+t*dz]
    return math.dist(point,hit), t, hit


def precision_passed(run):
    """Only pursuit failures can receive the additional single-stride retry."""
    current = run
    for attempt in ("tracking","precision"):
        if current["failure"] is None:
            return True
        if current["failure"] not in ("lateral","stalled") or attempt not in run:
            return False
        current = run[attempt]
    return current["failure"] is None


def nearest(graph, report, targets):
    """Reduce distances over verified geometry without joining the targets to the graph."""
    if report.get("format") in ("osage.paris.grid-streets/1","osage.paris.grid-kerbs/1"):
        raise ValueError("grid inventory is separate from nearest queries")
    if report.get("stepped") or report.get("format")=="osage.paris.stepped-streets/1":
        raise ValueError("stepped profiles cannot certify a continuous axis")
    if report.get("partial"):
        raise ValueError("partial street replay cannot certify an axis")
    edges, results = graph.header["edges"], report["results"]
    excluded = set(report["excluded"])
    if (report["directory"] != graph.digest or results.keys() | excluded != edges.keys()
            or results.keys() & excluded):
        raise ValueError("checkpoint audit requires a complete matching street replay")
    classes = ("survey","staticReplay","strictReplay","strictPedestrianBoth","strictPrecisionReplay")
    eligible = {}
    for key, edge in edges.items():
        modes = ["survey"]
        row = results.get(key)
        if row and row["witness"] and all(row[d].get("tracking",row[d])["failure"] is None
                                          for d in ("forward","reverse")):
            modes.append("staticReplay")
            if row["group"] == "strict":
                modes.append("strictReplay")
                if edge[3].get("pedestrian") == "both":
                    modes.append("strictPedestrianBoth")
        if row and row["witness"] and row["group"] == "strict":
            if all(precision_passed(row[d]) for d in ("forward","reverse")):
                modes.append("strictPrecisionReplay")
        eligible[key] = modes
    winners = {name:{} for name in targets}
    tested = exhaustive = 0
    for number,page in enumerate(graph.header["pages"]):
        lines = graph.page(number)
        xs,zs = zip(*(p for line in lines.values() for p in line))
        left,top,right,bottom = min(xs),min(zs),max(xs),max(zs)
        if page["bounds"] != [left,top,right,bottom]:
            raise ValueError("street bounds mismatch")
        exhaustive += len(targets)*sum(len(line)-1 for line in lines.values())
        for name,point in targets.items():
            x,z = point
            lower = math.dist(point,(min(right,max(left,x)),min(bottom,max(top,z))))
            best = winners[name]
            needed = {m for m in classes if m not in best or lower <= best[m][0]}
            for key,line in lines.items():
                modes = needed.intersection(eligible[key])
                if not modes:
                    continue
                for i,(a,b) in enumerate(itertools.pairwise(line)):
                    gap,t,hit = projection(point,a,b)
                    tested += 1
                    candidate = (gap,key,i,t,hit)
                    for mode in modes:
                        if mode not in best or candidate < best[mode]:
                            best[mode] = candidate
    rows = {}
    for name,point in targets.items():
        hits = dict.fromkeys(classes)
        for mode,(gap,key,index,t,hit) in winners[name].items():
            row = results.get(key)
            hits[mode] = dict(gap_m=gap, axis=key, segment=index, fraction=t, xz=hit,
                              profile=row["group"] if row else None,
                              pedestrian=edges[key][3].get("pedestrian"))
        rows[name] = dict(target_xz=point, nearest=hits, connector_verified=False)
    return dict(targets=rows, axes={m:sum(m in modes for modes in eligible.values()) for m in classes},
                projections=tested, exhaustive_projections=exhaustive)


def split_approaches(graph, hit):
    """Retain the complete line from each endpoint up to the projected junction."""
    key, segment = hit["axis"], hit["segment"]
    start,end,_,_,page = graph.header["edges"][key]
    line = graph.page(page)[key]
    if key in ISLAND:
        chain = island_chain(graph)
        start,end = chain["start"],chain["end"]
        for other in ISLAND[:ISLAND.index(key)]:
            number = graph.header["edges"][other][-1]
            segment += len(graph.page(number)[other])-1
        line = graph.geometry(chain)
    for node,part in ((start,line[:segment+1]),(end,line[segment+1:][::-1])):
        if part[-1] != hit["xz"]:
            part.append(hit["xz"])
        if len(part) > 1:
            yield node,part


def through_stops(graph, manifest, support, targets, chords, *, traces=None):
    paths, excluded, routes = {}, [], {}
    for name,row in chords["results"].items():
        stop = row["approach"]["stop"]
        if not stop:
            continue
        hit = targets[name]["nearest"]["staticReplay"]
        _,x,y,z = stop["end"]
        for node,part in split_approaches(graph,hit):
            key = f"{name}/{node}"
            line = support.scene_line(part)+[(x,z)]
            profile = scene_profile(support,line,through=True)
            routes[key] = dict(target=name, node=node, axis=hit["axis"], junction=hit["xz"],
                               stop_scene=[x,y,z], bends=len(line), access_verified=False)
            # Do not let a different overlaid floor substitute for the original stop.
            if not profile or abs(profile["path"][-1][2]-y) > 1e-6:
                excluded.append(key)
                continue
            routes[key]["length_m"] = profile["path"][-1][0]
            profile["trace"] = traces is not None
            paths[key] = profile
    if not routes:
        return None
    checked = replay_profiles(graph,manifest,support,paths,excluded) if paths else None
    if traces is not None and checked:
        for key,row in checked["results"].items():
            for direction in ("forward","reverse"):
                run = row[direction]
                if "tracking" in run:
                    run.pop("trace")
                    run = run["tracking"]
                points = run.pop("trace")
                if not row["through"]["passed"]:
                    continue
                if len(points) != run["ticks"]+1 or points[-1] != run["stop"]:
                    raise ValueError("incomplete controller trace")
                traces.append(trace_run(support,key,direction,points))
    return dict(routes=routes, excluded=excluded, replay=checked)


def trace_run(support,key,direction,points):
    from city_index import ORIGIN
    xz,heights = [],[]
    for x,y,z in points:
        heights.append(y+support.origin)
        east,north = support.frame.scene_to_en(x,z)
        xz.append([east-ORIGIN[0],ORIGIN[1]-north])
    return dict(route=key,direction=direction,ticks=len(points)-1,xz=xz,feet_ign69_m=heights)


def publish_runs(folder,support,streets,footprint,step,runs):
    from hashlib import sha256
    walk = dict(format="osage.paris.walk-trace/2",visit=support.visit,contact=support.contact,
                streets=streets,footprint=sha256(footprint).hexdigest(),step_s=step,runs=runs)
    return city_trace.stream_walk(walk,folder,footprint)


def grid_tracks(replay,sessions):
    lengths = {(r["forward"],r["run"]):r["changes"]+2 for r in replay["grid"]}
    for session in sessions:
        forward,run,points = session["forward"],session["run"],session["points"]
        if type(forward) is not bool or type(run) is not bool or lengths.pop((forward,run),None)!=len(points):
            raise ValueError("invalid grid session")
        yield forward,run,points
    if lengths:
        raise ValueError("missing grid session")


def local_points(run):
    """Keep the last attempt and strip all raw samples from the receipt."""
    for attempt in (run,run.get("tracking"),run.get("precision")):
        if attempt is None:
            continue
        points = attempt.pop("trace")
        if len(points)!=attempt["ticks"]+1 or points[-1]!=attempt["stop"]:
            raise ValueError("incomplete local area trace")
    return points


def area_evidence(report, manifest, plan):
    from city_itinerary import visits
    replay = report.get("replay",report)
    tracks = {}
    if replay:
        support = VisitSupport(manifest)
        for direction in ("forward","reverse"):
            points = local_points(replay["results"]["chain"][direction])
            xz = trace_run(support,"chain",direction,points)["xz"]
            tracks["local-"+direction] = visits(plan["areas"],xz,direction=="reverse")
        for forward,run,points in grid_tracks(replay,replay["sessions"]):
            direction = "forward" if forward else "reverse"
            pace = "run" if run else "walk"
            xz = trace_run(support,"chain",direction,points)["xz"]
            tracks[pace+"-"+direction] = visits(plan["areas"],xz,direction=="reverse")
    plan["tracks"] = tracks
    plan["passed"] = bool(report["full_grid_passed"] and len(tracks)==6
                          and all(row["missed"] is None for row in tracks.values()))
    report["itinerary"] = plan


def export_grid(report,manifest,folder):
    import official_footprint as official
    import tempfile
    replay = report.get("replay",report)
    sessions = replay.pop("sessions",[]) if replay else []
    if not report["full_grid_passed"]:
        return
    support = VisitSupport(manifest)
    if (support.visit,support.contact)!=(replay["visit"],replay["contact"]):
        raise ValueError("grid trace revision mismatch")
    if not grid_schedules(replay["grid"],"chain"):
        raise ValueError("failed grid schedules")
    runs = (trace_run(support,"grid-run" if run else "grid-walk",
                      "forward" if forward else "reverse",points)
            for forward,run,points in grid_tracks(replay,sessions))
    with tempfile.TemporaryDirectory() as tmp:
        footprint = Path(official.build(Path(tmp))["manifest"]).read_bytes()
    report["trace"] = publish_runs(folder,support,replay["directory"],footprint,replay["stepTime"],runs)


def checkpoint_audit(graph, report, manifest, *, trace_dir=None):
    from city_index import local
    from city_inventory import REVIEW
    import official_footprint as official
    import tempfile

    with tempfile.TemporaryDirectory() as tmp:
        footprint = official.build(Path(tmp))
        footprint_root = Path(footprint["manifest"]).read_bytes()
    targets = {f"district-{n}":p for n,p in footprint["checkpoints"].items()}
    targets.update({name:local(point) for name,point in REVIEW.items()})
    audit = nearest(graph, report, targets)
    support = VisitSupport(manifest)
    if (support.visit,support.contact) != (report["visit"],report["contact"]):
        raise ValueError("checkpoint replay revision mismatch")
    lines = {}
    for name,row in audit["targets"].items():
        hit = row["nearest"]["staticReplay"]
        if not hit or not hit["gap_m"]:
            continue
        line = [hit["xz"], row["target_xz"]]
        evidence = {}
        for direction,points in (("from_axis",line),("from_target",line[::-1])):
            trace = support.audit(points)
            evidence[direction] = {k:trace[k] for k in ("length_m","prefix_m","continuous",
                                                       "sensitivity_prefix_m","sensitivity_continuous")}
        row["direct_support"] = evidence
        if all(r["sensitivity_continuous"] for r in evidence.values()):
            lines[name] = line
    chords = replay_lines(graph,manifest,support,lines,connectors=True) if lines else None
    traces = [] if trace_dir is not None else None
    through = through_stops(graph,manifest,support,audit["targets"],chords,traces=traces) if chords else None
    if traces:
        audit["trace"] = publish_runs(trace_dir,support,graph.digest,footprint_root,
                                      through["replay"]["stepTime"],traces)
    return dict(audit, source=footprint["source"], direct_replay=chords, stop_routes=through,
                footprint=Path(footprint["manifest"]).stem)


def survey_chain(graph, stops, allowed):
    """Join ordered survey legs before sampling surfaces or replaying motion."""
    if len(stops) < 2:
        raise ValueError("need at least two survey stops")
    links, distance = [], 0
    for start,end in itertools.pairwise(stops):
        job = Search(graph,start,end,"survey",allowed=allowed)
        while not job.advance(16):
            pass
        if not job.result or not job.result["links"]:
            raise ValueError(f"no nonempty geometric chain from {start} to {end}")
        links.extend(job.result["links"])
        distance += job.result["distance_um"]
    chain = dict(directory=graph.digest,mode="survey",surface_verified=False,
                 start=stops[0],end=stops[-1],distance_um=distance,links=links)
    if len(stops) > 2:
        chain["via"] = list(stops[1:-1])
    return chain


def verified_kerbs(inventory):
    if inventory["format"]!="osage.paris.grid-kerbs/1" or inventory["replay"].get("stepped") is not True:
        raise ValueError("expected separate stepped inventory")
    return frozenset(key for key,axis in inventory["axes"].items()
                     if axis["strict"] and axis["gap_m"]==EPS and axis["passed"] and axis["steps_m"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("streets",type=Path)
    parser.add_argument("manifest",type=Path)
    parser.add_argument("out",type=Path)
    selection = parser.add_mutually_exclusive_group()
    parser.add_argument("--kerbs",action="store_true",help="test separate stepped profiles on a tapered visit")
    selection.add_argument("--fragments",action="store_true",help="test partial grades on excluded axes")
    selection.add_argument("--checkpoints", action="store_true", help="measure gaps at the 28 municipal targets")
    selection.add_argument("--island",action="store_true",help="follow the archived Allée des Cygnes")
    selection.add_argument("--areas",type=Path,help="select ordered horizontal discs on a filtered survey")
    selection.add_argument("--between",nargs=2,type=int,metavar=("START_NODE","END_NODE"))
    parser.add_argument("--trace-dir",type=Path,help="write accepted checkpoint or selected grid runs at controller cadence")
    parser.add_argument("--grid-trace",type=Path,help="trace_walk_grid binary for a tapered visit chain")
    parser.add_argument("--grid-inset",action="store_true",help="test a separate inset at unsupported grid endpoints")
    parser.add_argument("--grid-inventory",type=Path,help="limit survey search to strict axes passing a prior grid inventory")
    parser.add_argument("--allow-kerbs",action="store_true",help="also test and allow strict stepped survey links")
    parser.add_argument("--via",nargs="+",type=int,metavar="NODE",help="ordered intermediate survey stops")
    parser.add_argument("--guided",action="store_true",help="compensate float32 drift in grid commands")
    args = parser.parse_args()
    if args.allow_kerbs and not args.grid_inventory:
        parser.error("--allow-kerbs requires --grid-inventory")
    if args.guided and (not args.grid_trace or args.kerbs):
        parser.error("--guided requires continuous --grid-trace")
    if args.areas and (not args.grid_inventory or args.via):
        parser.error("--areas requires --grid-inventory and excludes --via")
    if args.via and not args.grid_inventory:
        parser.error("--via requires --grid-inventory")
    if args.grid_inventory and (args.kerbs or not (args.between or args.areas) or not args.grid_trace):
        parser.error("--grid-inventory requires --between or --areas with --grid-trace")
    if args.grid_inset and not (args.kerbs and args.grid_trace):
        parser.error("--grid-inset requires --kerbs and --grid-trace")
    if args.grid_trace and not args.between and (args.kerbs or args.fragments or args.checkpoints):
        parser.error("--grid-trace requires --between, --island or the continuous inventory")
    if args.kerbs and (args.fragments or args.checkpoints or args.island):
        parser.error("--kerbs accepts only --between as a selection")
    capture = bool(args.trace_dir and not args.checkpoints)
    if capture and not (args.grid_trace and (args.between or args.areas or args.island) and not args.grid_inset):
        parser.error("--trace-dir requires checkpoints or a full selected grid chain")
    graph = Streets(args.streets)
    selected = island_chain(graph) if args.island else None
    stepped = frozenset()
    if args.areas:
        capture = "areas"
    if args.between or args.areas:
        allowed = None
        if args.grid_inventory:
            import hashlib
            raw = args.grid_inventory.read_bytes()
            allowed = grid_candidates(graph,args.manifest,args.grid_trace,json.loads(raw),guided=args.guided)
            if args.allow_kerbs:
                extra = kerb_replay(graph,args.manifest,grid_trace=args.grid_trace,guided=args.guided)
                stepped = verified_kerbs(extra)
                allowed = allowed | stepped
        try:
            if args.areas:
                from city_itinerary import area_chain
                plan = area_chain(graph,json.loads(args.areas.read_bytes()),allowed)
                selected = plan.pop("chain")
            else:
                start,end = args.between
                selected = survey_chain(graph,[start,*(args.via or []),end],allowed)
        except ValueError as exc:
            parser.error(str(exc))
    uses_kerbs = bool(stepped and any(key in stepped for key,_ in selected["links"]))
    if uses_kerbs:
        report = kerb_replay(graph,args.manifest,selected,grid_trace=args.grid_trace,guided=args.guided,capture=capture)
        if report["axes"].get("chain",{}).get("gap_m")!=EPS:
            report["full_grid_passed"] = False
    elif args.kerbs:
        report = kerb_replay(graph,args.manifest,selected,grid_trace=args.grid_trace,grid_inset=args.grid_inset,capture=capture)
    else:
        report = fragments(graph,args.manifest) if args.fragments else run(graph,args.manifest,selected,grid_trace=args.grid_trace,guided=args.guided,capture=capture)
    if args.allow_kerbs:
        report["kerb_inventory"] = extra
        report["uses_kerbs"] = uses_kerbs
    if args.grid_inventory:
        report["inventory_sha256"] = hashlib.sha256(raw).hexdigest()
    if args.checkpoints:
        report["checkpoints"] = checkpoint_audit(graph,report,args.manifest,trace_dir=args.trace_dir)
    if args.areas:
        area_evidence(report,args.manifest,plan)
        report["summary"]["areas_passed"] = plan["passed"]
    if capture and args.trace_dir and (not args.areas or plan["passed"]):
        export_grid(report,args.manifest,args.trace_dir)
    elif args.areas and report.get("replay",report):
        report.get("replay",report).pop("sessions",None)
    args.out.write_bytes(encode(report))
    print(json.dumps(report["summary"]))


if __name__ == "__main__":
    main()
