// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Standalone CPU control for the Blood batch trial. The recipe comes from
//! assets/procedural/oak/src/oak_leaf.rs and crates/osage-procedural/src/lib.rs (Dice).
//! Preserve the order of f32 operations, including the reciprocal in Vec3::normalize.

use std::hint::black_box;
use std::io::{self, Write};
use std::time::Instant;

const SEEDS: usize = 66;
const LEVELS: usize = 6;
const PLANES: usize = 12;

struct Leaf {
    length: f32,
    radius: f32,
    sweep: f32,
    bend: f32,
    twist: f32,
    cup: f32,
    skew: f32,
    intervals: usize,
    widths: [[f32; 2]; 15],
}

impl Leaf {
    fn new(seed: u32) -> Self {
        let mut state = u64::from(seed);
        let mut between = |lo: f32, hi: f32| {
            state = state.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            lo + (hi - lo) * ((state >> 40) as f32 / 16_777_216.0)
        };
        let length = between(0.095, 0.145);
        let radius = length * between(0.22, 0.31);
        let sweep = length * between(-0.036, 0.036);
        let bend = between(-0.22, 0.04);
        let twist = between(-0.65, 0.65);
        let cup = between(0.08, 0.22);
        let skew = between(-0.09, 0.09);
        let intervals = 2 * (5 + between(0.0, 3.0) as usize);
        let mut widths = [[0.0; 2]; 15];
        for (i, pair) in widths[..intervals].iter_mut().enumerate().skip(1) {
            let t = i as f32 / intervals as f32;
            let envelope = 1.0 - 2.2 * (t - 0.54).powi(2);
            for side in pair {
                let fraction = if i % 2 == 0 { between(0.42, 0.68) } else { between(0.83, 1.0) };
                *side = radius * envelope * fraction;
            }
        }
        Self { length, radius, sweep, bend, twist, cup, skew, intervals, widths }
    }

    fn half_width(&self, t: f32, side: usize) -> f32 {
        let shift = self.skew * t * (1.0 - t);
        let s = (if side == 1 { t + shift } else { t - shift }) * self.intervals as f32;
        let i = (s as usize).min(self.intervals - 1);
        let f = s - i as f32;
        let a = self.widths[i][side];
        let b = self.widths[i + 1][side];
        if i == 0 {
            return b * (f * (2.0 - f)).sqrt();
        }
        if i + 1 == self.intervals {
            return a * (1.0 - f * f).sqrt();
        }
        let u = f * f * (3.0 - 2.0 * f);
        let bias = 0.6 * u * (1.0 - u);
        a + (b - a) * if a < b { u + bias } else { u - bias }
    }

    fn sample(&self, grid: Grid, output: &mut [f32]) {
        let mut planes = output.chunks_exact_mut(grid.vertices);
        let [px, py, pz, nx, ny, nz, u, v, tx, ty, tz, tw] = std::array::from_fn(|_| planes.next().unwrap());
        let mut start = 0;
        for i in 0..=grid.span {
            let tip = i == 0 || i == grid.span;
            if grid.level == 0 && !tip && i % 2 == 0 {
                continue;
            }
            let t = i as f32 / grid.span as f32;
            let left = self.half_width(t, 0);
            let right = self.half_width(t, 1);
            let sweep = self.sweep * 4.0 * t * (1.0 - t);
            let roll = self.twist * (t - 0.5);
            let arch = 0.12 * t * (1.0 - t) + self.bend * t * t;
            let slope = 0.12 * (1.0 - 2.0 * t) + 2.0 * self.bend * t;
            let count = if tip { 1 } else { grid.edges + 1 };
            for j in 0..count {
                let q = if tip { 0.0 } else { 2.0 * j as f32 / grid.edges as f32 - 1.0 };
                let x = q * if q > 0.0 { right } else { left };
                let dx = roll + 2.0 * self.cup * x / self.radius;
                let dy = slope + (self.twist * x - dx * self.sweep * 4.0 * (1.0 - 2.0 * t)) / self.length;
                let normal = 1.0 / (dx * dx + dy * dy + 1.0).sqrt();
                let tangent = 1.0 / (1.0 + dx * dx).sqrt();
                let k = start + j;
                px[k] = sweep + x;
                py[k] = self.length * t;
                pz[k] = self.length * arch + x * (roll + self.cup * x / self.radius);
                nx[k] = -dx * normal;
                ny[k] = -dy * normal;
                nz[k] = normal;
                u[k] = 0.5 + 0.5 * x / self.radius;
                v[k] = t;
                tx[k] = tangent;
                ty[k] = 0.0;
                tz[k] = dx * tangent;
                tw[k] = 1.0;
            }
            start += count;
        }
        debug_assert_eq!(start, grid.vertices);
    }
}

