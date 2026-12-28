// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! One ordered writer per roster. Only completed directory syncs advance the recovery floor.
use std::{
    io,
    sync::{
        Mutex,
        mpsc::{self, Receiver, SyncSender, TryRecvError},
    },
    thread::{self, JoinHandle},
    time::Instant,
};

pub(super) struct Writer<T> {
    send: Option<SyncSender<(u64, T, Instant)>>,
    done: Mutex<Receiver<io::Result<u64>>>,
    worker: Option<JoinHandle<()>>,
    pub(super) durable: u64,
}

impl<T: Send + 'static> Writer<T> {
    pub(super) fn start(durable: u64, mut save: impl FnMut(T) -> io::Result<()> + Send + 'static) -> io::Result<Self> {
        let (send, jobs) = mpsc::sync_channel::<(u64, T, Instant)>(4);
        let (reply, done) = mpsc::channel();
        let worker = thread::Builder::new().name("paris-resident-save".into()).spawn(move || {
            for (tick, snapshot, queued) in jobs {
                if let Err(error) = save(snapshot) {
                    let _ = reply.send(Err(error));
                    break;
                }
                tracing::debug!(target: "osage_residents", tick, completion_ns = queued.elapsed().as_nanos() as u64,
                    "resident durable");
                if reply.send(Ok(tick)).is_err() {
                    break;
                }
            }
        })?;
        Ok(Self { send: Some(send), done: Mutex::new(done), worker: Some(worker), durable })
    }

    pub(super) fn submit(&self, tick: u64, snapshot: T) -> io::Result<()> {
        self.send
            .as_ref()
            .unwrap()
            .send((tick, snapshot, Instant::now()))
            .map_err(|_| io::Error::other("resident writer unavailable"))
    }

    pub(super) fn confirm(&mut self, floor: u64) -> io::Result<()> {
        let done = self.done.get_mut().unwrap();
        loop {
            match done.try_recv() {
                Ok(result) => self.durable = result?,
                Err(TryRecvError::Disconnected) => return Err(io::Error::other("resident writer stopped")),
                Err(TryRecvError::Empty) if self.durable >= floor => return Ok(()),
                Err(TryRecvError::Empty) => self.durable = done.recv().map_err(io::Error::other)??,
            }
        }
    }
}

impl<T> Drop for Writer<T> {
    fn drop(&mut self) {
        drop(self.send.take());
        if self.worker.take().unwrap().join().is_err() {
            tracing::error!("resident writer panicked");
        }
        for result in self.done.get_mut().unwrap().try_iter() {
            if let Err(error) = result {
                tracing::error!(%error, "resident writer failed on shutdown");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paused_storage_is_bounded_and_shutdown_drains_in_order() {
        let (gate, wait) = mpsc::channel();
        let (save, observed) = mpsc::channel();
        let mut writer = Writer::start(10, move |tick| {
            if tick == 40 {
                wait.recv().unwrap();
            }
            save.send(tick).unwrap();
            Ok(())
        })
        .unwrap();
        writer.submit(40, 40).unwrap();
        writer.confirm(10).unwrap();
        assert_eq!(writer.durable, 10);
        assert!(observed.try_recv().is_err());
        let (ready, waiting) = mpsc::channel();
        let (published, release) = mpsc::channel();
        let waiter = thread::spawn(move || {
            ready.send(()).unwrap();
            writer.confirm(11).unwrap();
            published.send(()).unwrap();
            writer
        });
        waiting.recv().unwrap();
        assert_eq!(release.recv_timeout(std::time::Duration::from_millis(30)), Err(mpsc::RecvTimeoutError::Timeout));
        gate.send(()).unwrap();
        release.recv_timeout(std::time::Duration::from_secs(5)).unwrap();
        let writer = waiter.join().unwrap();
        assert_eq!(writer.durable, 40);
        for tick in 41..=47 {
            writer.submit(tick, tick).unwrap();
        }
        drop(writer);
        assert_eq!(observed.into_iter().collect::<Vec<_>>(), (40..=47).collect::<Vec<_>>());
    }

    #[test]
    fn failure_never_acknowledges_the_rejected_image() {
        let mut writer = Writer::start(10, |()| Err(io::Error::other("disk full"))).unwrap();
        writer.submit(40, ()).unwrap();
        assert_eq!(writer.confirm(11).unwrap_err().to_string(), "disk full");
        assert_eq!(writer.durable, 10);
    }
}
