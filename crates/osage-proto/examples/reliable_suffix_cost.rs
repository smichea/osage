// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Replay the absolute SDK captures produced by OSAGE_CODEC_CORPUS.
use osage_proto::{
    suffix::Bases,
    v0::{ServerMessage, server_message::Message},
};
use prost::Message as _;
use serde_json::{Value, json};
use std::{fs, hint::black_box, path::Path, time::Instant};

#[cfg(target_os = "linux")]
fn thread_ns() -> u64 {
    let mut ts = libc::timespec { tv_sec: 0, tv_nsec: 0 };
    // SAFETY: ts is writable for the duration of this POSIX call.
    assert_eq!(unsafe { libc::clock_gettime(libc::CLOCK_THREAD_CPUTIME_ID, &mut ts) }, 0);
    ts.tv_sec as u64 * 1_000_000_000 + ts.tv_nsec as u64
}
#[cfg(not(target_os = "linux"))]
fn thread_ns() -> u64 {
    panic!("the benchmark requires a Linux thread CPU clock")
}

struct Stream {
    ty: u32,
    seed: Vec<ServerMessage>,
    measured: Vec<ServerMessage>,
}

impl Stream {
    fn capture(directory: &Path, socket: &Value) -> Self {
        let meta = &socket["corpus"];
        let name = meta["file"].as_str().unwrap();
        let data = fs::read(directory.join("source").join(name)).unwrap();
        let mut input = data.as_slice();
        let mut packets = vec![];
        while !input.is_empty() {
            let packet = ServerMessage::decode_length_delimited(&mut input).unwrap();
            assert!(matches!(packet.message, Some(Message::ComponentChanged(_))), "stable population reliable capture");
            packets.push(packet);
        }
        let ty = u32::try_from(meta["display"].as_u64().unwrap()).unwrap();
        let seed_len = usize::try_from(meta["seed_messages"].as_u64().unwrap()).unwrap();
        assert!(seed_len > 0 && seed_len < packets.len());
        let mut encoder = Bases::new(&[ty]);
        let mut decoder = Bases::new(&[ty]);
        let mut output = vec![];
        let mut absolute_bytes = 0;
        for packet in &packets {
            absolute_bytes += packet.encoded_len();
            let mut wire = packet.clone();
            encoder.encode(&mut wire);
            wire.encode_length_delimited(&mut output).unwrap();
            decoder.decode(&mut wire).unwrap();
            assert_eq!(&wire, packet);
        }
        assert_eq!(absolute_bytes as u64, socket["reliable_bytes"]["sum"].as_u64().unwrap());
        fs::write(directory.join("compact").join(name), output).unwrap();
        let measured = packets.split_off(seed_len);
        Self { ty, seed: packets, measured }
    }
    fn seeded(&self, compact: bool) -> Bases {
        let mut bases = if compact { Bases::new(&[self.ty]) } else { Bases::default() };
        for packet in &self.seed {
            bases.encode(&mut packet.clone());
        }
        bases
    }
}

fn sample(streams: &[Stream], reps: usize, compact: bool, serialize: bool) -> (u64, u64, u64) {
    // Outgoing::recv already owns the packet in production. Supply separate owned inputs before starting the clocks.
    let mut trials: Vec<_> =
        (0..reps).flat_map(|_| streams.iter().map(|s| (s.seeded(compact), s.measured.clone()))).collect();
    let mut consumed = 0;
    let start = Instant::now();
    let cpu = thread_ns();
    for (bases, packets) in &mut trials {
        for packet in packets {
            bases.encode(packet);
            if serialize {
                let data = packet.encode_to_vec();
                consumed += black_box(data.as_slice()).len() as u64;
            } else {
                match &black_box(packet).message {
                    Some(Message::ComponentChanged(c)) => {
                        consumed += black_box(c.component.as_ref().unwrap().value.as_slice()).len() as u64
                    }
                    Some(Message::ComponentSuffix(d)) => consumed += black_box(d.prefix.as_slice()).len() as u64,
                    _ => unreachable!(),
                }
            }
        }
    }
    (thread_ns() - cpu, start.elapsed().as_nanos() as u64, consumed)
}

fn main() {
    let dir = std::env::args_os().nth(1).expect("directory with capture.json and source/");
    let directory = Path::new(&dir);
    let report: Value = serde_json::from_slice(&fs::read(directory.join("capture.json")).unwrap()).unwrap();
    assert_eq!(report["turn_every_eight_ticks"], true);
    assert_eq!(report["suffix_encoding"], "off");
    fs::create_dir_all(directory.join("compact")).unwrap();
    for cell in report["cells"].as_array().unwrap() {
        let streams: Vec<_> =
            cell["sockets"].as_array().unwrap().iter().map(|s| Stream::capture(directory, s)).collect();
        let n = streams.iter().map(|s| s.measured.len()).sum::<usize>();
        let reps = 24000_usize.div_ceil(n);
        for serialize in [false, true] {
            for round in 0..9 {
                for compact in [round % 2 == 0, round % 2 != 0] {
                    let (cpu_ns, wall_ns, consumed) = sample(&streams, reps, compact, serialize);
                    if round >= 2 {
                        println!(
                            "{}",
                            json!({"runtime":"rust","scope":cell["scope"],"players":cell["players"],
                          "case":if serialize{"write"}else{"encode"},"compact":compact,"round":round-2,
                          "messages":reps*n,"ticks":reps*(cell["ticks"].as_u64().unwrap() as usize-1),
                          "cpu_ns":cpu_ns,"wall_ns":wall_ns,"consumed":consumed})
                        );
                    }
                }
            }
        }
    }
}
