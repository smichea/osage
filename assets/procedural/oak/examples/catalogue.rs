// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Export the editor's finite set of candidate trees as one JSON document.
//! Each axis stores its slot path, start and radius, midpoint, end and radius.
//! The three positions sample the quadratic axis at 0, 0.5 and 1 in metres.

use osage_asset_oak::Oak;
use std::{
    fmt::Write as _,
    io::{self, Write as _},
};

fn main() -> io::Result<()> {
    let mut out = io::BufWriter::new(io::stdout().lock());
    out.write_all(br#"{"version":1,"trees":["#)?;
    let mut axes = String::new();
    for seed in (0..=31).chain([1253]) {
        if seed != 0 {
            out.write_all(b",")?;
        }
        axes.clear();
        Oak::from_seed(seed).visit(|path, axis| {
            if !axes.is_empty() {
                axes.push(',');
            }
            axes.push_str("[\"");
            for (i, slot) in path.iter().enumerate() {
                if i > 0 {
                    axes.push('.');
                }
                write!(axes, "{slot}").unwrap();
            }
            axes.push('"');
            let (a, r0) = axis.sample(0.0);
            let (m, _) = axis.sample(0.5);
            let (e, r1) = axis.sample(1.0);
            for value in [a.x, a.y, a.z, r0, m.x, m.y, m.z, e.x, e.y, e.z, r1] {
                write!(axes, ",{value:.5}").unwrap();
            }
            axes.push(']');
            true
        });
        write!(out, r#"{{"seed":{seed},"axes":[{axes}]}}"#)?;
    }
    out.write_all(b"]}\n")?;
    out.flush()
}
