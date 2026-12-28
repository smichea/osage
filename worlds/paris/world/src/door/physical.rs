// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A door action can finish between two simulation updates. With an operator
//! clock, record the first tick allowed to use the decision in the same journal
//! transaction as the action. Historical readers never advance a fence.

use super::*;
use crate::{
    Grid,
    checkpoint::BeforeWalk,
    walk::{PanelPose, Walk},
};
use osage_world_module_api::Tick;
use std::{fs::File, io::Read, path::Path};

use std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering},
};

#[derive(Clone)]
pub(super) struct Panel {
    timing: Timing,
    synced_position: Arc<AtomicU64>,
}

#[derive(Clone)]
enum Timing {
    Region,
    Clock(PathBuf),
}

#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq, Eq)]
struct Pose {
    revision: u64,
    open: bool,
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Timeline {
    clock: Option<PathBuf>,
    /// The first entry is the migration/admission point. Only physical revisions
    /// add entries; several commits before the same release share one slot.
    poses: BTreeMap<u64, Pose>,
}

fn invalid(detail: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, detail)
}

pub(super) fn released(path: &Path) -> io::Result<u64> {
    let mut raw = String::new();
    let file = File::open(path)?;
    if !file.metadata()?.is_file() {
        return Err(invalid("door release clock must be a regular file"));
    }
    file.take(23).read_to_string(&mut raw)?;
    let text = raw.strip_suffix("\r\n").or_else(|| raw.strip_suffix('\n')).unwrap_or(&raw);
    if !(1..=20).contains(&text.len()) || !text.bytes().all(|b| b.is_ascii_digit()) {
        return Err(invalid("invalid door release clock"));
    }
    text.parse().map_err(|_| invalid("door release clock overflow"))
}

impl Timeline {
    fn at(&self, tick: u64) -> io::Result<Pose> {
        self.poses
            .range(..=tick)
            .next_back()
            .map(|(_, p)| *p)
            .ok_or_else(|| invalid("no certified panel pose for this historical tick"))
    }

    pub(super) fn next_release(&self) -> io::Result<Option<u64>> {
        let Some(clock) = &self.clock else { return Ok(None) };
        let next = released(clock)?.checked_add(1).ok_or_else(|| invalid("door release tick exhausted"))?;
        Ok(Some(next))
    }

    pub(super) fn commit(&mut self, effective: Option<u64>, open: bool, revision: u64) -> io::Result<()> {
        let next = match (&self.clock, effective) {
            (None, None) => return Ok(()),
            (Some(_), Some(next)) => next,
            _ => return Err(invalid("incompatible panel release")),
        };
        if self
            .poses
            .last_key_value()
            .is_none_or(|(tick, p)| *tick > next || p.revision.checked_add(1) != Some(revision))
        {
            return Err(invalid("door tick or revision went backwards"));
        }
        self.poses.insert(next, Pose { revision, open });
        Ok(())
    }
}

impl DoorStore {
    pub fn with_panel_clock(mut self, clock: Option<PathBuf>) -> io::Result<Self> {
        let timing = match clock {
            Some(path) => Timing::Clock(path.canonicalize()?),
            None => Timing::Region,
        };
        if let Some(history) = &self.events
            && !matches!(&timing, Timing::Clock(path) if history.matches_clock(path))
        {
            return Err(invalid("physical door events require their original release clock"));
        }
        if let Some(clock) = &self.shared_clock
            && !matches!(&timing, Timing::Clock(path) if path == clock)
        {
            return Err(invalid("shared door events require the panel release clock"));
        }
        self.panel_timing = Some(Panel { timing, synced_position: Arc::default() });
        Ok(self)
    }

    pub(crate) fn has_panel(&self) -> bool {
        self.panel_timing.is_some()
    }

