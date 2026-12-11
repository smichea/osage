// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Single-solver observation of one assigned pair of Paris walkers on a shared clock.
pub(crate) mod runtime;
#[cfg(test)]
mod tests;

use crate::{
    handoff::WalkerCoordinator,
    journal::{JournalFile, lock_file},
};
use bevy::prelude::Resource;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, VecDeque},
    fs::File,
    io,
    path::PathBuf,
    sync::Arc,
};

const MAX_PENDING: usize = 128;
const MAX_EVENTS: usize = 32;
const OVERFLOW: &str = "contact observation window full";
fn initial_epoch() -> u64 {
    1
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}
fn waiting() -> io::Error {
    io::Error::new(io::ErrorKind::WouldBlock, "contact awaiting both owners' observations")
}
fn named(name: &str) -> bool {
    (1..=64).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

#[derive(Serialize, Deserialize, PartialEq, Eq)]
enum Format {
    #[serde(rename = "osage-paris-contact/1")]
    Pair,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
struct Binding {
    path: PathBuf,
    manifest: [u8; 32],
    ledger: PathBuf,
    clock: PathBuf,
}

#[derive(Serialize, Deserialize, Default)]
struct Member {
    generation: u64,
    resumed: bool,
    #[serde(default)]
    lost_through: u64,
    #[serde(default)]
    lost_generation: u64,
}

#[derive(Serialize, Deserialize)]
struct Record {
    format: Format,
    binding: Binding,
    members: BTreeMap<String, Member>,
    pair: Option<Pair>,
}

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord, Debug)]
struct Stamp {
    tick: u64,
    substep: u8,
}
impl Stamp {
    fn new(tick: u64, substep: u8) -> io::Result<Self> {
        if tick == 0 || !(1..=2).contains(&substep) {
            return Err(invalid("invalid contact tick or substep"));
        }
        Ok(Self { tick, substep })
    }
    fn next(self) -> io::Result<Self> {
        if self.substep == 1 {
            Ok(Self { tick: self.tick, substep: 2 })
        } else {
            Self::new(self.tick.checked_add(1).ok_or_else(|| invalid("contact clock exhausted"))?, 1)
        }
    }
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
enum Evidence {
    Pose { namespace: [u8; 16], body_epoch: u64, feet: [f32; 3], velocity: [f32; 3], radius: f32 },
    Missing(String),
}

#[derive(Clone, Serialize, Deserialize)]
struct Observation {
    from: Stamp,
    through: Stamp,
    owner: String,
    generation: u64,
    evidence: Evidence,
}
#[derive(Serialize, Deserialize)]
struct Body {
    id: u64,
    owner: String,
    #[serde(default)]
    initial_owner: Option<String>,
    #[serde(default = "initial_epoch")]
    active_epoch: u64,
    #[serde(default)]
    active_since: u64,
    #[serde(default)]
    walker: Option<PathBuf>,
    body_epoch: u64,
    pending: VecDeque<Observation>,
    last: Option<Observation>,
}
impl Body {
    fn new(id: u64, owner: &str) -> Self {
        Self {
            id,
            owner: owner.into(),
            initial_owner: None,
            active_epoch: 1,
            active_since: 0,
            walker: None,
            body_epoch: 0,
            pending: VecDeque::new(),
            last: None,
        }
    }
    fn next(&self, first: Stamp) -> io::Result<Stamp> {
        self.pending.back().or(self.last.as_ref()).map_or(Ok(first), |r| r.through.next())
    }
    fn append(&mut self, first: Stamp, mut row: Observation) -> io::Result<bool> {
        let next = self.next(first)?;
        if row.from < next {
            let old =
                self.pending.iter().chain(self.last.iter()).find(|r| r.from <= row.from && row.through <= r.through);
            if old.is_some_and(|r| {
                (r.generation == row.generation && r.owner == row.owner && r.evidence == row.evidence)
                    || matches!(&r.evidence,Evidence::Missing(reason) if reason==OVERFLOW)
            }) {
                return Ok(false);
            }
            return Err(invalid("stale or conflicting contact observation"));
        }
        if row.from != next || row.through < row.from {
            return Err(invalid("gap in numbered contact observations"));
        }
        if let Evidence::Pose { body_epoch, .. } = &row.evidence {
            if *body_epoch == 0 || *body_epoch < self.body_epoch {
                return Err(invalid("stale walker owner epoch"));
            }
            self.body_epoch = *body_epoch;
        }
        if self.pending.len() >= MAX_PENDING {
            // Preserve every sealed pose; reserve one compressible interval
            // to acknowledge observations the bounded window cannot retain.
            row.evidence = Evidence::Missing(OVERFLOW.into());
        }
        if matches!(&row.evidence, Evidence::Missing(_))
            && let Some(back) = self.pending.back_mut()
            && back.evidence == row.evidence
            && (back.generation == row.generation && back.owner == row.owner
                || matches!(&row.evidence,Evidence::Missing(reason) if reason==OVERFLOW))
        {
            back.through = row.through;
            back.owner = row.owner;
            back.generation = row.generation;
            return Ok(true);
        }
        self.pending.push_back(row);
        Ok(true)
    }
    fn consume(&mut self, through: Stamp) -> io::Result<()> {
        let mut row = self.pending.pop_front().unwrap();
        if row.through > through {
            let mut tail = row.clone();
            tail.from = through.next()?;
            self.pending.push_front(tail);
        }
        row.through = through;
        self.last = Some(row);
        Ok(())
    }
}

pub(crate) struct Assignment {
    pub actors: [u64; 2],
    pub local: [bool; 2],
    pub solver: bool,
    pub first_tick: u64,
}

// Constructed only after the walker journal attests this actor and tick.
pub(crate) struct Authority {
    pub region: String,
    pub epoch: u64,
    actor: u64,
    tick: u64,
    walker: PathBuf,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct ContactEvent {
    pub event_id: String,
    pub episode_id: String,
    pub kind: String,
    pub tick: u64,
    pub substep: u8,
    pub revisions: [u64; 2],
    pub solver: String,
    pub solver_generation: u64,
    #[serde(default)]
    pub solver_epoch: u64,
    pub body_epochs: [u64; 2],
    pub generations: [u64; 2],
    #[serde(default)]
    pub owners: [String; 2],
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct ContactView {
    pub actors: [u64; 2],
    pub revisions: [u64; 2],
    pub phase: String,
    pub reason: String,
    pub inside: Option<bool>,
    pub episode_id: Option<String>,
    pub through_tick: u64,
    pub through_substep: u8,
    pub events: Vec<ContactEvent>,
}

#[derive(Serialize, Deserialize)]
struct Pair {
    first_tick: u64,
    bodies: [Body; 2],
    namespace: Option<[u8; 16]>,
    view: ContactView,
}
impl Pair {
    fn start(&self) -> Stamp {
        Stamp { tick: self.first_tick, substep: 1 }
    }
    fn solved(&self) -> Option<Stamp> {
        (self.view.through_tick != 0)
            .then_some(Stamp { tick: self.view.through_tick, substep: self.view.through_substep })
    }
    fn local(&self, actor: u64, region: &str) -> io::Result<usize> {
        self.bodies
            .iter()
            .position(|body| body.id == actor && body.owner == region)
            .ok_or_else(|| invalid("contact observation from unassigned owner"))
    }
    /// A restart declaration belongs to its author. Reconstruct only intervals
    /// for which that region actually owned the body; the live peer can still
    /// supply preceding observations even if the contact solver has moved.
    fn recover(&mut self, members: &BTreeMap<String, Member>) -> io::Result<bool> {
        let first = self.start();
        let mut changed = false;
        for body in &mut self.bodies {
            loop {
                let from = body.next(first)?;
                if !members.values().any(|m| m.lost_through >= from.tick) {
                    break;
                }
                let mut owner = body.owner.clone();
                let mut until = members[&owner].lost_through;
                if let Some(path) = &body.walker {
                    let at = |tick| WalkerCoordinator::owner_at(path.clone(), body.id, tick);
                    let key = match at(from.tick) {
                        Ok(v) => v,
                        Err(e) if e.kind() == io::ErrorKind::NotFound => {
                            // The last assigned participant can explicitly report loss after the walker left.
                            let status = WalkerCoordinator::status(path.clone())?;
                            if status["actor"].as_u64() != Some(body.id)
                                || status["ended_tick"].as_u64().is_none_or(|ended| ended > from.tick)
                            {
                                break;
                            }
                            json!({"owner":status["owner"],"epoch":status["epoch"]})
                        }
                        Err(e) => return Err(e),
                    };
                    owner = key["owner"].as_str().ok_or_else(|| invalid("unknown historical contact owner"))?.into();
                    until = members.get(&owner).map_or(0, |m| m.lost_through);
                    if until < from.tick {
                        break;
                    }
                    if key.get("tick").is_some() {
                        // Consecutive ticks in the same monotonic ownership epoch form one interval.
                        let mut lo = from.tick;
                        let mut hi = until;
                        while lo < hi {
                            let middle = lo + (hi - lo).div_ceil(2);
                            let same = match at(middle) {
                                Ok(v) => v["owner"] == key["owner"] && v["epoch"] == key["epoch"],
                                Err(e) if e.kind() == io::ErrorKind::NotFound => false,
                                Err(e) => return Err(e),
                            };
                            if same {
                                lo = middle;
                            } else {
                                hi = middle - 1;
                            }
                        }
                        until = lo;
                    }
                }
                if until < from.tick {
                    break;
                }
                body.append(
                    first,
                    Observation {
                        from,
                        through: Stamp::new(until, 2)?,
                        owner: owner.clone(),
                        generation: members[&owner].lost_generation,
                        evidence: Evidence::Missing("regional restart has no observation for this interval".into()),
                    },
                )?;
                changed = true;
            }
        }
        Ok(changed)
    }
    fn solve(&mut self, target: Stamp, solver: &str, generation: u64) -> io::Result<bool> {
        let mut changed = false;
        while self.solved().is_none_or(|s| s < target) {
            let [Some(low), Some(high)] = self.bodies.each_ref().map(|b| b.pending.front()) else { break };
            let next = self.solved().map_or(Ok(self.start()), Stamp::next)?;
            if low.from != next || high.from != next {
                return Err(invalid("contact samples do not have the same next substep"));
            }
            let through = low.through.min(high.through).min(target);
            let view = &mut self.view;
            match (&low.evidence, &high.evidence) {
                (
                    Evidence::Pose { namespace, feet: a, radius: ra, body_epoch: ea, .. },
                    Evidence::Pose { feet: b, radius: rb, body_epoch: eb, .. },
                ) => {
                    // Vertical centre segments run from feet + radius to feet + EYES - radius.
                    // Their closest points have equal height wherever the two segments overlap.
                    let vertical_gap = ((a[1] - b[1]).abs() - (crate::walk::EYES - ra - rb)).max(0.);
                    let distance = bevy::math::Vec3::new(a[0] - b[0], vertical_gap, a[2] - b[2]).length();
                    let inside = distance <= ra + rb;
                    let transition = match (view.inside, inside) {
                        (Some(false), true) => {
                            let ns = namespace.iter().map(|b| format!("{b:02x}")).collect::<String>();
                            view.episode_id = Some(format!(
                                "{ns}/{}/{}/{}/{}",
                                view.actors[0], view.actors[1], next.tick, next.substep
                            ));
                            Some("begin")
                        }
                        (Some(true), false) if view.episode_id.is_some() => Some("end"),
                        _ => None,
                    };
                    if let Some(kind) = transition {
                        let revision =
                            view.revisions[0].checked_add(1).ok_or_else(|| invalid("contact revision exhausted"))?;
                        view.revisions = [revision; 2];
                        let episode_id = view.episode_id.clone().unwrap();
                        let event = ContactEvent {
                            event_id: format!("{episode_id}/{kind}"),
                            episode_id,
                            kind: kind.into(),
                            tick: next.tick,
                            substep: next.substep,
                            revisions: view.revisions,
                            solver: solver.into(),
                            owners: [low.owner.clone(), high.owner.clone()],
                            solver_generation: generation,
                            solver_epoch: self.bodies[0].active_epoch,
                            body_epochs: [*ea, *eb],
                            generations: [low.generation, high.generation],
                        };
                        if view.events.len() == MAX_EVENTS {
                            view.events.remove(0);
                        }
                        view.events.push(event);
                        if !inside {
                            view.episode_id = None;
                        }
                    }
                    view.phase = "resolved".into();
                    view.reason.clear();
                    view.inside = Some(inside);
                }
                (Evidence::Missing(reason), _) | (_, Evidence::Missing(reason)) => {
                    view.phase = "unresolved".into();
                    view.reason = reason.clone();
                    view.inside = None;
                    view.episode_id = None;
                }
            }
            view.through_tick = through.tick;
            view.through_substep = through.substep;
            for body in &mut self.bodies {
                body.consume(through)?;
            }
            changed = true;
        }
        Ok(changed)
    }
}

#[derive(Clone, Resource)]
pub struct ContactStore {
    file: JournalFile,
    binding: Binding,
    region: String,
    generation: u64,
    _lease: Arc<File>,
}
fn read(file: &JournalFile) -> io::Result<Record> {
    let r: Record = file.read()?.ok_or_else(|| invalid("contact journal has not been initialized"))?;
    if r.binding.path != file.path() {
        return Err(invalid("contact journal was moved or copied"));
    }
    Ok(r)
}
impl ContactStore {
    pub fn open(
        path: PathBuf,
        region: String,
        manifest: [u8; 32],
        ledger: PathBuf,
        clock: PathBuf,
    ) -> io::Result<Self> {
        if !named(&region) {
            return Err(invalid("invalid contact region name"));
        }
        let file = JournalFile::shared(path)?;
        let binding = Binding {
            path: file.path().to_owned(),
            manifest,
            ledger: ledger.canonicalize()?,
            clock: clock.canonicalize()?,
        };
        let _txn = file.transaction()?;
        let mut r = file.read::<Record>()?.unwrap_or_else(|| Record {
            format: Format::Pair,
            binding: binding.clone(),
            members: BTreeMap::new(),
            pair: None,
        });
        if r.binding != binding {
            return Err(invalid("contact journal manifest, clock, ledger or location mismatch"));
        }
        let lease = lock_file(&file.member_path(&region))?;
        lease.try_lock().map_err(|e| io::Error::other(format!("contact region membership in use: {e}")))?;
        let m = r.members.entry(region.clone()).or_default();
        m.generation = m.generation.checked_add(1).ok_or_else(|| invalid("contact lease exhausted"))?;
        m.resumed = false;
        let generation = m.generation;
        file.save(&r)?;
        Ok(Self { file, binding, region, generation, _lease: Arc::new(lease) })
    }
    pub fn pair(
        path: PathBuf,
        actor_a: u64,
        region_a: &str,
        actor_b: u64,
        region_b: &str,
        first_tick: u64,
    ) -> io::Result<()> {
        if actor_a == actor_b || actor_a == 0 || actor_b == 0 || !named(region_a) || !named(region_b) || first_tick == 0
        {
            return Err(invalid("invalid contact pair"));
        }
        let mut selected = [(actor_a, region_a), (actor_b, region_b)];
        selected.sort_unstable_by_key(|v| v.0);
        let file = JournalFile::shared(path)?;
        let _txn = file.transaction()?;
        let mut r = read(&file)?;
        if let Some(p) = &r.pair {
            if p.first_tick == first_tick
                && p.bodies.each_ref().map(|b| (b.id, b.initial_owner.as_deref().unwrap_or(&b.owner))) == selected
            {
                return file.sync_directory();
            }
            return Err(invalid("different contact pair already assigned"));
        }
        let clock = std::fs::read_to_string(&r.binding.clock)?
            .trim()
            .parse::<u64>()
            .map_err(|_| invalid("invalid contact clock"))?;
        if first_tick <= clock {
            return Err(invalid("contact pair must start at a future tick"));
        }
        if selected.iter().any(|(_, region)| !r.members.contains_key(*region)) {
            return Err(invalid("unknown contact region"));
        }
        let actors = selected.map(|(id, _)| id);
        r.pair = Some(Pair {
            first_tick,
            bodies: selected.map(|(id, owner)| Body::new(id, owner)),
            namespace: None,
            view: ContactView {
                actors,
                revisions: [0; 2],
                phase: "waiting".into(),
                reason: String::new(),
                inside: None,
                episode_id: None,
                through_tick: 0,
                through_substep: 0,
                events: vec![],
            },
        });
        file.save(&r)
    }
    pub fn status(path: PathBuf) -> io::Result<Value> {
        let f = JournalFile::shared(path)?;
        let _txn = f.transaction()?;
        let r = read(&f)?;
        let Some(p) = r.pair else {
            return Ok(json!({"phase":"idle"}));
        };
        let mut v = serde_json::to_value(&p.view)?;
        v["observed_through"] = json!(p.bodies.each_ref().map(|b| b.pending.back().or(b.last.as_ref()).map(|row| {
            let epoch = if let Evidence::Pose { body_epoch, .. } = &row.evidence { Some(*body_epoch) } else { None };
            json!({"actor":b.id,"tick":row.through.tick,"substep":row.through.substep,
                "region":row.owner,"generation":row.generation,"body_epoch":epoch})
        })));
        v["first_tick"] = json!(p.first_tick);
        v["regions"] = json!(p.bodies.each_ref().map(|b| &b.owner));
        v["solver"] = json!(&p.bodies[0].owner);
        v["solver_epoch"] = json!(p.bodies[0].active_epoch);
        v["solver_generation"] = json!(r.members[&p.bodies[0].owner].generation);
        Ok(v)
    }
    fn fenced(&self) -> io::Result<Record> {
        let r = read(&self.file)?;
        if r.binding != self.binding || r.members.get(&self.region).is_none_or(|m| m.generation != self.generation) {
            return Err(invalid("retired contact region or changed journal binding"));
        }
        Ok(r)
    }
    pub(crate) fn assignment(&self, tick: u64) -> io::Result<Option<Assignment>> {
        let _txn = self.file.transaction()?;
        Ok(self.fenced()?.pair.filter(|p| tick >= p.first_tick).map(|p| Assignment {
            actors: p.view.actors,
            local: p.bodies.each_ref().map(|b| b.owner == self.region),
            solver: p.bodies[0].owner == self.region,
            first_tick: p.first_tick,
        }))
    }
    pub(crate) fn certify(&self, walker: &WalkerCoordinator, actor: u64, tick: u64) -> io::Result<Option<Authority>> {
        let (path, ledger, clock, manifest) = walker.contact_binding();
        if ledger != self.binding.ledger || clock != self.binding.clock || manifest != self.binding.manifest {
            return Err(invalid("contact walker belongs to a different clock, ledger or manifest"));
        }
        let Some((region, epoch)) = walker.contact_authority(actor, tick)? else { return Ok(None) };
        let proof = Authority { region, epoch, actor, tick, walker: path.to_owned() };
        self.bind_authority(&proof)?;
        Ok(Some(proof))
    }
    fn bind_authority(&self, proof: &Authority) -> io::Result<()> {
        let _txn = self.file.transaction()?;
        let mut r = self.fenced()?;
        let pair = r.pair.as_mut().ok_or_else(|| invalid("no assigned contact pair"))?;
        let b =
            pair.bodies.iter_mut().find(|b| b.id == proof.actor).ok_or_else(|| invalid("unassigned contact actor"))?;
        if !r.members.contains_key(&proof.region)
            || b.walker.as_ref().is_some_and(|path| path != &proof.walker)
            || proof.epoch == 0
            || (proof.epoch == b.active_epoch && proof.region != b.owner)
            || (proof.epoch < b.active_epoch && proof.tick >= b.active_since)
            || (proof.epoch > b.active_epoch && proof.tick < b.active_since)
        {
            return Err(invalid("conflicting walker contact authority"));
        }
        let mut changed = false;
        if b.walker.is_none() {
            b.walker = Some(proof.walker.clone());
            changed = true;
        }
        if proof.epoch > b.active_epoch {
            b.initial_owner.get_or_insert_with(|| b.owner.clone());
            b.active_epoch = proof.epoch;
            b.active_since = proof.tick;
            b.owner = proof.region.clone();
            changed = true;
        }
        if changed {
            self.file.save(&r)?;
        }
        Ok(())
    }
    pub(crate) fn observe_at(
        &self,
        proof: &Authority,
        substep: u8,
        namespace: [u8; 16],
        feet: [f32; 3],
        velocity: [f32; 3],
        radius: f32,
    ) -> io::Result<()> {
        self.pose(proof.actor, proof.tick, substep, namespace, proof.epoch, feet, velocity, radius, Some(proof))
    }
    pub(crate) fn missing_at(&self, proof: &Authority, substep: u8, reason: &str) -> io::Result<()> {
        self.unavailable(proof.actor, proof.tick, substep, reason, Some(proof))
    }
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn observe(
        &self,
        actor: u64,
        tick: u64,
        substep: u8,
        namespace: [u8; 16],
        body_epoch: u64,
        feet: [f32; 3],
        velocity: [f32; 3],
        radius: f32,
    ) -> io::Result<()> {
        self.pose(actor, tick, substep, namespace, body_epoch, feet, velocity, radius, None)
    }
    #[allow(clippy::too_many_arguments)]
    fn pose(
        &self,
        actor: u64,
        tick: u64,
        substep: u8,
        namespace: [u8; 16],
        body_epoch: u64,
        feet: [f32; 3],
        velocity: [f32; 3],
        radius: f32,
        proof: Option<&Authority>,
    ) -> io::Result<()> {
        if !radius.is_finite()
            || radius <= 0.0
            || radius * 2. > crate::walk::EYES
            || feet.iter().chain(velocity.iter()).any(|v| !v.is_finite())
        {
            return Err(invalid("invalid contact body pose"));
        }
        self.publish(
            actor,
            Stamp::new(tick, substep)?,
            Evidence::Pose { namespace, body_epoch, feet, velocity, radius },
            proof,
        )
    }
    pub(crate) fn missing(&self, actor: u64, tick: u64, substep: u8, reason: &str) -> io::Result<()> {
        self.unavailable(actor, tick, substep, reason, None)
    }
    fn unavailable(
        &self,
        actor: u64,
        tick: u64,
        substep: u8,
        reason: &str,
        proof: Option<&Authority>,
    ) -> io::Result<()> {
        if reason.is_empty() || reason.len() > 256 {
            return Err(invalid("invalid unavailable contact observation reason"));
        }
        self.publish(actor, Stamp::new(tick, substep)?, Evidence::Missing(reason.into()), proof)
    }
    fn publish(&self, actor: u64, stamp: Stamp, evidence: Evidence, proof: Option<&Authority>) -> io::Result<()> {
        let _txn = self.file.transaction()?;
        let mut r = self.fenced()?;
        let p = r.pair.as_mut().ok_or_else(|| invalid("no assigned contact pair"))?;
        let recovered = p.recover(&r.members)?;
        let index = if let Some(proof) = proof {
            let index =
                p.bodies.iter().position(|b| b.id == actor).ok_or_else(|| invalid("unassigned contact actor"))?;
            let b = &p.bodies[index];
            if proof.region != self.region
                || proof.actor != actor
                || proof.tick != stamp.tick
                || b.walker.as_ref() != Some(&proof.walker)
                || (proof.epoch != b.active_epoch && stamp.tick >= b.active_since)
            {
                return Err(invalid("wrong contact observation permit"));
            }
            index
        } else {
            let index = p.local(actor, &self.region)?;
            if matches!(&evidence, Evidence::Pose { body_epoch,.. } if *body_epoch!=1 || p.bodies[index].walker.is_some())
            {
                return Err(invalid("walker pose requires a matching authority permit"));
            }
            index
        };
        if let Evidence::Pose { namespace, .. } = &evidence {
            if p.namespace.is_some_and(|n| n != *namespace) {
                return Err(invalid("different contact entity namespace"));
            }
            p.namespace = Some(*namespace);
        }
        let first = p.start();
        if p.bodies[index].append(
            first,
            Observation {
                from: stamp,
                through: stamp,
                owner: self.region.clone(),
                generation: self.generation,
                evidence,
            },
        )? || recovered
        {
            self.file.save(&r)?;
        }
        Ok(())
    }
    pub(crate) fn resolve(&self, tick: u64) -> io::Result<()> {
        let target = Stamp::new(tick, 2)?;
        let _txn = self.file.transaction()?;
        let mut r = self.fenced()?;
        let p = r.pair.as_mut().ok_or_else(|| invalid("no assigned contact pair"))?;
        if tick < p.first_tick {
            return Err(invalid("contact query precedes first tick"));
        }
        if p.bodies[0].owner != self.region {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "contact solve from non-owner of smaller actor",
            ));
        }
        let recovered = p.recover(&r.members)?;
        let changed = p.solve(target, &self.region, self.generation)?;
        let done = p.solved().is_some_and(|s| s >= target);
        if changed || recovered {
            self.file.save(&r)?;
        }
        if done { Ok(()) } else { Err(waiting()) }
    }
    pub(crate) fn view(&self) -> io::Result<Option<ContactView>> {
        let _txn = self.file.transaction()?;
        Ok(self.fenced()?.pair.map(|p| p.view))
    }
    pub(crate) fn resume(&self, tick: u64) -> io::Result<()> {
        let _txn = self.file.transaction()?;
        let mut r = self.fenced()?;
        let m = r.members.get_mut(&self.region).unwrap();
        if m.resumed {
            return Ok(());
        }
        m.resumed = true;
        if tick >= m.lost_through {
            m.lost_through = tick;
            m.lost_generation = self.generation;
        }
        if let Some(p) = &mut r.pair {
            p.recover(&r.members)?;
        }
        self.file.save(&r)
    }
}
