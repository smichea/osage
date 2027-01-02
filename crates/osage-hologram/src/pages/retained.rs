// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Private return visits within the same live directory. Do not key by
//! name alone. A new plot, even with the same URL, gets a fresh index.

use std::{
    collections::{BTreeMap, VecDeque},
    sync::{Arc, Weak},
};

use osage_hologram_stream::Block;

use super::window::Index;

pub(super) type Bodies = BTreeMap<String, Vec<u8>>;

struct Entry {
    index: Weak<Index>,
    block: Block,
    bytes: usize,
    bodies: Bodies,
}

/// There is a single reader. Move the store to and from its task with
/// no lock and no duplicate copy of a block while decoding it.
#[derive(Default)]
pub(super) struct Store {
    queue: VecDeque<Entry>,
    bytes: usize,
}

impl Store {
    pub fn trim(&mut self, allowance: usize) {
        self.queue.retain(|item| {
            if item.index.strong_count() > 0 {
                true
            } else {
                self.bytes -= item.bytes;
                false
            }
        });
        while self.bytes > allowance {
            self.bytes -= self.queue.pop_front().unwrap().bytes;
        }
    }

    /// Remove on use. Treat the result as untrusted encoded input, even
    /// when the previous read decoded the entire block.
    pub fn take(&mut self, index: &Arc<Index>, block: Block) -> Bodies {
        let key = Arc::downgrade(index);
        let found = self.queue.iter().position(|entry| entry.block == block && key.ptr_eq(&entry.index));
        if let Some(entry) = found.and_then(|i| self.queue.remove(i)) {
            self.bytes -= entry.bytes;
            entry.bodies
        } else {
            Bodies::new()
        }
    }

    pub fn keep(&mut self, index: &Arc<Index>, block: Block, bodies: Bodies, allowance: usize) {
        let bytes = bodies.values().map(Vec::len).sum();
        if bytes == 0 || bytes > allowance {
            return;
        }
        self.trim(allowance - bytes);
        self.bytes += bytes;
        self.queue.push_back(Entry { index: Arc::downgrade(index), block, bytes, bodies });
    }

    /// A cancelled job may already have received entire files. Give them
    /// spare capacity only, ahead of complete blocks in the eviction order.
    pub fn suspend(&mut self, index: &Arc<Index>, block: Block, bodies: Bodies, allowance: usize) {
        self.trim(allowance);
        let bytes = bodies.values().map(Vec::len).sum();
        if bytes > 0 && bytes <= allowance - self.bytes {
            self.bytes += bytes;
            self.queue.push_front(Entry { index: Arc::downgrade(index), block, bytes, bodies });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Framing;

    fn fresh() -> Arc<Index> {
        let frame = Framing {
            centre: [0.; 3],
            radius: 2.,
            aspect: 1.,
            grid: [-12., 27., 3., -9., 0., 3.],
            at: [0., 0., 0., 0., 0., 0., 1.],
        };
        Arc::new(Index::new(frame, None).unwrap())
    }

    #[test]
    fn interrupted_reads_cannot_displace_completed_blocks() {
        let mut store = Store::default();
        let key = fresh();
        let [a, b, c] = [0, 1, 2].map(|column| Block { row: 0, column });
        let bytes = |n| Bodies::from([("mask".into(), vec![1; n])]);
        store.keep(&key, a, bytes(5), 8);
        store.suspend(&key, b, bytes(4), 8);
        assert!(store.take(&key, b).is_empty());
        store.suspend(&key, b, bytes(3), 8);
        assert_eq!(store.bytes, 8);
        store.keep(&key, c, bytes(2), 8);
        assert!(store.take(&key, b).is_empty());
        assert_eq!(store.take(&key, a), bytes(5));
        store.suspend(&key, a, bytes(5), 0);
        assert_eq!(store.bytes, 0);
    }

    #[test]
    fn reuse_within_a_live_directory_honours_identity_recency_and_byte_pressure() {
        let mut store = Store::default();
        let key = fresh();
        let [a, b, c] = [0, 1, 2].map(|column| Block { row: 0, column });
        let bytes = |n| Bodies::from([("depth".into(), vec![1; n])]);
        store.keep(&key, a, bytes(4), 10);
        store.keep(&key, b, bytes(6), 10);
        assert!(store.take(&fresh(), a).is_empty());
        let again = store.take(&key, a);
        assert_eq!(again, bytes(4));
        store.keep(&key, a, again, 10);
        store.keep(&key, c, bytes(5), 10);
        assert!(store.take(&key, b).is_empty());
        assert_eq!(store.bytes, 9);
        store.keep(&key, b, bytes(11), 10);
        assert_eq!(store.bytes, 9);
        store.trim(6);
        assert!(store.take(&key, a).is_empty());
        assert_eq!(store.bytes, 5);
        drop(key);
        store.trim(10);
        assert_eq!(store.bytes, 0);
        assert!(store.queue.is_empty());
    }
}
