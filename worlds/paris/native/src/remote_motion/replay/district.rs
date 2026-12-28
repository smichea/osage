// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Replay absolute packed State arrivals. No renderer, network or transport simulation.
use super::*;

type HubEntry = (u64, u64, u64, [f32; 3]);
type PosePacket = Vec<(u64, u64, [f32; 3])>;
type Frame = (u64, u64, u64, Vec<(u64, [f32; 3])>);
const WARM: u64 = 190;
const START: u64 = 211;
const END: u64 = 359;
const HZ: u64 = 60;
const FIRST: u64 = 8 * HZ;
const AFTER: u64 = 708; // 11.8 seconds, leaving reference samples on both sides.

struct Crowd {
    epoch: u64,
    first: u64,
    actors: Vec<u64>,
    streams: Vec<Vec<Frame>>,
    roots: HashMap<u64, History>,
    poses: Vec<Vec<PosePacket>>,
    entries: Vec<Vec<HubEntry>>,
}

fn read(certified: bool) -> Crowd {
    let path = std::env::var("OSAGE_Q20_REPLAY").unwrap();
    let mut data: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    let epoch = data["epoch_us"].as_u64().unwrap();
    let warm = std::env::var_os("OSAGE_Q20_WARM").is_some();
    let first = if warm { WARM } else { START };
    if certified {
        assert_eq!(data["report"]["certified_translations"], true);
        assert!(warm, "certificate order includes warm history");
    }
    let players = data["players"].as_array_mut().unwrap();
    assert_eq!(players.len(), 64);
    let mut actors = vec![];
    let mut streams = vec![];
    let mut roots = HashMap::new();
    let mut poses = Vec::new();
    let mut entries = Vec::new();
    let seed = std::env::var_os("OSAGE_Q20_ENTRIES").is_some();
    assert!(!seed || warm, "entry replay requires warm history");
    let compare = std::env::var_os("OSAGE_Q20_POSES").is_some();
    for (i, player) in players.iter_mut().enumerate() {
        let id = player["actors"][usize::from(i % 4 != 0)].as_u64().unwrap();
        let mut frames: Vec<Frame> =
            if warm { serde_json::from_value(player["warm_frames"].take()).unwrap() } else { vec![] };
        assert_eq!(frames.len() as u64, START - first);
        frames.extend(serde_json::from_value::<Vec<Frame>>(player["packed_frames"].take()).unwrap());
        assert_eq!(frames.len() as u64, END - first + 1);
        let mut history = History::new();
        let mut prior = (0, 0);
        for (index, &(arrival, tick, stamp, ref positions)) in frames.iter().enumerate() {
            assert_eq!(tick, first + index as u64);
            assert!(arrival >= prior.0 && stamp > prior.1);
            prior = (arrival, stamp);
            let mut own = positions.iter().filter(|(actor, _)| *actor == id);
            let p = Vec3::from_array(own.next().expect("missing local reference").1);
            assert!(p.is_finite() && own.next().is_none());
            history.push(((stamp - epoch) as f64 * 1e-6, p));
        }
        assert!(roots.insert(id, history).is_none());
        actors.push(id);
        if compare {
            let mut packets: Vec<PosePacket> =
                if warm { serde_json::from_value(player["warm_poses"].take()).unwrap() } else { vec![] };
            assert_eq!(packets.len() as u64, START - first);
            packets.extend(serde_json::from_value::<Vec<PosePacket>>(player["packed_poses"].take()).unwrap());
            assert_eq!(packets.len(), frames.len());
            if certified {
                let flags: Vec<bool> = serde_json::from_value(player["pose_certificates"].take()).unwrap();
                let mut flags = flags.into_iter();
                for packet in &mut packets {
                    packet.retain(|_| flags.next().expect("missing certificate"));
                }
                assert_eq!(flags.next(), None, "extra certificate");
            }
            poses.push(packets);
        }
        if seed {
            let snapshots: Vec<HubEntry> = serde_json::from_value(player["hub_entries"].take()).unwrap();
            assert_eq!(snapshots.len(), 64);
            assert!(
                snapshots
                    .iter()
                    .all(|&(at, _, tick, p)| at <= frames[0].0 && tick < first && Vec3::from_array(p).is_finite())
            );
            entries.push(snapshots);
        }
        streams.push(frames);
    }
    for frames in &streams {
        for (i, (_, _, stamp, positions)) in frames.iter().enumerate() {
            assert_eq!(*stamp, streams[0][i].2);
            for (id, p) in positions {
                if let Some(history) = roots.get(id) {
                    assert_eq!(history[i].1.to_array(), *p);
                }
            }
        }
    }
    for (observer, packets) in poses.iter().enumerate() {
        for (index, packet) in packets.iter().enumerate() {
            for &(id, _, p) in packet {
                assert_ne!(id, actors[observer]);
                assert_eq!(roots[&id][index].1.to_array(), p, "stale remote acknowledgement");
            }
        }
    }
    for snapshots in &entries {
        for id in &actors {
            assert_eq!(snapshots.iter().filter(|e| e.1 == *id).count(), 1);
        }
    }
    Crowd { epoch, first, actors, streams, roots, poses, entries }
}

