// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A standalone local publisher. Only the source loop needs to replay the journal.
use osage_world_paris::door::outbox::{Projection, Stream};
use std::{
    fs::{self, File},
    io,
    path::{Path, PathBuf},
    sync::Arc,
    thread,
    time::Duration,
};
use tokio::sync::watch;

const PERIOD: Duration = Duration::from_millis(100);
const MAX_RECIPIENTS: usize = 32;

// Keep the old inode alive until a different image is validated. The owner
// only replaces its file by rename. Other platforms can always revalidate.
#[derive(Default)]
struct Source(Option<File>);

impl Source {
    fn poll<T>(&mut self, path: &Path, export: impl FnOnce() -> io::Result<T>) -> io::Result<Option<T>> {
        let candidate = File::open(path)?;
        #[cfg(unix)]
        if let Some(previous) = &self.0 {
            use std::os::unix::fs::MetadataExt;
            let old = previous.metadata()?;
            let new = candidate.metadata()?;
            if (old.dev(), old.ino()) == (new.dev(), new.ino()) {
                return Ok(None);
            }
        }
        // Open before export. A concurrent rename can cause one extra read,
        // but cannot mark a later, unseen replacement as already exported.
        let projection = export()?;
        self.0 = Some(candidate);
        Ok(Some(projection))
    }
}

struct Update {
    value: Projection,
    bytes: Vec<u8>,
}

fn deliver(path: PathBuf, stream: Stream, mut updates: watch::Receiver<Option<Arc<Update>>>) {
    let mut warned = false;
    let mut installed = false;
    while updates.has_changed().is_ok() {
        // Drop the watch borrow before accessing storage. One blocked volume
        // must never hold up the source or a different recipient.
        let current = updates.borrow_and_update().clone();
        if let Some(update) = current {
            if installed && fs::read(&path).is_ok_and(|bytes| bytes == update.bytes) {
                warned = false;
            } else {
                match update.value.apply(&stream, &path) {
                    Ok(_) => {
                        installed = true;
                        warned = false;
                    }
                    Err(e) if !warned => {
                        eprintln!("retrying door delivery to {} ({e})", path.display());
                        warned = true;
                    }
                    Err(_) => (),
                }
            }
        }
        thread::sleep(PERIOD);
    }
}

// A journal replacement unlinks its .pending sibling before preparation.
// Reserve these names across all files, including the trusted stream.
fn validate_paths(args: &[PathBuf]) -> anyhow::Result<()> {
    let mut reserved = std::collections::HashSet::new();
    for (index, path) in args.iter().enumerate() {
        let absolute = std::path::absolute(path)?;
        let name = absolute.file_name().ok_or_else(|| io::Error::other("missing door filename"))?;
        let parent = absolute.parent().expect("absolute filename");
        let parent = parent.canonicalize().unwrap_or_else(|_| parent.to_owned());
        let suffixes: &[&str] = match index {
            0 => &["", ".pending", ".lock", ".transaction.lock"],
            1 => &[""],
            _ => &["", ".pending", ".lock"],
        };
        for suffix in suffixes {
            let mut filename = name.to_owned();
            filename.push(suffix);
            anyhow::ensure!(reserved.insert(parent.join(filename)), "overlapping door files at {}", path.display());
        }
    }
    Ok(())
}

pub fn run(follow: bool, args: &[PathBuf]) -> anyhow::Result<()> {
    if follow {
        anyhow::ensure!(
            (3..=MAX_RECIPIENTS + 2).contains(&args.len()),
            "usage: paris-server follow-door JOURNAL STREAM RECIPIENT... (1 to {MAX_RECIPIENTS} recipients)"
        );
    } else {
        anyhow::ensure!(args.len() == 3, "usage: paris-server project-door JOURNAL STREAM RECIPIENT");
    }
    validate_paths(args)?;
    let source = &args[0];
    let stream: Stream = serde_json::from_slice(&fs::read(&args[1])?)?;
    let targets = &args[2..];
    if !follow {
        let changed = Projection::read(source, &stream)?.apply(&stream, &targets[0])?;
        println!("{}", if changed { "installed" } else { "unchanged" });
        return Ok(());
    }
    let (send, receive) = watch::channel(None);
    let mut workers = Vec::new();
    for target in targets {
        let path = target.clone();
        let updates = receive.clone();
        let expected = stream.clone();
        workers
            .push(thread::Builder::new().name("door-delivery".into()).spawn(move || deliver(path, expected, updates))?);
    }
    drop(receive);
    let mut input = Source::default();
    let mut warned = false;
    loop {
        anyhow::ensure!(!workers.iter().any(thread::JoinHandle::is_finished), "door recipient worker stopped");
        match input.poll(source, || Projection::read(source, &stream)) {
            Ok(Some(value)) => {
                let bytes = serde_json::to_vec(&value)?;
                send.send_replace(Some(Arc::new(Update { value, bytes })));
                warned = false;
            }
            Ok(None) => warned = false,
            Err(e) if !warned => {
                eprintln!("retrying shared door export from {} ({e})", source.display());
                warned = true;
            }
            Err(_) => (),
        }
        thread::sleep(PERIOD);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn unchanged_source_skips_replay_and_failed_export_retries_the_same_replacement() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("journal");
        let pending = dir.path().join("pending");
        let mut source = Source::default();
        fs::write(&path, "a").unwrap();
        let poll = || fs::read_to_string(&path);
        assert_eq!(source.poll(&path, poll).unwrap().as_deref(), Some("a"));
        for _ in 0..10 {
            assert!(source.poll::<()>(&path, || panic!("duplicate export")).unwrap().is_none());
        }
        fs::write(&pending, "b").unwrap();
        fs::rename(&pending, &path).unwrap();
        assert!(source.poll::<()>(&path, || Err(io::ErrorKind::WouldBlock.into())).is_err());
        assert_eq!(source.poll(&path, poll).unwrap().as_deref(), Some("b"));
        fs::write(&pending, "c").unwrap();
        fs::rename(&pending, &path).unwrap();
        assert_eq!(
            source
                .poll(&path, || {
                    let value = poll()?;
                    fs::write(&pending, "d")?;
                    fs::rename(&pending, &path)?;
                    Ok(value)
                })
                .unwrap()
                .as_deref(),
            Some("c")
        );
        assert_eq!(source.poll(&path, poll).unwrap().as_deref(), Some("d"));
    }

    #[test]
    fn pending_files_cannot_alias_the_source_or_another_recipient() {
        let paths = |files: [&str; 4]| files.map(PathBuf::from);
        assert!(validate_paths(&paths(["owner.pending", "stream", "./owner", "other"])).is_err());
        assert!(validate_paths(&paths(["owner", "stream", "first", "first.lock"])).is_err());
        assert!(validate_paths(&paths(["owner", "stream", "first", "second"])).is_ok());
    }
}
