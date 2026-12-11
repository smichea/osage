// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Single-writer atomic JSON files for region-owned visit interactions.
use std::{
    fs::{self, File},
    io::{self, BufReader, BufWriter, ErrorKind, Write},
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
        Self::with_lock(path, false)
    }

    pub(super) fn shared(path: PathBuf) -> io::Result<Self> {
        Self::with_lock(path, true)
    }

    fn with_lock(path: PathBuf, shared: bool) -> io::Result<Self> {
        if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
            fs::create_dir_all(parent)?;
        }
        let name = path.file_name().ok_or_else(|| io::Error::other("missing journal filename"))?;
        let path = parent_directory(&path).canonicalize()?.join(name);
        let writer = lock_file(&sibling(&path, ".lock"))?;
        if shared {
            writer.try_lock_shared().map_err(io::Error::other)?;
        } else {
            writer.try_lock().map_err(io::Error::other)?;
        }
        Ok(Self { path, _writer: Arc::new(writer) })
    }

    pub(super) fn read<T: DeserializeOwned>(&self) -> io::Result<Option<T>> {
        match File::open(&self.path) {
            Ok(file) => Ok(Some(serde_json::from_reader(BufReader::new(file))?)),
            Err(err) if err.kind() == ErrorKind::NotFound => Ok(None),
            Err(err) => Err(err),
        }
    }

    pub(super) fn path(&self) -> &Path {
        &self.path
    }

    pub(super) fn sync_directory(&self) -> io::Result<()> {
        File::open(parent_directory(&self.path))?.sync_all()
    }

    pub(super) fn transaction(&self) -> io::Result<File> {
        let guard = lock_file(&sibling(&self.path, ".transaction.lock"))?;
        guard.lock()?;
        Ok(guard)
    }

    pub(super) fn try_transaction(&self) -> io::Result<File> {
        self.try_guard(File::try_lock)
    }

    /// Periodic score readers share the transaction file. Writers keep their exclusive lock
    /// through the data and directory sync, so every successful reader sees a completed save.
    pub(super) fn try_read_transaction(&self) -> io::Result<File> {
        self.try_guard(File::try_lock_shared)
    }

    fn try_guard(&self, lock: fn(&File) -> Result<(), fs::TryLockError>) -> io::Result<File> {
        let guard = lock_file(&sibling(&self.path, ".transaction.lock"))?;
        lock(&guard).map_err(|e| match e {
            fs::TryLockError::WouldBlock => io::Error::from(ErrorKind::WouldBlock),
            fs::TryLockError::Error(e) => e,
        })?;
        Ok(guard)
    }

    /// Used only by the background door worker. Most competing shared reads end
    /// before the next retry. An unresponsive lock holder cannot tie up the worker.
    pub(super) fn routed_transaction(&self) -> io::Result<File> {
        use std::time::{Duration, Instant};
        let deadline = Instant::now() + Duration::from_millis(100);
        loop {
            match self.try_transaction() {
                Err(e) if e.kind() == ErrorKind::WouldBlock && Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(2));
                }
                result => return result,
            }
        }
    }

    pub(super) fn member_path(&self, region: &str) -> PathBuf {
        sibling(&self.path, &format!(".member-{region}"))
    }

    pub(super) fn save(&self, value: &impl Serialize) -> io::Result<()> {
        let temporary = sibling(&self.path, ".pending");
        // The caller owns the lifetime writer lock or the shared transaction lock.
        // Discard an interrupted preparation without following a stale symlink.
        match fs::remove_file(&temporary) {
            Ok(()) => (),
            Err(err) if err.kind() == ErrorKind::NotFound => (),
            Err(err) => return Err(err),
        }
        let mut file = BufWriter::new(File::options().create_new(true).write(true).open(&temporary)?);
        serde_json::to_writer(&mut file, value)?;
        file.flush()?;
        file.get_ref().sync_all()?;
        drop(file);
        let directory = File::open(parent_directory(&self.path))?;
        fs::rename(temporary, &self.path)?;
        // The renamed record is already visible. A sync failure is an ambiguous commit,
        // so stop the writer instead of processing another request from stale memory.
        directory.sync_all().expect("cannot synchronize committed visit journal directory");
        Ok(())
    }
}

pub(super) fn lock_file(path: &Path) -> io::Result<File> {
    // create_new never follows a pre-existing symlink, including a dangling one.
    match File::options().create_new(true).read(true).write(true).open(path) {
        Ok(file) => Ok(file),
        Err(e) if e.kind() == ErrorKind::AlreadyExists => existing_lock_file(path),
        Err(e) => Err(e),
    }
}

pub(super) fn existing_lock_file(path: &Path) -> io::Result<File> {
    let named = fs::symlink_metadata(path)?;
    if !named.is_file() {
        return Err(io::Error::other("journal lock must be a regular file"));
    }
    let file = File::options().read(true).write(true).open(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let opened = file.metadata()?;
        if named.nlink() != 1 || opened.nlink() != 1 || (named.dev(), named.ino()) != (opened.dev(), opened.ino()) {
            return Err(io::Error::other("journal lock was linked or replaced"));
        }
    }
    Ok(file)
}

fn parent_directory(path: &Path) -> &Path {
    path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."))
}

fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    name.into()
}