#[derive(Default, Clone, Copy)]
struct Grid {
    level: usize,
    span: usize,
    edges: usize,
    vertices: usize,
    indices: usize,
    base: usize,
    first: usize,
}

impl Grid {
    fn planes(self) -> std::ops::Range<usize> {
        self.base * PLANES..(self.base + self.vertices) * PLANES
    }

    fn ids(self) -> std::ops::Range<usize> {
        self.first..self.first + self.indices
    }

    #[inline]
    fn topology(self, fine: Grid, ids: &mut [u32]) {
        let (root, rest) = ids.split_at_mut(3 * self.edges);
        let (strips, tip) = rest.split_at_mut(rest.len() - 3 * self.edges);
        let last = fine.vertices as u32 - 1;
        let width = fine.edges as u32 + 1;
        let step = (fine.edges / self.edges) as u32;
        // Level zero already omits the even rows when it is itself the finest.
        // In a finer bank the first row is odd, then we skip every other row.
        let stride = width * step * if self.level == 0 && fine.level > 0 { 2 } else { 1 };
        let first = 1 + (step - 1) * width;
        for (j, (a, b)) in root.chunks_exact_mut(3).zip(tip.chunks_exact_mut(3)).enumerate() {
            let j = j as u32 * step;
            a.copy_from_slice(&[0, first + j + step, first + j]);
            let k = last - width * step + j;
            b.copy_from_slice(&[k, k + step, last]);
        }
        for (i, row) in strips.chunks_exact_mut(6 * self.edges).enumerate() {
            let start = first + i as u32 * stride;
            for (j, pair) in row.chunks_exact_mut(6).enumerate() {
                let a = start + j as u32 * step;
                let b = a + stride;
                pair.copy_from_slice(&[a, a + step, b, b, a + step, b + step]);
            }
        }
    }

    fn gather(self, fine: Grid, output: &mut [f32]) {
        let (before, src) = output.split_at_mut(fine.base * PLANES);
        let step = fine.edges / self.edges;
        let width = fine.edges + 1;
        let stride = width * step * if self.level == 0 { 2 } else { 1 };
        for (dst, src) in before[self.planes()].chunks_exact_mut(self.vertices).zip(src.chunks_exact(fine.vertices)) {
            dst[0] = src[0];
            dst[self.vertices - 1] = src[fine.vertices - 1];
            let mut first = 1 + (step - 1) * width;
            for row in dst[1..self.vertices - 1].chunks_exact_mut(self.edges + 1) {
                for (value, sample) in row.iter_mut().zip(src[first..first + width].iter().step_by(step)) {
                    *value = *sample;
                }
                first += stride;
            }
        }
    }
}

struct Output {
    data: Vec<f32>,
    ids: Vec<u32>,
    grids: [Grid; SEEDS * LEVELS],
    meshes: usize,
}

