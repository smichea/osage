// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use std::{collections::HashMap, sync::Arc, time::Duration};

use crate::{IndependentPairing, PublicationPart};

use anyhow::{Result, anyhow};
use osage_proto::{
    framing::{MAX_FRAME, frame},
    v0::{IndependentComponent, ServerMessage, server_message::Message},
};
use osage_region_link::TickPart;
use prost::Message as _;
use tokio::sync::{OwnedSemaphorePermit, Semaphore, mpsc};
use wtransport::{Connection, VarInt};

struct Item {
    update: IndependentComponent,
    dequeued_us: Option<u64>,
    lifecycle: u64,
    part: Option<PublicationPart>,
    timed: bool,
    second: Option<Box<Item>>,
    _bytes: OwnedSemaphorePermit,
}

pub(super) struct Lane {
    types: Vec<u32>,
    enters: HashMap<u64, u64>,
    enter: u64,
    sequence: u64,
    queue: mpsc::Sender<Item>,
    budget: Arc<Semaphore>,
    pairing: Option<(u32, IndependentPairing, bool)>,
    lifecycle: u64,
    pending: Option<(u64, Item)>,
    writer: tokio::task::JoinHandle<()>,
}

impl Lane {
    pub(super) fn start(
        connection: Connection,
        session: u64,
        types: Vec<u32>,
        trace_type: Option<u32>,
        pairing: Option<(u32, IndependentPairing, bool)>,
    ) -> Self {
        let (queue, rx) = mpsc::channel(128);
        let writer = tokio::spawn(async move {
            if let Err(error) = write(&connection, session, rx, trace_type).await {
                tracing::debug!(%error, session, "independent stream ended");
                connection.close(VarInt::from_u32(1), b"independent stream failed");
            }
        });
        Self {
            pairing: pairing.filter(|(id, _, _)| types.contains(id)),
            lifecycle: 0,
            pending: None,
            writer,
            types,
            enters: HashMap::new(),
            enter: 0,
            sequence: 0,
            queue,
            budget: Arc::new(Semaphore::new(MAX_FRAME)),
        }
    }

    pub(super) fn flush_group(&mut self) -> Result<()> {
        if let Some((_, first)) = self.pending.take() {
            self.queue.try_send(first).map_err(|_| anyhow!("independent writer unavailable"))?;
        }
        Ok(())
    }

    pub(super) async fn finish(mut self) {
        if let Some((_, first)) = self.pending.take() {
            let _ = self.queue.send(first).await;
        }
        drop(self.queue);
        let _ = self.writer.await;
    }

