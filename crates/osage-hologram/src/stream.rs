// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Holograms whose views come from a server, block by block (D-134,
//! `osage-hologram-stream`).
//!
//! An entity with [`Streamed`] names a hologram server and the hologram's
//! folder there. Its `stream.json` comes first: the hologram is made from
//! it, its views still missing. Then, a few times a second, the viewer's
//! place in the hologram's own frame and its speed go to the server, which
//! answers the blocks of views the viewer can see the hologram from before
//! long; those not yet asked for are fetched and decoded by threads of
//! their own, and their views go to the hologram's window as they come
//! (where one has not come yet, the nearest that has stands in for it).

use std::{collections::HashMap, sync::Arc, thread};

use bevy::{
    asset::RenderAssetUsages,
    prelude::*,
    render::render_resource::{Extent3d, TextureDimension, TextureFormat},
};
use crossbeam_channel::{Receiver, Sender};
use osage_hologram_stream::{Block, Packed, Series, decode, http::Client};

use crate::{Drawn, Grid, Hologram, Sources, material_of, stack, stand_in, window};

/// How often the server is told where the viewer is, seconds.
const NEED_PERIOD: f64 = 0.25;
/// Threads that fetch and decode blocks.
const WORKERS: usize = 4;

/// A hologram streamed from the hologram server at `server` (`host:port`),
/// its folder there `path`; `window`: how many columns and rows of its views
/// it keeps on the GPU.
#[derive(Component, Clone, Debug)]
pub struct Streamed {
    pub server: String,
    pub path: String,
    pub window: (usize, usize),
    /// The stand-in it is drawn on, as [`Hologram::stand`] and
    /// [`Hologram::stand_depth`]; none: a box over its whole photographed
    /// sphere. A camera inside the stand-in sees nothing of it: a chunk of
    /// woods beside a track stands on a box over its trees only.
    pub stand: Option<((Vec3, Vec2), f32)>,
}

mod recovery {
    use std::{collections::HashMap, sync::Arc};

    use osage_hologram_stream::Block;

    /// Admissions of a block in one generation: the first and three retries.
    const ATTEMPTS: u8 = 4;

    /// One incarnation of a stream. Each request keeps its token alive, so a
    /// later incarnation cannot be mistaken for it.
    #[derive(Clone, Debug)]
    pub(super) struct Generation(Arc<()>);

    impl Generation {
        pub(super) fn new() -> Self {
            Self(Arc::new(()))
        }

        fn same(&self, other: &Self) -> bool {
            Arc::ptr_eq(&self.0, &other.0)
        }
    }

    /// The source an entity last asked metadata of, and for which incarnation.
    #[derive(Debug)]
    pub(super) struct Incarnation {
        generation: Generation,
        server: String,
        path: String,
    }

    impl Incarnation {
        /// A new one if the source was added or is no longer the one in `old`.
        pub(super) fn renew(old: Option<&Self>, added: bool, server: &str, path: &str) -> Option<Self> {
            if !added && old.is_some_and(|old| old.is_for(server, path)) {
                return None;
            }
            Some(Self { generation: Generation::new(), server: server.to_owned(), path: path.to_owned() })
        }

        pub(super) fn generation(&self) -> Generation {
            self.generation.clone()
        }

        /// Whether what was made for `generation` still serves this source.
        pub(super) fn accepts(&self, generation: &Generation, server: &str, path: &str) -> bool {
            self.generation.same(generation) && self.is_for(server, path)
        }

        fn is_for(&self, server: &str, path: &str) -> bool {
            self.server == server && self.path == path
        }
    }

    /// One demand query of a stream: its place in the order of issue.
    #[derive(Debug)]
    pub(super) struct Demand {
        pub(super) generation: Generation,
        sequence: u64,
    }

    /// One admission of one block.
    #[derive(Clone, Debug)]
    pub(super) struct Ticket {
        generation: Generation,
        pub(super) block: Block,
        attempt: u8,
    }

    #[derive(Clone, Copy, Debug)]
    enum State {
        Flying(u8),
        /// Failed: retried by a query issued after `since`, not before `after`.
        Waiting {
            attempts: u8,
            after: f64,
            since: u64,
        },
        Delivered,
        Spent,
    }

    /// What has been asked of one stream, block by block.
    #[derive(Debug)]
    pub(super) struct Ledger {
        generation: Generation,
        period: f64,
        /// The last query issued, and the newest one answered.
        issued: u64,
        answered: u64,
        blocks: HashMap<Block, State>,
    }

    impl Ledger {
        /// An empty ledger; retries wait one, two and four `period`s.
        pub(super) fn new(period: f64, generation: Generation) -> Self {
            Self { generation, period, issued: 0, answered: 0, blocks: HashMap::new() }
        }

        pub(super) fn generation(&self) -> Generation {
            self.generation.clone()
        }

        fn current(&self, generation: &Generation) -> bool {
            self.generation.same(generation)
        }

        /// The next query to send.
        pub(super) fn query(&mut self) -> Demand {
            self.issued += 1;
            Demand { generation: self.generation(), sequence: self.issued }
        }

