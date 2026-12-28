// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Shared indexed geometry and per-view choices without a rendering engine.

mod contracts;
pub mod detail;
mod indexed;
pub use indexed::{IndexedBatch, IndexedDraw, NestedSurface, indexed_levels};
