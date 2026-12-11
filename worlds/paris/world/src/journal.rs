// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Single-writer atomic JSON files for region-owned visit interactions.
use std::{
    fs::{self, File},
    io::{self, ErrorKind, Write},
    path::{Path, PathBuf},
    sync::Arc,
};

use serde::{Serialize, de::DeserializeOwned};

#[derive(Clone)]
pub(super) struct JournalFile {
    path: PathBuf,
    _writer: Arc<File>,
}

impl JournalFile {
    pub(super) fn open(path: PathBuf) -> io::Result<Self> {
        if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
            fs::create_dir_all(parent)?;
        }
        let writer = File::options().create(true).truncate(false).write(true).open(sibling(&path, ".lock"))?;
        writer.try_lock().map_err(io::Error::other)?;
        Ok(Self { path, _writer: Arc::new(writer) })
    }

    pub(super) fn read<T: DeserializeOwned>(&self) -> io::Result<Option<T>> {
        match File::open(&self.path) {
            Ok(file) => Ok(Some(serde_json::from_reader(file)?)),
            Err(err) if err.kind() == ErrorKind::NotFound => Ok(None),
            Err(err) => Err(err),
        }
    }

    pub(super) fn canonical_path(&self) -> io::Result<PathBuf> {
        let parent = parent_directory(&self.path).canonicalize()?;
        let name = self.path.file_name().ok_or_else(|| io::Error::other("missing journal filename"))?;
        Ok(parent.join(name))
    }

    pub(super) fn save(&self, value: &impl Serialize) -> io::Result<()> {
        let temporary = sibling(&self.path, ".pending");
        let mut file = File::create(&temporary)?;
        serde_json::to_writer(&mut file, value)?;
        file.flush()?;
        file.sync_all()?;
        drop(file);
        let directory = File::open(parent_directory(&self.path))?;
        fs::rename(temporary, &self.path)?;
        // The renamed record is already visible. A sync failure is an ambiguous commit,
        // so stop the writer instead of processing another request from stale memory.
        directory.sync_all().expect("cannot synchronize committed visit journal directory");
        Ok(())
    }
}

fn parent_directory(path: &Path) -> &Path {
    path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."))
}

fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    name.into()
}