        /// The blocks a query was answered with. A reply already used, or
        /// older than one used, is ignored. Sends the eligible blocks; a send
        /// that fails counts as a failed attempt. Returns how many were sent.
        pub(super) fn answer<E>(
            &mut self,
            demand: &Demand,
            blocks: impl IntoIterator<Item = Block>,
            now: f64,
            mut send: impl FnMut(Ticket) -> Result<(), E>,
        ) -> usize {
            if !self.current(&demand.generation) || demand.sequence <= self.answered {
                return 0;
            }
            self.answered = demand.sequence;
            let mut sent = 0;
            for block in blocks {
                let Some(ticket) = self.admit(block, demand.sequence, now) else { continue };
                if send(ticket.clone()).is_ok() {
                    sent += 1;
                } else {
                    self.fail(&ticket, now);
                }
            }
            sent
        }

        fn admit(&mut self, block: Block, sequence: u64, now: f64) -> Option<Ticket> {
            let attempt = match self.blocks.get(&block) {
                None => 1,
                Some(&State::Waiting { attempts, after, since }) if now >= after && sequence > since => attempts + 1,
                Some(_) => return None,
            };
            self.blocks.insert(block, State::Flying(attempt));
            Some(Ticket { generation: self.generation(), block, attempt })
        }

        fn flying(&self, ticket: &Ticket) -> bool {
            self.current(&ticket.generation)
                && matches!(self.blocks.get(&ticket.block), Some(&State::Flying(a)) if a == ticket.attempt)
        }

        /// True once, for the attempt now in flight: install its views.
        pub(super) fn succeed(&mut self, ticket: &Ticket) -> bool {
            let accepted = self.flying(ticket);
            if accepted {
                self.blocks.insert(ticket.block, State::Delivered);
            }
            accepted
        }

        /// Records the failure of the attempt now in flight; others are ignored.
        pub(super) fn fail(&mut self, ticket: &Ticket, now: f64) -> bool {
            if !self.flying(ticket) {
                return false;
            }
            let state = if ticket.attempt < ATTEMPTS {
                let delay = self.period * f64::from(1_u32 << (ticket.attempt - 1));
                State::Waiting { attempts: ticket.attempt, after: now + delay, since: self.issued }
            } else {
                State::Spent
            };
            self.blocks.insert(ticket.block, state);
            true
        }
    }

    #[cfg(test)]
    mod tests {
        use std::{
            collections::{HashSet, VecDeque},
            sync::mpsc,
        };

        use super::{Block, Generation, Incarnation, Ledger, Ticket};

        const A: Block = Block { row: 0, column: 0 };
        const PERIOD: f64 = 0.25;

        fn ledger() -> Ledger {
            Ledger::new(PERIOD, Generation::new())
        }

        /// A new query, answered at once with A. True if a request was sent.
        fn demand(ledger: &mut Ledger, queue: &mpsc::Sender<Ticket>, now: f64) -> bool {
            let query = ledger.query();
            ledger.answer(&query, [A], now, |ticket| queue.send(ticket)) == 1
        }

        #[test]
        fn superseded_used_or_earlier_queries_renew_nothing() {
            let mut ledger = ledger();
            let (queue, requests) = mpsc::channel();
            let send = |ticket: Ticket| queue.send(ticket);
            assert!(demand(&mut ledger, &queue, 0.0));
            let first = requests.try_recv().unwrap();
            let before = ledger.query();
            assert!(ledger.fail(&first, 0.0));
            // Asked before the failure, answered after the deadline.
            assert_eq!(ledger.answer(&before, [A], 1.0, send), 0);
            // Two workers reorder: the newer query omits A and comes first.
            let older = ledger.query();
            let newer = ledger.query();
            assert_eq!(ledger.answer(&newer, [], 1.0, send), 0);
            assert_eq!(ledger.answer(&older, [A], 1.0, send), 0);
            assert!(requests.try_recv().is_err());
            let next = ledger.query();
            assert_eq!(ledger.answer(&next, [A], 1.0, send), 1);
            assert!(ledger.fail(&requests.try_recv().unwrap(), 1.0));
            // Already used.
            assert_eq!(ledger.answer(&next, [A], 10.0, send), 0);
            assert!(requests.try_recv().is_err());
        }

        #[test]
        fn slow_replies_still_retry_and_stop_at_the_bound() {
            let mut ledger = ledger();
            let (queue, requests) = mpsc::channel();
            let mut outstanding = VecDeque::new();
            let mut admitted = Vec::new();
            for step in 0..40_u32 {
                let now = f64::from(step) * PERIOD;
                outstanding.push_back(ledger.query());
                // Every reply takes three periods.
                if outstanding.len() > 3 {
                    let late = outstanding.pop_front().unwrap();
                    ledger.answer(&late, [A], now, |ticket| queue.send(ticket));
                    if let Ok(ticket) = requests.try_recv() {
                        admitted.push(step);
                        assert!(ledger.fail(&ticket, now));
                    }
                }
            }
            assert_eq!(admitted, [3, 7, 11, 15]);
        }

        #[test]
        fn late_metadata_of_a_replaced_source_is_refused() {
            let old = Incarnation::renew(None, true, "host", "a").unwrap();
            let stale = old.generation();
            assert!(Incarnation::renew(Some(&old), false, "host", "a").is_none());
            // Replaced in the component, not yet asked for again.
            assert!(!old.accepts(&stale, "host", "b"));
            assert!(!old.accepts(&stale, "other", "a"));
            // Removed and added again, or overwritten, before any reply.
            for (added, path) in [(true, "a"), (true, "b"), (false, "b")] {
                let new = Incarnation::renew(Some(&old), added, "host", path).unwrap();
                let fresh = new.generation();
                for replies in [[&stale, &fresh], [&fresh, &stale]] {
                    let accepted: Vec<_> = replies.into_iter().filter(|g| new.accepts(g, "host", path)).collect();
                    assert_eq!(accepted.len(), 1);
                    assert!(Ledger::new(PERIOD, accepted[0].clone()).current(&fresh));
                }
            }
        }

