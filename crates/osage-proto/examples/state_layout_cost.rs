// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Independent offline counterpart of worlds/ville-paris/score-state-codec.mjs.
//! Input lines contain the original State and JavaScript packet in hex.
//! A dash in place of the original denotes a packet that must fail to decode.
#[path = "state_layout_cost/codec.rs"]
mod codec;
use codec::{decode, encode};
use serde_json::json;
use std::{
    hint::black_box,
    io::{self, BufRead, Write},
};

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

fn sample(packets: &[Vec<u8>], f: impl Fn(&[u8]) -> Vec<u8>) -> u64 {
    let start = thread_ns();
    for packet in packets {
        black_box(f(black_box(packet)));
    }
    thread_ns() - start
}

fn unhex(s: &str) -> Vec<u8> {
    assert!(s.len().is_multiple_of(2));
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

fn main() {
    let mut args = std::env::args().skip(1);
    let ty: u32 = args.next().unwrap().parse().unwrap();
    let rounds: usize = args.next().unwrap().parse().unwrap();
    assert!(ty > 0);
    let mut raw = vec![];
    let mut packets = vec![];
    let mut out = io::BufWriter::new(io::stdout().lock());
    for line in io::stdin().lock().lines() {
        let line = line.unwrap();
        let (source, js) = line.split_once(' ').unwrap();
        let js = unhex(js);
        if source == "-" {
            assert!(decode(&js, ty).is_none());
            continue;
        }
        let source = unhex(source);
        let packet = encode(&source, ty);
        assert_eq!(packet, js, "different encodings at index {}", raw.len());
        assert_eq!(decode(&js, ty).as_ref(), Some(&source));
        for byte in &packet {
            write!(out, "{byte:02x}").unwrap();
        }
        writeln!(out).unwrap();
        packets.push(packet);
        raw.push(source);
    }
    assert!(!raw.is_empty());
    let mut enc = vec![];
    let mut dec = vec![];
    for i in 0..rounds {
        let send = || sample(&raw, |b| encode(b, ty));
        let receive = || sample(&packets, |b| decode(b, ty).unwrap());
        if i % 2 == 0 {
            enc.push(send());
            dec.push(receive());
        } else {
            dec.push(receive());
            enc.push(send());
        }
    }
    writeln!(out, "{}", json!({"encode_ns":enc,"decode_ns":dec})).unwrap();
}