impl Output {
    fn generate<const COMPACT: bool>(&mut self, requests: &[(u32, u8); SEEDS], reuse: bool) -> (usize, usize, usize) {
        let (mut vertices, mut indices, mut evals) = (0, 0, 0);
        // Rebuild on every pass. Only 10, 12 and 14 intervals are possible.
        let mut patterns = [[[usize::MAX; LEVELS]; LEVELS]; 3];
        self.meshes = 0;
        // Price every request before touching either caller-owned output.
        let profiles: [_; SEEDS] = std::array::from_fn(|i| {
            let (seed, mask) = requests[i];
            assert!((1..64).contains(&mask));
            let leaf = Leaf::new(seed);
            let begin = self.meshes;
            let highest = mask.ilog2() as usize;
            for level in 0..LEVELS {
                if mask & (1 << level) == 0 {
                    continue;
                }
                let scale = 1 << level.saturating_sub(1);
                let span = leaf.intervals * scale;
                let edges = 2 * scale;
                let rows = if level == 0 { span / 2 } else { span - 1 };
                let mut grid = Grid {
                    level,
                    span,
                    edges,
                    vertices: 2 + rows * (edges + 1),
                    indices: 6 * rows * edges,
                    base: vertices,
                    first: indices,
                };
                if COMPACT {
                    let slot = &mut patterns[(leaf.intervals - 10) / 2][highest][level];
                    if *slot == usize::MAX {
                        *slot = indices;
                        indices += grid.indices;
                    }
                    grid.first = *slot;
                    if level == highest {
                        vertices += grid.vertices;
                    }
                } else {
                    vertices += grid.vertices;
                    indices += grid.indices;
                }
                self.grids[self.meshes] = grid;
                self.meshes += 1;
            }
            (leaf, begin..self.meshes)
        });
        assert!(vertices * PLANES <= self.data.len() && indices <= self.ids.len());
        let mut emitted = 0;
        for (leaf, range) in profiles {
            let grids = &self.grids[range];
            let fine = *grids.last().unwrap();
            if COMPACT {
                leaf.sample(fine, &mut self.data[fine.planes()]);
                evals += fine.vertices;
                // First occurrences alone advance the index bank, in logical order.
                for &grid in grids {
                    if grid.first == emitted {
                        grid.topology(fine, &mut self.ids[grid.ids()]);
                        emitted += grid.indices;
                    }
                }
                continue;
            }
            for &grid in grids.iter().rev() {
                if reuse && grid.level != fine.level {
                    grid.gather(fine, &mut self.data);
                } else {
                    leaf.sample(grid, &mut self.data[grid.planes()]);
                    evals += grid.vertices;
                }
                grid.topology(grid, &mut self.ids[grid.ids()]);
            }
        }
        if COMPACT {
            assert_eq!(emitted, indices);
            black_box(&self.grids[..self.meshes]);
        }
        black_box((&self.data[..vertices * PLANES], &self.ids[..indices]));
        (vertices, indices, evals)
    }

    fn dump(&self, compact: bool, indices: usize) -> io::Result<()> {
        let mut out = io::BufWriter::new(io::stdout().lock());
        let banks = self.grids[..self.meshes].chunk_by(|a, b| a.base == b.base);
        if compact {
            for pages in banks.clone() {
                let fine = pages.last().unwrap();
                for draw in pages {
                    for field in [fine.base, fine.vertices, draw.first, draw.indices] {
                        out.write_all(&(field as u32).to_le_bytes())?;
                    }
                }
            }
        }
        for pages in banks {
            let grid = *pages.last().unwrap();
            let data = &self.data[grid.planes()];
            for j in 0..grid.vertices {
                for plane in data.chunks_exact(grid.vertices) {
                    out.write_all(&plane[j].to_le_bytes())?;
                }
            }
            if !compact {
                for id in &self.ids[grid.ids()] {
                    out.write_all(&id.to_le_bytes())?;
                }
            }
        }
        if compact {
            for id in &self.ids[..indices] {
                out.write_all(&id.to_le_bytes())?;
            }
        }
        out.flush()
    }
}

fn main() -> io::Result<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let usage = "rust-batch <dump|bench> <all|one|sparse> <direct|reuse|compact>";
    assert_eq!(args.len(), 3, "{usage}");
    let requests = std::array::from_fn(|i| {
        let seed = match i {
            64 => 1253,
            65 => u32::MAX,
            _ => i as u32,
        };
        let mask = match args[1].as_str() {
            "all" => 63,
            "one" => 1 << (i % 6),
            "sparse" => 1 + (i % 63) as u8,
            _ => panic!("{usage}"),
        };
        (seed, mask)
    });
    let (reuse, compact) = match args[2].as_str() {
        "direct" => (false, false),
        "reuse" => (true, false),
        "compact" => (false, true),
        _ => panic!("{usage}"),
    };
    let mut output = Output {
        data: vec![0.0; (if compact { 66 * 7361 } else { 660_000 }) * PLANES],
        ids: vec![0; if compact { 194_940 } else { 3_900_000 }],
        grids: [Grid::default(); SEEDS * LEVELS],
        meshes: 0,
    };
    let mut run = || {
        if compact {
            output.generate::<true>(black_box(&requests), false)
        } else {
            output.generate::<false>(black_box(&requests), reuse)
        }
    };
    match args[0].as_str() {
        "dump" => {
            let (_, indices, _) = run();
            output.dump(compact, indices)
        }
        "bench" => {
            run();
            run();
            let start = Instant::now();
            let (vertices, indices, evals) = run();
            let ns = start.elapsed().as_nanos();
            println!("{ns} {vertices} {indices} {evals}");
            Ok(())
        }
        _ => panic!("{usage}"),
    }
}