        #[test]
        fn failed_send_and_fetch_recover_where_a_set_does_not() {
            let mut baseline = HashSet::new();
            assert!(baseline.insert(A));
            assert!(!baseline.insert(A));

            let mut ledger = ledger();
            let (closed, gone) = mpsc::channel();
            drop(gone);
            assert!(!demand(&mut ledger, &closed, 0.0));
            let (queue, requests) = mpsc::channel();
            assert!(!demand(&mut ledger, &queue, 0.125));
            assert!(demand(&mut ledger, &queue, 0.25));
            let second = requests.try_recv().unwrap();
            assert_eq!(second.block, A);
            assert!(ledger.fail(&second, 0.25));
            assert!(!demand(&mut ledger, &queue, 0.5));
            assert!(requests.try_recv().is_err());
            assert!(demand(&mut ledger, &queue, 0.75));
            assert!(ledger.succeed(&requests.try_recv().unwrap()));
        }

        #[test]
        fn flight_and_success_are_not_asked_again() {
            let mut ledger = ledger();
            let (queue, requests) = mpsc::channel();
            assert!(demand(&mut ledger, &queue, 0.0));
            assert!(!demand(&mut ledger, &queue, 100.0));
            let ticket = requests.try_recv().unwrap();
            assert!(ledger.succeed(&ticket));
            assert!(!ledger.succeed(&ticket));
            assert!(!ledger.fail(&ticket, 100.0));
            assert!(!demand(&mut ledger, &queue, 200.0));
            assert!(requests.try_recv().is_err());
        }

        #[test]
        fn persistent_fetch_failure_stops_after_four_attempts() {
            let mut ledger = ledger();
            let (queue, requests) = mpsc::channel();
            let mut now = 0.0;
            for periods in [1.0, 2.0, 4.0] {
                assert!(demand(&mut ledger, &queue, now));
                assert!(ledger.fail(&requests.try_recv().unwrap(), now));
                now += periods * PERIOD;
                assert!(!demand(&mut ledger, &queue, now - 0.125));
                assert!(requests.try_recv().is_err());
            }
            assert!(demand(&mut ledger, &queue, now));
            assert!(ledger.fail(&requests.try_recv().unwrap(), now));
            assert!(!demand(&mut ledger, &queue, 1000.0));
            assert!(requests.try_recv().is_err());
        }

        #[test]
        fn failed_sends_count_toward_the_bound() {
            let mut ledger = ledger();
            let (closed, gone) = mpsc::channel();
            drop(gone);
            for now in [0.0, 0.25, 0.75, 1.75] {
                assert!(!demand(&mut ledger, &closed, now));
            }
            let (queue, requests) = mpsc::channel();
            assert!(!demand(&mut ledger, &queue, 1000.0));
            assert!(requests.try_recv().is_err());
        }

        #[test]
        fn replies_from_before_a_reset_change_nothing() {
            for success_first in [true, false] {
                let (queue, requests) = mpsc::channel();
                let mut old = ledger();
                assert!(demand(&mut old, &queue, 0.0));
                let stale = requests.try_recv().unwrap();
                let stale_query = old.query();
                let mut fresh = ledger();
                assert_eq!(fresh.answer(&stale_query, [A], 0.0, |t| queue.send(t)), 0);
                assert!(demand(&mut fresh, &queue, 0.0));
                let ticket = requests.try_recv().unwrap();
                for success in [success_first, !success_first] {
                    if success {
                        assert!(!fresh.succeed(&stale));
                    } else {
                        assert!(!fresh.fail(&stale, 0.0));
                    }
                }
                assert!(!demand(&mut fresh, &queue, 100.0));
                assert!(fresh.succeed(&ticket));
                assert!(!fresh.succeed(&ticket));
            }
        }

        #[test]
        fn a_superseded_attempt_is_ignored() {
            let (queue, requests) = mpsc::channel();
            let mut ledger = ledger();
            assert!(demand(&mut ledger, &queue, 0.0));
            let first = requests.try_recv().unwrap();
            assert!(ledger.fail(&first, 0.0));
            assert!(demand(&mut ledger, &queue, 0.25));
            assert!(!ledger.succeed(&first));
            assert!(!ledger.fail(&first, 0.25));
            assert!(ledger.succeed(&requests.try_recv().unwrap()));
        }
    }

    #[cfg(test)]
    mod independent_boundary {
        use super::*;

        const A: Block = Block { row: 2, column: 3 };
        const B: Block = Block { row: 2, column: 4 };

