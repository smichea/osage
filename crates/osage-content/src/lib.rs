// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Content from the asset manifest (`assets/manifest.toml`), when it has been
//! fetched (`tools/fetch-assets.py`). The game runs without it, in procedural
//! form; with it, surfaces get real materials.
//!
//! Textures are decoded here and given a full chain of mipmaps, repetition
//! and anisotropic filtering: a road is seen at a grazing angle, where a
//! texture without them shimmers.

pub mod panorama;

#[cfg(feature = "materials")]
mod material;
#[cfg(feature = "materials")]
pub use material::*;

use std::path::PathBuf;

/// Where the manifest's files are: `OSAGE_ASSETS` if it is set (`none` to
/// do without), else `assets/` in the current directory, else next to the
/// build (`target/<profile>/../../assets`); as an absolute path.
pub fn root() -> Option<PathBuf> {
    let beside_build = || Some(std::env::current_exe().ok()?.parent()?.parent()?.parent()?.join("assets"));
    let places = match std::env::var_os("OSAGE_ASSETS") {
        Some(chosen) => vec![PathBuf::from(chosen)],
        None => [PathBuf::from("assets")].into_iter().chain(beside_build()).collect(),
    };
    // Absolute: an asset server resolves a relative root from the program's folder.
    places.into_iter().find(|path| path.join("manifest.toml").exists()).and_then(|path| path.canonicalize().ok())
}
