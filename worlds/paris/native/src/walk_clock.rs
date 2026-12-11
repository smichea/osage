// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! The network clock owns predicted feet and sends the latest sampled
//! arrows even while the window is busy presenting a frame.
use std::sync::{Arc, Mutex};

use bevy::prelude::*;
use osage_sdk::{
    intent,
    v0::{ServerMessage, client_message, server_message::Message},
};
use osage_world_paris::{
    proto,
    walk::{Stride, Walk},
    walk_steps::Prediction,
};
use prost::Message as _;

#[derive(Clone, Resource, Default)]
pub struct WalkClock(Arc<Mutex<Option<Controller>>>);

struct Controller {
    actor: u64,
    step_type: u32,
    pose_type: u32,
    newest_pose_tick: u64,
    prediction: Prediction,
    feet: Vec3,
    stride: Stride,
}

impl WalkClock {
    pub fn grant(&self, actor: u64, step_type: u32, pose_type: u32, applied: u64, feet: Vec3, stride: Stride) {
        *self.0.lock().unwrap() = Some(Controller {
            actor,
            step_type,
            pose_type,
            newest_pose_tick: 0,
            prediction: Prediction::at(applied),
            feet,
            stride,
        });
    }

    pub fn clear(&self) {
        *self.0.lock().unwrap() = None;
    }

    pub fn sample(&self, stride: Stride) -> Option<(Vec3, Vec3, u64)> {
        let mut guard = self.0.lock().unwrap();
        let active = guard.as_mut()?;
        active.stride = stride;
        Some((active.feet, active.prediction.visual_offset, active.prediction.last_predicted()))
    }

    pub fn tick(
        &self,
        walk: &Walk,
        steps: u8,
        trace: Option<&crate::walk_trace::WalkTrace>,
    ) -> Option<client_message::Message> {
        let mut guard = self.0.lock().unwrap();
        let active = guard.as_mut()?;
        if steps == 0 {
            return None;
        }
        for _ in 0..steps {
            active.prediction.advance(walk, &mut active.feet, active.stride, osage_world_paris::walk_steps::DT);
        }
        let (end, packet) = active.prediction.packet()?;
        if let Some(trace) = trace {
            trace.row(serde_json::json!({
                "controller": crate::walk_trace::now(), "feet": active.feet.to_array(),
                "entity": active.actor, "input": active.prediction.last_predicted()
            }));
        }
        Some(intent(end, active.actor, active.step_type, &packet))
    }

    /// Consume pose acknowledgements on arrival so a blocked renderer cannot
    /// exhaust the input window. A reliable re-entry establishes a tick floor.
    pub fn receive(&self, walk: &Walk, message: &ServerMessage) {
        let mut guard = self.0.lock().unwrap();
        let Some(active) = guard.as_mut() else { return };
        let value = match message.message.as_ref() {
            Some(Message::State(state)) if state.tick > active.newest_pose_tick => {
                let Some(value) = state
                    .values
                    .iter()
                    .filter(|v| v.entity == active.actor)
                    .filter_map(|v| v.component.as_ref())
                    .find(|c| c.r#type == active.pose_type)
                else {
                    return;
                };
                active.newest_pose_tick = state.tick;
                value
            }
            Some(Message::EntityEnter(enter)) if enter.entity == active.actor => {
                if let Some(floor) = enter.snapshot_tick {
                    if floor < active.newest_pose_tick {
                        return;
                    }
                    active.newest_pose_tick = floor;
                }
                let Some(value) = enter.components.iter().find(|c| c.r#type == active.pose_type) else { return };
                value
            }
            Some(Message::EntityLeave(leave)) if leave.entity == active.actor => {
                *guard = None;
                return;
            }
            _ => return,
        };
        if let Ok(pose) = proto::WalkPose::decode(value.value.as_slice()) {
            active.prediction.reconcile(walk, &mut active.feet, &pose);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use osage_sdk::v0::{Component, EntityComponent, EntityLeave, StateDatagram};
    use osage_world_paris::walk_steps::{DT, pose};

    #[test]
    fn a_stalled_window_keeps_sending_and_reconciling_until_the_actor_leaves() {
        let grid = Walk::new(1., 64, 8, Vec2::ZERO, vec![0.; 64 * 8], Vec3::new(2., 0., 3.));
        let stride = Stride { right: 1., ..Default::default() };
        let clock = WalkClock::default();
        clock.grant(7, 20, 21, 0, grid.start, stride);
        let mut feet = grid.start;
        for sequence in 1..=120 {
            feet = grid.step(feet, &stride, DT);
            let message = clock.tick(&grid, 1, None).expect("the input clock keeps sending without a render update");
            let client_message::Message::Intent(input) = message else { panic!("expected walk intent") };
            assert_eq!(input.sequence, sequence);
            let value = Component { r#type: 21, value: pose(sequence, feet).encode_to_vec() };
            let authority = Message::State(StateDatagram {
                tick: sequence,
                server_time_us: 0,
                values: vec![EntityComponent { entity: 7, component: Some(value) }],
            });
            clock.receive(&grid, &ServerMessage { message: Some(authority) });
        }
        assert_eq!(clock.sample(Stride::default()), Some((feet, Vec3::ZERO, 120)));
        clock.receive(
            &grid,
            &ServerMessage { message: Some(Message::EntityLeave(EntityLeave { entity: 7, reason: 0 })) },
        );
        assert!(clock.tick(&grid, 1, None).is_none());
    }
}
