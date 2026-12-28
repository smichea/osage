// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A test-only pipe between the JS transport clock and the region's actual FIFO.
use super::{Authority, Vec2, Vec3, Walk, proto};
use crate::walk::DoorPanel;
use serde::Deserialize;
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};

// One unit is 1/60 ms. Service is explicitly requested at each pair boundary.
const STEP: u64 = 1000;

#[derive(Deserialize)]
struct Start {
    foot: [f32; 3],
    hinge: [f32; 3],
    size: [f32; 3],
    frame_yaw_deg: f32,
    angle_deg: f32,
    paired: bool,
}

#[derive(Deserialize)]
struct Packet {
    first: u64,
    steps: Vec<[f32; 3]>,
}

#[derive(Deserialize)]
struct Event {
    at: u64,
    start: Option<Start>,
    packet: Option<Packet>,
    open: Option<bool>,
    tick: Option<u64>,
}

struct Region {
    walk: Walk,
    queue: Authority,
    foot: Vec3,
    paired: bool,
    now: u64,
    due: u64,
}

impl Region {
    fn new(start: Start) -> Self {
        let door = DoorPanel::new(start.hinge, start.size, start.frame_yaw_deg, start.angle_deg).unwrap();
        let foot = Vec3::from_array(start.foot);
        let origin = Vec2::new(foot.x, foot.z) - Vec2::splat(8.);
        let walk = Walk::new(0.5, 32, 32, origin, vec![foot.y; 1024], foot).with_door(door);
        Self { walk, queue: Authority::default(), foot, paired: start.paired, now: 0, due: STEP }
    }

    fn step(&mut self, at: u64, moves: &mut Vec<(u64, u64, [f32; 3])>) {
        if self.queue.advance_one(&self.walk, &mut self.foot, &mut 0.) {
            moves.push((at, self.queue.applied, self.foot.to_array()));
        }
    }

    fn advance(&mut self, until: u64, moves: &mut Vec<(u64, u64, [f32; 3])>) {
        assert!(until >= self.now);
        if !self.paired {
            while self.queue.pending_count() > 0 && self.due <= until {
                self.step(self.now.max(self.due), moves);
                self.due += STEP;
            }
            self.due = self.due.max(until.saturating_sub(STEP));
        }
        self.now = until;
    }

    fn handle(&mut self, event: Event) -> serde_json::Value {
        let mut moves = vec![];
        self.advance(event.at, &mut moves);
        if let Some(open) = event.open {
            self.walk.set_door_open(open);
        }
        if let Some(packet) = event.packet {
            let first = packet.first;
            let last = first + packet.steps.len() as u64 - 1;
            let steps = packet
                .steps
                .into_iter()
                .map(|[forward, right, heading]| proto::Stroll { forward, right, heading, run: false })
                .collect();
            let accepted = self.queue.receive(proto::WalkSteps { first, steps }, last);
            assert!(accepted || last <= self.queue.applied, "gap or overflow at {}", event.at);
            self.advance(event.at, &mut moves);
        }
        if let Some(tick) = event.tick {
            assert_eq!(event.at, tick * 2 * STEP);
            if self.paired {
                for _ in 0..2 {
                    self.step(event.at, &mut moves);
                }
            }
        }
        serde_json::json!({"moves":moves, "applied":self.queue.applied,
            "tail":self.queue.admitted_through(), "foot":self.foot.to_array()})
    }
}

#[test]
#[ignore = "requires Node, the local Grenelle manifest, motion Wasm and six inbox captures"]
fn walking_transport() {
    let mut child = Command::new("node")
        .arg(concat!(env!("CARGO_MANIFEST_DIR"), "/../../ville-paris/visit/route/check-walk-transport.mjs"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut region = None;
    let mut input = child.stdin.take().unwrap();
    let mut cases = 0;
    for line in BufReader::new(child.stdout.take().unwrap()).lines() {
        let mut event: Event = serde_json::from_str(&line.unwrap()).unwrap();
        if let Some(start) = event.start.take() {
            assert_eq!(event.at, 0);
            region = Some(Region::new(start));
            cases += 1;
        }
        writeln!(input, "{}", region.as_mut().unwrap().handle(event)).unwrap();
    }
    assert!(child.wait().unwrap().success());
    assert!(cases > 0);
    println!("completed {cases} independent transport simulations");
}
