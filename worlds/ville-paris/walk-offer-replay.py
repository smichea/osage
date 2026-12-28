# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Replay walk offers with recorded or simulated feedback against regional deadlines."""


def candidate_stream(rows, delay, feedback=None, *, include_stalls=False):
    """Keep the original start, receipt order and cumulative acknowledgement."""
    first, actor = rows[0]["first"], rows[-1]["actor"]
    latest = latest_state = -1
    ack = 0
    previous = None
    for row in rows:
        kind = row["kind"]
        if kind not in ("display", "state", "timer"):
            continue
        offset = row["tick"]-first
        if offset < 0:
            continue
        if kind == "timer":
            if ack or latest >= 120:
                continue
            shared = False
        elif kind == "display":
            latest = max(latest, offset)
            shared = True
        else:
            applied = dict(row["acks"]).get(actor)
            if applied is None:
                continue
            if feedback is not None:
                applied = feedback(row, applied)
            fresh = offset > latest_state
            latest_state = max(latest_state, offset)
            if applied <= ack:
                if not (include_stalls and fresh and applied == ack and ack > 0):
                    continue
                kind = "stalled"
            ack = applied
            shared = kind == "state" and offset >= 40 and offset > latest
        if not delay <= offset < 120 or ack >= 192:
            continue
        if previous is None and "sent_steps" not in row:
            continue
        option = dict(offset=offset, source=kind, ack=ack, through=min(ack+24, 192),
                      at=row["applied_us"], shared=shared)
        if previous is not None and option["at"] < previous:
            raise ValueError("walk application clock regressed")
        if previous is None and ack:
            raise ValueError("missing initial walk offer")
        previous = option["at"]
        yield option
    if previous is None:
        raise ValueError("missing initial walk offer")


def candidates(rows, delay):
    return list(candidate_stream(rows, delay))


def edges(options, deadlines, spacing):
    """An edge cannot skip an acknowledged or already consumed step."""
    links = [[] for _ in options]
    for j, current in enumerate(options):
        for i in range(j):
            previous = options[i]
            last = previous["through"]
            if not current["ack"] <= last < current["through"]:
                continue
            if spacing and current["offset"] < previous["offset"]+spacing:
                continue
            deadline = deadlines.get(last+1)
            if deadline is None or current["at"] <= deadline:
                links[j].append(i)
    return links


def optimize(options, links, target, limits, cap):
    """Minimise calls for each achievable count of timely prefix extensions."""
    # At a given node all paths have covered the same prefix. Future gains
    # depend only on this node, regardless of which earlier deadlines were met.
    paths = [{} for _ in options]
    paths[0][sum(step < options[0]["through"] and options[0]["at"] <= limit
                 for step, limit in limits)] = (0,)
    finals = {}
    for j, current in enumerate(options):
        for i in links[j]:
            gain = sum(options[i]["through"] <= step < current["through"] and current["at"] <= limit
                       for step, limit in limits)
            for score, prior in paths[i].items():
                best = paths[j].get(score+gain)
                if best is None or len(prior)+1 < len(best):
                    paths[j][score+gain] = prior+(j,)
        if current["through"] >= target:
            for score, path in paths[j].items():
                if score not in finals or len(path) < len(finals[score]):
                    finals[score] = path

    def choice(bound):
        feasible = [score for score, path in finals.items() if bound is None or len(path) <= bound]
        if not feasible:
            return None
        score = max(feasible)
        return dict(met=score, packets=len(finals[score]), indices=list(finals[score]))

    return dict(capped=choice(cap), unlimited=choice(None))


def earliest(options, links, target, stalls, cap):
    """An individually earliest node must also permit completion of the walk trace."""
    inf = len(options)+1
    forward = [inf]*len(options)
    forward[0] = 1
    for j in range(1, len(options)):
        forward[j] = min((forward[i]+1 for i in links[j]), default=inf)
    back = [0 if o["through"] >= target else inf for o in options]
    for j in reversed(range(len(options))):
        for i in links[j]:
            back[i] = min(back[i], back[j]+1)
    result = []
    for s in stalls:
        valid = [j for j, o in enumerate(options) if o["through"] > s["step"]
                 and forward[j] < inf and back[j] < inf]
        result.append(dict(step=s["step"], start=s["start"], unlimited=next(iter(valid), None),
                           capped=next((j for j in valid if forward[j]+back[j] <= cap), None)))
    return result


def receipt_indices(options, *, expanded=False, display_gap=3, first_gap=None):
    indices = [0]
    for j, current in enumerate(options[1:], 1):
        if not expanded and not current["shared"]:
            continue
        gap = 3 if current["source"] == "state" else display_gap
        if len(indices) == 1 and first_gap is not None:
            gap = first_gap
        if current["offset"] >= options[indices[-1]]["offset"]+gap:
            indices.append(j)
    return indices


def receipt_plan(options, deadlines, target, limits, cap, *, expanded, display_gap):
    """Take the first eligible trigger without inspecting future receipts."""
    indices = receipt_indices(options, expanded=expanded, display_gap=display_gap)
    last = 0
    for j in indices:
        offer = options[j]
        if offer["ack"] > last:
            return dict(unsupported=j, reason="acknowledgement", through=last)
        if last+1 in deadlines and offer["at"] > deadlines[last+1]:
            return dict(unsupported=j, reason="service cutoff", through=last,
                        late_us=offer["at"]-deadlines[last+1])
        last = offer["through"]
    if last < target or len(indices) > cap:
        return dict(unsupported="terminal", through=last, packets=len(indices))
    hits = {key: sum(any(options[j]["through"] > step and options[j]["at"] <= limit for j in indices)
                     for step, limit in pairs) for key, pairs in limits.items()}
    return dict(unsupported=None, indices=indices, through=last, packets=len(indices), **hits)


def wait_slots(rows, options, indices, wait_us):
    """Reserve each baseline slot. A timeout wins timestamp ties."""
    if type(wait_us) is not int or wait_us < 0:
        raise ValueError("invalid display wait")
    first, actor = rows[0]["first"], rows[-1]["actor"]
    pending = None
    offers = []
    newest = -1

    def flush(at, reason, ack=None):
        nonlocal pending
        original = options[pending]
        value = original["ack"] if ack is None else ack
        offers.append(dict(index=pending, at=at, ack=value, through=min(value+24, 192),
                           waited_us=at-original["at"], reason=reason))
        pending = None

    for row in rows:
        if row["kind"] not in ("display", "state"):
            continue
        tick = row["tick"]-first
        at = row["applied_us"]
        if pending is not None and at >= expiry:
            flush(expiry, "timeout")
        if "sent_steps" in row and pending is not None:
            flush(at, "next slot")
        if row["kind"] == "state" and tick >= 0:
            applied = dict(row["acks"]).get(actor)
            if applied is not None:
                newest = max(newest, tick)
                if pending is not None and tick >= options[pending]["offset"]:
                    if tick > options[pending]["offset"]:
                        flush(at, "overtaken")
                    elif applied > options[pending]["ack"]:
                        flush(at, "advanced", applied)
                    else:
                        flush(at, "unchanged")
        if "sent_steps" in row:
            pending = indices[len(offers)]
            original = options[pending]
            if (not wait_us or not offers or row["kind"] != "display" or newest >= tick
                    or original["through"] == 192):
                flush(at, "immediate")
            else:
                expiry = at+wait_us
    if pending is not None:
        flush(expiry, "timeout")
    if len(offers) != len(indices) or any(b["at"] < a["at"] or b["through"] < a["through"]
                                         for a, b in zip(offers, offers[1:])):
        raise ValueError("walk slot order changed")
    return offers