// Use separate draws for packet loss and delay. Reordering is allowed.
fn schedule(frames: &[Frame], seed: usize, impaired: bool) -> Vec<(u64, &Frame)> {
    let mut state = 0x5190000 + seed as u32;
    let mut draw = || {
        state = state.wrapping_mul(1664525).wrapping_add(1013904223);
        u64::from(state)
    };
    let mut arrivals = Vec::new();
    for frame in frames {
        let lost = ((draw() * 50) >> 32) == 0;
        let transit = 20_000 + ((draw() * 40_001) >> 32);
        if !impaired || !lost {
            arrivals.push((frame.0 + if impaired { transit } else { 0 }, frame));
        }
    }
    arrivals.sort_by_key(|e| e.0);
    arrivals
}

#[test]
#[ignore = "requires a verified four-worker receipt in OSAGE_Q20_REPLAY"]
fn packed_walker_playout() {
    let mode = std::env::var_os("OSAGE_Q20_SPLIT_CLOCK");
    let certified = mode.as_deref() == Some(std::ffi::OsStr::new("certified"));
    let crowd = read(certified);
    let brake = std::env::var_os("OSAGE_Q20_BRAKE").is_some();
    assert!(!brake || crowd.poses.is_empty(), "choose one comparison");
    let (split, brake_short) = match mode.as_deref().map(|s| s.to_str().expect("invalid split mode")) {
        None => (false, false),
        Some("1" | "certified") => (true, false),
        Some("brake") => (true, true),
        Some("transform") => (false, true),
        _ => panic!("unknown split mode"),
    };
    let paired = split || brake_short;
    if paired {
        assert!(!brake && !crowd.entries.is_empty(), "paired comparison needs entries and no BRAKE flag");
        assert_eq!(split, !crowd.poses.is_empty(), "supplemental modes require POSES, transform excludes them");
    }
    let compare = paired || brake || !crowd.poses.is_empty();
    assert!(!compare || std::env::var_os("OSAGE_Q20_COMPARE").is_none(), "choose one comparison");
    let mut failures = Vec::new();
    for impaired in [false, true] {
        let mut rows: [Stats; 4] = std::array::from_fn(|_| Stats::default());
        let count = if compare { 4 } else { 3 };
        let mut slow = [0usize; 4];
        let mut large_steps = [0usize; 4];
        let mut dropped = 0;
        let mut warm_dropped = 0;
        for (observer, frames) in crowd.streams.iter().enumerate() {
            let mine = crowd.actors[observer];
            let (warm, packed) = frames.split_at((START - crowd.first) as usize);
            let mut arrivals = schedule(packed, observer, impaired);
            dropped += packed.len() - arrivals.len();
            let earlier = schedule(warm, observer + 64, impaired);
            warm_dropped += warm.len() - earlier.len();
            arrivals.extend(earlier);
            arrivals.sort_by_key(|e| e.0);
            let mut incoming = arrivals.into_iter().peekable();
            let mut motion = RemoteMotion::new(30);
            let mut augmented = RemoteMotion::new(30);
            if let Some(snapshots) = crowd.entries.get(observer) {
                for &(_, id, tick, xyz) in snapshots {
                    if id != mine {
                        let root = Transform::from_translation(xyz.into());
                        motion.enter(id, Some(tick), root);
                        if compare {
                            augmented.enter(id, Some(tick), root);
                            augmented.tracks.get_mut(&id).unwrap().brake_short = brake_short;
                        }
                    }
                }
            }
            let mut applied = HashMap::new();
            let mut previous = [[Vec3::ZERO; 4]; 64];
            for frame in (crowd.first * HZ / 30 - 2)..AFTER {
                let local = frame as f64 / HZ as f64;
                while incoming.peek().is_some_and(|(us, _)| *us <= frame * 1_000_000 / HZ) {
                    let (_, (_, tick, stamp, positions)) = incoming.next().unwrap();
                    let time = motion.observe(*tick, *stamp - crowd.epoch, local);
                    if compare {
                        augmented.observe(*tick, *stamp - crowd.epoch, local);
                    }
                    for &(id, p) in positions {
                        if id != mine && crowd.roots.contains_key(&id) {
                            let transform = Transform::from_translation(p.into());
                            if compare && !paired {
                                motion.tracks.entry(id).or_default().abrupt_stop = true;
                            }
                            motion.push(id, *tick, time, transform);
                            if compare {
                                augmented.tracks.entry(id).or_default().abrupt_stop = !brake && !paired;
                                augmented.push(id, *tick, time, transform);
                                if split && !certified {
                                    augmented.tracks.get_mut(&id).unwrap().delay = motion.tracks[&id].delay.clone();
                                }
                            }
                        }
                    }
                    if !crowd.poses.is_empty() {
                        for &(id, sequence, xyz) in &crowd.poses[observer][(*tick - crowd.first) as usize] {
                            if certified {
                                augmented.certified(id, *tick, time, sequence, xyz.into());
                                continue;
                            }
                            let prior = applied.entry(id).or_insert(0);
                            if sequence > *prior {
                                *prior = sequence;
                                // Same-tick full transforms were accepted first.
                                augmented.tracks.entry(id).or_default().abrupt_stop = !split;
                                augmented.push(id, *tick, time, Transform::from_translation(xyz.into()));
                                if split {
                                    // Delay slews from its current value on arrival. Restore the
                                    // transform-only target before sampling or handling another packet.
                                    augmented.tracks.get_mut(&id).unwrap().delay = motion.tracks[&id].delay.clone();
                                }
                            }
                        }
                    }
                }
                if frame + 1 < FIRST {
                    continue;
                }
                let now = local + motion.offset.unwrap();
                for (j, &id) in crowd.actors.iter().enumerate() {
                    if id == mine {
                        continue;
                    }

                    let history = &crowd.roots[&id];
                    let current = reference(history, local).unwrap().0;
                    for (k, row) in rows[..count].iter_mut().enumerate() {
                        let source = if k == 3 { &augmented } else { &motion };
                        let track = source.tracks.get(&id).unwrap_or_else(|| {
                            panic!("missing initial remote sample observer={observer} actor={id} frame={frame} impaired={impaired}")
                        });
                        let delay = match k {
                            0 => DELAY,
                            1 => track.original_delay.at(now),
                            _ => track.delay.at(now),
                        };
                        if paired && k == 3 {
                            assert_eq!(delay, motion.tracks[&id].delay.at(now));
                        }
                        let root =
                            if k >= 2 { source.at(id, local) } else { track.at(now - delay) }.unwrap().translation;
                        let prior = std::mem::replace(&mut previous[j][k], root);
                        if frame < FIRST {
                            continue;
                        }
                        let (intended, speed) = reference(history, now - delay).unwrap();
                        if speed > 0.2 {
                            row.moving += 1;
                            slow[k] += usize::from(root.distance(prior) * (HZ as f32) < 0.2);
                            row.frozen += usize::from(root.distance(prior) < 0.00001);
                        }
                        large_steps[k] += usize::from(root.distance(prior) > 0.10);
                        row.delay.push(delay);
                        row.motion_error.push(f64::from(root.distance(intended)));
                        row.current_error.push(f64::from(root.distance(current)));
                    }
                }
            }
        }
        for (i, row) in rows[..count].iter_mut().enumerate() {
            assert_eq!(row.delay.len() as u64, 4032 * (AFTER - FIRST));
            assert!(row.moving > 0);
            let baseline = if paired {
                "d537"
            } else if compare {
                "d522"
            } else {
                "native"
            };
            let trial = if certified {
                "certified"
            } else if brake_short && !split {
                "transform_brake"
            } else if brake_short {
                "split_brake"
            } else if split {
                "split_clock"
            } else if brake {
                "brake"
            } else {
                "with_poses"
            };
            eprintln!(
                "PACKED_PLAYOUT {}",
                json!({"entries":!crowd.entries.is_empty(),"start_tick":crowd.first,"warm_dropped":warm_dropped,"impaired":impaired,"dropped":dropped,"adaptive":i!=0,
                "strategy":(["fixed","median_plus_15",baseline,trial][i]),"steps_over_10cm":large_steps[i],
                "frames":row.delay.len(),"moving":row.moving,"frozen":row.frozen,"slow":slow[i],
                "held_pct":100.*row.frozen as f64/row.moving as f64,
                "delay_ms_p95":1000.*p95(&mut row.delay),
                "presentation_cm_p95":100.*p95(&mut row.motion_error),
                "current_cm_p95":100.*p95(&mut row.current_error)})
            );
        }
        if compare {
            let [_, _, native, trial] = &mut rows;
            let held = |s: &Stats| s.frozen as f64 / s.moving as f64;
            for (name, passed) in [
                ("slow", !(brake || paired) || slow[3] * native.moving < slow[2] * trial.moving),
                ("holds", held(trial) <= 0.75 * held(native)),
                ("current", p95(&mut trial.current_error) <= p95(&mut native.current_error) + 0.01),
                ("presentation", p95(&mut trial.motion_error) <= p95(&mut native.motion_error) + 0.01),
                ("steps", large_steps[3] <= large_steps[2] + native.delay.len() / 1000),
            ] {
                if !passed {
                    failures.push((impaired, name));
                }
            }
        }
        // D-520 thresholds apply to the pinned convergence comparison only.
        if std::env::var_os("OSAGE_Q20_COMPARE").is_some() {
            let [_, control, native, _] = &mut rows;
            let held = |s: &Stats| s.frozen as f64 / s.moving as f64;
            assert!(held(native) <= held(control) + 0.005, "moving frames held still");
            assert!(p95(&mut native.current_error) <= 0.9 * p95(&mut control.current_error), "current error");
            assert!(p95(&mut native.motion_error) <= p95(&mut control.motion_error) + 0.01, "presentation error");
            assert!(large_steps[2] <= large_steps[1] + control.delay.len() / 1000, "large root steps");
        }
    }
    assert!(failures.is_empty(), "district comparison failures {failures:?}");
}

#[test]
fn loss_schedule_removes_whole_packets_and_allows_late_frames() {
    let frames: Vec<_> = (START..=END).map(|tick| (tick * 33333, tick, tick * 33333, vec![])).collect();
    let mut missing = 0;
    let mut late = 0;
    for observer in 0..64 {
        let arrivals = schedule(&frames, observer, true);
        missing += frames.len() - arrivals.len();
        for (at, frame) in &arrivals {
            assert!((20000..=60000).contains(&(at - frame.0)));
        }
        for pair in arrivals.windows(2) {
            assert!(pair[0].0 <= pair[1].0);
            late += usize::from(pair[0].1.1 > pair[1].1.1);
        }
    }
    assert_eq!((missing, late), (185, 131));
    assert!(schedule(&frames, 0, false).into_iter().eq(frames.iter().map(|frame| (frame.0, frame))));
}
