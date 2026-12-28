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

// A process launch on another thread can briefly duplicate a descriptor.
// Release the lock at the logical boundary even if that copy is still open.
// Lifetime writers share the guard itself, so only the last clone releases it.
#[derive(Debug)]
#[must_use]
pub(super) struct JournalGuard(Option<File>);

impl JournalGuard {
    /// Try once. A failed probe still needs its independently opened file
    /// to read the live member's acknowledgement, without unlocking it.
    pub(super) fn try_exclusive(file: File) -> Result<Self, (fs::TryLockError, File)> {
        match file.try_lock() {
            Ok(()) => Ok(Self(Some(file))),
            Err(error) => Err((error, file)),
        }
    }

    pub(super) fn file(&self) -> &File {
        self.0.as_ref().expect("held journal lock")
    }
}

impl Drop for JournalGuard {
    fn drop(&mut self) {
        if let Some(file) = &self.0 {
            // Closing the descriptor remains the fallback if unlock fails.
            let _ = file.unlock();
        }
    }
}

#[cfg(all(test, unix))]
impl JournalGuard {
    pub(super) fn unlock(mut self) -> io::Result<()> {
        self.0.take().expect("held journal lock").unlock()
    }

    pub(super) fn metadata(&self) -> io::Result<fs::Metadata> {
        self.file().metadata()
    }
}

#[derive(Clone)]
pub(super) struct JournalFile {
    path: PathBuf,
    _writer: Arc<JournalGuard>,
}

pub(super) struct SaveStamps<T> {
    pub created: T,
    pub flushed: T,
    pub synced: T,
    pub renamed: T,
    pub committed: T,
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
        Ok(Self { path, _writer: Arc::new(JournalGuard(Some(writer))) })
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

    pub(super) fn transaction(&self) -> io::Result<JournalGuard> {
        let guard = lock_file(&sibling(&self.path, ".transaction.lock"))?;
        guard.lock()?;
        Ok(JournalGuard(Some(guard)))
    }

    pub(super) fn try_transaction(&self) -> io::Result<JournalGuard> {
        self.try_guard(File::try_lock)
    }

    /// Readers share the transaction file. Writers keep their exclusive lock
    /// through the data and directory sync, so every successful reader sees a completed save.
    pub(super) fn try_read_transaction(&self) -> io::Result<JournalGuard> {
        self.try_guard(File::try_lock_shared)
    }

    fn try_guard(&self, lock: fn(&File) -> Result<(), fs::TryLockError>) -> io::Result<JournalGuard> {
        let guard = lock_file(&sibling(&self.path, ".transaction.lock"))?;
        lock(&guard).map_err(|e| match e {
            fs::TryLockError::WouldBlock => io::Error::from(ErrorKind::WouldBlock),
            fs::TryLockError::Error(e) => e,
        })?;
        Ok(JournalGuard(Some(guard)))
    }

    pub(super) fn routed_transaction(&self) -> io::Result<JournalGuard> {
        self.retry_transaction(Self::try_transaction)
    }

    /// A receipt lookup may wait for a writer, but must let periodic readers through.
    pub(super) fn routed_read_transaction(&self) -> io::Result<JournalGuard> {
        self.retry_transaction(Self::try_read_transaction)
    }

    fn retry_transaction(&self, acquire: fn(&Self) -> io::Result<JournalGuard>) -> io::Result<JournalGuard> {
        use std::time::{Duration, Instant};
        let deadline = Instant::now() + Duration::from_millis(100);
        loop {
            match acquire(self) {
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
        self.save_observed(value, || ()).map(|_| ())
    }

    pub(super) fn save_observed<T>(&self, value: &impl Serialize, stamp: impl Fn() -> T) -> io::Result<SaveStamps<T>> {
        let temporary = sibling(&self.path, ".pending");
        // The caller owns the lifetime writer lock or the shared transaction lock.
        // Discard an interrupted preparation without following a stale symlink.
        match fs::remove_file(&temporary) {
            Ok(()) => (),
            Err(err) if err.kind() == ErrorKind::NotFound => (),
            Err(err) => return Err(err),
        }
        let mut file = BufWriter::new(File::options().create_new(true).write(true).open(&temporary)?);
        let created = stamp();
        serde_json::to_writer(&mut file, value)?;
        file.flush()?;
        let flushed = stamp();
        file.get_ref().sync_all()?;
        let synced = stamp();
        drop(file);
        let directory = File::open(parent_directory(&self.path))?;
        fs::rename(temporary, &self.path)?;
        let renamed = stamp();
        // The renamed record is already visible. A sync failure is an ambiguous commit,
        // so stop the writer instead of processing another request from stale memory.
        directory.sync_all().expect("cannot synchronize committed visit journal directory");
        Ok(SaveStamps { created, flushed, synced, renamed, committed: stamp() })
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

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    #[test]
    fn journal_guards_release_despite_duplicated_descriptors() {
        let root = std::env::temp_dir().join(format!("osage-journal-release-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let path = root.join("record");
        let open = || JournalFile::open(path.clone());
        let writer = open().unwrap();
        let retained = writer.clone();
        let inherited = writer._writer.0.as_ref().unwrap().try_clone().unwrap();
        drop(writer);
        assert!(open().is_err(), "a live application clone still owns the file");
        drop(retained);
        let writer = open().unwrap();
        drop(inherited);
        assert!(open().is_err());

        let txn = writer.transaction().unwrap();
        let duplicate = txn.0.as_ref().unwrap().try_clone().unwrap();
        assert_eq!(writer.try_read_transaction().unwrap_err().kind(), ErrorKind::WouldBlock);
        drop(txn);
        let reader = writer.try_read_transaction().unwrap();
        let other = writer.try_read_transaction().unwrap();
        let duplicate_reader = reader.0.as_ref().unwrap().try_clone().unwrap();
        drop(reader);
        assert_eq!(writer.try_transaction().unwrap_err().kind(), ErrorKind::WouldBlock);
        drop(other);
        let exclusive = writer.try_transaction().unwrap();
        drop((duplicate, duplicate_reader));
        assert_eq!(writer.try_read_transaction().unwrap_err().kind(), ErrorKind::WouldBlock);
        drop((exclusive, writer));
        fs::remove_dir_all(root).unwrap();
    }
}
