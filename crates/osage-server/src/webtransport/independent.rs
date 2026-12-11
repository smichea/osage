// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use std::{collections::HashMap, sync::Arc};

use anyhow::{Result, anyhow};
use osage_proto::{
    framing::{MAX_FRAME, frame},
    v0::{IndependentComponent, ServerMessage, server_message::Message},
};
use prost::Message as _;
use tokio::sync::{OwnedSemaphorePermit, Semaphore, mpsc};
use wtransport::{Connection, VarInt};

struct Item {
    update: IndependentComponent,
    dequeued_us: Option<u64>,
    _bytes: OwnedSemaphorePermit,
}

pub(super) struct Lane {
    types: Vec<u32>,
    enters: HashMap<u64, u64>,
    enter: u64,
    sequence: u64,
    queue: mpsc::Sender<Item>,
    budget: Arc<Semaphore>,
}

impl Lane {
    pub(super) fn start(connection: Connection, session: u64, types: Vec<u32>, trace_type: Option<u32>) -> Self {
        let (queue, rx) = mpsc::channel(128);
        tokio::spawn(async move {
            if let Err(error) = write(&connection, session, rx, trace_type).await {
                tracing::debug!(%error, session, "independent stream ended");
                connection.close(VarInt::from_u32(1), b"independent stream failed");
            }
        });
        Self {
            types,
            enters: HashMap::new(),
            enter: 0,
            sequence: 0,
            queue,
            budget: Arc::new(Semaphore::new(MAX_FRAME)),
        }
    }

    pub(super) fn route(&mut self, message: &mut ServerMessage, dequeued_us: Option<u64>) -> Result<bool> {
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
                let Some(&enter) = self.enters.get(&change.entity) else { return Ok(true) };
                self.sequence = self.sequence.checked_add(1).ok_or_else(|| anyhow!("independent ordinal exhausted"))?;
                let Some(Message::ComponentChanged(change)) = message.message.take() else { unreachable!() };
                let update = IndependentComponent { enter, sequence: self.sequence, change: Some(change) };
                let size = u32::try_from(update.encoded_len())?;
                let permit = self.budget.clone().try_acquire_many_owned(size)?;
                self.queue
                    .try_send(Item { update, dequeued_us, _bytes: permit })
                    .map_err(|_| anyhow!("independent writer unavailable"))?;
                return Ok(true);
            }
            _ => {}
        }
        Ok(false)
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
    while let Some(item) = rx.recv().await {
        let bytes = frame(&item.update);
        let change = item.update.change.as_ref().expect("complete independent update");
        let traced = change.component.as_ref().filter(|c| Some(c.r#type) == trace_type && !change.removed);
        let before_us = traced.map(|_| crate::now_us());
        let result = stream.write_all(&bytes).await;
        let end = offset + bytes.len() as u64;
        if let (Some(c), Some(before_us), Some(dequeued_us)) = (traced, before_us, item.dequeued_us) {
            let after_us = crate::now_us();
            tracing::trace!(target: "osage_stream_write", session, stream=stream.id().into_u64(), lane="independent",
                peer=%connection.remote_address(), entity=change.entity, kind="change", digest=%crate::gateway::component_digest(&c.value),
                start=offset, end, frame_digest=%crate::gateway::component_digest(&bytes),
                dequeued_us,before_us,after_us,accepted=result.is_ok());
        }
        result?;
        offset = end;
    }
    stream.finish().await?;
    Ok(())
}