        #[test]
        fn mixed_send_outcomes_keep_block_eligibility_independent() {
            let mut ledger = Ledger::new(0.25, Generation::new());
            let first = ledger.query();
            let mut attempts = Vec::new();
            let mut accepted = None;

            let sent = ledger.answer(&first, [A, A, B, B], 1.0, |ticket| {
                attempts.push(ticket.block);
                if ticket.block == A {
                    Err(())
                } else {
                    accepted = Some(ticket);
                    Ok(())
                }
            });
            assert_eq!(sent, 1);
            assert_eq!(attempts, [A, B]);

            let b = accepted.unwrap();
            assert!(ledger.succeed(&b));

            let early = ledger.query();
            assert_eq!(
                ledger
                    .answer(&early, [B, A], 1.125, |_| -> Result<(), ()> { panic!("premature or duplicate dispatch") }),
                0
            );

            let renewed = ledger.query();
            let mut retry = None;
            assert_eq!(
                ledger.answer(&renewed, [B, A, A], 1.25, |ticket| {
                    retry = Some(ticket);
                    Ok::<(), ()>(())
                }),
                1
            );
            let a = retry.unwrap();
            assert_eq!(a.block, A);
            assert_eq!(a.attempt, 2);
            assert!(ledger.succeed(&a));
            assert!(!ledger.fail(&b, 2.0));

            let later = ledger.query();
            assert_eq!(
                ledger.answer(&later, [A, B], 100.0, |_| -> Result<(), ()> {
                    panic!("delivered block dispatched again")
                }),
                0
            );
        }

        #[test]
        fn delayed_demand_can_admit_new_work_without_reviving_failed_work() {
            let mut ledger = Ledger::new(0.25, Generation::new());
            let initial = ledger.query();
            let mut tickets = Vec::new();

            assert_eq!(
                ledger.answer(&initial, [A], 0.0, |ticket| {
                    tickets.push(ticket);
                    Ok::<(), ()>(())
                }),
                1
            );
            let first = tickets.pop().unwrap();
            let outstanding = ledger.query();
            assert!(ledger.fail(&first, 0.5));

            let renewed = ledger.query();
            let newer = ledger.query();

            assert_eq!(
                ledger.answer(&outstanding, [A, B], 1.0, |ticket| {
                    tickets.push(ticket);
                    Ok::<(), ()>(())
                }),
                1
            );
            let b = tickets.pop().unwrap();
            assert_eq!(b.block, B);
            assert!(ledger.succeed(&b));

            assert_eq!(
                ledger.answer(&renewed, [A, B], 1.25, |ticket| {
                    tickets.push(ticket);
                    Ok::<(), ()>(())
                }),
                1
            );
            let retry = tickets.pop().unwrap();
            assert_eq!(retry.block, A);
            assert_eq!(retry.attempt, 2);

            assert_eq!(
                ledger.answer(&newer, [A], 1.5, |_| -> Result<(), ()> { panic!("duplicate in-flight dispatch") }),
                0
            );
            assert!(!ledger.succeed(&first));
            assert!(!ledger.fail(&first, 1.5));
            assert!(ledger.succeed(&retry));
        }

        #[test]
        fn foreign_high_sequence_cannot_advance_fresh_answer_watermark() {
            let mut old = Ledger::new(0.25, Generation::new());
            for _ in 0..32 {
                let _ = old.query();
            }
            let obsolete = old.query();
            let mut fresh = Ledger::new(0.25, Generation::new());
            let current = fresh.query();

            assert_eq!(
                fresh.answer(&obsolete, [A], 10.0, |_| -> Result<(), ()> { panic!("obsolete generation admitted") }),
                0
            );
            assert_eq!(fresh.answered, 0);

            let mut accepted = None;
            assert_eq!(
                fresh.answer(&current, [A], 10.0, |ticket| {
                    accepted = Some(ticket);
                    Ok::<(), ()>(())
                }),
                1
            );
            assert_eq!(fresh.answered, 1);
            assert!(fresh.succeed(&accepted.unwrap()));
        }
    }
}

/// What has come of a streamed hologram.
#[derive(Component, Debug)]
pub struct Stream {
    pub packed: Arc<Packed>,
    /// Bytes of blocks received, and views.
    pub bytes: u64,
    pub views: usize,
    blocks: recovery::Ledger,
    eye: Option<(Vec3, f64)>,
    next_need: f64,
}

/// The source the entity's metadata was last asked of.
#[derive(Component)]
struct Latest(recovery::Incarnation);

/// [`Streamed`] added or written since the last look.
type Replaced<'w, 's> = Query<'w, 's, (Entity, Ref<'static, Streamed>, Option<&'static Latest>), Changed<Streamed>>;

#[derive(Resource)]
struct Fetcher {
    requests: Sender<Request>,
    replies: Receiver<Reply>,
}

enum Request {
    Packed { entity: Entity, generation: recovery::Generation, server: String, path: String },
    Need { entity: Entity, server: String, demand: recovery::Demand, query: String },
    Block { entity: Entity, server: String, path: String, ticket: recovery::Ticket, packed: Arc<Packed> },
}

/// Decoded views of a block: row, column, series, picture.
type Views = Vec<(u16, u16, Series, decode::Picture)>;

enum Reply {
    Packed { entity: Entity, generation: recovery::Generation, packed: Packed },
    Needed { entity: Entity, demand: recovery::Demand, blocks: Vec<Block> },
    Views { entity: Entity, ticket: recovery::Ticket, bytes: u64, views: Views },
    Lost { entity: Entity, ticket: recovery::Ticket, what: String },
    Failed { entity: Entity, what: String },
}

/// Streams [`Streamed`] holograms (with [`crate::HologramPlugin`]).
pub struct StreamPlugin;

