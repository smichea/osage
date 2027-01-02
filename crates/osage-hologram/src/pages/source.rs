// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Read complete, admitted units off the main thread. No GPU handles cross here.

use std::{
    collections::HashMap,
    fs::File,
    io::Read,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use anyhow::{Context as _, ensure};
use bevy::{
    asset::RenderAssetUsages,
    image::{CompressedImageFormats, ImageSampler, ImageType},
    prelude::{Image, Vec3, default},
    render::render_resource::{Extent3d, TextureDimension, TextureFormat, TextureViewDescriptor, TextureViewDimension},
};
use osage_hologram_stream::{Block, Packed, Series, decode, http::Client};

use super::{
    retained::{Bodies, Store},
    window::{Index, Window},
};
use crate::{Framing, Grid, reduce, stack};

const INDEX: u64 = 256 << 10;
const FILE: u64 = 16 << 20;
const BLOCK: u64 = 40 << 20;
const SERIES: [Series; 4] = [Series::Depth, Series::Mask, Series::Albedo, Series::Normal];

#[derive(Default)]
pub(super) struct Work {
    pub cancelled: Arc<AtomicBool>,
    pub store: Store,
    pub retained: usize,
    pub level_width: u32,
}

#[derive(Debug)]
struct Cancelled;

impl std::fmt::Display for Cancelled {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("page no longer wanted")
    }
}

impl std::error::Error for Cancelled {}

fn proceed(cancelled: &AtomicBool) -> anyhow::Result<()> {
    ensure!(!cancelled.load(Ordering::Acquire), Cancelled);
    Ok(())
}

/// Failed directory reads belong to the collection. Without a shared
/// deadline a missing catalogue would be retried on every visible plot.
#[derive(Default)]
pub(super) struct Directory {
    names: OnceLock<HashMap<String, Vec<u32>>>,
    retry: Mutex<Option<(u8, Instant)>>,
}

impl Directory {
    fn listed(&self, name: &str) -> bool {
        if let Some(known) = self.names.get() {
            return known.contains_key(name);
        }
        // Never wait for the reader from a gameplay system.
        self.retry.try_lock().is_ok_and(|state| state.is_none_or(|(_, at)| Instant::now() >= at))
    }

    /// Old directories list the plot name alone, sometimes followed by
    /// counts and distances. Only numeric level tokens can affect a URL.
    fn level(&self, name: &str, limit: u32) -> Option<u32> {
        self.names.get()?.get(name)?.iter().copied().filter(|&n| n <= limit).max()
    }

    pub(super) fn load(&self, read: impl FnOnce() -> anyhow::Result<Vec<u8>>) -> anyhow::Result<()> {
        if self.names.get().is_some() {
            return Ok(());
        }
        let result = read().and_then(|bytes| {
            let set = std::str::from_utf8(&bytes)?
                .lines()
                .filter_map(|line| {
                    let mut fields = line.split_whitespace();
                    let name = fields.next().filter(|s| segment(s))?;
                    let widths = fields
                        .filter_map(|s| s.strip_prefix("level="))
                        .filter(|s| s.bytes().all(|b| b.is_ascii_digit()))
                        .filter_map(|s| s.parse::<u32>().ok())
                        .filter(|n| (64..=4096).contains(n))
                        .collect();
                    Some((name.to_owned(), widths))
                })
                .collect();
            let _ = self.names.set(set);
            Ok(())
        });
        if result.is_err() {
            let mut state = self.retry.lock().unwrap_or_else(|e| e.into_inner());
            let count = state.map_or(1, |(n, _)| (n + 1).min(5));
            let delay = Duration::from_secs(1 << count);
            bevy::log::warn!(?delay, "optional plot directory unavailable");
            *state = Some((count, Instant::now() + delay));
        }
        result
    }
}

#[derive(Clone)]
pub(super) enum Library {
    Disk(PathBuf),
    Server { address: String, folder: String, names: Arc<Directory> },
}

pub(super) enum Answer {
    /// Resolve metadata before admitting a single image request. Retain
    /// this even when only a future viewpoint could use the plot.
    Indexed(Arc<Index>),
    Ready(Box<Pictures>),
}

