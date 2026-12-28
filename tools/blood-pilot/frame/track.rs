// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Pinewood's closed centre line in race order. One little-endian [x, y, z, half-width]
//! per row in metres. The last row connects directly back to the first.

use std::io::{self, Write};

fn main() -> io::Result<()> {
    let def = osage_kart_tracks::by_id("forest").expect("built-in Pinewood");
    assert!(def.problems().is_empty());
    let (track, start) = def.build();
    let frames = osage_kart_land::frames(&track);
    let mut output = io::BufWriter::new(io::stdout().lock());
    let mut rows = 0;
    let mut peak = 0.0_f32;
    for (i, a) in frames.iter().enumerate() {
        let b = &frames[(i + 1) % frames.len()];
        let length = a.at.distance(b.at);
        // Same rows as native/src/track.rs::road_mesh, before the 2 cm visual offset.
        let pieces = a.pieces(length);
        for piece in 0..pieces {
            let t = piece as f32 / pieces as f32;
            let p = a.at.lerp(b.at, t);
            let y = a.height_towards(t, length);
            assert!((y - track.lift(a.along + t * length).0).abs() < 0.0001);
            for value in [p.x, y, p.y, track.half_width] {
                output.write_all(&value.to_le_bytes())?;
            }
            if rows < 30 || (a.along == start && piece == 0) {
                eprintln!("{rows:3}   x={:8.4} y={y:7.4} z={:8.4}   half={}", p.x, p.y, track.half_width);
            }
            peak = peak.max(y);
            rows += 1;
        }
    }
    output.flush()?;
    eprintln!(
        "{}: {} frames, {rows} rows, {} bytes, lap {:.3} m, start {start:.3} m, verge {} m, peak {peak:.6} m",
        def.name,
        frames.len(),
        rows * 16,
        track.length(),
        track.verge,
    );
    Ok(())
}