impl Plugin for StreamPlugin {
    fn build(&self, app: &mut App) {
        let (requests, to_workers) = crossbeam_channel::unbounded::<Request>();
        let (from_workers, replies) = crossbeam_channel::unbounded::<Reply>();
        for i in 0..WORKERS {
            let (to_workers, from_workers) = (to_workers.clone(), from_workers.clone());
            thread::Builder::new()
                .name(format!("hologram-stream-{i}"))
                .spawn(move || work(to_workers, from_workers))
                .expect("a hologram stream thread");
        }
        app.insert_resource(Fetcher { requests, replies })
            .add_systems(Update, (ask_packed, receive, need, put_up).chain().before(crate::slide));
    }
}

/// A worker: one kept-alive connection a server; requests in, replies out.
fn work(requests: Receiver<Request>, replies: Sender<Reply>) {
    let mut clients: HashMap<String, Client> = HashMap::new();
    for request in requests {
        let reply = match request {
            Request::Packed { entity, generation, server, path } => {
                let client = clients.entry(server.clone()).or_insert_with(|| Client::new(server));
                match client.get(&format!("/h/{path}/{}", Packed::FILE)) {
                    Ok(bytes) => match serde_json::from_slice::<Packed>(&bytes) {
                        Ok(packed) => Reply::Packed { entity, generation, packed },
                        Err(error) => Reply::Failed { entity, what: format!("{path}: {error}") },
                    },
                    Err(error) => Reply::Failed { entity, what: format!("{path}: {error}") },
                }
            }
            Request::Need { entity, server, demand, query } => {
                let client = clients.entry(server.clone()).or_insert_with(|| Client::new(server));
                match client.get(&format!("/need?{query}")).map(|b| serde_json::from_slice::<Vec<Block>>(&b)) {
                    Ok(Ok(blocks)) => Reply::Needed { entity, demand, blocks },
                    Ok(Err(error)) => Reply::Failed { entity, what: format!("need: {error}") },
                    Err(error) => Reply::Failed { entity, what: format!("need: {error}") },
                }
            }
            Request::Block { entity, server, path, ticket, packed } => {
                let client = clients.entry(server.clone()).or_insert_with(|| Client::new(server));
                match fetch(client, &path, ticket.block, &packed) {
                    Ok((bytes, views)) => Reply::Views { entity, ticket, bytes, views },
                    Err(error) => {
                        let what = format!("{path} {:?}: {error}", ticket.block);
                        Reply::Lost { entity, ticket, what }
                    }
                }
            }
        };
        if replies.send(reply).is_err() {
            return;
        }
    }
}

/// A block's views of every series the hologram is drawn from, decoded.
///
/// Each file is asked for with the size `packed` declares for it, if any, so
/// that a response of another length is refused by the client. The declared
/// size comes from the same server: it checks consistency, not authenticity.
fn fetch(client: &mut Client, path: &str, block: Block, packed: &Packed) -> anyhow::Result<(u64, Views)> {
    fetch_with(path, block, packed, |url, expected| client.get_checked(url, expected, None))
}

/// [`fetch`], each file had from `request`: its URL path and declared size.
fn fetch_with(
    path: &str,
    block: Block,
    packed: &Packed,
    mut request: impl FnMut(&str, Option<u64>) -> std::io::Result<Vec<u8>>,
) -> anyhow::Result<(u64, Views)> {
    let grid = packed.grid();
    let order = packed.tiling.views(block, grid.elevations.len() as u16, grid.azimuths.len() as u16);
    let mut get = |series: Series| {
        let file = block.file(series);
        request(&format!("/h/{path}/{file}"), packed.bytes.get(&file).copied())
    };
    let colour = if packed.lit() { Series::Albedo } else { Series::View };
    let mut series = vec![colour];
    if packed.lit() {
        series.push(Series::Normal);
    }
    let mut bytes = 0;
    let mut views = Vec::new();
    for kind in series {
        let file = get(kind)?;
        bytes += file.len() as u64;
        for (&(row, column), picture) in order.iter().zip(decode::block(&file, kind)?) {
            views.push((row, column, kind, picture));
        }
    }
    let (depth, mask) = (get(Series::Depth)?, get(Series::Mask)?);
    bytes += (depth.len() + mask.len()) as u64;
    for (&(row, column), picture) in order.iter().zip(decode::depths(&depth, &mask)?) {
        views.push((row, column, Series::Depth, picture));
    }
    Ok((bytes, views))
}

fn ask_packed(mut commands: Commands, fetcher: Res<Fetcher>, replaced: Replaced) {
    for (entity, streamed, latest) in &replaced {
        let latest = latest.map(|l| &l.0);
        let Some(latest) = recovery::Incarnation::renew(latest, streamed.is_added(), &streamed.server, &streamed.path)
        else {
            continue;
        };
        let generation = latest.generation();
        commands.entity(entity).try_insert(Latest(latest));
        let _ = fetcher.requests.send(Request::Packed {
            entity,
            generation,
            server: streamed.server.clone(),
            path: streamed.path.clone(),
        });
    }
}

/// The hologram a packed one makes, its views to come.
fn hologram_of(packed: &Packed, streamed: &Streamed) -> Hologram {
    let centre = Vec3::from(packed.centre);
    let grid = packed.grid();
    Hologram {
        folder: streamed.path.clone(),
        grid: Grid { azimuths: grid.azimuths, elevations: grid.elevations },
        centre,
        radius: packed.radius,
        // A box over the photographed sphere, as wide and deep as it.
        stand: streamed.stand.map_or((centre + Vec3::Z * packed.radius, Vec2::splat(packed.radius)), |s| s.0),
        flat: false,
        lit: packed.lit(),
        fade_in: None,
        aspect: packed.aspect,
        masked: true,
        stand_depth: streamed.stand.map_or(packed.radius * 2.0, |s| s.1),
        window: Some(streamed.window),
    }
}

