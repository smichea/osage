// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Loopback delivery of complete public snapshots. No client commands or private receipts.
use osage_world_paris::bollard::Snapshot;
use std::{
    io::{self, Read},
    net::{SocketAddr, TcpStream},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    sync::{Semaphore, watch},
    time::{sleep, timeout},
};

const LIMIT: usize = 2048;
const REFRESH: Duration = Duration::from_secs(1);
const DEADLINE: Duration = Duration::from_secs(2);
const MAX_NEIGHBOURS: usize = 32;
type Updates = watch::Receiver<Option<Snapshot>>;

fn local(addr: SocketAddr) -> io::Result<()> {
    if !addr.ip().is_loopback() {
        return Err(io::Error::other("bollard link requires a trusted loopback address"));
    }
    Ok(())
}

pub fn listen(addr: SocketAddr) -> io::Result<impl Fn(Snapshot) + Send + Sync> {
    local(addr)?;
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    let listener = runtime.block_on(TcpListener::bind(addr))?;
    let bound = listener.local_addr()?;
    let (send, mut latest) = watch::channel(None);
    std::thread::Builder::new().name("bollard-link".into()).spawn(move || {
        runtime.block_on(async move {
            let slots = Arc::new(Semaphore::new(MAX_NEIGHBOURS));
            loop {
                tokio::select! {
                    change = latest.changed() => if change.is_err() { break; },
                    accepted = listener.accept() => match accepted {
                        Ok((socket, _)) => {
                            let Ok(permit) = slots.clone().try_acquire_owned() else { continue };
                            let updates = latest.clone();
                            tokio::spawn(async move {
                                let _permit = permit;
                                let _ = deliver(socket, updates).await;
                            });
                        }
                        Err(_) => sleep(Duration::from_millis(100)).await,
                    }
                }
            }
        });
    })?;
    println!("bollard listening {bound}");
    Ok(move |image| {
        send.send_replace(Some(image));
    })
}

async fn deliver(mut socket: tokio::net::TcpStream, mut updates: Updates) -> io::Result<()> {
    socket.set_nodelay(true)?;
    let mut unexpected = [0];
    loop {
        let current = updates.borrow_and_update().clone();
        if let Some(snapshot) = current {
            let mut frame = vec![0; 4];
            serde_json::to_writer(&mut frame, &snapshot)?;
            let len = frame.len() - 4;
            if len > LIMIT {
                return Err(io::ErrorKind::InvalidData.into());
            }
            frame[..4].copy_from_slice(&(len as u32).to_be_bytes());
            timeout(DEADLINE, socket.write_all(&frame)).await??;
            if snapshot.detached() {
                return Ok(());
            }
        }
        tokio::select! {
            _ = socket.read(&mut unexpected) => return Ok(()),
            change = updates.changed() => if change.is_err() { return Ok(()); },
            _ = sleep(REFRESH) => {}
        }
    }
}

fn receive(socket: &mut TcpStream) -> io::Result<Snapshot> {
    let end = Instant::now() + DEADLINE;
    let mut read = |mut bytes: &mut [u8]| -> io::Result<()> {
        while !bytes.is_empty() {
            let left = end.checked_duration_since(Instant::now()).ok_or(io::ErrorKind::TimedOut)?;
            socket.set_read_timeout(Some(left))?;
            let n = socket.read(bytes)?;
            if n == 0 {
                return Err(io::ErrorKind::UnexpectedEof.into());
            }
            bytes = &mut bytes[n..];
        }
        Ok(())
    };
    let mut header = [0; 4];
    read(&mut header)?;
    let len = u32::from_be_bytes(header) as usize;
    if !(1..=LIMIT).contains(&len) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut body = [0; LIMIT];
    read(&mut body[..len])?;
    Ok(serde_json::from_slice(&body[..len])?)
}

/// Read the first frame at admission, then wait for changes on the replica's background thread.
pub fn subscribe(addr: SocketAddr) -> io::Result<impl Fn() -> io::Result<Snapshot> + Send + Sync> {
    local(addr)?;
    let connection = Mutex::new(None);
    Ok(move || {
        let mut slot = connection.lock().map_err(|_| io::Error::other("bollard link stopped"))?;
        let mut socket = match slot.take() {
            Some(socket) => socket,
            None => TcpStream::connect_timeout(&addr, REFRESH)?,
        };
        let image = receive(&mut socket)?;
        if !image.detached() {
            *slot = Some(socket);
        }
        Ok(image)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn both_roles_require_loopback() {
        for addr in ["0.0.0.0:0", "[::]:0", "192.0.2.1:1234"] {
            let addr = addr.parse().unwrap();
            assert!(local(addr).is_err());
            assert!(subscribe(addr).is_err());
        }
    }

    #[test]
    fn reject_invalid_lengths_truncation_and_extra_fields() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let next = subscribe(listener.local_addr().unwrap()).unwrap();
        let peer = std::thread::spawn(move || {
            for (length, body) in [(0, ""), (LIMIT + 1, ""), (10, "{}"), (2, "{}"), (12, r#"{"winner":1}"#)] {
                let (mut socket, _) = listener.accept().unwrap();
                socket.write_all(&(length as u32).to_be_bytes()).unwrap();
                socket.write_all(body.as_bytes()).unwrap();
            }
        });
        for _ in 0..5 {
            assert!(next().is_err());
        }
        peer.join().unwrap();
    }
}