    /// Called under the shared admission transaction, before its lease can
    /// acknowledge a transfer. Return whether the binding must be persisted.
    pub(super) fn bind_panel(&mut self, tick: u64) -> io::Result<bool> {
        let Some(settings) = &self.panel_timing else {
            return if self.journal.panel.is_none() {
                Ok(false)
            } else {
                Err(invalid("persisted panel needs physical door support"))
            };
        };
        let clock = match &settings.timing {
            Timing::Region => None,
            Timing::Clock(path) => Some(path.clone()),
        };
        let released_tick = clock.as_deref().map(released).transpose()?;
        if released_tick.is_some_and(|now| tick > now) {
            return Err(invalid("admission tick exceeds the released door clock"));
        }
        let pose = Pose { revision: self.journal.revision, open: self.journal.open };
        if let Some(history) = &self.journal.panel {
            if history.clock != clock {
                return Err(invalid("different clock or timing mode for passage door"));
            }
            if let Some(now) = released_tick {
                if history.poses.last_key_value().is_none_or(|(t, p)| t.saturating_sub(1) > now || *p != pose) {
                    return Err(invalid(
                        "door clock regressed or persisted history does not match its latest decision",
                    ));
                }
                history.at(tick)?;
            }
            return Ok(false);
        }
        if let Some(member) = &self.member {
            member.ensure_previous_members_offline(&self.file)?;
        }
        let poses = if clock.is_some() { BTreeMap::from([(tick, pose)]) } else { BTreeMap::new() };
        self.journal.panel = Some(Timeline { clock, poses });
        if let Some(a) = &mut self.authority {
            a.bind_panel()?;
        }
        Ok(true)
    }

    // A busy transaction can be suspended even after selecting an effective tick.
    // Never speculate across either possible leaf. The home seals the actual choice
    // in the numbered walker batch so reconstruction uses exactly the same constraint.
    pub(crate) fn pin_panel(&self, walk: &Walk, tick: u64) -> io::Result<()> {
        let Some(panel) = &self.panel_timing else { return Ok(()) };
        let _lock = if self.member.is_some() {
            match self.file.try_read_transaction() {
                Ok(lock) => Some(lock),
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                    if matches!(panel.timing, Timing::Clock(_)) {
                        walk.set_panel_pose(PanelPose::Uncertain);
                    }
                    // Autonomous regions have no common tick to reconstruct and retain
                    // their last certified visual revision until the next update.
                    return Ok(());
                }
                Err(e) => return Err(e),
            }
        } else {
            None
        };
        let shared;
        let journal = if let Some(a) = &self.authority {
            shared = self.read_shared()?.0;
            if shared.authority.manifest_sha256 != a.manifest_sha256
                || shared.authority.ledger != a.ledger
                || shared.door.identity != self.journal.identity
            {
                return Err(invalid("door identity changed during motion"));
            }
            let durable = a.position.max(panel.synced_position.load(Ordering::Relaxed));
            if shared.authority.position < durable {
                return Err(invalid("door journal position went backwards"));
            }
            if shared.authority.position > durable {
                self.file.sync_directory()?;
                panel.synced_position.fetch_max(shared.authority.position, Ordering::Relaxed);
            }
            &shared.door
        } else {
            &self.journal
        };
        let open = match (&panel.timing, &journal.panel) {
            (Timing::Region, Some(history)) if history.clock.is_none() => journal.open,
            (Timing::Clock(clock), Some(history)) if history.clock.as_ref() == Some(clock) => history.at(tick)?.open,
            _ => return Err(invalid("missing or incompatible door tick history")),
        };
        walk.set_door_open(open);
        Ok(())
    }
}

pub(super) fn install(app: &mut App) {
    app.add_systems(
        Update,
        pin.in_set(PanelPin)
            .after(handle)
            .before(BeforeWalk)
            .before(crate::step)
            .before(crate::fixed_walk::advance)
            .in_set(RegionSet::World),
    );
    #[cfg(target_os = "linux")]
    app.configure_sets(Update, PanelPin.after(routing::handle));
}
#[derive(SystemSet, Debug, Clone, PartialEq, Eq, Hash)]
struct PanelPin;

fn pin(store: Res<DoorStore>, grid: Res<Grid>, tick: Option<Res<Tick>>) {
    store.pin_panel(&grid.0, tick.map_or(0, |t| t.0)).expect("cannot certify panel pose for this tick");
}