fn receive(
    mut commands: Commands,
    time: Res<Time>,
    fetcher: Res<Fetcher>,
    mut images: ResMut<Assets<Image>>,
    streamed: Query<(&Streamed, &Latest)>,
    mut streams: Query<(&mut Stream, &mut Sources)>,
) {
    let now = time.elapsed_secs_f64();
    for reply in fetcher.replies.try_iter() {
        match reply {
            Reply::Packed { entity, generation, packed } => {
                let Ok((streamed, latest)) = streamed.get(entity) else { continue };
                if !latest.0.accepts(&generation, &streamed.server, &streamed.path) {
                    continue;
                }
                let hologram = hologram_of(&packed, streamed);
                let n = hologram.grid.len();
                info!(path = streamed.path, views = n, blocks = packed.bytes.len(), "osage-hologram: stream opened");
                commands.entity(entity).insert((
                    hologram,
                    Sources {
                        views: vec![None; n],
                        depths: vec![None; n],
                        normals: vec![None; n],
                        at: None,
                        size: (0, 0),
                        stale: true,
                        made: 0.0,
                        reduced: Default::default(),
                        filling: None,
                        layers: Vec::new(),
                        factor: 1,
                    },
                    Stream {
                        packed: Arc::new(packed),
                        bytes: 0,
                        views: 0,
                        blocks: recovery::Ledger::new(NEED_PERIOD, generation),
                        eye: None,
                        next_need: 0.0,
                    },
                ));
            }
            Reply::Needed { entity, demand, blocks } => {
                let (Ok((streamed, latest)), Ok((mut stream, _))) = (streamed.get(entity), streams.get_mut(entity))
                else {
                    continue;
                };
                if !latest.0.accepts(&demand.generation, &streamed.server, &streamed.path) {
                    continue;
                }
                let packed = stream.packed.clone();
                stream.blocks.answer(&demand, blocks, now, |ticket| {
                    fetcher.requests.send(Request::Block {
                        entity,
                        server: streamed.server.clone(),
                        path: streamed.path.clone(),
                        ticket,
                        packed: packed.clone(),
                    })
                });
            }
            Reply::Views { entity, ticket, bytes, views } => {
                let (Ok((streamed, latest)), Ok((mut stream, mut sources))) =
                    (streamed.get(entity), streams.get_mut(entity))
                else {
                    continue;
                };
                let generation = stream.blocks.generation();
                if !latest.0.accepts(&generation, &streamed.server, &streamed.path) || !stream.blocks.succeed(&ticket) {
                    continue;
                }
                let columns = stream.packed.grid().azimuths.len();
                let lit = stream.packed.lit();
                stream.bytes += bytes;
                for (row, column, kind, picture) in views {
                    let format = match kind {
                        Series::View | Series::Albedo => TextureFormat::Rgba8UnormSrgb,
                        _ => TextureFormat::Rgba8Unorm,
                    };
                    let image = Image::new(
                        Extent3d { width: picture.width, height: picture.height, depth_or_array_layers: 1 },
                        TextureDimension::D2,
                        picture.rgba,
                        format,
                        RenderAssetUsages::MAIN_WORLD,
                    );
                    let handle = Some(images.add(image));
                    let i = row as usize * columns + column as usize;
                    match kind {
                        Series::View | Series::Albedo => {
                            // Unlit, the normals are never read: the colour stands in.
                            if !lit {
                                sources.normals[i] = handle.clone();
                            }
                            sources.views[i] = handle;
                            stream.views += 1;
                        }
                        Series::Normal => sources.normals[i] = handle,
                        Series::Depth | Series::Mask => sources.depths[i] = handle,
                    }
                }
                sources.stale = true;
            }
            Reply::Lost { entity, ticket, what } => {
                if let Ok((mut stream, _)) = streams.get_mut(entity) {
                    stream.blocks.fail(&ticket, now);
                }
                warn!(?entity, what, "osage-hologram: streaming");
            }
            Reply::Failed { entity, what } => warn!(?entity, what, "osage-hologram: streaming"),
        }
    }
}

/// Tells the server where the viewer is, in each streamed hologram's frame,
/// and how fast it goes.
fn need(
    time: Res<Time>,
    fetcher: Res<Fetcher>,
    cameras: Query<(&Camera, &GlobalTransform), With<Camera3d>>,
    latest: Query<&Latest>,
    mut streams: Query<(Entity, &Streamed, &GlobalTransform, &mut Stream)>,
) {
    let Some((_, eye)) = cameras.iter().filter(|(c, _)| c.is_active).max_by_key(|(c, _)| c.order) else { return };
    let now = time.elapsed_secs_f64();
    for (entity, streamed, at, mut stream) in &mut streams {
        let generation = stream.blocks.generation();
        // A stream of a replaced source asks for nothing more.
        let current = latest.get(entity).is_ok_and(|l| l.0.accepts(&generation, &streamed.server, &streamed.path));
        if !current || now < stream.next_need {
            continue;
        }
        let local = at.affine().inverse().transform_point3(eye.translation());
        let speed = match stream.eye {
            Some((before, then)) if now > then => (local - before).length() / (now - then) as f32,
            _ => 0.0,
        };
        stream.eye = Some((local, now));
        stream.next_need = now + NEED_PERIOD;
        let query =
            format!("path={}&x={:.2}&y={:.2}&z={:.2}&speed={:.2}", streamed.path, local.x, local.y, local.z, speed);
        let demand = stream.blocks.query();
        let _ = fetcher.requests.send(Request::Need { entity, server: streamed.server.clone(), demand, query });
    }
}