def repeat_slots(rows, wait_us, *, compressed=False):
    """Hold only redundant display offers, always keeping the original retransmission slot."""
    if type(wait_us) is not int or wait_us < 0:
        raise ValueError("invalid repeat wait")
    actor = rows[-1]["actor"]
    offers = []
    pending = None

    def release(at, reason, ack=None):
        nonlocal pending
        i, tick, start, end, base = pending
        if ack is None:
            ack = base
        if at < start or ack > (offers[-1]["through"] if offers else 0):
            raise ValueError("invalid repeat release")
        offers.append(dict(index=i, offset=tick-rows[0]["first"], at=at, ack=ack,
                           through=min(192, ack+24), waited_us=at-start, reason=reason,
                           return_us=at+end-start))
        pending = None

    for i, row in enumerate(rows):
        if row["kind"] not in ("state", "display"):
            continue
        if pending:
            at = row["applied_us"]
            if "sent_steps" in row:
                release(min(at, expiry), "timeout" if expiry <= at else "next slot")
            elif row["kind"] == "state":
                decoded = row["walk_ack_us"]
                if decoded < at:
                    raise ValueError("invalid repeat acknowledgement clock")
                ack = dict(row["acks"]).get(actor, 0)
                if decoded >= expiry:
                    release(expiry, "timeout")
                elif ack > pending[-1] and row["tick"] <= rows[0]["last"]:
                    release(decoded, "advanced", ack)
            elif at >= expiry:
                release(expiry, "timeout")
        if "sent_steps" not in row:
            continue
        start, end = row["walk_send_us"]
        owner, first, through = row["sent_steps"]
        if (owner != actor or through != min(first+23, 192) or not row["applied_us"] <= start <= end
                or (offers and row["tick"]-rows[0]["first"] < offers[-1]["offset"]+3)):
            raise ValueError("invalid repeat slot")
        pending = (i, row["tick"], start, end, first-1)
        if (wait_us and row["kind"] == "display" and offers
                and through == offers[-1]["through"] < 192):
            expiry = start+wait_us
            if compressed:
                # Never postpone a retry past one nominal Paris tick from the last send.
                expiry = min(expiry, offers[-1]["at"]+1_000_000//30)
                if expiry <= start:
                    release(start, "immediate")
        else:
            release(start, "immediate")
    if pending:
        release(expiry, "timeout")
    if not offers or len(offers) > 40 or any(a["through"] > b["through"] for a, b in zip(offers, offers[1:])):
        raise ValueError("invalid repeat schedule")
    return offers


def distinct_receipts(groups):
    """Match every observed receipt to a distinct compatible send, allowing losses."""
    owner = {}

    def assign(receipt, visited):
        for slot in groups[receipt]:
            if slot in visited:
                continue
            visited.add(slot)
            if slot not in owner or assign(owner[slot], visited):
                owner[slot] = receipt
                return True
        return False

    return all(assign(i, set()) for i in range(len(groups)))


def repeat_trial(rows, wait_us, deadlines, gateway, ticks, *, compressed=False):
    offers = repeat_slots(rows, wait_us, compressed=compressed)
    sent = [r for r in rows if "sent_steps" in r]
    if len(offers) != len(sent) or offers[-1]["through"] < sent[-1]["sent_steps"][-1]:
        raise ValueError("repeat trial lost terminal coverage")
    overlaps = [b["index"] for a, b in zip(offers, offers[1:]) if a["return_us"] > b["at"]]
    groups = [[i for i, r in enumerate(sent) if r["sent_steps"][-1] == endpoint and r["walk_send_us"][0] <= stamp]
              for stamp, endpoint in gateway]
    if not distinct_receipts(groups):
        raise ValueError("inconsistent repeat receipts")

    def guaranteed(step, deadline):
        # A counterexample must assign every receipt without covering this step in time.
        misses = []
        for (stamp, _), group in zip(gateway, groups, strict=True):
            remaining = [i for i in group if offers[i]["through"] < step or stamp+offers[i]["waited_us"] > deadline]
            if not remaining:
                return True
            misses.append(remaining)
        return not distinct_receipts(misses)

    unsupported = [step for step, deadline in deadlines.items() if not guaranteed(step, deadline)]
    early = [t["offset"] for t in ticks if guaranteed(t["step"]+1, t["cutoff_us"][0]-1)]
    slack = min((b["at"]-a["return_us"] for a, b in zip(offers, offers[1:]) if a["waited_us"]), default=None)
    return dict(wait_us=wait_us, compressed=compressed, offers=offers, overlaps=overlaps,
                unsupported=unsupported, early=early, next_send_margin_us=slack)


def gateway_support(rows, offers, gateway, deadlines, stalls):
    """Shift observed arrivals by each candidate slot's wait. Do not invent missing arrivals."""
    sent = [r for r in rows if "sent_steps" in r]
    arrivals = []
    for stamp, endpoint in gateway:
        candidates = [offer for row, offer in zip(sent, offers, strict=True)
                      if row["sent_steps"][-1] == endpoint and row["walk_send_us"][0] <= stamp]
        if not candidates:
            raise ValueError("unmatched walk gateway receipt")
        arrivals.append([(stamp+o["waited_us"], o["through"], o["reason"] == "timeout") for o in candidates])
    result = {}
    for key, test in (("all_candidates", all), ("any_candidate", any)):
        result[key] = [step for step, deadline in deadlines.items()
                       if not any(test(at <= deadline and through >= step for at, through, _ in group)
                                  for group in arrivals)]
    result["early"] = [s["step"] for s in stalls if any(
        all(at < s["deadline_us"][0] and through > s["step"] for at, through, _ in group) for group in arrivals)]
    result["possible"] = [s["step"] for s in stalls if any(
        any(at <= s["deadline_us"][1] and through > s["step"] for at, through, _ in group) for group in arrivals)]
    # Uniform extra delay on timeout arrivals only, keeping every other observation fixed.
    # A step with an unaffected covering group places no bound on that penalty.
    result["timeout_margin"] = None
    if not result["all_candidates"]:
        margins = []
        for step, deadline in deadlines.items():
            alternatives = []
            for group in arrivals:
                if all(at <= deadline and through >= step for at, through, _ in group):
                    waits = [deadline-at for at, _, timed_out in group if timed_out]
                    if not waits:
                        break
                    alternatives.append(min(waits))
            else:
                margins.append((max(alternatives), step))
        if margins:
            us, step = min(margins)
            result["timeout_margin"] = dict(us=us, step=step)
    return result


def wait_trial(rows, options, indices, wait_us, deadlines, target, limits, gateway, stalls):
    offers = wait_slots(rows, options, indices, wait_us)
    return check_slots(offers, deadlines, target, limits, rows, gateway, stalls, wait_us=wait_us)


def check_slots(offers, deadlines, target, limits, rows, gateway, stalls, **settings):
    last = 0
    result = dict(**settings, offers=offers, unsupported=None)
    for offer in offers:
        if offer["ack"] > last or (last+1 in deadlines and offer["at"] > deadlines[last+1]):
            result.update(unsupported=offer["index"], through=last)
            return result
        last = offer["through"]
    if last < target:
        result.update(unsupported="terminal", through=last)
        return result
    result["through"] = last
    for key, pairs in limits.items():
        result[key] = [step for step, limit in pairs if any(o["through"] > step and o["at"] <= limit for o in offers)]
    if gateway is not None:
        result["gateway"] = gateway_support(rows, offers, gateway, deadlines, stalls)
    return result


def ready_prefixes(rows, options, indices):
    """Measure the contiguous published prefix, leaving the original sender untouched."""
    actor = rows[-1]["actor"]
    newest = -1
    prefixes = []
    previous_end = 0
    published = 0
    for i, row in enumerate(rows):
        if row["kind"] == "state" and actor in dict(row["acks"]):
            newest = max(newest, row["tick"])
        if "sent_steps" not in row:
            continue
        slot = indices[len(prefixes)]
        original = options[slot]
        stamp, count = row["walk_ready"]
        start, end = row["walk_send_us"]
        if not (type(count) is int and 0 <= count <= 1024 and type(stamp) is int
                and previous_end <= row["applied_us"] <= stamp <= start <= end and i+count >= published):
            raise ValueError("invalid published walk backlog")
        previous_end, published = end, i+count
        item = dict(index=slot, start_us=start, count=count, prefix=[])
        eligible = (bool(prefixes) and row["kind"] == "display" and newest < row["tick"]
                    and original["through"] < 192)
        prefixes.append(item)
        if not eligible:
            continue
        item["eligible"] = True
        for other in rows[i+1:i+1+count]:
            if other["kind"] == "end":
                break
            state = other["kind"] == "state"
            stamps = other["sdk_datagram_us" if state else "sdk_stream_us"]
            # Channel publication follows decode (and reservation for a stream frame).
            if not (len(stamps) == (3 if state else 5) and stamps == sorted(stamps)
                    and stamps[-2] <= start and end <= stamps[-1] <= other["read_us"] <= other["applied_us"]):
                raise ValueError("walk backlog contradicts SDK timestamps")
            done = other["walk_ack_us"] if state else other["applied_us"]
            if done < other["applied_us"] or (item["prefix"] and item["prefix"][-1]["cost_us"] > done-end):
                raise ValueError("invalid ordered walk cost")
            record = dict(kind=other["kind"], cost_us=done-end)
            item["prefix"].append(record)
            if "sent_steps" in other:
                record["stop"] = "next slot"
                break
            if state:
                ack = dict(other["acks"]).get(actor)
                if ack is not None and other["tick"] >= row["tick"]:
                    if other["tick"] > row["tick"]:
                        record["stop"] = "overtaken"
                    elif ack <= original["ack"]:
                        record["stop"] = "unchanged"
                    else:
                        record.update(stop="advanced", ack=ack)
                    break
    return prefixes


def ready_slots(prefixes, options, depth, *, skip_busy=False):
    """Use only the first depth messages known to be queued at the original call."""
    offers = []
    for item in prefixes:
        slot = item["index"]
        original = options[slot]
        skip = skip_busy and item["count"] > depth
        prefix = [] if skip else item["prefix"][:depth]
        last = prefix[-1] if prefix else {}
        reason = last.get("stop", "depth" if len(prefix) < len(item["prefix"]) else "exhausted")
        if skip:
            reason = "busy"
        cost = last.get("cost_us", 0)
        ack = last.get("ack", original["ack"])
        offers.append(dict(index=slot, at=item["start_us"]+cost, waited_us=cost, ack=ack, through=min(ack+24, 192),
                           consumed=len(prefix), reason=reason if item.get("eligible") else "immediate"))
    return offers


def walk_fifo(arrivals, first, last):
    """Apply contiguous 24-step offers at the indicated polls with 48 steps of history."""
    history = {}
    head = tail = 0
    for tick in range(first, last+1):
        head, tail = walk_tick(head, tail, arrivals.get(tick, ()))
        history[tick] = (head, tail)
    return history


def walk_tick(head, tail, arrivals):
    for ack, through in arrivals:
        if not 0 <= ack < through <= min(192, ack+24):
            raise ValueError("invalid walk interval")
        if ack <= tail and head < through <= head+48:
            tail = max(tail, through)
    return min(head+2, tail), tail


def hint_base(tick, applied, advisory, limit):
    """Only trust a contiguous advisory tied to this exact actor sample."""
    if advisory is None:
        return applied
    at, head, tail = advisory
    if at != tick or head != applied or type(tail) is not int or not head <= tail <= min(192, head+48):
        return applied
    return max(applied, min(tail, applied+limit, 168))


def feedback_walk(rows, delay, polls, last, spacing, cost, *, rule=None, cap=None, drop=None, burst_us=0,
                  include_stalls=False, delivery=None, hint=0, advisory=None):
    """Sample the simulated head at each received State's own tick, in receipt order."""
    first = rows[0]["first"]
    if not 0 <= hint <= 24:
        raise ValueError("invalid queue hint limit")
    if burst_us < 0 or (burst_us and drop is None):
        raise ValueError("invalid walk loss window")
    if cost < 0 or any(polls[t][1] > polls[t+1][1] for t in range(first, last)):
        raise ValueError("invalid feedback clocks")
    history = {}
    offers = []
    samples = []
    scheduled = {}
    if delivery is not None and drop is not None:
        raise ValueError("mixed measured and synthetic loss")
    head = tail = consumed = offered = 0
    sampled_tick = first-1

    def advance(tick):
        nonlocal head, tail, consumed
        for t in range(first+len(history), tick+1):
            due = sorted(scheduled.pop(t, []), key=lambda x: x[:2])
            arrivals = [(o.get("base", o["ack"]), o["through"]) for _, _, o in due]
            while delivery is None and consumed < len(offers) and offers[consumed]["at"]+cost <= polls[t][1]:
                o = offers[consumed]
                in_burst = (burst_us and consumed > drop and o["at"] < offers[drop]["at"]+burst_us)
                if consumed != drop and not in_burst:
                    arrivals.append((o.get("base", o["ack"]), o["through"]))
                consumed += 1
            head, tail = walk_tick(head, tail, arrivals)
            history[t] = (head, tail)

    def sample(row, observed):
        nonlocal sampled_tick
        tick = row["tick"]
        sampled_tick = max(tick, sampled_tick)
        if tick > last or not polls[tick][1] < row["prepared_us"] <= row["read_us"] <= row["applied_us"]:
            raise ValueError("walk feedback precedes service")
        advance(tick)
        applied = history[tick][0]
        samples.append((tick-first, observed, applied))
        return applied

    for o in candidate_stream(rows, delay, sample, include_stalls=include_stalls):
        if cap is not None and len(offers) >= cap:
            continue
        if hint:
            applied, admitted = history.get(sampled_tick, (0, 0))
            if applied != o["ack"]:
                raise ValueError("queue hint sampled at wrong prefix")
            info = None
            if sampled_tick >= first:
                info = (sampled_tick, applied, admitted)
                if advisory is not None:
                    info = advisory(*info)
            o["base"] = hint_base(sampled_tick, applied, info, hint)
            o["through"] = min(o["base"]+24, 192)
        if rule is not None:
            if not rule(offers, o):
                continue
        elif spacing is None:
            # Optimistic bound under lossless, constant delay and the same State receipts.
            if offers and o["through"] <= offers[-1]["through"]:
                continue
        elif not o["shared"] or (offers and o["offset"] < offers[-1]["offset"]+(spacing if len(offers) == 1 else 3)):
            continue
        if delivery is not None:
            arrival = delivery(o)
            if arrival is not None:
                tick, at, order = arrival
                if tick < first+len(history) or not o["at"] <= at <= polls[tick][1]:
                    raise ValueError("invalid measured walk admission")
                scheduled.setdefault(tick, []).append((at, order, o))
        elif history and o["at"]+cost <= polls[first+len(history)-1][1]:
            raise ValueError("walk offer changes an observed tick")
        # A missing advisory can shorten a retry after an earlier long offer.
        if o["ack"] > offered:
            raise ValueError("unoffered feedback")
        offered = max(offered, o["through"])
        offers.append(o)
    advance(last)
    if drop is not None and not 0 <= drop < len(offers):
        raise ValueError("missing dropped walk offer")
    return offers, history, samples


def delivery_maps(batches, incoming, gateway):
    """Enumerate injective assignments of admitted endpoints to original receipt events."""
    keys = [(b["applied_us"], b["offset"], b["source"]) for b in batches]
    if len(set(keys)) != len(keys):
        raise ValueError("ambiguous receipt key")
    mapping = dict.fromkeys(keys)
    choices = []
    for order, ((tick, end), (at, endpoint)) in enumerate(zip(incoming, gateway, strict=True)):
        if end != endpoint:
            raise ValueError("inconsistent walk endpoint")
        eligible = [k for k, b in zip(keys, batches, strict=True)
                    if b["through"] == end and b["send_us"][0] <= at]
        choices.append(((tick, at, order), eligible))

    def assign(i):
        if i == len(choices):
            yield mapping.copy()
            return
        arrival, eligible = choices[i]
        for key in eligible:
            if mapping[key] is None:
                mapping[key] = arrival
                yield from assign(i+1)
                mapping[key] = None

    yield from assign(0)


def queue_deadlines(rows):
    """Last sampled actor tick at each possible decision, including its triggering State."""
    first, actor = rows[0]["first"], rows[-1]["actor"]
    latest = None
    deadlines = {}
    for row in rows:
        if row["kind"] not in ("display", "state", "timer") or row["tick"] < first:
            continue
        if row["kind"] == "state" and actor in dict(row["acks"]):
            latest = max(latest or first, row["tick"])
        key = row["applied_us"], row["tick"]-first, row["kind"]
        if key in deadlines and deadlines[key] != latest:
            raise ValueError("ambiguous queue decision")
        deadlines[key] = latest
    return deadlines


def earlier_admissions(mapping, finishes, starts, first, advance, floor=0):
    """Move gateway arrivals no earlier than send completion, after the pause tick."""
    from bisect import bisect_right
    shifted = mapping.copy()
    for key, arrival in mapping.items():
        if arrival is None:
            continue
        tick, at, order = arrival
        earlier = max(starts[41]-1, finishes[key]+floor, at-advance)
        target = first+bisect_right(starts, earlier)
        if earlier < at and first+40 < target < tick:
            shifted[key] = target, earlier, order
    return shifted


def admission_sweep(report, replay, mapping, finishes, starts, first, deadlines):
    """Keep receipt keys and measured losses, charging only unseen sends separately."""
    settings = [(str(n), n, 0) for n in (5000, 10000, 15000, 20000, 30000, 40000, 50000)]
    settings.extend((f"floor{n}", 50000, n) for n in (30000, 40000, 50000))
    for label, advance, floor in settings:
        shifted = earlier_admissions(mapping, finishes, starts, first, advance, floor)
        for cost in (30000, 40000, 50000):
            _, offers, history, samples, fresh = replay(shifted, cost)
            keys = [(o["at"], o["offset"], o["source"]) for o in offers]
            decision = offers[-1]
            tick = deadlines[keys[-1]]
            ack = history[tick][0] if tick is not None else 0
            if decision["ack"] != ack:
                raise ValueError("wrong simulated decision prefix")
            reached = max(n for _, _, n in samples)
            changed = sum(key in mapping and shifted[key] != mapping[key] for key in keys)
            metrics = dict(advanced=changed, new_sends=fresh, packets=len(offers),
                           decision=decision["offset"], sample=tick-first if tick is not None else -1,
                           missing=max(0, 168-ack), offered=decision["through"], acknowledged=reached)
            trial = report.setdefault(f"{label}_{cost}", dict(completed=0, terminal=0, schedules=0))
            trial["schedules"] += 1
            trial["completed"] += int(reached == 192)
            trial["terminal"] += int(ack >= 168)
            for name, value in metrics.items():
                lo, hi = trial.get(name, (value, value))
                trial[name] = [min(lo, value), max(hi, value)]


def write_hint_case(stream, limit, offers, deadlines, arrivals, history, samples, first, ack):
    """Export packet indices and measured State offsets for the Rust authority test."""
    import json
    packets = []
    for o in offers:
        tick = deadlines[o["at"], o["offset"], o["source"]]
        packets.append([None if tick is None else tick-first, o["ack"], o["base"], o["through"]])
    received = [[tick-first, entry[-1]] for tick, group in sorted(arrivals.items())
                for entry in sorted(group, key=lambda a: a[:2])]
    case = dict(limit=limit, offers=packets, arrivals=received, ticks=list(history.values()),
                samples=[[t, n] for t, _, n in samples], acknowledged=ack)
    stream.write(json.dumps(case, separators=(",", ":"))+"\n")


def queue_hint_trials(report, replay, mapping, deadlines, first, last, keys, cases):
    """Price only new sends. Rebuild the FIFO independently of the feedback loop."""
    for limit in (0, 2, 4, 8, 12, 16, 24):
        costs = [30000, 40000, 50000, "drop", "ordinal"]
        if limit in (8, 16):
            costs.extend(("ordinal30", "ordinal40", "ordinal50"))
        for cost in costs:
            by_index = str(cost).startswith("ordinal")
            arrivals = {}
            _, offers, history, samples, fresh = replay(mapping, cost, limit, arrivals)
            fifo = {t: [(base, end) for _, _, base, end, _ in sorted(group, key=lambda a: a[:2])]
                    for t, group in arrivals.items()}
            if walk_fifo(fifo, first, last) != history:
                raise ValueError("queue hint service mismatch")
            overlap = shifted = losses = 0
            for index, o in enumerate(offers):
                key = o["at"], o["offset"], o["source"]
                tick = deadlines[key]
                head, tail = history[tick] if tick is not None else (0, 0)
                base, end = o.get("base", o["ack"]), o["through"]
                if (head != o["ack"] or not head <= base <= min(tail, head+limit)
                        or not base < end <= min(192, base+24, head+48)):
                    raise ValueError("invalid queue hint offer")
                overlap += min(tail, end)-base
                shifted += int(base > head)
                source = keys[index] if by_index and index < len(keys) else key
                if not by_index or index < len(keys):
                    losses += int(source in mapping and mapping[source] is None)
            ack = max(n for _, _, n in samples)
            idle = sum(history[t-1][0] == history[t][0] < 192 for t in range(first+41, first+120))
            metrics = dict(packets=len(offers), shifted=shifted, overlap=overlap, new_sends=fresh,
                           measured_losses=losses, idle=idle, offered=offers[-1]["through"],
                           acknowledged=ack, applied_at_close=history[first+119][0])
            trial = report.setdefault(f"{limit}_{cost}", dict(schedules=0, completed=0, terminal=0))
            if limit in (8, 16):
                if cases is not None:
                    write_hint_case(cases, limit, offers, deadlines, arrivals, history, samples, first, ack)
                if by_index:
                    for label in ("excess_terminal", "lost_terminal", "matched_terminal"):
                        trial.setdefault(label, 0)
                    for i, o in enumerate(offers):
                        if o["through"] == 192:
                            label = ("excess_terminal" if i >= len(keys) else
                                     "lost_terminal" if mapping[keys[i]] is None else "matched_terminal")
                            trial[label] += 1
            trial["schedules"] += 1
            trial["completed"] += int(ack == 192)
            trial["terminal"] += int(offers[-1]["through"] == 192)
            for name, value in metrics.items():
                lo, hi = trial.get(name, (value, value))
                trial[name] = [min(lo, value), max(hi, value)]


def queue_trials(rows, delay, polls, slots, batches, incoming, gateway, minimum=0, hint_cases=None):
    """Advance one observed admission to an empty poll, retaining measured receipt slots."""
    first = rows[0]["first"]
    last = max(slots)
    keys = [(b["applied_us"], b["offset"], b["source"]) for b in batches]
    if len(keys) > 40 or not keys:
        raise ValueError("invalid queue trial budget")
    deadlines = queue_deadlines(rows)
    if keys[-1] not in deadlines:
        raise ValueError("missing final queue decision")
    tick = deadlines[keys[-1]]
    ack = slots.get(tick, (0, 0))[0]
    if ack != batches[-1]["ack"]:
        raise ValueError("wrong final queue acknowledgement")
    decision = dict(offset=batches[-1]["offset"], state=tick-first if tick is not None else None,
                    ack=ack, missing=max(0, 168-ack))
    sweep = {}
    hints = {}
    finishes = {k: b["send_us"][1] for k, b in zip(keys, batches, strict=True)}
    idle = []
    for offset in range(41, 120):
        tick = first+offset
        head, tail = slots[tick]
        if head == slots[tick-1][0] and head < 168:
            if head != tail:
                raise ValueError("unserved queued steps")
            needed = 168-2*(119-offset)-head
            idle.append(dict(offset=offset, head=head, deficit=max(0, needed),
                             recoverable=needed <= 2, candidates=[]))

    from bisect import bisect_right
    starts = [polls[t][0] for t in range(first, last+1)]

    def replay(mapping, cost=None, hint=0, arrivals=None):
        fresh = 0
        ordinal = iter(keys)
        send_index = 0

        def locate(o):
            nonlocal fresh
            key = o["at"], o["offset"], o["source"]
            if str(cost).startswith("ordinal"):
                original = next(ordinal, None)
                if original is None:
                    fresh += 1
                    if cost == "ordinal":
                        return None
                    at = o["at"]+int(cost.removeprefix("ordinal"))*1000
                    tick = first+bisect_right(starts, at)
                    return (tick, at, len(incoming)+fresh) if tick <= last else None
                arrival = mapping[original]
                if arrival is None or original[0] == o["at"]:
                    return arrival
                at = arrival[1]+o["at"]-original[0]
                tick = first+bisect_right(starts, at)
                return (tick, at, arrival[2]) if tick <= last else None
            if key in mapping:
                return mapping[key]
            fresh += 1
            if cost is None or cost == "drop":
                return None
            at = o["at"]+cost
            tick = first+bisect_right(starts, at)
            return (tick, at, len(incoming)+fresh) if tick <= last else None

        def deliver(o):
            nonlocal send_index
            arrival = locate(o)
            if arrivals is not None and arrival is not None:
                tick, at, order = arrival
                arrivals.setdefault(tick, []).append((at, order, o.get("base", o["ack"]), o["through"], send_index))
            send_index += 1
            return arrival

        offers, history, samples = feedback_walk(
            rows, delay, polls, last, 3, 0, cap=40, delivery=deliver, hint=hint,
            rule=lambda prior, o: extra_state_trigger(prior, o, minimum))
        same = [(o["at"], o["offset"], o["source"]) for o in offers] == keys
        return same, offers, history, samples, fresh

    count = 0
    for mapping in delivery_maps(batches, incoming, gateway):
        count += 1
        same, offers, history, samples, _ = replay(mapping)
        if (not same or any(history[t] != slot for t, slot in slots.items())
                or any(a != b for _, a, b in samples)
                or any((o["ack"], o["through"], o.get("extra", False)) !=
                       (b["ack"], b["through"], bool(b.get("extension")))
                       for o, b in zip(offers, batches, strict=True))):
            raise ValueError("queue trial control mismatch")
        admission_sweep(sweep, replay, mapping, finishes, starts, first, deadlines)
        queue_hint_trials(hints, replay, mapping, deadlines, first, last, keys, hint_cases)
        for gap in idle:
            tick = first+gap["offset"]
            start = polls[tick][0]
            for i, (key, batch) in enumerate(zip(keys, batches, strict=True)):
                original = mapping[key]
                if (not original or original[0] <= tick or batch["send_us"][1] >= start
                        or not batch["ack"] <= gap["head"] < batch["through"]):
                    continue
                arrival = (tick, start-1, original[2])
                moved = {**mapping, key: arrival}
                same, _, changed, states, fresh = replay(moved)
                record = next((v for v in gap["candidates"] if v["packet"] == i), None)
                if record is None:
                    record = dict(packet=i, budget_us=start-1-batch["send_us"][1], tested=0,
                                  changed_slots=0, new_sends_required=0, completed=0, gain=[],
                                  at_close=[], acknowledged=[], priced={})
                    gap["candidates"].append(record)
                record["tested"] += 1
                if not same:
                    record["changed_slots"] += 1
                if fresh:
                    record["new_sends_required"] += 1
                    # Only price unobserved sends at the first loss of reachability.
                    if 0 < gap["deficit"] <= 2:
                        for cost in (30000, 40000, 50000):
                            _, _, trial, receipts, _ = replay(moved, cost)
                            item = record["priced"].setdefault(str(cost), dict(tested=0, completed=0, at_close=[],
                                                                                acknowledged=[], gain=[]))
                            item["tested"] += 1
                            queue_outcome(item, trial, receipts, first, gap)
                    continue
                queue_outcome(record, changed, states, first, gap)
    if not count:
        raise ValueError("no queue trial assignment")
    return dict(assignments=count, idle=idle, final_decision=decision, sweep=sweep, hints=hints)


def queue_outcome(record, changed, states, first, gap):
    tick = first+gap["offset"]
    ack = max(n for _, _, n in states)
    record["completed"] += int(ack == 192)
    for name, value in (("gain", changed[tick][0]-gap["head"]),
                        ("at_close", changed[first+119][0]), ("acknowledged", ack)):
        record[name] = [min(record[name]+[value]), max(record[name]+[value])]


def extra_state_trigger(offers, current, minimum):
    """Keep the ordinary clock, using only spare slots for earlier advancing States."""
    anchor = next((o for o in reversed(offers) if not o.get("extra")), None)
    if current["shared"] and (anchor is None or current["offset"] >= anchor["offset"]+3):
        return True
    if not minimum or anchor is None or current["source"] != "state":
        return False
    remaining = (119-anchor["offset"])//3
    if len(offers)+remaining >= 40 or current["through"]-offers[-1]["through"] < minimum:
        return False
    current["extra"] = True
    return True


def extension_trace(rows, minimum, delay, samples, offers):
    """Supply raw receipt order and simulated State values, without Python's decision flags."""
    events, indices = [], {}
    first, actor = rows[0]["first"], rows[-1]["actor"]
    values = iter(samples)
    for row in rows:
        source = row["kind"]
        if source not in ("display", "state") or row["tick"] < first:
            continue
        offset = row["tick"]-first
        applied = None
        if source == "state":
            observed = dict(row["acks"]).get(actor)
            if observed is None:
                continue
            tick, raw, applied = next(values)
            if (tick, raw) != (offset, observed):
                raise ValueError("wrong extension State sample")
        indices.setdefault((row["applied_us"], offset, source), len(events))
        events.append([offset, applied])
    if next(values, None) is not None:
        raise ValueError("unused extension State sample")
    expected = [[indices[o["at"], o["offset"], o["source"]], o["ack"], o["through"], o.get("extra", False)]
                for o in offers]
    return [minimum, delay, events], expected


def receipt_trials(rows, delay, polls, slots, batches, incoming, gateway, gaps, extension_reader=None):
    """Hold measured delivery fixed by receipt, pricing only new send opportunities."""
    from bisect import bisect_left
    first = rows[0]["first"]
    last = max(slots)
    closes = [polls[t][1] for t in range(first, last+1)]
    expected = [(b["applied_us"], b["offset"], b["source"], b["ack"], b["through"]) for b in batches]
    results = {}
    checks = []
    controls = 0
    for mapping in delivery_maps(batches, incoming, gateway):
        controls += 1
        for minimum, cost in [(0, 0)]+[(m, c) for m in (2, 4, 6, 8, 10, 12) for c in (30000, 40000, 50000)]:
            arrivals = {}
            def deliver(o):
                key = o["at"], o["offset"], o["source"]
                if key in mapping:
                    arrival = mapping[key]
                else:
                    at = o["at"]+cost
                    tick = first+bisect_left(closes, at)
                    arrival = (tick, at, len(incoming)) if tick <= last else None
                if arrival is not None:
                    tick, at, order = arrival
                    arrivals.setdefault(tick, []).append((at, order, o["ack"], o["through"]))
                return arrival

            offers, history, samples = feedback_walk(
                rows, delay, polls, last, 3, cost, cap=40, delivery=deliver,
                rule=lambda prior, o: extra_state_trigger(prior, o, minimum))
            if not minimum:
                actual = [(o["at"], o["offset"], o["source"], o["ack"], o["through"]) for o in offers]
                if (actual != expected or any(a != b for _, a, b in samples)
                        or any(history[t] != slot for t, slot in slots.items())):
                    raise ValueError("measured receipt control mismatch")
                continue
            fifo = {t: [(a, b) for _, _, a, b in sorted(group, key=lambda x: x[:2])]
                    for t, group in arrivals.items()}
            if walk_fifo(fifo, first, last) != history or any(history[first+t][0] != n for t, _, n in samples):
                raise ValueError("receipt feedback mismatch")
            if extension_reader and minimum in (10, 12):
                checks.append(extension_trace(rows, minimum, delay, samples, offers))
            def idle(start, stop):
                return sum(history[t-1][0] == history[t][0] < 192 for t in range(first+start, first+stop+1))
            metrics = dict(packets=len(offers), extra=sum(bool(o.get("extra")) for o in offers),
                           new_sends=sum((o["at"], o["offset"], o["source"]) not in mapping for o in offers),
                           changed_samples=sum(a != b for _, a, b in samples),
                           idle=idle(41, 119), at_close=history[first+119][0], offered=offers[-1]["through"],
                           applied=history[last][0], acknowledged=max(n for _, _, n in samples))
            for name, match in (("first_extra", lambda o: o.get("extra")), ("terminal", lambda o: o["through"] == 192)):
                metrics[name] = next((o["offset"] for o in offers if match(o)), -1)
            for gap in gaps:
                metrics[f"idle_{gap['first']}_{gap['last']}"] = idle(gap["first"], gap["last"])
            trial = results.setdefault(f"{minimum}_{cost}", {})
            for k, n in metrics.items():
                lo, hi = trial.get(k, (n, n))
                trial[k] = [min(n, lo), max(n, hi)]
    if not controls:
        raise ValueError("no causal receipt assignment")
    report = dict(assignments=controls, trials=results)
    if extension_reader:
        import json
        import subprocess
        data = "".join(json.dumps(case)+"\n" for case, _ in checks)
        lines = subprocess.check_output([extension_reader, "--replay-extensions"], input=data, text=True).splitlines()
        if len(lines) != len(checks) or any(json.loads(line) != expected
                                           for line, (_, expected) in zip(lines, checks, strict=True)):
            raise ValueError("Rust extension replay mismatch")
        report["rust"] = dict(cases=len(checks), offers=sum(len(expected) for _, expected in checks))
    return report


def advancing_trigger(offers, current, *, spacing, minimum=1, retry=None):
    """Use cumulative progress and an optional display retry interval."""
    if not offers:
        return True
    previous = offers[-1]
    elapsed = current["offset"]-previous["offset"]
    if spacing and elapsed < spacing:
        return False
    if current["through"] > previous["through"] and (
            current["through"] == 192 or current["through"]-previous["through"] >= minimum):
        return True
    return retry is not None and current["source"] == "display" and elapsed >= retry


def reserved_trigger(offers, current, *, spacing, early=False, pause=False, budget="fixed"):
    """Reserve the last two packets for reaching 192 and repeating it once."""
    if offers and offers[-1]["through"] == 192:
        repeated = len(offers) > 1 and offers[-2]["through"] == 192
        return not repeated and (not spacing or current["offset"] >= offers[-1]["offset"]+spacing)
    if len(offers) >= 38 and current["through"] < 192:
        # A final batch carries at most 24 steps. Bridge to a reachable prefix first.
        if not (budget == "reachable" and len(offers) == 38
                and offers[-1]["through"] < 168 <= current["through"]):
            return False
        return not spacing or current["offset"] >= offers[-1]["offset"]+spacing
    if budget == "save" and len(offers) >= 2 and offers[-2]["through"] < 120 <= offers[-1]["through"]:
        return advancing_trigger(offers, current, spacing=spacing, minimum=12, retry=6)
    if early and len(offers) == 1 and current["ack"] == 0 and current["source"] == "display":
        return not spacing or current["offset"] >= offers[0]["offset"]+spacing
    if pause and 36 <= current["offset"] <= 63:
        return advancing_trigger(offers, current, spacing=spacing, minimum=4, retry=3)
    return advancing_trigger(offers, current, spacing=spacing, minimum=6, retry=6)


def reserved_rules():
    """Cross first retry and pause coverage independently of three-tick spacing."""
    from functools import partial
    for name, early, pause in (("reserved", False, False), ("early", True, False),
                               ("pause", False, True), ("combined", True, True),
                               ("reachable", True, True), ("save", True, True)):
        for spacing in (0, 3):
            budget = name if name in ("reachable", "save") else "fixed"
            rule = partial(reserved_trigger, spacing=spacing, early=early, pause=pause, budget=budget)
            yield name+("_spaced" if spacing else ""), rule, 40


def terminal_window(rows, delay, history, original):
    """Count trigger opportunities in receipt order after the lost terminal extension."""
    def sample(row, observed):
        return history[row["tick"]][0]

    stream = candidate_stream(rows, delay, sample)
    if not any(o == original for o in stream):
        raise ValueError("terminal offer absent from feedback")
    remaining = list(stream)
    return dict(offset=original["offset"], remaining=len(remaining),
                displays=sum(o["source"] == "display" for o in remaining),
                spaced=sum(o["offset"] >= original["offset"]+3 for o in remaining),
                next_us=remaining[0]["at"]-original["at"] if remaining else None)


def start_timer(rows, wait_us, lag_us):
    """Insert a wake after the first send and any in-progress reader application."""
    if wait_us <= 0 or lag_us < 0:
        raise ValueError("invalid first retry clock")
    index = next(i for i, row in enumerate(rows) if "sent_steps" in row)
    initial = rows[index]
    wake = max(initial["applied_us"]+wait_us+lag_us, initial["walk_send_us"][1])
    for i in range(index+1, len(rows)):
        row = rows[i]
        if row["kind"] == "end":
            break
        if row["read_us"] > row["applied_us"]:
            raise ValueError("reversed reader application")
        if row["read_us"] > wake:
            timer = dict(kind="timer", tick=initial["tick"], applied_us=wake)
            return rows[:i]+[timer]+rows[i:], wake
        wake = max(wake, row["applied_us"])
    return rows, None


def start_trials(rows, delay, polls, slots):
    """Compare delayed first retries on the reachable schedule at 40 ms transfer."""
    first = rows[0]["first"]
    initial = next(row for row in rows if "sent_steps" in row)
    start = initial["applied_us"]
    target = max(row["sent_steps"][-1] for row in rows if "sent_steps" in row)
    trials = []
    for wait in (1000, 5000, 20000, 100000):
        for lag in (None, 0, 2000, 10000):
            stream, wake = (rows, None) if lag is None else start_timer(rows, wait, lag)

            def rule(offers, o):
                if o["source"] == "timer":
                    return len(offers) == 1
                if len(offers) == 1 and not o["ack"]:
                    return lag is None and o["source"] == "display" and o["at"] >= start+wait
                return reserved_trigger(offers, o, spacing=0, pause=True, budget="reachable")

            entry = dict(wait_us=wait, lag_us=lag, wake_us=None if wake is None else wake-start, cases=[])
            for width in (None, 0, 1000, 5000, 20000):
                offers, history, samples = feedback_walk(
                    stream, delay, polls, max(slots), 3, 40000, rule=rule, cap=40,
                    drop=None if width is None else 0, burst_us=width or 0)
                missed = [t-first for t, (n, _) in slots.items() if history[t][0] < n]
                second = offers[1] if len(offers) > 1 else None
                retry = second if second and not second["ack"] else None
                entry["cases"].append(dict(
                    burst_us=width, packets=len(offers), through=offers[-1]["through"],
                    lost=0 if width is None else 1+sum(o["at"] < start+width for o in offers[1:]),
                    retry_us=retry["at"]-start if retry else None, source=retry["source"] if retry else None,
                    first_miss=missed[0] if missed else None, supported=not missed and offers[-1]["through"] >= target,
                    applied=history[max(slots)][0], acknowledged=max((n for _, _, n in samples), default=0)))
            trials.append(entry)
    return trials


def start_profiles(samples):
    """Absolute wake clocks in microseconds, nearest-rank per deadline."""
    if not isinstance(samples, list) or len(samples) != 128 or any(
            not isinstance(pair, list) or len(pair) != 2 or any(type(t) is not int for t in pair)
            or pair[0] < 5000000 or pair[1] < max(20000000, pair[0]) for pair in samples):
        raise ValueError("invalid paired start timers")
    return {name: [(sorted(column)[rank-1]+999)//1000 for column in zip(*samples)]
            for name, rank in (("p50", 64), ("p95", 122))}


def timer_stream(rows, deadlines):
    """Keep both deadlines relative to the original offer and coalesce busy wakes."""
    stream = rows
    previous = None
    for deadline in reversed(deadlines):
        timed, wake = start_timer(rows, deadline, 0)
        if wake is None or wake == previous:
            continue
        i = next(i for i, row in enumerate(timed) if row["kind"] == "timer")
        stream = stream[:i]+[timed[i]]+stream[i:]
        previous = wake
    return stream


def packet39_retry(offers, current, policy):
    """Cover an unconfirmed first crossing of 168 before the terminal packet."""
    if len(offers) != 38 or current["through"] == 192:
        return False
    previous, crossing = offers[-2:]
    if not (current["ack"] <= previous["through"] < 168 <= crossing["through"] <= current["through"]):
        return False
    if policy == "stall":
        return (current["source"] == "stalled" and current["ack"] == previous["through"]
                and current["offset"] >= crossing["offset"]+3)
    if policy == "early":
        return current["offset"] >= crossing["offset"]+3
    if policy == "late":
        # Two steps per tick after the packet-37 prefix, plus two ticks for transfer.
        needed = (168-previous["through"]+1)//2
        return current["offset"] >= 119-needed-2
    raise ValueError("unknown packet 39 policy")


def timer_trigger(offers, current, *, policy=None):
    if current["source"] == "timer":
        return bool(offers) and not current["ack"] and all(o["source"] == "timer" for o in offers[1:])
    if len(offers) == 1 and not current["ack"]:
        return False
    if policy and packet39_retry(offers, current, policy):
        return True
    if current["source"] == "stalled":
        return False
    return reserved_trigger(offers, current, spacing=0, pause=True, budget="reachable")


def selector_expected(offers, history, samples, drop, width):
    lost = 0 if drop is None else 1+sum(o["at"] < offers[drop]["at"]+width for o in offers[drop+1:])
    return dict(offers=[{k: o[k] for k in ("at", "offset", "source", "ack", "through")} for o in offers],
                history=[list(history[t]) for t in sorted(history)], samples=[[t, n] for t, _, n in samples], lost=lost)


def check_selector(executable, rows, delay, polls, last, name, deadlines, expected):
    """Give Rust only the trace, wake times and loss positions. Check every resulting decision."""
    import json
    import subprocess
    first = rows[0]["first"]
    schedule = dict(wakes=deadlines, stall=name.endswith("_stall"), losses=list(expected))
    trace = dict(first=first, delay=delay, actor=rows[-1]["actor"], rows=rows[1:-1],
                 closes=[polls[t][1] for t in range(first, last+1)], schedules=[schedule])
    replay = subprocess.run([executable, "--replay-walk"], input=json.dumps(trace), text=True,
                            stdout=subprocess.PIPE, check=True)
    total = dict(cases=0, offers=0, samples=0, ticks=0, terminal_repeats=0, stalls=0)
    for (loss, reference), line in zip(expected.items(), replay.stdout.splitlines(), strict=True):
        result = json.loads(line)
        for key in ("offers", "samples", "history", "lost"):
            if result[key] != reference[key]:
                raise ValueError(f"{name} loss {loss}: Rust walk selector disagrees on {key}")
        offers = result["offers"]
        total["cases"] += 1
        total["offers"] += len(offers)
        total["samples"] += len(result["samples"])
        total["ticks"] += len(result["history"])
        total["terminal_repeats"] += len(offers) >= 2 and offers[-2]["through"] == 192
        total["stalls"] += sum(o["source"] == "stalled" for o in offers)
    if total["cases"] != 1+4*len(expected[None, 0]["offers"]):
        raise ValueError("incomplete walk selector loss sweep")
    return total


def feedback_budget(rows, delay, polls, slots, cost, profiles=None, selector=None):
    """Separate advancing triggers, spacing and packet budget on the same feedback trace."""
    first, last = rows[0]["first"], max(slots)
    target = max(r["sent_steps"][-1] for r in rows if "sent_steps" in r)

    def simulate(rule, cap, drop=None, burst_us=0):
        offers, history, samples = feedback_walk(stream, delay, polls, last, 3, cost, rule=rule, cap=cap,
                                                  drop=drop, burst_us=burst_us, include_stalls=name.endswith("_stall"))
        missed = [t-first for t, (n, _) in slots.items() if history[t][0] < n]
        ack = max((n for _, _, n in samples), default=0)
        if ack > history[last][0] or history[last][0] > offers[-1]["through"]:
            raise ValueError("inconsistent feedback progress")
        outcome = dict(packets=len(offers), through=offers[-1]["through"], applied=history[last][0],
                       acknowledged=ack, missed=missed, supported=not missed and offers[-1]["through"] >= target)
        if expected is not None:
            expected[drop, burst_us] = selector_expected(offers, history, samples, drop, burst_us)
        if name in timer_streams and name.endswith(("_early", "_late", "_stall")):
            outcome["terminal_repeat"] = len(offers) >= 2 and offers[-2]["through"] == 192
            policy = name.rsplit("_", 1)[1]
            if len(offers) >= 39 and packet39_retry(offers[:38], offers[38], policy):
                outcome["fallback"] = offers[38]
        return offers, history, outcome

    def expanded(offers, o):
        return not offers or o["offset"] >= offers[-1]["offset"]+3

    trials = {}
    timer_streams = {}
    timer_rules = []
    audit = {}
    if profiles and cost == 40000:
        from functools import partial
        for clock, deadlines in profiles.items():
            for n in (1, 2):
                timed = timer_stream(rows, deadlines[:n])
                for policy in (None, "early", "late", "stall"):
                    key = f"timer_{clock}_{n}" + (f"_{policy}" if policy else "")
                    if selector and policy in (None, "stall"):
                        audit[key] = deadlines[:n]
                    timer_streams[key] = timed
                    timer_rules.append((key, partial(timer_trigger, policy=policy), 40))
    for name, rule, cap in (
            ("shared", None, 40), ("expanded", expanded, 40),
            ("unrestricted", lambda a, b: advancing_trigger(a, b, spacing=0), None),
            ("cap_only", lambda a, b: advancing_trigger(a, b, spacing=0), 40),
            ("spacing_only", lambda a, b: advancing_trigger(a, b, spacing=3), None),
            ("both", lambda a, b: advancing_trigger(a, b, spacing=3), 40),
            ("paced", lambda a, b: advancing_trigger(a, b, spacing=0, minimum=6, retry=6), 40),
            ("paced_spaced", lambda a, b: advancing_trigger(a, b, spacing=3, minimum=6, retry=6), 40),
            *reserved_rules(), *timer_rules):
        expected = {} if name in audit else None
        stream = timer_streams.get(name, rows)
        offers, _, result = simulate(rule, cap)
        trials[name] = dict(result, offers=offers)
        if cost != 40000:
            continue
        losses = trials[name]["losses"] = []
        for j, original in enumerate(offers):
            changed, history, outcome = simulate(rule, cap, drop=j)
            if changed[:j+1] != offers[:j+1]:
                raise ValueError("loss changed earlier walk offers")
            endpoint = original["through"]
            retry = next((k for k in range(j+1, len(changed))
                          if changed[k]["ack"] < endpoint <= changed[k]["through"]), None)
            if endpoint == 192 and (not j or offers[j-1]["through"] < endpoint):
                outcome["window"] = terminal_window(stream, delay, history, original)
            missed = outcome.pop("missed")
            losses.append(dict(outcome, drop=j, endpoint=endpoint, retry=retry,
                               advancing=j == 0 or offers[j-1]["through"] < endpoint,
                               first_miss=missed[0] if missed else None))
            if name in timer_streams or name.removesuffix("_spaced") in ("combined", "reachable", "save"):
                # Until the first extra loss the single-drop schedule is identical.
                for width in (1000, 5000, 20000):
                    if j+1 == len(changed) or changed[j+1]["at"] >= original["at"]+width:
                        if expected is not None:
                            expected[j, width] = expected[j, 0]
                        continue
                    group, _, burst = simulate(rule, cap, drop=j, burst_us=width)
                    if group[:j+2] != changed[:j+2]:
                        raise ValueError("burst changed earlier walk offers")
                    lost = sum(o["at"] < original["at"]+width for o in group[j:])
                    misses = burst.pop("missed")
                    losses[-1].setdefault("bursts", {})[str(width)] = dict(
                        burst, lost=lost, first_miss=misses[0] if misses else None)
        if expected is not None:
            trials[name]["selector"] = check_selector(selector, rows, delay, polls, last, name, audit[name], expected)
    return trials


def walk_continuation(options, fixed, target, deadlines, cost, mode):
    """Shortest advancing suffix after the last fixed pre-pause trigger."""
    bounds = {n: at-cost for n, at in deadlines.items()}
    prefix = [options[i] for i in fixed]
    through = 0
    for offer in prefix:
        if offer["ack"] > through or offer["at"] > bounds.get(through+1, offer["at"]):
            return None
        through = offer["through"]
    suffix = prefix[-1:]+[o for o in options[fixed[-1]+1:] if o["offset"] >= 40
                          and (mode == "expanded" or o["shared"])]
    result = optimize(suffix, edges(suffix, bounds, 3), target, [], 41-len(prefix))["capped"]
    return None if result is None else prefix[:-1]+[suffix[j] for j in result["indices"]]


def first_gap_trials(rows, delay, slots, polls, incoming, regional):
    """Vary the first gap only. Keep the same acknowledgement stream and start."""
    first = rows[0]["first"]
    last = max(slots)
    # Receipts identify the final sequence only. For a truncated final packet
    # require the same recorded queue with both extremes of the possible starts.
    starts = {}
    sent = [r for r in rows if "sent_steps" in r]
    for r in sent:
        _, begin, through = r["sent_steps"]
        starts.setdefault(through, []).append(begin-1)
    for bound in (min, max):
        original = {}
        for tick, through in incoming:
            original.setdefault(tick, []).append((bound(starts[through]), through))
        recorded = walk_fifo(original, first, last)
        if any(recorded[t] != slot for t, slot in slots.items()):
            raise ValueError("walk FIFO differs from recorded service")
    target = max(r["sent_steps"][-1] for r in rows if "sent_steps" in r)
    options = candidates(rows, delay)
    gap = next(iter(regional["gaps"]), None)
    deadlines = service_deadlines(slots, polls, target)

    def simulate(offers, cost):
        arrivals = {}
        j = 0
        for tick in range(first, last+1):
            while j < len(offers) and offers[j]["at"]+cost <= polls[tick][1]:
                o = offers[j]
                arrivals.setdefault(tick, []).append((o["ack"], o["through"]))
                j += 1
        return walk_fifo(arrivals, first, last)

    def measure(offers, replay, cost, valid):
        behind = [t-first for t, (head, _) in slots.items() if replay[t][0] < head]
        entry = dict(delay_us=cost, missed=behind, final=replay[last][0],
                     at_window_end=replay[first+119][0], supported=not behind and valid)
        if gap:
            start, end = gap["first"], gap["last"]
            step = gap["step"]
            cover = next((o for o in offers if o["through"] > step), None)
            entry.update(before_gap=[t for t in behind if t < start],
                         moving=[t for t in range(start, end+1) if replay[first+t][0] > replay[first+t-1][0]],
                         gain=replay[first+end][0]-step,
                         early=bool(cover and cover["at"]+cost < polls[first+start][0]),
                         gap_head=replay[first+start][0], after_gap=replay[first+end][0],
                         covered=[t for t in range(start, end+1) if replay[first+t][0] > step])
        return entry

    bounds = {}
    trials = []
    for spacing in (3, 4, 5):
        indices = receipt_indices(options, first_gap=spacing)
        offers = [options[i] for i in indices]
        fixed = [i for i in indices if options[i]["offset"] < 40]
        if spacing == 3 and [(o["offset"], o["source"], o["at"]) for o in offers] != [
                (r["tick"]-first, r["kind"], r["applied_us"]) for r in sent]:
            raise ValueError("first gap control changed trigger sequence")
        violation = next((i for i in range(1, len(offers)) if offers[i]["ack"] > offers[i-1]["through"]), None)
        terminal = offers[-1]["through"]
        result = dict(first_gap=spacing, offers=offers, through=terminal, unsupported_ack=violation,
                      packet_cap=len(offers) <= 40, terminal=terminal >= target, delays=[])
        trials.append(result)
        for cost in (0, 30000, 40000, 50000):
            replay = simulate(offers, cost)
            entry = measure(offers, replay, cost, violation is None and result["terminal"] and result["packet_cap"])
            live, history, samples = feedback_walk(rows, delay, polls, last, spacing, cost)
            if simulate(live, cost) != history:
                raise ValueError("feedback queue replay mismatch")
            closed = measure(live, history, cost, len(live) <= 40 and live[-1]["through"] >= target)
            closed.update(offers=live, through=live[-1]["through"], samples=samples,
                          changed=sum(recorded != simulated for _, recorded, simulated in samples),
                          acknowledged=max((n for _, _, n in samples), default=0))
            if cost not in bounds:
                fastest, ceiling, _ = feedback_walk(rows, delay, polls, last, None, cost)
                bounds[cost] = (fastest, ceiling)
            fastest, ceiling = bounds[cost]
            if any(ceiling[t][0] < state[0] for t, state in history.items()):
                raise ValueError("feedback exceeded unrestricted service")
            closed.update(unrestricted=dict(packets=len(fastest), through=fastest[-1]["through"],
                                            at_window_end=ceiling[first+119][0], final=ceiling[last][0]))
            entry["feedback"] = closed
            # For failed trials, test whether a different continuation can retain
            # the entire pre-pause sequence. A path still has to pass FIFO replay.
            if not entry["supported"] and fixed:
                entry["continuations"] = {}
                for mode in ("shared", "expanded"):
                    witness = walk_continuation(options, fixed, target, deadlines, cost, mode)
                    if witness is None:
                        entry["continuations"][mode] = None
                        continue
                    alt = simulate(witness, cost)
                    entry["continuations"][mode] = dict(offers=witness,
                        missed=[t-first for t, (head, _) in slots.items() if alt[t][0] < head])
            result["delays"].append(entry)
    return trials


def service_deadlines(slots, polls, target):
    deadlines = {}
    last = 0
    for tick, (head, _) in sorted(slots.items()):
        if not last <= head <= last+2:
            raise ValueError("invalid walk service progression")
        for step in range(last+1, head+1):
            deadlines[step] = polls[tick][1]
        last = head
    if last > target:
        raise ValueError("simulator advanced past offered prefix")
    return deadlines


def service_frontier(options, deadlines, target, delay_us, cap):
    """Find the first infeasible service prefix and the greatest uniform delay."""
    # For each edge only the first newly covered step has the tightest deadline.
    # Later steps keep their zero-delay checks when testing a prefix.
    links = edges(options, deadlines, 3)
    last = max(deadlines, default=0)

    def path(prefix, delay, graph=links):
        if 1 <= prefix and 1 in deadlines and options[0]["at"]+delay > deadlines[1]:
            return None
        best = [(0,)]
        for j in range(1, len(options)):
            choice = None
            for i in graph[j]:
                if not best[i] or len(best[i]) >= cap:
                    continue
                step = options[i]["through"]+1
                if step <= prefix and step in deadlines and options[j]["at"]+delay > deadlines[step]:
                    continue
                if choice is None or len(best[i]) < len(choice):
                    choice = best[i]
            best.append(choice+(j,) if choice else None)
        return min((b for b in best if b and options[b[-1]]["through"] >= target), key=len, default=None)

    if not path(0, 0) or (1 in deadlines and options[0]["at"] > deadlines[1]):
        return dict(reason="no zero-delay schedule")
    if not last or path(last, delay_us):
        return None

    def threshold(hi, feasible):
        lo = 0
        while hi-lo > 1:
            mid = (lo+hi)//2
            if feasible(mid):
                lo = mid
            else:
                hi = mid
        return lo

    step = threshold(last, lambda n: path(n, delay_us))+1
    maximum = threshold(delay_us, lambda d: path(last, d))
    earliest = next(o for o in options if o["through"] >= step)
    relaxed = path(last, delay_us, edges(options, deadlines, 2))
    return dict(first_step=step, close_us=deadlines[step], max_delay_us=maximum, earliest=earliest,
                two_tick_offers=[options[j] for j in relaxed] if relaxed else None,
                offers=[options[j] for j in path(last, maximum)])


def idle_schedule(options, deadlines, target, ticks, delay_us=40000, cap=40):
    """Cover idle polls with one schedule while retaining the observed service prefix."""
    # The objective includes only polls after an acknowledgement was available
    # in time but before an actual covering send could arrive at this delay.
    limits = [(t["step"], t["cutoff_us"][0]-1-delay_us) for t in ticks
              if t["ack_us"] is not None and t["ack_us"]+delay_us < t["cutoff_us"][0]
              and t["send_us"] is not None and t["send_us"]+delay_us > t["cutoff_us"][1]]
    result = dict(delay_us=delay_us, opportunities=len(limits))
    for mode in ("shared", "expanded"):
        subset = [o for o in options if mode == "expanded" or o["shared"]]
        plans = {"receipt": {}}
        for label, cost in (("optimistic", 0), ("uniform", delay_us)):
            bounds = {step: at-cost for step, at in deadlines.items()}
            plans[label] = None
            if bounds.get(1, subset[0]["at"]) >= subset[0]["at"]:
                links = edges(subset, bounds, 3)
                plan = optimize(subset, links, target, limits, cap)["capped"]
                if plan is not None:
                    plans[label] = dict(met=plan["met"], offers=[subset[i] for i in plan["indices"]])
            trial = receipt_plan(subset, bounds, target, {"met": limits}, cap, expanded=True, display_gap=3)
            if trial["unsupported"] is None:
                trial["offers"] = [subset[i] for i in trial.pop("indices")]
                if plans[label] is None or trial["met"] > plans[label]["met"]:
                    raise ValueError("receipt schedule exceeds offline bound")
            elif trial.get("reason") == "service cutoff":
                trial.update(first_step=trial["through"]+1, trigger=subset[trial["unsupported"]])
            plans["receipt"][label] = trial
        plans["frontier"] = (service_frontier(subset, deadlines, target, delay_us, cap)
                             if plans["uniform"] is None else None)
        result[mode] = plans
    return result


def replay(rows, delay, target, stalls, slots, polls, cap=40, gateway=None, ready=False):
    """Retain the recorded terminal prefix. Assume zero delay for background service constraints."""
    deadlines = service_deadlines(slots, polls, target)
    options = candidates(rows, delay)
    measured = [s for s in stalls if "send_to_gateway_us" in s]
    # Integer clocks. For the upper transfer endpoint require strictly before
    # the poll opens. For the lower endpoint allow ties at the poll close.
    limits = dict(early=[(s["step"], s["deadline_us"][0]-1-max(0, s["send_to_gateway_us"][1]))
                         for s in measured],
                  possible=[(s["step"], s["deadline_us"][1]-max(0, s["send_to_gateway_us"][0]))
                            for s in measured])
    trials = {name: receipt_plan(options, deadlines, target, limits, cap, expanded=expanded, display_gap=gap)
              for name, expanded, gap in (("baseline", False, 3), ("state_only", True, 3),
                                          ("delay_only", False, 4), ("combined", True, 4))}
    baseline = trials["baseline"]
    recorded = [(r["kind"], r["applied_us"], r["sent_steps"][-1]) for r in rows if "sent_steps" in r]
    if baseline["unsupported"] is not None or recorded != [
            (options[j]["source"], options[j]["at"], options[j]["through"]) for j in baseline["indices"]]:
        raise ValueError("receipt baseline differs from actual walk")
    result = dict(measured=len(measured), cap=cap, target=target, options=options, modes={}, trials=trials)
    result["waits"] = [wait_trial(rows, options, baseline["indices"], us, deadlines, target, limits, gateway, measured)
                       for us in (0, 1000, 1500, 2000, 4000, 8000, 16000)]
    if gateway is not None and result["waits"][0]["gateway"]["all_candidates"]:
        raise ValueError("recorded gateway arrivals cannot support service")
    if ready:
        if gateway is None:
            raise ValueError("walk backlog requires gateway timestamps")
        prefixes = ready_prefixes(rows, options, baseline["indices"])
        result["prefixes"] = prefixes
        result["ready"] = []
        for skip_busy, depths in ((False, (0, 1, 4, 8, 16, 32, 1024)), (True, (1, 2, 3, 4, 5, 6, 7, 8, 16))):
            for depth in depths:
                offers = ready_slots(prefixes, options, depth, skip_busy=skip_busy)
                result["ready"].append(check_slots(offers, deadlines, target, limits, rows, gateway, measured,
                                                   depth=depth, skip_busy=skip_busy))
        if result["ready"][0]["unsupported"] is not None or result["ready"][0]["gateway"]["all_candidates"]:
            raise ValueError("recorded walk sends cannot support service")
    for name, shared, spacing in (("shared", True, 3), ("unspaced", True, 0),
                                   ("advancing", False, 3), ("free", False, 0)):
        indices = [i for i, o in enumerate(options) if not shared or o["shared"]]
        subset = [options[i] for i in indices]
        links = edges(subset, deadlines, spacing)
        mode = dict(earliest=earliest(subset, links, target, measured, cap))
        for item in mode["earliest"]:
            for bound in ("capped", "unlimited"):
                if item[bound] is not None:
                    item[bound] = indices[item[bound]]
        for key, bounds in limits.items():
            mode[key] = optimize(subset, links, target, bounds, cap)
            if mode[key]["capped"] is None:
                raise ValueError("no packet schedule supports the recorded walk")
            for plan in mode[key].values():
                plan["indices"] = [indices[i] for i in plan["indices"]]
        result["modes"][name] = mode
    return result


def wait_summary(schedules):
    """Count deadlines only on supported schedules and expose failed service checks separately."""
    summary = []
    for trials in zip(*(s["waits"] for s in schedules), strict=True):
        if len({t["wait_us"] for t in trials}) != 1:
            raise ValueError("inconsistent walk wait sweep")
        supported = [t for t in trials if t["unsupported"] is None]
        offers = [o for t in trials for o in t["offers"]]
        summary.append(dict(wait_us=trials[0]["wait_us"], supported=len(supported),
                            advanced=sum(o["reason"] == "advanced" for o in offers),
                            timeouts=sum(o["reason"] == "timeout" for o in offers),
                            early=sum(len(t["early"]) for t in supported),
                            possible=sum(len(t["possible"]) for t in supported),
                            gateway={key: sum(len(t["gateway"][key]) for t in supported)
                                     for key in ("all_candidates", "any_candidate", "early", "possible")}))
    return summary


def ready_summary(schedules):
    """Keep the original slot population, including scans that found no acknowledgement."""
    prefixes = [p for s in schedules for p in s["prefixes"] if p.get("eligible")]
    result = dict(eligible=len(prefixes), empty=sum(p["count"] == 0 for p in prefixes), depths=[])
    for plans in zip(*(s["ready"] for s in schedules), strict=True):
        if len({(p["depth"], p["skip_busy"]) for p in plans}) != 1:
            raise ValueError("inconsistent walk backlog sweep")
        supported = [p for p in plans if p["unsupported"] is None]
        offers = [o for p in plans for o in p["offers"] if o["consumed"]]
        costs = sorted(o["waited_us"] for o in offers)
        result["depths"].append(dict(
            depth=plans[0]["depth"], skip_busy=plans[0]["skip_busy"], supported=len(supported), scanned=len(offers),
            consumed=sum(o["consumed"] for o in offers), advanced=sum(o["reason"] == "advanced" for o in offers),
            p50_us=costs[(len(costs)-1)//2] if costs else None, max_us=max(costs, default=None),
            gateway={k: sum(len(p["gateway"][k]) for p in supported)
                     for k in ("all_candidates", "any_candidate", "early", "possible")}))
    return result
