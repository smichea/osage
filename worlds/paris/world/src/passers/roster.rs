// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! One durable entity per authored patrol, including currently blocked departures.
pub(crate) mod checkpoint;
mod writer;
use crate::{journal::JournalFile, walk::Walk};
use osage_world_module_api::EntityIds;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fmt, io, path::PathBuf, sync::Arc};

/// The coordinator's released tick or host time on an ordinary visit.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum ResidentClock {
    Region(PathBuf),
    Checkpointed(PathBuf),
    Buffered(PathBuf),
    UnixNanos,
}

impl ResidentClock {
    fn sample(&self, tick: Option<u64>) -> io::Result<u64> {
        match self {
            Self::Region(_) | Self::Checkpointed(_) | Self::Buffered(_) => {
                tick.ok_or_else(|| io::Error::other("missing resident region tick"))
            }
            Self::UnixNanos => {
                let elapsed =
                    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(io::Error::other)?;
                elapsed.as_nanos().try_into().map_err(io::Error::other)
            }
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Epoch {
    clock: ResidentClock,
    origin: u64,
    latest: u64,
}

impl Epoch {
    fn elapsed(&self, now: u64) -> io::Result<u64> {
        if now < self.latest || self.latest < self.origin {
            return Err(io::Error::other("resident clock moved backwards"));
        }
        let delta = now - self.origin;
        Ok(match self.clock {
            ResidentClock::Region(_) | ResidentClock::Checkpointed(_) | ResidentClock::Buffered(_) => delta,
            ResidentClock::UnixNanos => (u128::from(delta) * u128::from(crate::TICK_HZ) / 1_000_000_000) as u64,
        })
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Arrival {
    pub elapsed: u64,
    pub first_half: bool,
    pub far: bool,
}

impl Arrival {
    pub(super) fn steps(&self) -> u128 {
        2 * u128::from(self.elapsed) - u128::from(self.first_half)
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Roster {
    store: PathBuf,
    ledger: PathBuf,
    manifest: [u8; 32],
    namespace: [u8; 16],
    residents: Vec<u64>,
    // Omit this field for the original manual roster digest.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    epoch: Option<Epoch>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    arrivals: BTreeMap<u64, Arrival>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    group: Option<checkpoint::Group>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    roster: Roster,
    sha256: [u8; 32],
}

impl Roster {
    fn digest(&self) -> io::Result<[u8; 32]> {
        let mut hash = Sha256::new();
        hash.update(b"osage.paris.residents/1\0");
        hash.update(serde_json::to_vec(self)?);
        Ok(hash.finalize().into())
    }
}

pub(crate) struct Store {
    file: JournalFile,
    ledger: PathBuf,
    manifest: [u8; 32],
    count: usize,
    saved: Option<Roster>,
    clock: Option<ResidentClock>,
}

impl fmt::Debug for Store {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_tuple("ResidentStore").field(&self.file.path()).finish()
    }
}

impl Walk {
    /// Hold the writer lock for the lifetime of the visit, including when no route is accessible.
    pub fn with_resident_store(
        self,
        path: PathBuf,
        ledger: PathBuf,
        manifest: [u8; 32],
        create: bool,
        clock: Option<ResidentClock>,
    ) -> io::Result<Self> {
        let count = self
            .patrols
            .as_ref()
            .filter(|routes| !routes.is_empty())
            .ok_or_else(|| io::Error::other("resident store needs authored patrols"))?
            .len();
        let ledger = ledger.canonicalize()?;
        let file = JournalFile::open(path)?;
        let mut pending = file.path().as_os_str().to_owned();
        pending.push(".pending");
        if file.path() == ledger || pending == ledger.as_os_str() {
            return Err(io::Error::other("resident store cannot be its ledger"));
        }
        let saved = match (create, file.read::<Record>()?) {
            (true, Some(_)) => return Err(io::Error::other("resident store already exists")),
            (false, None) => return Err(io::Error::other("missing resident store")),
            (true, None) => None,
            (false, Some(Record { roster, sha256 })) => {
                if roster.store != file.path()
                    || roster.ledger != ledger
                    || roster.manifest != manifest
                    || roster.residents.len() != count
                    || roster.residents[0] == 0
                    || !roster.residents.windows(2).all(|pair| pair[0] < pair[1])
                    || roster.digest()? != sha256
                {
                    return Err(io::Error::other("invalid resident roster or manifest/ledger/store binding"));
                }
                if roster.epoch.as_ref().map(|epoch| &epoch.clock) != clock.as_ref() {
                    return Err(io::Error::other("resident clock source changed"));
                }
                if matches!(clock, Some(ResidentClock::Checkpointed(_) | ResidentClock::Buffered(_)))
                    != roster.group.is_some()
                {
                    return Err(io::Error::other("missing or unexpected resident checkpoint"));
                }
                if !roster.arrivals.is_empty() {
                    let epoch =
                        roster.epoch.as_ref().ok_or_else(|| io::Error::other("arrival without resident clock"))?;
                    let latest = epoch.elapsed(epoch.latest)?;
                    for (id, arrival) in &roster.arrivals {
                        let slot = roster
                            .residents
                            .binary_search(id)
                            .map_err(|_| io::Error::other("unknown resident arrival"))?;
                        if arrival.elapsed > latest
                            || (arrival.first_half && arrival.elapsed == 0)
                            || self.patrols.as_ref().unwrap()[slot].dwell_ticks() == [0; 2]
                        {
                            return Err(io::Error::other("invalid resident arrival"));
                        }
                    }
                }
                Some(roster)
            }
        };
        let mut walk = self;
        walk.residents = Some(Arc::new(Store { file, ledger, manifest, count, saved, clock }));
        Ok(walk)
    }
}

impl Store {
    pub(super) fn activate(&self, ids: &mut EntityIds, tick: Option<u64>) -> io::Result<(Live, Option<u64>)> {
        let sample = self.clock.as_ref().map(|source| source.sample(tick)).transpose()?;
        let (namespace, through) =
            ids.recovery_namespace().ok_or_else(|| io::Error::other("residents require a durable entity ledger"))?;
        if let Some(saved) = &self.saved {
            if saved.namespace != namespace || saved.residents[self.count - 1] > through {
                return Err(io::Error::other("resident identities outside their original ledger"));
            }
            if let (Some(epoch), Some(now)) = (&saved.epoch, sample) {
                let elapsed = epoch.elapsed(now)?;
                if saved.group.is_some() {
                    // Advance the clock only after restoring and replaying the group.
                    return Ok((self.live(saved.clone(), false)?, Some(elapsed)));
                }
                if now != epoch.latest {
                    let mut updated = saved.clone();
                    updated.epoch.as_mut().unwrap().latest = now;
                    return Ok((self.live(updated, true)?, Some(elapsed)));
                }
                return Ok((self.live(saved.clone(), false)?, Some(elapsed)));
            }
            return Ok((self.live(saved.clone(), false)?, None));
        }
        if self.file.path().try_exists()? {
            return Err(io::Error::other("resident store already initialized"));
        }
        let roster = Roster {
            store: self.file.path().to_owned(),
            ledger: self.ledger.clone(),
            manifest: self.manifest,
            namespace,
            arrivals: BTreeMap::new(),
            group: None,
            epoch: self.clock.clone().zip(sample).map(|(clock, origin)| Epoch { clock, origin, latest: origin }),
            residents: (0..self.count).map(|_| ids.try_next_id().map(|id| id.0)).collect::<io::Result<_>>()?,
        };
        Ok((self.live(roster, true)?, sample.map(|_| 0)))
    }

    fn live(&self, roster: Roster, dirty: bool) -> io::Result<Live> {
        let mut live =
            Live { writer: None, file: self.file.clone(), record: Record { roster, sha256: [0; 32] }, dirty };
        if !live.checkpointed() {
            live.flush()?;
        }
        Ok(live)
    }
}

#[derive(bevy::prelude::Resource)]
pub(crate) struct Live {
    writer: Option<writer::Writer<Roster>>,
    file: JournalFile,
    record: Record,
    dirty: bool,
}

impl Live {
    pub(super) fn id(&self, slot: usize) -> u64 {
        self.record.roster.residents[slot]
    }

    pub(super) fn arrival(&self, id: u64) -> Option<&Arrival> {
        self.record.roster.arrivals.get(&id)
    }

    pub(super) fn observe(
        &mut self,
        id: u64,
        patrol: &super::Patrol,
        tick: Option<u64>,
        first_half: bool,
    ) -> io::Result<()> {
        let roster = &mut self.record.roster;
        let epoch = roster.epoch.as_mut().expect("timed visit");
        let now = epoch.clock.sample(tick)?;
        let arrival = Arrival {
            elapsed: epoch.elapsed(now)?,
            first_half: first_half && !matches!(epoch.clock, ResidentClock::UnixNanos),
            far: patrol.next != 0,
        };
        if super::schedule::shifted(patrol, roster.arrivals.get(&id), &arrival) {
            roster.arrivals.insert(id, arrival);
            epoch.latest = now;
            self.dirty = true;
        }
        Ok(())
    }

    pub(super) fn flush(&mut self) -> io::Result<()> {
        if self.dirty {
            self.record.sha256 = self.record.roster.digest()?;
            self.file.save(&self.record)?;
            self.dirty = false;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn host_clock_rounds_once_since_departure() {
        let clock = ResidentClock::UnixNanos;
        let origin = clock.sample(None).unwrap();
        let epoch = Epoch { clock, origin, latest: origin + 1 };
        assert!(epoch.elapsed(origin).is_err());
        assert_eq!(epoch.elapsed(origin + 33_333_333).unwrap(), 0);
        assert_eq!(epoch.elapsed(origin + 33_333_334).unwrap(), 1);
        assert_eq!(epoch.elapsed(origin + 30_000_000_000).unwrap(), 900);
    }

    #[test]
    fn only_a_complete_roster_in_the_original_reservation_can_return() {
        let root = std::env::temp_dir().join(format!("osage-residents-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let ledger = root.join("ledger");
        fs::write(&ledger, b"fixture").unwrap();
        let path = root.join("residents");
        let configured = |path: &std::path::Path, digest, create, clock| {
            let header = r#"{"cell":1,"columns":2,"rows":2,"origin":[0,0],"start":[0,0,0],
                "patrols":[{"ends":[[0,0],[1,1]],"collision_radius_m":0.2,"dwell_ticks":[0,30]},[[0,1],[1,0]]]}"#;
            Walk::parse(header, &[0; 16])
                .unwrap()
                .with_resident_store(path.into(), ledger.clone(), [digest; 32], create, clock)
                .map(|w| w.residents.unwrap())
        };
        let open = |path: &std::path::Path, digest, create| configured(path, digest, create, None);
        let allocator = |namespace, first, last| {
            EntityIds::with_durable_reservations([namespace; 16], move || Ok(first..=last)).unwrap()
        };
        assert!(open(&path, 4, false).is_err());
        let writer = open(&path, 4, true).unwrap();
        assert!(open(&path, 4, true).is_err());
        // A refill that overlaps the previous block cannot leave a partial roster.
        assert!(writer.activate(&mut allocator(1, 7, 7), None).is_err());
        assert!(!path.exists());
        assert_eq!(writer.activate(&mut allocator(1, 8, 9), None).unwrap().0.record.roster.residents, [8, 9]);
        drop(writer);
        assert!(open(&path, 4, true).is_err());
        assert!(open(&path, 5, false).is_err());
        let copy = root.join("copy");
        fs::copy(&path, &copy).unwrap();
        assert!(open(&copy, 4, false).is_err());
        let reader = open(&path, 4, false).unwrap();
        assert!(reader.activate(&mut allocator(2, 10, 11), None).is_err());
        assert!(reader.activate(&mut allocator(1, 9, 10), None).is_err());
        let mut ids = allocator(1, 10, 11);
        assert_eq!(reader.activate(&mut ids, None).unwrap().0.record.roster.residents, [8, 9]);
        assert_eq!(ids.next_id().0, 10);
        drop(reader);
        let mut record: Record = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        record.roster.residents[0] = 7;
        fs::write(&path, serde_json::to_vec(&record).unwrap()).unwrap();
        assert!(open(&path, 4, false).is_err());
        record.roster.residents[0] = 9;
        record.sha256 = record.roster.digest().unwrap();
        fs::write(&path, serde_json::to_vec(&record).unwrap()).unwrap();
        assert!(open(&path, 4, false).is_err());
        let timed = root.join("timed");
        let regional = |create| configured(&timed, 4, create, Some(ResidentClock::Region(root.join("tick"))));
        let initial = regional(true).unwrap();
        assert!(initial.activate(&mut allocator(1, 8, 9), None).is_err());
        assert_eq!(initial.activate(&mut allocator(1, 8, 9), Some(100)).unwrap().1, Some(0));
        drop(initial);
        assert!(open(&timed, 4, false).is_err());
        assert!(configured(&timed, 4, false, Some(ResidentClock::UnixNanos)).is_err());
        assert!(configured(&timed, 4, false, Some(ResidentClock::Region(root.join("other")))).is_err());
        let mut resume = |tick| regional(false).unwrap().activate(&mut ids, Some(tick));
        assert_eq!(resume(1000).unwrap().1, Some(900));
        let committed = fs::read(&timed).unwrap();
        assert!(resume(999).is_err());
        assert_eq!(resume(1000).unwrap().1, Some(900));
        assert_eq!(fs::read(&timed).unwrap(), committed);
        // Even a well-formed digest cannot authorize an unknown ID, a future
        // arrival, a negative half tick or an anchor on a continuous route.
        for (id, elapsed) in [(7, 900), (8, 901), (8, 0), (9, 900)] {
            let mut record: Record = serde_json::from_slice(&committed).unwrap();
            record.roster.arrivals.insert(id, Arrival { elapsed, first_half: true, far: true });
            record.sha256 = record.roster.digest().unwrap();
            fs::write(&timed, serde_json::to_vec(&record).unwrap()).unwrap();
            assert!(regional(false).is_err());
        }
        fs::remove_dir_all(root).unwrap();
    }
}