    pub(super) fn route(
        &mut self,
        message: &mut ServerMessage,
        dequeued_us: Option<u64>,
        mark: Option<TickPart>,
    ) -> Result<bool> {
        if self.pairing.is_some() && matches!(message.message, Some(Message::EntityEnter(_) | Message::EntityLeave(_)))
        {
            self.lifecycle = self.lifecycle.checked_add(1).ok_or_else(|| anyhow!("lifecycle ordinal exhausted"))?;
        }
        match message.message.as_ref() {
            Some(Message::EntityEnter(entry)) => {
                self.enter = self.enter.checked_add(1).ok_or_else(|| anyhow!("entry ordinal exhausted"))?;
                self.enters.insert(entry.entity, self.enter);
            }
            Some(Message::EntityLeave(leave)) => {
                self.enters.remove(&leave.entity);
            }
            Some(Message::ComponentChanged(change))
                if change.component.as_ref().is_some_and(|c| self.types.contains(&c.r#type)) =>
            {
                // No component delivery is legal on this lane before an Enter or after a Leave.
                let Some(&enter) = self.enters.get(&change.entity) else {
                    self.flush_group()?;
                    return Ok(true);
                };
                self.sequence = self.sequence.checked_add(1).ok_or_else(|| anyhow!("independent ordinal exhausted"))?;
                let Some(Message::ComponentChanged(change)) = message.message.take() else { unreachable!() };
                let part = self.pairing.and_then(|(id, rule, _)| {
                    change
                        .component
                        .as_ref()
                        .filter(|c| !change.removed && c.r#type == id)
                        .and_then(|c| (rule.identify)(&c.value))
                });
                let update = IndependentComponent { enter, sequence: self.sequence, change: Some(change) };
                let size = u32::try_from(update.encoded_len())?;
                let permit = self.budget.clone().try_acquire_many_owned(size)?;
                let item = Item {
                    update,
                    dequeued_us,
                    lifecycle: self.lifecycle,
                    part,
                    _bytes: permit,
                    timed: self.pairing.is_some_and(|(_, _, timed)| timed),
                    second: None,
                };
                let item = match mark {
                    Some(TickPart::First(tick))
                        if !item.timed && matches!(item.part, Some(PublicationPart::First { .. })) =>
                    {
                        self.flush_group()?;
                        self.pending = Some((tick, item));
                        return Ok(true);
                    }
                    Some(TickPart::Second(tick))
                        if self
                            .pending
                            .as_ref()
                            .is_some_and(|(t, first)| *t == tick && same_publication(first, &item)) =>
                    {
                        let (_, mut first) = self.pending.take().expect("matched producer group");
                        first.second = Some(Box::new(item));
                        first
                    }
                    _ => {
                        self.flush_group()?;
                        item
                    }
                };
                self.queue.try_send(item).map_err(|_| anyhow!("independent writer unavailable"))?;
                return Ok(true);
            }
            _ => {}
        }
        self.flush_group()?;
        Ok(false)
    }
}

const GATHER_BUDGET: Duration = Duration::from_millis(1);

fn same_publication(a: &Item, b: &Item) -> bool {
    let Some(PublicationPart::First { epoch, revision }) = a.part else { return false };
    a.lifecycle == b.lifecycle
        && b.part == Some(PublicationPart::Second { epoch, revision })
        && a.update.change.as_ref().map(|c| c.entity) != b.update.change.as_ref().map(|c| c.entity)
}

// Take at most the immediately following record. A mismatch must be processed first on the next pass.
async fn lookahead(rx: &mut mpsc::Receiver<Item>) -> (Option<Item>, &'static str) {
    match rx.try_recv() {
        Ok(item) => (Some(item), "ready"),
        Err(mpsc::error::TryRecvError::Disconnected) => (None, "closed"),
        Err(mpsc::error::TryRecvError::Empty) => match tokio::time::timeout(GATHER_BUDGET, rx.recv()).await {
            Ok(Some(item)) => (Some(item), "waited"),
            Ok(None) => (None, "closed"),
            Err(_) => (None, "expired"),
        },
    }
}

async fn write(
    connection: &Connection,
    session: u64,
    mut rx: mpsc::Receiver<Item>,
    trace_type: Option<u32>,
) -> Result<()> {
    let mut stream = connection.open_uni().await?.await?;
    let mut offset = 0_u64;
    let mut held = None;
    loop {
        let mut first = match held.take() {
            Some(item) => item,
            None => match rx.recv().await {
                Some(item) => item,
                None => break,
            },
        };
        let trace = trace_type.is_some();
        let gather_start_us = trace.then(crate::now_us);
        let mut lookup = "direct";
        let mut second = first.second.take().map(|item| *item);
        if second.is_some() {
            lookup = "tick_group";
        } else if first.timed && matches!(first.part, Some(PublicationPart::First { .. })) {
            let (next, how) = lookahead(&mut rx).await;
            lookup = how;
            if let Some(item) = next {
                if same_publication(&first, &item) { second = Some(item) } else { held = Some(item) }
            }
        }
        let gather_end_us = trace.then(crate::now_us);
        let mut bytes = frame(&first.update);
        let first_size = bytes.len();
        if let Some(item) = &second {
            item.update.encode_length_delimited(&mut bytes)?;
        }
        let call_start = offset;
        let call_end = offset + bytes.len() as u64;
        let before = trace.then(crate::now_us);
        let result = stream.write_all(&bytes).await;
        let after = trace.then(crate::now_us);
        if let (Some(before_us), Some(after_us)) = (before, after) {
            let entries = [(&first, &bytes[..first_size])];
            for (item, payload) in entries.into_iter().chain(second.as_ref().map(|s| (s, &bytes[first_size..]))) {
                let change = item.update.change.as_ref().expect("complete independent update");
                let end = offset + payload.len() as u64;
                if let Some(c) = change.component.as_ref().filter(|c| Some(c.r#type) == trace_type && !change.removed) {
                    tracing::trace!(target:"osage_stream_write",session,stream=stream.id().into_u64(),lane="independent",
                        peer=%connection.remote_address(),entity=change.entity,kind="change",digest=%crate::gateway::component_digest(&c.value),
                        start=offset,end,frame_digest=%crate::gateway::component_digest(payload),
                        dequeued_us=item.dequeued_us,before_us,after_us,accepted=result.is_ok(),
                        call_start,call_end,lookup,gather_start_us,gather_end_us);
                }
                offset = end;
            }
        }
        offset = call_end;
        result?;
    }
    stream.finish().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use osage_proto::v0::ComponentChanged;

    fn item(entity: u64, lifecycle: u64, part: PublicationPart) -> Item {
        Item {
            update: IndependentComponent {
                enter: 1,
                sequence: 1,
                change: Some(ComponentChanged { entity, ..Default::default() }),
            },
            dequeued_us: None,
            lifecycle,
            part: Some(part),
            timed: true,
            second: None,
            _bytes: Arc::new(Semaphore::new(1)).try_acquire_owned().unwrap(),
        }
    }

    #[test]
    fn pair_requires_distinct_entities_one_authority_revision_and_uninterrupted_admission() {
        let first = PublicationPart::First { epoch: 4, revision: 8 };
        let second = PublicationPart::Second { epoch: 4, revision: 8 };
        let a = item(21, 5, first);
        assert!(same_publication(&a, &item(33, 5, second)));
        assert!(!same_publication(&a, &item(21, 5, second)));
        assert!(!same_publication(&a, &item(33, 6, second)));
        assert!(!same_publication(&a, &item(33, 5, first)));
        assert!(!same_publication(&a, &item(33, 5, PublicationPart::Second { epoch: 3, revision: 8 })));
        assert!(!same_publication(&a, &item(33, 5, PublicationPart::Second { epoch: 4, revision: 7 })));
    }

    #[tokio::test]
    async fn lookahead_is_bounded_and_drains_queued_items_before_reporting_close() {
        let (tx, mut rx) = mpsc::channel(3);
        let (next, state) = lookahead(&mut rx).await;
        assert!(next.is_none());
        assert_eq!(state, "expired");
        for entity in [11, 12] {
            tx.send(item(entity, 2, PublicationPart::First { epoch: 4, revision: 8 })).await.unwrap();
        }
        drop(tx);
        for entity in [11, 12] {
            let (next, state) = lookahead(&mut rx).await;
            assert_eq!(state, "ready");
            assert_eq!(next.unwrap().update.change.unwrap().entity, entity);
        }
        let (next, state) = lookahead(&mut rx).await;
        assert!(next.is_none());
        assert_eq!(state, "closed");
    }

    #[tokio::test]
    async fn a_graceful_finish_writes_the_last_unpaired_record_to_the_peer() {
        exercise_graceful_finish(true).await;
    }

    #[tokio::test]
    async fn tick_groups_flush_across_reentry_and_finish_without_a_timer() {
        exercise_graceful_finish(false).await;
    }

    async fn exercise_graceful_finish(timed: bool) {
        use osage_proto::v0::{Component, EntityEnter, EntityLeave};
        use wtransport::{ClientConfig, Endpoint, Identity, ServerConfig};

        let identity = Identity::self_signed(["localhost", "127.0.0.1"]).unwrap();
        let fingerprint = identity.certificate_chain().as_slice()[0].hash();
        let server = Endpoint::server(
            ServerConfig::builder().with_bind_address("127.0.0.1:0".parse().unwrap()).with_identity(identity).build(),
        )
        .unwrap();
        let client = Endpoint::client(
            ClientConfig::builder().with_bind_default().with_server_certificate_hashes([fingerprint]).build(),
        )
        .unwrap();
        let url = format!("https://{}", server.local_addr().unwrap());
        let (host, peer) =
            tokio::join!(async { server.accept().await.await.unwrap().accept().await.unwrap() }, client.connect(&url));
        let peer = peer.unwrap();
        let ((), frames) = tokio::time::timeout(Duration::from_secs(5), async {
            tokio::join!(
                async {
                    let mut lane = Lane::start(
                        host,
                        1,
                        vec![7],
                        None,
                        Some((
                            7,
                            IndependentPairing {
                                component: "test.score",
                                identify: |v| match v[0] {
                                    1 => Some(PublicationPart::First { epoch: 1, revision: 1 }),
                                    2 => Some(PublicationPart::Second { epoch: 1, revision: 1 }),
                                    _ => Some(PublicationPart::First { epoch: 1, revision: 2 }),
                                },
                            },
                            timed,
                        )),
                    );
                    for id in [11, 22] {
                        let m = Message::EntityEnter(EntityEnter { entity: id, ..Default::default() });
                        assert!(!lane.route(&mut ServerMessage { message: Some(m) }, None, None).unwrap());
                    }
                    for (id, value) in [(11, 1), (22, 2), (11, 3)] {
                        if !timed && value == 2 {
                            assert!(lane.pending.is_some());
                            for event in [
                                Message::EntityLeave(EntityLeave { entity: 22, ..Default::default() }),
                                Message::EntityEnter(EntityEnter { entity: 22, ..Default::default() }),
                            ] {
                                assert!(!lane.route(&mut ServerMessage { message: Some(event) }, None, None).unwrap());
                            }
                            assert!(lane.pending.is_none());
                        }
                        let mark =
                            (!timed).then_some(if value == 2 { TickPart::Second(7) } else { TickPart::First(7) });
                        let m = Message::ComponentChanged(ComponentChanged {
                            entity: id,
                            component: Some(Component { r#type: 7, value: vec![value] }),
                            removed: false,
                            projects_transform: false,
                        });
                        assert!(lane.route(&mut ServerMessage { message: Some(m) }, None, mark).unwrap());
                    }
                    lane.finish().await;
                },
                async {
                    let mut stream = peer.accept_uni().await.unwrap();
                    let mut data = Vec::new();
                    let mut buf = [0; 64];
                    while let Some(n) = stream.read(&mut buf).await.unwrap() {
                        data.extend_from_slice(&buf[..n]);
                    }
                    let mut values = Vec::new();
                    let mut slice = data.as_slice();
                    while !slice.is_empty() {
                        let frame = IndependentComponent::decode_length_delimited(&mut slice).unwrap();
                        let c = frame.change.unwrap();
                        values.push((frame.sequence, frame.enter, c.entity, c.component.unwrap().value[0]));
                    }
                    values
                }
            )
        })
        .await
        .unwrap();
        assert_eq!(frames, [(1, 1, 11, 1), (2, if timed { 2 } else { 3 }, 22, 2), (3, 1, 11, 3)]);
    }
}
