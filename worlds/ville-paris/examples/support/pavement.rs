// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Authored laboratory strip shared by the shoe and road-vehicle probes; metres, Y up.
pub const STRIP: [f32; 3] = [2.15, 4.65, 0.15];
pub const HALF_WIDTH: f32 = 2.0;

pub fn horizontal_faces() -> impl Iterator<Item = [[f32; 3]; 3]> {
    let [start, end, height] = STRIP;
    [(-2., 40., 0.), (start, end, height)].into_iter().flat_map(|(start, end, y)| {
        let a = [-HALF_WIDTH, y, start];
        let b = [HALF_WIDTH, y, start];
        let c = [HALF_WIDTH, y, end];
        let d = [-HALF_WIDTH, y, end];
        [[a, c, b], [a, d, c]]
    })
}