pub(super) struct Pictures {
    pub index: Arc<Index>,
    pub block: Block,
    pub grid: Grid,
    pub arrays: [Image; 3],
    pub bytes: u64,
}

fn segment(s: &str) -> bool {
    !s.is_empty() && s.len() <= 128 && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

fn file(path: &Path, limit: u64) -> anyhow::Result<Vec<u8>> {
    let data = File::open(path)?;
    let len = data.metadata()?.len();
    ensure!((1..=limit).contains(&len), "file length");
    let mut body = Vec::with_capacity(len as usize);
    data.take(len + 1).read_to_end(&mut body)?;
    ensure!(body.len() == len as usize, "file changed");
    Ok(body)
}

impl Library {
    pub fn listed(&self, name: &str) -> bool {
        match self {
            Self::Disk(_) => true,
            Self::Server { names, .. } => names.listed(name),
        }
    }

    pub fn read(
        &self,
        name: &str,
        eye: Vec3,
        old: Option<Arc<Index>>,
        allowance: usize,
        work: &mut Work,
    ) -> anyhow::Result<Option<Answer>> {
        proceed(&work.cancelled)?;
        ensure!(segment(name), "invalid plot name");
        match self {
            Self::Disk(root) => {
                let folder = root.join(name);
                let index = match old {
                    Some(index) => index,
                    None => {
                        let frame = serde_json::from_slice(&file(&folder.join(Framing::FILE), INDEX)?)?;
                        return Ok(Some(Answer::Indexed(Arc::new(Index::new(frame, None)?))));
                    }
                };
                let Some(block) = index.admit(eye, allowance) else { return Ok(None) };
                let page = index.page(block)?;
                let (arrays, bytes) = local(&folder, &page, allowance, &work.cancelled)?;
                Ok(Some(Answer::Ready(Box::new(Pictures { index, block, grid: page.grid, arrays, bytes }))))
            }
            Self::Server { address, folder, names } => {
                ensure!(segment(folder) && !address.contains(char::is_whitespace), "invalid source");
                let mut http = Client::new(address.as_str());
                if !names.listed(name) {
                    return Ok(None);
                }
                names.load(|| Ok(http.get_checked(&format!("/h/{folder}/chunks.txt"), None, Some(INDEX))?))?;
                if !self.listed(name) {
                    return Ok(None);
                }
                let level = names.level(name, work.level_width);
                let base = match level {
                    Some(width) => format!("/h/{folder}/{name}/w{width}"),
                    None => format!("/h/{folder}/{name}"),
                };
                let index = match old {
                    Some(index) => index,
                    None => {
                        proceed(&work.cancelled)?;
                        let data = http.get_checked(&format!("{base}/{}", Packed::FILE), None, Some(INDEX))?;
                        let pack: Packed = serde_json::from_slice(&data)?;
                        ensure!(level.is_none_or(|width| width == pack.size[0]), "incorrect advertised width");
                        let frame = Framing {
                            centre: pack.centre,
                            radius: pack.radius,
                            aspect: pack.aspect,
                            grid: pack.grid,
                            at: pack.at,
                        };
                        return Ok(Some(Answer::Indexed(Arc::new(Index::new(frame, Some(pack))?))));
                    }
                };
                let Some(block) = index.admit(eye, allowance) else { return Ok(None) };
                let page = index.page(block)?;
                let (arrays, bytes) = work.fetch(&index, &page, allowance, |filename, expected| {
                    Ok(http.get_checked(&format!("{base}/{filename}"), Some(expected), Some(FILE))?)
                })?;
                Ok(Some(Answer::Ready(Box::new(Pictures { index, block, grid: page.grid, arrays, bytes }))))
            }
        }
    }
}

impl Work {
    fn fetch(
        &mut self,
        index: &Arc<Index>,
        page: &Window,
        allowance: usize,
        get: impl FnMut(&str, u64) -> anyhow::Result<Vec<u8>>,
    ) -> anyhow::Result<([Image; 3], u64)> {
        let pack = index.packed.as_ref().context("missing packing")?;
        let mut bodies = self.store.take(index, page.block);
        // A racing cancellation must never disguise a transport or decode
        // error. Only an explicit stop may retain an unfinished group.
        match remote(pack, page, allowance, &self.cancelled, &mut bodies, get) {
            Ok(pictures) => {
                self.store.keep(index, page.block, bodies, self.retained);
                proceed(&self.cancelled)?;
                Ok(pictures)
            }
            Err(error) => {
                if error.is::<Cancelled>() {
                    self.store.suspend(index, page.block, bodies, self.retained);
                }
                Err(error)
            }
        }
    }
}

/// Check every series, including the last, before issuing the first body request.
pub(super) fn preflight(pack: &Packed, page: &Window, allowance: usize) -> anyhow::Result<usize> {
    let factor = page.factor(pack.size, allowance)?;
    let mut declared = 0;
    for series in SERIES {
        ensure!(pack.series.contains(&series), "incomplete lighting");
        let size = *pack.bytes.get(&page.block.file(series)).context("missing series length")?;
        ensure!((1..=FILE).contains(&size), "series length");
        declared += size;
    }
    ensure!(declared <= BLOCK, "block transfer budget");
    Ok(factor)
}

fn remote(
    pack: &Packed,
    page: &Window,
    allowance: usize,
    cancelled: &AtomicBool,
    bodies: &mut Bodies,
    mut get: impl FnMut(&str, u64) -> anyhow::Result<Vec<u8>>,
) -> anyhow::Result<([Image; 3], u64)> {
    let factor = preflight(pack, page, allowance)?;
    let mut traffic = 0;
    let mut read = |series| {
        proceed(cancelled)?;
        let name = page.block.file(series);
        let expected = pack.bytes[&name];
        use std::collections::btree_map::Entry;
        let data = match bodies.entry(name) {
            Entry::Occupied(hit) => hit.into_mut(),
            Entry::Vacant(slot) => {
                let body = get(slot.key(), expected)?;
                ensure!(body.len() as u64 == expected, "truncated block");
                traffic += body.len() as u64;
                slot.insert(body)
            }
        };
        proceed(cancelled)?;
        ensure!(data.len() as u64 == expected, "truncated block");
        decode::checked_block(data, series, pack.size, page.order.len())
    };
    // Drop the decoded masks before the two colour planes arrive.
    let depths = decode::masked(read(Series::Depth)?, read(Series::Mask)?)?;
    let colour = read(Series::Albedo)?;
    let normals = read(Series::Normal)?;
    let frames = colour.into_iter().zip(depths).zip(normals).map(|((v, d), n)| {
        proceed(cancelled)?;
        let image = |p: decode::Picture, srgb| {
            Image::new(
                Extent3d { width: p.width, height: p.height, depth_or_array_layers: 1 },
                TextureDimension::D2,
                p.rgba,
                if srgb { TextureFormat::Rgba8UnormSrgb } else { TextureFormat::Rgba8Unorm },
                RenderAssetUsages::MAIN_WORLD,
            )
        };
        prepare(factor, [image(v, true), image(d, false), image(n, false)])
    });
    Ok((stack_page(page, frames)?, traffic))
}

fn local(folder: &Path, page: &Window, allowance: usize, cancelled: &AtomicBool) -> anyhow::Result<([Image; 3], u64)> {
    let mut traffic = 0;
    let mut expected = None;
    let frames = page.order.iter().map(|&(row, col)| {
        let mut read = |series: Series| -> anyhow::Result<Image> {
            proceed(cancelled)?;
            let data = file(&folder.join(series.picture(row, col)), FILE)?;
            traffic += data.len() as u64;
            ensure!(
                data.len() >= 33
                    && data.starts_with(b"\x89PNG\r\n\x1a\n")
                    && &data[12..16] == b"IHDR"
                    && data[24] == 8
                    && matches!(data[25], 2 | 6),
                "unsupported PNG"
            );
            let size = [u32::from_be_bytes(data[16..20].try_into()?), u32::from_be_bytes(data[20..24].try_into()?)];
            page.factor(size, allowance)?;
            ensure!(*expected.get_or_insert(size) == size, "mismatched PNG size");
            let srgb = series == Series::Albedo;
            let img = Image::from_buffer(
                &data,
                ImageType::Extension("png"),
                CompressedImageFormats::NONE,
                srgb,
                ImageSampler::default(),
                RenderAssetUsages::MAIN_WORLD,
            )?;
            ensure!(
                [img.width(), img.height()] == size
                    && img.texture_descriptor.format
                        == if srgb { TextureFormat::Rgba8UnormSrgb } else { TextureFormat::Rgba8Unorm },
                "PNG layout"
            );
            Ok(img)
        };
        let images = [read(Series::Albedo)?, read(Series::Depth)?, read(Series::Normal)?];
        let factor = page.factor([images[0].width(), images[0].height()], allowance)?;
        prepare(factor, images)
    });
    Ok((stack_page(page, frames)?, traffic))
}

fn prepare(factor: usize, [v, d, n]: [Image; 3]) -> anyhow::Result<[Image; 3]> {
    if factor == 1 { Ok([v, d, n]) } else { reduce(factor, &v, &d, &n).context("cannot reduce triplet") }
}

fn stack_page(page: &Window, frames: impl Iterator<Item = anyhow::Result<[Image; 3]>>) -> anyhow::Result<[Image; 3]> {
    let mut ready = Vec::with_capacity(page.order.len());
    for (key, frame) in page.order.iter().zip(frames) {
        ready.push((*key, frame?));
    }
    ensure!(ready.len() == page.grid.len(), "incomplete page");
    ready.sort_unstable_by_key(|(k, _)| *k);
    let array = |plane: usize| -> anyhow::Result<Image> {
        let mut texture = stack(ready.iter().map(|(_, v)| &v[plane])).context("incomplete series")?;
        // Single-view edge blocks still bind to an array in the material.
        texture.texture_view_descriptor =
            Some(TextureViewDescriptor { dimension: Some(TextureViewDimension::D2Array), ..default() });
        Ok(texture)
    };
    Ok([array(0)?, array(1)?, array(2)?])
}

#[cfg(test)]
mod tests {
    use super::*;
    use osage_hologram_stream::Tiling;

    fn packing(block: Block) -> Packed {
        Packed {
            centre: [0.; 3],
            radius: 10.,
            aspect: 1.,
            grid: [0., 3., 3., 0., 3., 3.],
            at: [0., 0., 0., 0., 0., 0., 1.],
            tiling: Tiling::default(),
            size: [2048, 1160],
            series: Series::ALL.to_vec(),
            bytes: SERIES.map(|s| (block.file(s), 100)).into_iter().collect(),
        }
    }

    fn page() -> Window {
        let block = Block { row: 0, column: 0 };
        let pack = packing(block);
        let frame =
            Framing { centre: pack.centre, radius: pack.radius, aspect: pack.aspect, grid: pack.grid, at: pack.at };
        Index::new(frame, Some(pack)).unwrap().page(block).unwrap()
    }

    #[test]
    fn no_image_request_until_the_entire_group_fits() {
        let page = page();
        let pack = packing(page.block);
        let allowance = 64 << 20;
        let denied = |pack: &Packed, cap| {
            let reply = remote(pack, &page, cap, &AtomicBool::new(false), &mut Bodies::new(), |_, _| {
                panic!("unusable optional request")
            });
            assert!(reply.is_err());
        };
        denied(&pack, 1);
        let last = page.block.file(Series::Normal);
        let mut changed = pack.clone();
        changed.bytes.remove(&last);
        denied(&changed, allowance);
        changed.bytes.insert(last, FILE + 1);
        denied(&changed, allowance);
        changed.bytes.values_mut().for_each(|s| *s = FILE);
        denied(&changed, allowance);
        changed = pack.clone();
        changed.series.retain(|s| *s != Series::Normal);
        denied(&changed, allowance);
        changed = pack.clone();
        changed.size = [4097, 1000];
        denied(&changed, allowance);
        let mut names = Vec::new();
        let reply = remote(&pack, &page, allowance, &AtomicBool::new(false), &mut Bodies::new(), |name, size| {
            names.push(name.to_owned());
            Ok(vec![0; size as usize - 1])
        });
        assert!(reply.is_err());
        assert_eq!(names, [page.block.file(Series::Depth)]);
    }

    #[test]
    fn select_the_largest_usable_level_without_trusting_paths_from_the_directory() {
        let dir = Directory::default();
        dir.load(|| Ok(b"plain 4 50\ncell 2048 level=1024 level=512 level=64 level=512\nunsafe level=256/.. level=+512 level=8 level=4097 level=999999999999\n../escape level=256\n".to_vec())).unwrap();
        assert!(!dir.listed("../escape"));
        assert!(dir.listed("plain"));
        assert_eq!(dir.level("plain", 2048), None);
        assert_eq!(dir.level("cell", 2048), Some(1024));
        assert_eq!(dir.level("cell", 512), Some(512));
        assert_eq!(dir.level("cell", 511), Some(64));
        assert_eq!(dir.level("cell", 0), None);
        assert_eq!(dir.level("unsafe", u32::MAX), None);
    }

    #[test]
    fn failed_catalogue_defers_all_siblings_and_can_recover() {
        let dir = Arc::new(Directory::default());
        let group = Library::Server { address: String::new(), folder: "woods".into(), names: dir.clone() };
        let sibling = group.clone();
        assert!(group.listed("a") && sibling.listed("b"));
        assert!(dir.load(|| anyhow::bail!("offline")).is_err());
        assert!(!group.listed("a") && !sibling.listed("b"));
        assert!(sibling.read("b", Vec3::Z, None, 1024, &mut Work::default()).unwrap().is_none());
        assert!(dir.names.get().is_none());
        *dir.retry.lock().unwrap() = Some((1, Instant::now()));
        assert!(sibling.listed("b"));
        dir.load(|| Ok(b"b 27 4\n".to_vec())).unwrap();
        assert!(!group.listed("a") && sibling.listed("b"));
        dir.load(|| panic!("duplicate catalogue read")).unwrap();
    }

    #[test]
    fn turning_away_stops_after_the_series_in_flight() {
        let page = page();
        let pack = packing(page.block);
        let cancel = AtomicBool::new(false);
        let mut calls = 0;
        let result = remote(&pack, &page, 64 << 20, &cancel, &mut Bodies::new(), |_, len| {
            calls += 1;
            cancel.store(true, Ordering::Release);
            Ok(vec![0; len as usize])
        });
        assert_eq!(calls, 1);
        assert!(result.err().unwrap().to_string().contains("no longer wanted"));
        let again = remote(&pack, &page, 64 << 20, &cancel, &mut Bodies::new(), |_, _| panic!("cancelled"));
        assert!(again.is_err());
    }

    #[test]
    fn cancellation_preserves_only_entire_files_and_never_masks_a_read_error() {
        let page = page();
        let pack = packing(page.block);
        let frame =
            Framing { centre: pack.centre, radius: pack.radius, aspect: pack.aspect, grid: pack.grid, at: pack.at };
        let index = Arc::new(Index::new(frame, Some(pack)).unwrap());
        let budget = 64 << 20;
        let mut work = Work { retained: 400, ..default() };
        let cancel = work.cancelled.clone();
        for len in [99, 101, 100] {
            cancel.store(false, Ordering::Release);
            let stopped = work
                .fetch(&index, &page, budget, |_, _| {
                    cancel.store(true, Ordering::Release);
                    Ok(vec![0; len])
                })
                .unwrap_err();
            assert_eq!(stopped.is::<Cancelled>(), len == 100);
            if len != 100 {
                assert!(work.store.take(&index, page.block).is_empty());
            }
        }
        // A full-length response can still be corrupt. Always decode it
        // on return and expunge its bytes on failure.
        cancel.store(false, Ordering::Release);
        let invalid = work.fetch(&index, &page, budget, |_, _| panic!("unexpected fetch")).unwrap_err();
        assert!(!invalid.is::<Cancelled>());
        assert!(work.store.take(&index, page.block).is_empty());
    }

    #[test]
    fn retained_lit_block_decodes_identically_without_a_second_request() {
        use osage_hologram_stream::encode;
        if std::process::Command::new("ffmpeg").arg("-version").output().is_err() {
            return;
        }
        let page = page();
        let mut pack = packing(page.block);
        pack.size = [96, 96];
        let picture = decode::Picture { width: 96, height: 96, rgba: [17, 51, 192, 255].repeat(96 * 96) };
        let frames = vec![picture; page.order.len()];
        let mut fixture = Bodies::new();
        for series in SERIES {
            let key = page.block.file(series);
            let bytes = encode::block(series, &frames, encode::Quality { preset: 11, ..default() }).unwrap();
            pack.bytes.insert(key.clone(), bytes.len() as u64);
            fixture.insert(key, bytes);
        }
        let cancel = AtomicBool::new(false);
        let mut bodies = Bodies::new();
        let budget = 64 << 20;
        let intact = fixture.clone();
        let (first, cold) =
            remote(&pack, &page, budget, &cancel, &mut bodies, |key, _| Ok(fixture.remove(key).unwrap())).unwrap();
        assert!(fixture.is_empty());
        assert_eq!(cold, pack.bytes.values().sum::<u64>());
        let (second, warm) =
            remote(&pack, &page, budget, &cancel, &mut bodies, |_, _| panic!("redundant fetch")).unwrap();
        assert_eq!(warm, 0);
        for (a, b) in first.into_iter().zip(second) {
            assert_eq!(a.data, b.data);
        }
        bodies.get_mut(&page.block.file(Series::Mask)).unwrap()[0] = 0;
        assert!(remote(&pack, &page, budget, &cancel, &mut bodies, |_, _| panic!("unexpected fetch")).is_err());

        let frame =
            Framing { centre: pack.centre, radius: pack.radius, aspect: pack.aspect, grid: pack.grid, at: pack.at };
        let index = Arc::new(Index::new(frame, Some(pack)).unwrap());
        let mut work = Work { retained: cold as usize, ..default() };
        let stop = work.cancelled.clone();
        // Use the original intact inputs, supplied exactly once per path.
        let mut pending = intact;
        let paused = work
            .fetch(&index, &page, budget, |name, _| {
                let next = pending.remove(name).unwrap();
                if pending.len() == 2 {
                    stop.store(true, Ordering::Release);
                }
                Ok(next)
            })
            .unwrap_err();
        assert!(paused.is::<Cancelled>());
        assert_eq!(pending.len(), 2);
        let remaining = pending.values().map(|data| data.len() as u64).sum::<u64>();
        stop.store(false, Ordering::Release);
        let (_, traffic) = work.fetch(&index, &page, budget, |name, _| Ok(pending.remove(name).unwrap())).unwrap();
        assert_eq!(traffic, remaining);
        assert!(pending.is_empty());
        stop.store(true, Ordering::Release);
        assert!(work.fetch(&index, &page, budget, |_, _| panic!("cancelled")).unwrap_err().is::<Cancelled>());
        stop.store(false, Ordering::Release);
        assert_eq!(work.fetch(&index, &page, budget, |_, _| panic!("unexpected fetch")).unwrap().1, 0);
    }

    #[test]
    fn undo_video_serpentine_order_and_keep_all_three_images_aligned() {
        let page = page();
        assert_eq!(page.order, [(0, 0), (0, 1), (1, 1), (1, 0)]);
        let frames = page.order.iter().map(|&(row, col)| {
            Ok([0, 10, 20].map(|add| {
                Image::new(
                    Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
                    TextureDimension::D2,
                    vec![(2 * row + col) as u8 + add; 4],
                    TextureFormat::Rgba8Unorm,
                    RenderAssetUsages::MAIN_WORLD,
                )
            }))
        });
        let triplet = stack_page(&page, frames).unwrap();
        for (plane, img) in triplet.into_iter().enumerate() {
            let data = img.data.unwrap();
            let ids = data.as_chunks::<4>().0.iter().map(|d| d[0] - 10 * plane as u8).collect::<Vec<_>>();
            assert_eq!(ids, [0, 1, 2, 3]);
        }
        assert!(stack_page(&page, std::iter::empty()).is_err());
    }
}
