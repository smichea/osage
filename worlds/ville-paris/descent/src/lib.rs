// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
use osage_dynamics::Capsule;

pub const CAPSULE: Capsule = Capsule { radius: 0.28, half_segment: 0.60, mass: 75.0, friction: 0.5 };

#[cfg(target_arch = "wasm32")]
mod web;
