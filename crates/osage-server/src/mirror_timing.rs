// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Optional measurement of a State packet or absolute mirror change crossing the gateway outbox.
use osage_proto::{
    components::TimedTransform,
    v0::{ServerMessage, server_message::Message},
};
use osage_region_link::Delivery;
use prost::Message as _;

pub(super) struct Probe {
    session: u64,
    source: u32,
}

pub(super) struct Stamp {
    session: u64,
    entity: u64,
    tick: u64,
    prepared_us: u64,
    lane: &'static str,
}

impl Probe {
    pub(super) fn welcome(packet: &ServerMessage) -> Option<Self> {
        if !tracing::enabled!(target:"osage_mirror_queue", tracing::Level::TRACE) {
            return None;
        }
        let Message::Welcome(w) = packet.message.as_ref()? else {
            return None;
        };
        let name = std::env::var("OSAGE_TRACE_MIRROR_SOURCE").ok()?;
        let source = w.schemas.as_ref()?.types.iter().find(|ty| ty.name == name && !ty.volatile)?.id;
        Some(Self { session: w.session_id, source })
    }

    pub(super) fn stamp(&self, d: &Delivery) -> Option<Stamp> {
        let (entity, tick, prepared_us, lane) = match d {
            Delivery::Automatic(p) | Delivery::TickPart { message: p, .. } => match p.message.as_ref()? {
                Message::State(s) => (0, s.tick, s.server_time_us, "state"),
                Message::ComponentChanged(c) if !c.removed && c.component.as_ref()?.r#type == self.source => {
                    let timed = TimedTransform::decode(c.component.as_ref()?.value.as_slice()).ok()?;
                    (c.entity, timed.tick, 0, "display")
                }
                _ => return None,
            },
            Delivery::ReliableState(s) => (0, s.tick, s.server_time_us, "state"),
        };
        Some(Stamp { session: self.session, entity, tick, prepared_us, lane })
    }
}

impl Stamp {
    pub(super) fn record(self, stage: &str, before: u64, after: u64) {
        tracing::trace!(target:"osage_mirror_queue",stage,session=self.session,lane=self.lane,entity=self.entity,
            tick=self.tick,prepared_us=self.prepared_us,before_us=before,after_us=after);
    }
}
