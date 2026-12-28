// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Replication gateway: authenticates clients, issues agent delegations and
//! relays messages between sessions and the region (ADR-0001 §2), only
//! through the region's link (`osage-region-link`, D-037). The transports —
//! [`crate::websocket`] and [`crate::webtransport`] — hand it decoded client
//! messages and carry its server messages.

use std::{
    collections::HashMap,
    net::TcpListener as StdTcpListener,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use anyhow::{Result, anyhow};
use crossbeam_channel::Sender;
use osage_credentials::{DelegatedRole, DelegationKey};
use osage_proto::{
    PROTOCOL_VERSION,
    actions::{DELEGATE_AGENT, DELEGATE_BRIDGE},
    v0::{
        ActionRequest, ActionResult, ActionStatus, AssuranceLevel, ClientMessage, Goodbye, GoodbyeReason, SchemaBundle,
        ServerMessage, SessionIdentity, SourceOffer, Welcome, WorldDescriptor, client_message, server_message,
    },
};
use osage_region_link::{Delivery, GatewayEnd, Member, Router, ToGateway, ToRegion};
use sha2::{Digest, Sha256};
use tokio::{
    net::TcpListener,
    sync::mpsc::{Receiver, UnboundedReceiver},
    task::JoinHandle,
    time::timeout,
};

use crate::{
    Config,
    identity::{Identity, Refusal, Registry, SessionKind, credential_level, privileges},
    now_us,
    outbox::{Outbox, Outgoing},
    websocket, webtransport,
};

pub(crate) const HELLO_TIMEOUT: Duration = Duration::from_secs(5);
/// Client messages a session buffers before its transport waits.
pub(crate) const INBOX: usize = 256;
/// How long the last server messages (e.g. a refusal) may take to leave.
const FLUSH_TIMEOUT: Duration = Duration::from_secs(2);
const DELEGATION_LIFETIME: Duration = Duration::from_secs(3600);

/// Both offsets are exclusive, measured from the first Welcome byte on this socket.
#[derive(Clone, Copy, Default)]
pub(crate) struct WriteBounds {
    pub(crate) accepted_end: u64,
    pub(crate) offered_end: u64,
}

pub(crate) type WriteProgress = Arc<Mutex<WriteBounds>>;

#[derive(Default)]
struct Routes {
    router: Router<Delivery>,
    // Only WebTransport sessions with the write trace enabled register an entry.
    writers: HashMap<u64, WriteProgress>,
}

/// Keep the primary component for snapshots and independent records. The
/// optional second component contributes only full game-stream changes.
#[derive(Clone, Copy)]
pub(crate) struct PublicTrace {
    pub(crate) primary: u32,
    extra_change: Option<u32>,
}

pub(crate) struct Gateway {
    pub(crate) config: Config,
    region: Sender<ToRegion>,
    /// Where the region's messages go: shared by the sessions, which open
    /// their routes, and the task that delivers ([`route`]).
    routes: Mutex<Routes>,
    /// What the region said of its world when it was ready.
    scoped: bool,
    schemas: SchemaBundle,
    pub(crate) traced_component: Option<PublicTrace>,
    synchronous_trace: bool,
    tick_hz: u32,
    next_session: AtomicU64,
    next_delegation: AtomicU64,
    pub(crate) delegations: DelegationKey,
    pub(crate) registry: Registry,
    /// What the WebSocket host announces of the WebTransport endpoint.
    pub(crate) webtransport: Option<webtransport::Advert>,
}

/// Serves sessions on `listener` for the region at the other end of `link`,
/// once it says it is ready.
pub async fn serve(listener: StdTcpListener, config: Config, link: GatewayEnd) -> Result<()> {
    let GatewayEnd { to_region, mut from_region } = link;
    let (schemas, tick_hz, scoped) = match from_region.recv().await {
        Some(ToGateway::Ready { schemas, tick_hz }) => (schemas, tick_hz, false),
        Some(ToGateway::ReadySpatial { schemas, tick_hz }) => (schemas, tick_hz, true),
        Some(_) => return Err(anyhow!("the region spoke before it was ready")),
        None => return Err(anyhow!("the region stopped before it was ready")),
    };
    // This diagnostic measures acceptance by a public FIFO. Scoped queues have their own coalescing/overload rules.
    let trace_id = |name: String| {
        if scoped {
            return Err(anyhow!("public component tracing requires public replication"));
        }
        schemas
            .types
            .iter()
            .find(|ty| ty.name == name && !ty.volatile)
            .map(|ty| ty.id)
            .ok_or_else(|| anyhow!("unknown reliable component for publication trace: {name}"))
    };
    let primary = std::env::var("OSAGE_TRACE_PUBLIC_COMPONENT").ok().map(trace_id).transpose()?;
    let extra_change = std::env::var("OSAGE_TRACE_PUBLIC_CHANGE").ok().map(trace_id).transpose()?;
    if extra_change.is_some() && (primary.is_none() || primary == extra_change) {
        return Err(anyhow!("additional change tracing requires a distinct primary component"));
    }
    let traced_component = primary.map(|primary| PublicTrace { primary, extra_change });
    let listener = TcpListener::from_std(listener)?;
    let endpoint = match &config.webtransport {
        Some(webtransport) => Some(webtransport::bind(webtransport).await?),
        None => None,
    };
    let gateway = Arc::new(Gateway {
        delegations: DelegationKey::new(&config.world_name, &config.delegation_secret),
        config,
        region: to_region,
        routes: Mutex::default(),
        scoped,
        traced_component,
        synchronous_trace: std::env::var_os("OSAGE_SYNC_PUBLICATION_TRACE").is_some(),
        schemas,
        tick_hz,
        next_session: AtomicU64::new(1),
        next_delegation: AtomicU64::new(1),
        registry: Registry::default(),
        webtransport: endpoint.as_ref().map(|(_, advert)| advert.clone()),
    });
    if let Some((endpoint, _)) = endpoint {
        tokio::spawn(webtransport::serve(endpoint, gateway.clone()));
    }
    tracing::info!(address = %listener.local_addr()?, "gateway listening (WebSocket)");
    tokio::select! {
        result = websocket::serve(listener, gateway.clone()) => result,
        () = route(gateway.clone(), from_region) => Err(anyhow!("region link closed")),
    }
}

/// Carries what the region sends to the sessions, in order.
async fn route(gateway: Arc<Gateway>, mut from_region: UnboundedReceiver<ToGateway>) {
    let mut dispatch = 0_u64;
    while let Some(message) = from_region.recv().await {
        if matches!(message, ToGateway::SendPair { .. }) {
            // One addressed region dispatch, individually indexed by the recipient outbox.
            let received_us = now_us();
            let mut routes = gateway.routes.lock().expect("router");
            let locked_us = now_us();
            let Routes { router, writers } = &mut *routes;
            router.deliver_with(message, |session, sink, value| {
                let score = match &value {
                    Delivery::TickPart { message, .. } => {
                        gateway.traced_component.and_then(|id| publication(message, id))
                    }
                    _ => None,
                };
                let Some((entity, kind, bytes)) = score else {
                    sink(value);
                    return;
                };
                dispatch += 1;
                let digest = component_digest(bytes);
                let bounds = writers.get(&session).map(|w| w.lock().expect("writer bounds"));
                let before_us = now_us();
                let accepted = sink(value);
                let after_us = now_us();
                tracing::trace!(target: "osage_publication", dispatch, session, entity, kind, %digest,
                    before_us, after_us, accepted,
                    accepted_end = bounds.as_ref().map(|b| b.accepted_end),
                    offered_end = bounds.as_ref().map(|b| b.offered_end));
                tracing::trace!(target: "osage_publication_batch", dispatch, entity, kind, %digest, count = 1,
                    received_us, locked_us, delivered_us = after_us, synchronous = true);
            });
            continue;
        }
        let raw = match &message {
            ToGateway::Send { message, .. } | ToGateway::Broadcast { message } => Some(message),
            _ => None,
        };
        let Some((entity, kind, bytes)) = gateway.traced_component.and_then(|id| publication(raw?, id)) else {
            let mut routes = gateway.routes.lock().expect("router");
            if let ToGateway::Left { session } = &message {
                routes.writers.remove(session);
            }
            routes.router.deliver(message);
            continue;
        };
        dispatch += 1;
        let received_us = now_us();
        let digest = component_digest(bytes);
        let mut routes = gateway.routes.lock().expect("router");
        let Routes { router, writers } = &mut *routes;
        let locked_us = now_us();
        // Each router operation calls at most one sink per open route. A batch cannot outlive this dispatch.
        let mut stamps = Vec::with_capacity(router.len());
        let emit = |(session, before_us, after_us, accepted, bounds): (u64, u64, u64, bool, Option<WriteBounds>)| {
            tracing::trace!(target: "osage_publication", dispatch, session, entity, kind, %digest, before_us, after_us, accepted,
                accepted_end = bounds.map(|b| b.accepted_end), offered_end = bounds.map(|b| b.offered_end));
        };
        let mut count = 0;
        router.deliver_with(message, |session, sink, value| {
            // Keep these bounds valid across the enqueue. A write already in flight may accept
            // any prefix up to offered_end while the writer waits to publish its completion.
            let bounds = writers.get(&session).map(|w| w.lock().expect("writer bounds"));
            let before_us = now_us();
            let accepted = sink(value);
            let stamp = (session, before_us, now_us(), accepted, bounds.as_deref().copied());
            drop(bounds);
            count += 1;
            if gateway.synchronous_trace {
                emit(stamp);
            } else {
                stamps.push(stamp);
            }
        });
        let delivered_us = now_us();
        drop(routes);
        for stamp in stamps {
            emit(stamp);
        }
        tracing::trace!(target: "osage_publication_batch", dispatch, entity, kind, %digest, count,
            received_us, locked_us, delivered_us, synchronous = gateway.synchronous_trace);
    }
}

/// A public component has the same bytes for every recipient. Hash it once before taking the route lock.
pub(crate) fn publication(message: &ServerMessage, trace: PublicTrace) -> Option<(u64, &'static str, &[u8])> {
    let (entity, kind, component) = match message.message.as_ref()? {
        server_message::Message::EntityEnter(e) => {
            (e.entity, "enter", e.components.iter().find(|c| c.r#type == trace.primary)?)
        }
        server_message::Message::ComponentChanged(c) if !c.removed => (
            c.entity,
            "change",
            c.component.as_ref().filter(|c| c.r#type == trace.primary || Some(c.r#type) == trace.extra_change)?,
        ),
        _ => return None,
    };
    Some((entity, kind, component.value.as_slice()))
}

pub(crate) fn component_digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

impl Gateway {
    pub(crate) fn independent_pairing(&self) -> Option<(u32, crate::IndependentPairing, bool)> {
        let hint = self.config.independent_pairing.or(self.config.independent_tick_group)?;
        let t = self.schemas.types.iter().find(|t| t.name == hint.component && !t.volatile)?;
        Some((t.id, hint, self.config.independent_tick_group.is_none()))
    }

    pub(crate) fn outbox(&self) -> (Outbox, Outgoing) {
        crate::outbox::channel(self.scoped)
    }

    /// Runs a session with a transport's two pumps: `reader` feeds `incoming`
    /// until the connection ends; `writer` drains `out`'s receiver.
    pub(crate) async fn run(
        &self,
        transport: &'static str,
        incoming: Receiver<ClientMessage>,
        out: Outbox,
        reader: JoinHandle<()>,
        mut writer: JoinHandle<()>,
        progress: Option<WriteProgress>,
    ) -> Result<()> {
        let result = self.session(transport, incoming, out, progress, reader.id()).await;
        reader.abort();
        if timeout(FLUSH_TIMEOUT, &mut writer).await.is_err() {
            writer.abort();
        }
        result
    }

    /// One session, whatever its transport: `incoming` ends when the
    /// connection does (or sends a malformed frame); `out` is carried to the
    /// client until every sender — this session's and the region's — is gone.
    async fn session(
        &self,
        transport: &'static str,
        mut incoming: Receiver<ClientMessage>,
        out: Outbox,
        progress: Option<WriteProgress>,
        reader_task: tokio::task::Id,
    ) -> Result<()> {
        let hello = match timeout(HELLO_TIMEOUT, incoming.recv()).await? {
            Some(ClientMessage { message: Some(client_message::Message::Hello(hello)) }) => hello,
            Some(_) => return Err(anyhow!("first client message must be Hello")),
            None => return Err(anyhow!("connection closed before Hello")),
        };

        let session = self.next_session.fetch_add(1, Ordering::Relaxed);
        let admitted = if hello.protocol_versions.iter().any(|v| v == PROTOCOL_VERSION) {
            self.authenticate(session, &hello).and_then(|identity| self.registry.admit(&self.config, identity))
        } else {
            Err(Refusal(GoodbyeReason::Version, format!("this gateway speaks {PROTOCOL_VERSION}")))
        };
        let admission = match admitted {
            Ok(admission) => admission,
            Err(Refusal(reason, detail)) => {
                tracing::info!(session, ?reason, %detail, "session refused");
                out.send(Delivery::automatic(goodbye(reason, detail)))?;
                return Ok(());
            }
        };
        let identity = admission.identity().clone();

        let welcome = self.welcome(session, &identity, hello.capabilities.as_ref(), transport);
        let projection = match &welcome.message {
            Some(server_message::Message::Welcome(w)) => w.projected_transform_source,
            _ => unreachable!(),
        };
        let tick_group_component = self.config.independent_tick_group.and_then(|_| {
            let Some(server_message::Message::Welcome(w)) = &welcome.message else { return None };
            let (id, _, _) = self.independent_pairing()?;
            (w.independent_components.as_slice() == [id]).then_some(id)
        });
        let queue_probe = crate::mirror_timing::Probe::welcome(&welcome);
        out.send(Delivery::automatic(welcome))?;
        let snapshot_tick_floor = hello.capabilities.as_ref().is_some_and(|caps| caps.snapshot_tick_floor);
        let member = Member {
            tick_group_component,
            projected_transform_source: projection,
            state_identity_defaults: hello.capabilities.as_ref().is_some_and(|c| c.state_identity_defaults),
            snapshot_tick_floor,
            kind: identity.kind,
            role: hello.role(),
            persistent_identity: identity.level >= AssuranceLevel::A1,
            controller: identity.controller(),
            owner: identity.responsible.clone().unwrap_or_default(),
        };
        // The route first: the region may answer as soon as it hears of the session.
        let route = out.clone();
        {
            let mut routes = self.routes.lock().expect("router");
            if let Some(progress) = progress {
                routes.writers.insert(session, progress);
            }
            let projection = std::cell::RefCell::new(crate::mirror_projection::Route::new(projection));
            routes.router.open_with_checked_sink(session, snapshot_tick_floor, move |mut message| {
                crate::mirror_projection::trace_selection(session, &message);
                projection.borrow_mut().prepare(&mut message);
                if let Some(stamp) = queue_probe.as_ref().and_then(|p| p.stamp(&message)) {
                    let before = crate::now_us();
                    let sent = route.send(message).is_ok();
                    stamp.record(if sent { "offer" } else { "failed" }, before, crate::now_us());
                    return sent;
                }
                route.send(message).is_ok()
            });
        }
        self.region.send(ToRegion::Join { session, member })?;
        tracing::info!(session, who = %identity.per_world_id, client = ?hello.client, transport, "session joined");

        // Whatever ends the connection — Goodbye, close, network error or a
        // malformed frame — the region is told the session left.
        loop {
            let message = tokio::select! {
                biased;
                _ = out.overloaded() => {
                    tracing::warn!(session, transport, "ending overloaded scoped session");
                    break;
                },
                message = incoming.recv() => match message {Some(message)=>message,None=>break},
            };
            match message.message {
                Some(client_message::Message::Goodbye(_)) => break,
                Some(client_message::Message::ActionRequest(request))
                    if [DELEGATE_AGENT, DELEGATE_BRIDGE].contains(&request.action.as_str()) =>
                {
                    self.delegate(&identity, &request, &out);
                }
                Some(message) => {
                    if let client_message::Message::Intent(intent) = &message {
                        tracing::trace!(
                            target: "osage_input_timing", stage = "gateway", session,
                            actor = intent.entity, last = intent.sequence
                        );
                    }
                    // Keep formatting and writing the event outside the timed send. A local
                    // receiver may already have consumed the action when send returns.
                    let timing = match &message {
                        client_message::Message::ActionRequest(request) if tracing::enabled!(target: "osage_action_timing", tracing::Level::TRACE) => {
                            Some((request.request_id, request.target, crate::action_trace_us(), crate::now_us()))
                        }
                        _ => None,
                    };
                    self.region.send(ToRegion::Client { session, message })?;
                    if let Some((request_id, actor, monotonic_us, unix_us)) = timing {
                        let sent_us = crate::now_us();
                        tracing::trace!(target: "osage_action_timing", stage="gateway", pid=std::process::id(),
                            monotonic_us, unix_us, sent_us, session, request_id, actor, transport, reader_task=%reader_task);
                    }
                }
                None => {}
            }
        }

        self.region.send(ToRegion::Leave { session })?;
        out.report(session);
        drop(admission);
        tracing::info!(session, "session left");
        Ok(())
    }

    /// Issues a delegation to a human: for one agent (needs `run_agents`, A2
    /// by default) or for one device bridge (needs an account, A1).
    fn delegate(&self, identity: &Identity, request: &ActionRequest, out: &Outbox) {
        let mut result = ActionResult { request_id: request.request_id, ..Default::default() };
        let (role, prefix, allowed, requirement) = if request.action == DELEGATE_AGENT {
            let allowed = privileges(identity.level).iter().any(|p| p == "run_agents");
            (DelegatedRole::Agent, "agent", allowed, "running agents requires the run_agents privilege (A2 by default)")
        } else {
            (
                DelegatedRole::Bridge,
                "bridge",
                identity.level >= AssuranceLevel::A1,
                "bridging devices requires an account (A1)",
            )
        };
        match credential_level(identity.level) {
            Some(level) if allowed && identity.kind == SessionKind::Human => {
                let holder = format!(
                    "{prefix}-{}.{}",
                    self.next_delegation.fetch_add(1, Ordering::Relaxed),
                    identity.per_world_id
                );
                match self.delegations.issue(role, &holder, &identity.per_world_id, level, DELEGATION_LIFETIME) {
                    Ok(token) => {
                        result.status = ActionStatus::Ok.into();
                        result.result = token.into_bytes();
                    }
                    Err(error) => {
                        result.status = ActionStatus::Failed.into();
                        result.reason = error.to_string();
                    }
                }
            }
            _ => {
                result.status = ActionStatus::Rejected.into();
                result.reason = requirement.to_owned();
            }
        }
        let _ = out
            .send(Delivery::automatic(ServerMessage { message: Some(server_message::Message::ActionResult(result)) }));
    }

    fn welcome(
        &self,
        session: u64,
        identity: &Identity,
        caps: Option<&osage_proto::v0::Capabilities>,
        transport: &str,
    ) -> ServerMessage {
        let independent_components: Vec<u32> = self
            .schemas
            .types
            .iter()
            .filter(|t| {
                transport == "webtransport"
                    && !t.volatile
                    && caps.is_some_and(|c| c.independent_components.contains(&t.name))
            })
            .map(|t| t.id)
            .collect();
        let mut suffix_components = osage_proto::suffix::negotiated(caps, &self.schemas);
        suffix_components.retain(|id| !independent_components.contains(id));
        let projected_transform_source = self
            .config
            .projected_transform_source
            .and_then(|source| {
                let caps = caps?;
                if !caps.snapshot_tick_floor || caps.projected_transform_source != source {
                    return None;
                }
                self.schemas
                    .types
                    .iter()
                    .find(|t| {
                        !t.volatile
                            && t.name == source
                            && !independent_components.contains(&t.id)
                            && !suffix_components.contains(&t.id)
                    })
                    .map(|t| t.id)
            })
            .unwrap_or(0);
        let world = WorldDescriptor {
            name: self.config.world_name.clone(),
            tick_rate_hz: self.tick_hz,
            content_base_url: self.config.content_base_url.clone(),
            source_offer: Some(SourceOffer {
                url: self.config.source_url.clone(),
                version: env!("CARGO_PKG_VERSION").to_owned(),
            }),
            earth_frame: self.config.earth_frame,
        };
        ServerMessage {
            message: Some(server_message::Message::Welcome(Welcome {
                protocol_version: PROTOCOL_VERSION.to_owned(),
                session_id: session,
                identity: Some(SessionIdentity {
                    per_world_id: identity.per_world_id.clone(),
                    level: identity.level.into(),
                    issuer: identity.issuer.clone(),
                    privileges: privileges(identity.level),
                }),
                server_time_us: now_us(),
                world: Some(world),
                suffix_components,
                independent_components,
                projected_transform_source,
                schemas: Some(self.schemas.clone()),
            })),
        }
    }
}

fn goodbye(reason: GoodbyeReason, detail: String) -> ServerMessage {
    ServerMessage { message: Some(server_message::Message::Goodbye(Goodbye { reason: reason.into(), detail })) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use osage_proto::v0::{Component, ComponentChanged, EntityEnter};

    #[test]
    fn extra_public_change_does_not_replace_the_primary_snapshot() {
        let primary = Component { r#type: 7, value: vec![1] };
        let extra = Component { r#type: 8, value: vec![2] };
        let trace = PublicTrace { primary: 7, extra_change: Some(8) };
        let entry = ServerMessage {
            message: Some(server_message::Message::EntityEnter(EntityEnter {
                entity: 42,
                components: vec![extra.clone(), primary.clone()],
                ..Default::default()
            })),
        };
        let change = |component, removed| ServerMessage {
            message: Some(server_message::Message::ComponentChanged(ComponentChanged {
                entity: 42,
                component: Some(component),
                removed,
                ..Default::default()
            })),
        };
        assert_eq!(publication(&entry, trace), Some((42, "enter", primary.value.as_slice())));
        assert_eq!(publication(&change(extra.clone(), false), trace), Some((42, "change", extra.value.as_slice())));
        assert_eq!(publication(&change(extra.clone(), true), trace), None);
        assert_eq!(publication(&change(extra, false), PublicTrace { extra_change: None, ..trace }), None);
    }
}