/// Puts a streamed hologram up once a view of each kind it needs has come:
/// its first window from the nearest views; the window then slides as for
/// any hologram.
#[allow(clippy::type_complexity)]
fn put_up(
    mut commands: Commands,
    mut images: ResMut<Assets<Image>>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<crate::HologramMaterial>>,
    mut waiting: Query<(Entity, &Hologram, &mut Sources), (With<Stream>, Without<Drawn>)>,
) {
    for (entity, hologram, mut sources) in &mut waiting {
        let Some((width, height)) = hologram.window else { continue };
        let (columns, rows) = (hologram.grid.azimuths.len(), hologram.grid.elevations.len());
        let (width, height) = (width.min(columns).max(1), height.min(rows).max(1));
        let pick = |set: &Vec<Option<Handle<Image>>>| window(set, columns, (0, 0), (width, height));
        let (Some(views), Some(depths), Some(normals)) =
            (pick(&sources.views), pick(&sources.depths), pick(&sources.normals))
        else {
            continue;
        };
        let made = (
            stack(views.iter().filter_map(|v| images.get(v))),
            stack(depths.iter().filter_map(|v| images.get(v))),
            stack(normals.iter().filter_map(|v| images.get(v))),
        );
        let (Some(colour), Some(depth), Some(normal)) = made else { continue };
        let material =
            materials.add(material_of(hologram, (images.add(colour), images.add(depth), images.add(normal))));
        // The window slides to where it is seen from at once.
        sources.at = None;
        sources.stale = true;
        let (quad, centre) = stand_in(hologram, &mut meshes);
        commands.entity(entity).insert(Drawn(material.clone())).with_child((
            Mesh3d(quad),
            MeshMaterial3d(material),
            Transform::from_translation(centre),
            bevy::light::NotShadowCaster,
        ));
        info!(path = hologram.folder, "osage-hologram: streamed hologram drawn");
    }
}

#[cfg(test)]
mod proposal_checks {
    use super::*;

    const BLOCK: Block = Block { row: 1, column: 2 };
    const LIT: [Series; 4] = [Series::Albedo, Series::Normal, Series::Depth, Series::Mask];
    const UNLIT: [Series; 3] = [Series::View, Series::Depth, Series::Mask];

    type Asked = Vec<(String, Option<u64>)>;

    fn packed(series: &[Series], declared: &[(Series, u64)]) -> Packed {
        Packed {
            centre: [0.0; 3],
            radius: 1.0,
            aspect: 1.0,
            at: [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0],
            grid: [0.0, 110.0, 10.0, 0.0, 50.0, 10.0],
            tiling: osage_hologram_stream::Tiling::default(),
            size: [1, 1],
            series: series.to_vec(),
            bytes: declared.iter().map(|&(kind, size)| (BLOCK.file(kind), size)).collect(),
        }
    }

    /// A valid IVF file with no frames: 32 bytes, no pictures.
    fn empty() -> Vec<u8> {
        osage_hologram_stream::ivf::write(1, 1, &[])
    }

    fn run(
        packed: &Packed,
        mut reply: impl FnMut(usize) -> std::io::Result<Vec<u8>>,
    ) -> (Asked, anyhow::Result<(u64, Views)>) {
        let mut asked = Vec::new();
        let result = fetch_with("woods/a", BLOCK, packed, |url, expected| {
            asked.push((url.to_owned(), expected));
            reply(asked.len() - 1)
        });
        (asked, result)
    }

    fn wanted(files: &[(&str, Option<u64>)]) -> Asked {
        files.iter().map(|&(name, size)| (format!("/h/woods/a/{name}-b01-02.ivf"), size)).collect()
    }

    fn refused() -> std::io::Error {
        std::io::Error::new(std::io::ErrorKind::InvalidData, "length mismatch")
    }

    #[test]
    fn lit_files_are_asked_with_their_own_sizes() {
        let declared =
            [(Series::View, 9), (Series::Albedo, 11), (Series::Normal, 12), (Series::Depth, 13), (Series::Mask, 14)];
        let (asked, result) = run(&packed(&LIT, &declared), |_| Ok(empty()));
        assert!(result.is_ok());
        assert_eq!(
            asked,
            wanted(&[("albedo", Some(11)), ("normal", Some(12)), ("depth", Some(13)), ("mask", Some(14))])
        );
    }

    #[test]
    fn unlit_files_are_asked_with_their_own_sizes() {
        let declared = [(Series::View, 21), (Series::Albedo, 9), (Series::Depth, 22), (Series::Mask, 23)];
        let (asked, result) = run(&packed(&UNLIT, &declared), |_| Ok(empty()));
        assert!(result.is_ok());
        assert_eq!(asked, wanted(&[("view", Some(21)), ("depth", Some(22)), ("mask", Some(23))]));
    }

    #[test]
    fn missing_sizes_stay_absent_and_zero_stays_declared() {
        let mut table = packed(&UNLIT, &[(Series::Depth, 0)]);
        table.bytes.insert(Block { row: 0, column: 0 }.file(Series::Mask), 32);
        let (asked, result) = run(&table, |_| Ok(empty()));
        assert!(result.is_ok());
        assert_eq!(asked, wanted(&[("view", None), ("depth", Some(0)), ("mask", None)]));
    }

