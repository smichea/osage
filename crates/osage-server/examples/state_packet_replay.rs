// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Offline and loopback replay. Compare production boundaries with experimental packed prefix sizing.
#[path = "../../osage-proto/examples/state_layout_cost/codec.rs"]
mod codec;
#[path = "state_packet_replay/cpu.rs"]
mod cpu;
#[path = "state_packet_replay/loopback.rs"]
mod loopback;
#[path = "../src/webtransport/packet.rs"]
mod packet;

use osage_proto::{
    framing::frame,
    v0::{EntityComponent, ServerMessage, StateDatagram, server_message::Message},
};
use prost::Message as _;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{self, BufRead, Write};

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        write!(out, "{b:02x}").unwrap();
    }
    out
}

#[derive(Clone, Copy)]
struct Packing {
    cap: usize,
    suffix: bool,
    cached: bool,
}

// Scan from either end but always size and emit values in source order.
fn packed_split(
    state: &StateDatagram,
    ty: u32,
    limit: usize,
    packing: Packing,
) -> (Vec<Vec<u8>>, Vec<EntityComponent>) {
    let empty = StateDatagram { values: vec![], ..state.clone() };
    let raw = |s: &StateDatagram| {
        let mut ordered = s.clone();
        if packing.suffix {
            ordered.values.reverse();
        }
        ServerMessage { message: Some(Message::State(ordered)) }.encode_to_vec()
    };
    let mut part = empty.clone();
    let mut packets = vec![];
    let mut large = vec![];
    let mut transforms = 0;
    for i in 0..state.values.len() {
        let value = &state.values[if packing.suffix { state.values.len() - 1 - i } else { i }];
        let cost = usize::from(value.component.as_ref().is_some_and(|c| c.r#type == ty));
        part.values.push(value.clone());
        if transforms + cost <= packing.cap && codec::encode(&raw(&part), ty).len() <= limit {
            transforms += cost;
            continue;
        }
        part.values.pop();
        if !part.values.is_empty() {
            packets.push(raw(&part));
            part = empty.clone();
        }
        part.values.push(value.clone());
        if codec::encode(&raw(&part), ty).len() > limit {
            large.push(part.values.pop().unwrap());
            transforms = 0;
        } else {
            transforms = cost;
        }
    }
    if !part.values.is_empty() || state.values.is_empty() {
        packets.push(raw(&part));
    }
    if packing.suffix {
        packets.reverse();
        large.reverse();
    }
    (packets, large)
}

type Slots = HashMap<u64, usize>;

// Each repeated EntityComponent and the outer State use one-byte field keys.
// Cache both alternatives because the codec leaves a packet raw on a tie.
struct Sizes {
    header: usize,
    sums: Vec<(usize, usize)>,
}

fn wrapped(n: usize) -> usize {
    1 + prost::encoding::encoded_len_varint(n as u64) + n
}

impl Sizes {
    fn new(state: &StateDatagram, ty: u32) -> Self {
        let header = StateDatagram { values: vec![], ..state.clone() }.encoded_len();
        let mut sums = vec![(0, 0)];
        for v in &state.values {
            let raw = wrapped(v.encoded_len());
            let mut packed = v.clone();
            if let Some(c) = packed.component.as_mut().filter(|c| c.r#type == ty) {
                c.value = codec::pack(&c.value);
            }
            let (a, b) = *sums.last().unwrap();
            sums.push((a + raw, b + wrapped(packed.encoded_len())));
        }
        Self { header, sums }
    }

    fn len(&self, start: usize, end: usize) -> usize {
        let (a, b) = self.sums[start];
        let (x, y) = self.sums[end];
        wrapped(self.header + x - a).min(1 + wrapped(self.header + y - b))
    }
}

// For a fixed prefix, fewer parts always wins: the remaining suffix can be
// partitioned independently. Equal part counts give the next part the same
// slot, so only the least disruptive cut sequence is needed.
fn choose_cuts(
    state: &StateDatagram,
    ty: u32,
    limit: usize,
    cap: usize,
    previous: &Slots,
    size: impl Fn(usize, usize) -> usize,
) -> Option<Vec<usize>> {
    use std::cmp::Reverse;
    let n = state.values.len();
    let mut best = vec![(0usize, 0usize, Reverse(Vec::<usize>::new()))];
    for end in 1..=n {
        let mut choice = None;
        let mut transforms = 0;
        for start in (0..end).rev() {
            let values = &state.values[start..end];
            let is_transform = |v: &EntityComponent| v.component.as_ref().is_some_and(|c| c.r#type == ty);
            transforms += usize::from(is_transform(&values[0]));
            if transforms > cap || size(start, end) > limit {
                break;
            }
            let (slot, moved, Reverse(boundaries)) = &best[start];
            let changed = values
                .iter()
                .filter(|v| is_transform(v) && previous.get(&v.entity).is_some_and(|id| id != slot))
                .count();
            let mut cuts = boundaries.clone();
            cuts.push(end);
            let candidate = (slot + 1, moved + changed, Reverse(cuts));
            if choice.as_ref().is_none_or(|old| &candidate < old) {
                choice = Some(candidate);
            }
        }
        best.push(choice?);
    }
    let (_, _, Reverse(cuts)) = best.pop()?;
    Some(cuts)
}

fn stable_split(
    state: &StateDatagram,
    ty: u32,
    limit: usize,
    policy: Packing,
    previous: &Slots,
) -> Option<Vec<Vec<u8>>> {
    let n = state.values.len();
    if n == 0 {
        return None;
    }
    let raw = |start, end| {
        ServerMessage {
            message: Some(Message::State(StateDatagram { values: state.values[start..end].to_vec(), ..state.clone() })),
        }
        .encode_to_vec()
    };
    let sizes = policy.cached.then(|| Sizes::new(state, ty));
    let cuts = choose_cuts(state, ty, limit, policy.cap, previous, |start, end| {
        sizes.as_ref().map_or_else(|| codec::encode(&raw(start, end), ty).len(), |s| s.len(start, end))
    })?;
    let mut start = 0;
    Some(
        cuts.into_iter()
            .map(|end| {
                let packet = raw(start, end);
                start = end;
                packet
            })
            .collect(),
    )
}

// Keep each repeated field in both forms. Only the outer message, its
// length and the optional marker remain to be written after choosing cuts.
struct Prepared {
    header: Vec<u8>,
    full: Vec<u8>,
    compact: Vec<u8>,
    sizes: Sizes,
    ranges: Vec<std::ops::Range<usize>>,
    large: Vec<EntityComponent>,
}

impl Prepared {
    fn new(state: &StateDatagram, ty: u32, limit: usize, cap: usize, prev: &Slots) -> Self {
        let header =
            StateDatagram { tick: state.tick, server_time_us: state.server_time_us, values: vec![] }.encode_to_vec();
        let mut full = Vec::with_capacity(state.encoded_len());
        let mut compact = Vec::with_capacity(full.capacity());
        let mut sums = Vec::with_capacity(state.values.len() + 1);
        sums.push((0, 0));
        for v in &state.values {
            let from = full.len();
            prost::encoding::message::encode(3, v, &mut full);
            if let Some(c) = v.component.as_ref().filter(|c| c.r#type == ty) {
                let packed = EntityComponent {
                    entity: v.entity,
                    component: Some(osage_proto::v0::Component { r#type: ty, value: codec::pack(&c.value) }),
                };
                prost::encoding::message::encode(3, &packed, &mut compact);
            } else {
                compact.extend_from_slice(&full[from..]);
            }
            sums.push((full.len(), compact.len()));
        }
        let sizes = Sizes { header: header.len(), sums };
        let mut ranges = vec![];
        let mut large = vec![];
        let mut start = 0;
        if state.values.is_empty() {
            ranges.push(0..0);
        } else if let Some(cuts) = choose_cuts(state, ty, limit, cap, prev, |i, j| sizes.len(i, j)) {
            for end in cuts {
                ranges.push(start..end);
                start = end;
            }
        } else {
            // Match packed_split when a value cannot fit by itself.
            let mut transforms = 0;
            for (i, v) in state.values.iter().enumerate() {
                let cost = usize::from(v.component.as_ref().is_some_and(|c| c.r#type == ty));
                if transforms + cost > cap || sizes.len(start, i + 1) > limit {
                    if start < i {
                        ranges.push(start..i);
                    }
                    start = i;
                    transforms = 0;
                    if sizes.len(i, i + 1) > limit {
                        large.push(v.clone());
                        start = i + 1;
                        continue;
                    }
                }
                transforms += cost;
            }
            if start < state.values.len() {
                ranges.push(start..state.values.len());
            }
        }
        Self { header, full, compact, sizes, ranges, large }
    }

    fn record(prev: &mut Slots, values: &[EntityComponent], ty: u32, slot: usize) {
        for v in values {
            if v.component.as_ref().is_some_and(|c| c.r#type == ty) {
                prev.insert(v.entity, slot);
            }
        }
    }

    // Only successful local sends advance slot numbers. Keep the original
    // values for the reliable remainder, including a refused clock-only part.
    fn send(
        mut self,
        state: &StateDatagram,
        ty: u32,
        limit: usize,
        prev: &mut Slots,
        mut accept: impl FnMut(usize, &[u8]) -> bool,
    ) -> Option<ServerMessage> {
        prev.clear();
        let mut accepted = 0;
        let mut rest = std::mem::take(&mut self.large);
        let mut fallback = !rest.is_empty();
        for (index, range) in self.ranges.iter().enumerate() {
            let wire = self.emit(range.start, range.end);
            let values = &state.values[range.clone()];
            if wire.len() <= limit && accept(index, &wire) {
                Self::record(prev, values, ty, accepted);
                accepted += 1;
            } else {
                fallback = true;
                rest.extend_from_slice(values);
            }
        }
        fallback
            .then(|| ServerMessage { message: Some(Message::State(StateDatagram { values: rest, ..state.clone() })) })
    }

    fn emit(&self, start: usize, end: usize) -> Vec<u8> {
        let (a, b) = self.sizes.sums[start];
        let (x, y) = self.sizes.sums[end];
        let len = self.sizes.len(start, end);
        let mut out = Vec::with_capacity(len);
        let fields = if len < wrapped(self.header.len() + x - a) {
            out.push(0);
            &self.compact[b..y]
        } else {
            &self.full[a..x]
        };
        // ServerMessage.state is field 5.
        prost::encoding::encode_key(5, prost::encoding::WireType::LengthDelimited, &mut out);
        prost::encoding::encode_varint((self.header.len() + fields.len()) as u64, &mut out);
        out.extend_from_slice(&self.header);
        out.extend_from_slice(fields);
        debug_assert_eq!(out.len(), len);
        out
    }

    fn packets(&self) -> Vec<Vec<u8>> {
        self.ranges.iter().map(|r| self.emit(r.start, r.end)).collect()
    }
}

fn split(
    state: &StateDatagram,
    ty: u32,
    limit: usize,
    packed: Option<Packing>,
    slots: Option<&Slots>,
) -> (Vec<Vec<u8>>, Vec<EntityComponent>) {
    if let Some(policy) = packed {
        match slots.and_then(|prev| stable_split(state, ty, limit, policy, prev)) {
            Some(parts) => (parts, vec![]),
            None => packed_split(state, ty, limit, policy),
        }
    } else {
        packet::split_state(state, limit)
    }
}

fn remember(prev: &mut Slots, raw: &[u8], ty: u32, slot: usize) {
    let Some(Message::State(part)) = ServerMessage::decode(raw).unwrap().message else { unreachable!() };
    for v in part.values {
        if v.component.is_some_and(|c| c.r#type == ty) {
            prev.insert(v.entity, slot);
        }
    }
}

fn replay(
    state: &StateDatagram,
    ty: u32,
    limit: usize,
    reject: bool,
    packed: Option<Packing>,
    mut slots: Option<&mut Slots>,
) -> Value {
    let (parts, large) = split(state, ty, limit, packed, slots.as_deref());
    let mut packets = vec![];
    let mut refused = vec![];
    if let Some(prev) = slots.as_mut() {
        prev.clear();
    }
    for (index, raw) in parts.into_iter().enumerate() {
        let wire = codec::encode(&raw, ty);
        assert!(wire.len() <= raw.len());
        assert_eq!(codec::decode(&wire, ty).as_ref(), Some(&raw));
        // A clock-only packet can exceed a synthetic limit below its own header.
        // Model the transport refusing it, preserving the empty State on the stream.
        if wire.len() > limit || (reject && index.is_multiple_of(2)) {
            refused.push(raw);
        } else {
            if let Some(prev) = slots.as_mut() {
                remember(prev, &raw, ty, packets.len());
            }
            packets.push(hex(&wire));
        }
    }
    let stream = packet::fallback(state, large, refused).map(|message| hex(&frame(&message)));
    json!([packets, stream])
}

fn compare_reuse(
    state: &StateDatagram,
    ty: u32,
    limit: usize,
    reject: bool,
    policy: Packing,
    slots: &mut Slots,
) -> Value {
    let mut reference = slots.clone();
    let expected = replay(state, ty, limit, reject, Some(policy), Some(&mut reference));
    let prepared = Prepared::new(state, ty, limit, policy.cap, slots);
    let mut packets = vec![];
    let rest = prepared.send(state, ty, limit, slots, |i, wire| {
        if reject && i.is_multiple_of(2) {
            return false;
        }
        packets.push(hex(wire));
        true
    });
    let stream = rest.map(|msg| hex(&frame(&msg)));
    let actual = json!([packets, stream]);
    assert_eq!(actual, expected, "different datagrams or reliable remainder");
    assert_eq!(*slots, reference, "different sent slots");
    actual
}

fn main() {
    let mut args = std::env::args().skip(1);
    let ty: u32 = args.next().unwrap().parse().unwrap();
    let mut args = args.peekable();
    let mode = args.next_if(|a| a.starts_with("--"));
    use loopback::Schedule;
    let overlap =
        matches!(mode.as_deref(), Some("--ordinary-overlap" | "--packed-after-overlap" | "--packed-full-overlap"));
    let schedule = match mode.as_deref() {
        Some("--loopback") => Some(Schedule::Single),
        Some("--window") => Some(Schedule::Batch),
        Some("--interleaved") => Some(Schedule::Interleaved),
        Some("--continuous") => Some(Schedule::Continuous),
        Some("--yield") => Some(Schedule::Yield),
        Some("--unsplit") => Some(Schedule::Unsplit),
        Some("--ordinary" | "--ordinary-overlap") => Some(Schedule::Ordinary),
        Some("--packed-after" | "--packed-after-overlap") => Some(Schedule::PackedAfter),
        Some("--packed-full" | "--packed-full-overlap") => Some(Schedule::PackedFull),
        Some("--packed-three") => Some(Schedule::PackedThree),
        _ => None,
    };
    let benchmark = mode.as_deref() == Some("--cpu");
    let packed = match mode.as_deref() {
        None | Some("--after" | "--cpu") => None,
        _ if schedule.is_some() => None,
        Some("--before") => Some(Packing { cap: usize::MAX, suffix: false, cached: false }),
        Some(arg) => {
            let (name, value) = arg.split_once('=').unwrap();
            assert!(matches!(
                name,
                "--cap"
                    | "--suffix"
                    | "--refuse-suffix"
                    | "--stable"
                    | "--refuse-stable"
                    | "--refuse-reuse"
                    | "--reuse"
            ));
            let cap = value.parse::<usize>().unwrap();
            assert!(cap > 0);
            Some(Packing { cap, suffix: name.ends_with("suffix"), cached: false })
        }
    };
    let reuse = mode.as_ref().is_some_and(|arg| arg.starts_with("--reuse=") || arg.starts_with("--refuse-reuse="));
    let inject = mode.as_ref().is_none_or(|arg| arg.starts_with("--refuse-"));
    let limits: Vec<usize> = args.map(|s| s.parse().unwrap()).collect();
    assert!(ty > 0 && !limits.is_empty());
    let stable = mode.as_ref().is_some_and(|arg| arg.starts_with("--stable=") || arg.starts_with("--refuse-stable="));
    let mut histories = vec![Slots::new(); limits.len()];
    let mut states = Vec::new();
    let mut out = io::BufWriter::new(io::stdout().lock());
    for (index, line) in io::stdin().lock().lines().enumerate() {
        let text = line.unwrap();
        assert!(text.len().is_multiple_of(2));
        let raw: Vec<u8> =
            (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap()).collect();
        let msg = ServerMessage::decode(raw.as_slice()).unwrap();
        assert_eq!(msg.encode_to_vec(), raw);
        let Some(Message::State(state)) = msg.message else { panic!("expected State") };
        if benchmark || schedule.is_some() {
            states.push(state);
            continue;
        }
        let row: Vec<_> = limits
            .iter()
            .zip(&mut histories)
            .map(|(limit, slots)| {
                let reject = inject && index.is_multiple_of(17);
                if reuse {
                    compare_reuse(&state, ty, *limit, reject, packed.unwrap(), slots)
                } else {
                    replay(&state, ty, *limit, reject, packed, stable.then_some(slots))
                }
            })
            .collect();
        writeln!(out, "{}", Value::Array(row)).unwrap();
    }
    if let Some(schedule) = schedule {
        for row in loopback::run(&states, ty, &limits, schedule, overlap) {
            writeln!(out, "{}", Value::Array(row)).unwrap();
        }
    }
    if benchmark {
        assert_eq!(limits, [128]);
        writeln!(out, "{}", cpu::measure(&states, ty)).unwrap();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use osage_proto::v0::Component;

    #[test]
    fn prepared_empty_and_oversized_states_respect_the_budget() {
        let clock = StateDatagram { tick: 128, ..Default::default() };
        let raw = ServerMessage { message: Some(Message::State(clock.clone())) }.encode_to_vec();
        let mut slots = Slots::from([(99, 0)]);
        let tiny = Prepared::new(&clock, 1, raw.len() - 1, 3, &slots);
        assert_eq!(slots.len(), 1);
        let rest = tiny.send(&clock, 1, raw.len() - 1, &mut slots, |_, _| panic!("oversized clock sent"));
        assert_eq!(rest.unwrap().encode_to_vec(), raw);
        let plan = Prepared::new(&clock, 1, raw.len(), 3, &slots);
        assert_eq!(plan.packets(), vec![raw]);
        assert!(slots.is_empty());
        let state = StateDatagram {
            values: vec![EntityComponent { entity: 1, component: Some(Component { r#type: 1, value: vec![0; 200] }) }],
            ..clock
        };
        let plan = Prepared::new(&state, 1, 128, 3, &slots);
        assert!(plan.ranges.is_empty());
        assert_eq!(plan.large, state.values);
    }

    #[test]
    fn every_refusal_subset_preserves_reliable_order_and_accepted_slots() {
        let state = StateDatagram {
            tick: 120,
            server_time_us: 9000,
            values: (1..=10)
                .map(|entity| {
                    let large = matches!(entity, 3 | 8);
                    EntityComponent {
                        entity,
                        component: Some(Component {
                            r#type: if entity == 6 { 99 } else { 1 },
                            value: vec![0; if large { 200 } else { 4 }],
                        }),
                    }
                })
                .collect(),
        };
        let policy = Packing { cap: 2, suffix: false, cached: false };
        let original = Slots::from([(1, 2), (99, 0)]);
        let (raw, large) = split(&state, 1, 80, Some(policy), Some(&original));
        assert_eq!(large.len(), 2);
        assert_eq!(raw.len(), 4);
        for mask in 0..1usize << raw.len() {
            let mut slots = original.clone();
            let prepared = Prepared::new(&state, 1, 80, 2, &slots);
            assert_eq!(slots, original);
            let mut expected = Slots::new();
            let mut refused = vec![];
            let mut sent = 0;
            let mut attempts = 0;
            let rest = prepared.send(&state, 1, 80, &mut slots, |i, wire| {
                assert_eq!(i, attempts);
                attempts += 1;
                assert_eq!(wire, codec::encode(&raw[i], 1));
                if mask & (1 << i) != 0 {
                    refused.push(raw[i].clone());
                    return false;
                }
                remember(&mut expected, &raw[i], 1, sent);
                sent += 1;
                true
            });
            assert_eq!(attempts, raw.len());
            assert_eq!(slots, expected);
            assert_eq!(rest, packet::fallback(&state, large.clone(), refused));
        }
    }

    #[test]
    fn direct_slot_updates_match_decoded_packets_through_membership_changes() {
        let mut slots = Slots::new();
        for omit in [0, 1, 0, 8, 0] {
            let state = StateDatagram {
                tick: 99,
                values: (1..=8)
                    .filter(|&entity| entity != omit)
                    .map(|entity| EntityComponent {
                        entity,
                        component: Some(Component { r#type: 1, value: vec![1, 2, 3] }),
                    })
                    .collect(),
                ..Default::default()
            };
            let expected =
                stable_split(&state, 1, 128, Packing { cap: 3, suffix: false, cached: false }, &slots).unwrap();
            let plan = Prepared::new(&state, 1, 128, 3, &slots);
            assert_eq!(plan.packets(), expected);
            assert!(plan.send(&state, 1, 128, &mut slots, |_, _| true).is_none());
            let mut reference = Slots::new();
            for (slot, part) in expected.iter().enumerate() {
                remember(&mut reference, part, 1, slot);
            }
            assert_eq!(reference, slots);
        }
    }

    #[test]
    fn cached_sizes_match_all_mixed_slices_and_nested_length_boundaries() {
        let mut state = StateDatagram { tick: 128, server_time_us: 16384, values: vec![] };
        for size in [0, 1, 118, 120, 125, 126, 127, 128, 129, 16383] {
            state.values.push(EntityComponent {
                entity: 128 + size as u64,
                component: Some(Component { r#type: 1, value: vec![0; size] }),
            });
        }
        let mut marked = state.clone();
        marked.values.truncate(1);
        marked.values[0].component.as_mut().unwrap().value = vec![3];
        let mut packet = vec![0];
        ServerMessage { message: Some(Message::State(marked)) }.encode(&mut packet).unwrap();
        let raw = codec::decode(&packet, 1).unwrap();
        let Some(Message::State(origin)) = ServerMessage::decode(raw.as_slice()).unwrap().message else {
            unreachable!()
        };
        state.values.insert(2, origin.values[0].clone());
        state.values[4].component.as_mut().unwrap().r#type = 2;
        let sizes = Sizes::new(&state, 1);
        let prepared = Prepared::new(&state, 1, usize::MAX, 3, &Slots::new());
        for start in 0..state.values.len() {
            for end in start + 1..=state.values.len() {
                let part = StateDatagram { values: state.values[start..end].to_vec(), ..state.clone() };
                let bytes = ServerMessage { message: Some(Message::State(part)) }.encode_to_vec();
                assert_eq!(sizes.len(start, end), codec::encode(&bytes, 1).len());
                assert_eq!(prepared.emit(start, end), codec::encode(&bytes, 1));
            }
        }
    }
}