    #[test]
    fn received_bytes_are_counted_over_every_file() {
        for (series, total) in [(&LIT[..], 128), (&UNLIT[..], 96)] {
            let (_, result) = run(&packed(series, &[]), |_| Ok(empty()));
            let (bytes, views) = result.unwrap();
            assert_eq!(bytes, total);
            assert!(views.is_empty());
        }
    }

    #[test]
    fn a_refused_file_fails_the_block_and_ends_its_requests() {
        for series in [&LIT[..], &UNLIT[..]] {
            for failing in 0..series.len() {
                let (asked, result) =
                    run(&packed(series, &[]), |i| if i == failing { Err(refused()) } else { Ok(empty()) });
                let error = result.unwrap_err();
                let kind = error.downcast_ref::<std::io::Error>().map(std::io::Error::kind);
                assert_eq!(kind, Some(std::io::ErrorKind::InvalidData));
                assert_eq!(asked.len(), failing + 1);
            }
        }
    }

    #[test]
    fn a_refused_mask_is_reported_before_the_depth_is_decoded() {
        let (asked, result) = run(&packed(&UNLIT, &[]), |i| match i {
            0 => Ok(empty()),
            1 => Ok(b"not an IVF file".to_vec()),
            _ => Err(refused()),
        });
        let error = result.unwrap_err();
        assert!(error.downcast_ref::<std::io::Error>().is_some(), "{error}");
        assert_eq!(asked.len(), 3);
    }
}

#[cfg(test)]
mod independent_boundary {
    use super::*;
    use std::collections::BTreeMap;
    use std::io;

    fn packed(series: Vec<Series>, entries: &[(&str, u64)]) -> Packed {
        Packed {
            centre: [0.0; 3],
            radius: 1.0,
            aspect: 1.0,
            at: [0.0; 7],
            grid: [0.0, 11.0, 1.0, 0.0, 2.0, 1.0],
            tiling: osage_hologram_stream::Tiling::default(),
            size: [1, 1],
            series,
            bytes: entries.iter().map(|(k, v)| (k.to_string(), *v)).collect::<BTreeMap<_, _>>(),
        }
    }

    /// Runs the fetch with a request that always fails with `kind`, and
    /// returns what was asked, plus the error.
    fn refuse(
        path: &str,
        block: Block,
        packed: &Packed,
        kind: io::ErrorKind,
    ) -> (Vec<(String, Option<u64>)>, anyhow::Error) {
        let mut seen = Vec::new();
        let err = fetch_with(path, block, packed, |url, expected| {
            seen.push((url.to_string(), expected));
            Err(io::Error::new(kind, "refused"))
        })
        .expect_err("a refused request must fail the block");
        (seen, err)
    }

    #[test]
    fn lit_first_request_uses_exact_padded_key_among_decoys_and_keeps_extreme_size() {
        let p = packed(
            vec![Series::Albedo, Series::Normal, Series::Depth, Series::Mask],
            &[
                ("albedo-b00-02.ivf", u64::MAX),
                ("albedo-b02-00.ivf", 7),
                ("albedo-b0-2.ivf", 8),
                ("normal-b00-02.ivf", 9),
                ("view-b00-02.ivf", 11),
            ],
        );
        let (seen, err) = refuse("a/b c", Block { row: 0, column: 2 }, &p, io::ErrorKind::InvalidData);
        // One request only: no retry, no later file asked after a refusal.
        assert_eq!(seen, vec![("/h/a/b c/albedo-b00-02.ivf".to_string(), Some(u64::MAX))]);
        // The refusal reaches the caller as the original io error, unchanged.
        let io_err = err.downcast_ref::<io::Error>().expect("io error preserved");
        assert_eq!(io_err.kind(), io::ErrorKind::InvalidData);
    }

    #[test]
    fn albedo_or_normal_alone_is_unlit_and_never_borrows_their_sizes() {
        for series in [
            vec![Series::Albedo, Series::Depth, Series::Mask],
            vec![Series::Normal, Series::Depth, Series::Mask],
            vec![Series::Depth, Series::Mask],
        ] {
            let p = packed(series, &[("albedo-b00-02.ivf", 1), ("normal-b00-02.ivf", 2), ("view-b00-02.ivf", 3)]);
            assert!(!p.lit());
            let (seen, _) = refuse("x", Block { row: 0, column: 2 }, &p, io::ErrorKind::TimedOut);
            assert_eq!(seen, vec![("/h/x/view-b00-02.ivf".to_string(), Some(3))]);
        }
    }

    #[test]
    fn entries_of_other_blocks_do_not_declare_a_missing_size() {
        let p = packed(
            vec![Series::View, Series::Depth, Series::Mask],
            &[("view-b01-02.ivf", 5), ("view-b00-01.ivf", 6), ("depth-b00-02.ivf", 0)],
        );
        let (seen, err) = refuse("p", Block { row: 0, column: 2 }, &p, io::ErrorKind::ConnectionReset);
        assert_eq!(seen, vec![("/h/p/view-b00-02.ivf".to_string(), None)]);
        assert_eq!(err.downcast_ref::<io::Error>().map(io::Error::kind), Some(io::ErrorKind::ConnectionReset));
    }
}
