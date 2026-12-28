// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Conditional attention for one private question at a time.
//! Determine the candidates before making any visibility checks.

use super::*;

use std::collections::VecDeque;

type Key = (u64, u64);
pub(super) type Searches = Arc<Vec<Window>>;

/// Only views with identical eligibility share a queue. Their spatial
/// tests are allowed to differ. They never enter the ranking decision.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct Window {
    opening: u64,
    actor: u64,
    topic: u64,
    search: Search,
    ids: Arc<[u64]>,
    cursor: usize,
    failed: VecDeque<(u64, u64)>,
}

pub(crate) fn group(looks: &BTreeMap<Key, Look>) -> BTreeMap<u64, Vec<Window>> {
    let mut groups = BTreeMap::new();
    for (&(opening, id), view) in looks {
        if let Some(Search { before, goal }) = view.search {
            let key = (opening, view.actor, view.topic, before, goal);
            groups.entry(key).or_insert_with(Vec::new).push(id);
        }
    }
    let mut by_tick = BTreeMap::new();
    for ((opening, actor, topic, before, goal), ids) in groups {
        let window = Window {
            opening,
            actor,
            topic,
            search: Search { before, goal },
            ids: ids.into(),
            cursor: 0,
            failed: VecDeque::new(),
        };
        by_tick.entry(opening).or_insert_with(Vec::new).push(window);
    }
    by_tick
}

impl Window {
    fn first(&self) -> Option<(Option<u64>, u64)> {
        if let Some(&next) = self.ids.get(self.cursor) {
            Some((None, next))
        } else {
            self.failed.front().map(|&(tick, id)| (Some(tick), id))
        }
    }

    fn attempted(&mut self, now: u64, seen: bool) {
        let id = if let Some(&id) = self.ids.get(self.cursor) {
            self.cursor += 1;
            id
        } else {
            self.failed.pop_front().expect("nonempty search").1
        };
        if !seen {
            // At most one attempt per observer per tick. Appending
            // preserves strict order by last attempt within this window.
            self.failed.push_back((now, id));
        }
    }
}

struct Choice {
    window: usize,
    key: Key,
    last: Option<u64>,
    end: u64,
    reason: WaitReason,
}

impl Choice {
    fn rank(&self) -> (Option<u64>, u64, u64) {
        (self.last, self.end, self.key.1)
    }
}

impl Package {
    // All information used here belongs to the observer. A different
    // target position or subject attendance cannot change this answer.
    pub(super) fn seeking(&self, state: &State, actor: u64, topic: u64, goal: Option<u64>) -> Option<WaitReason> {
        if state.manual.contains(&actor) || self.stationary(state, actor).is_none() {
            return None;
        }
        self.information_need(state, actor, topic, goal, state.next_tick)
    }

    /// The reason is personal. It must not depend on a hidden channel,
    /// another person's knowledge, or whether the target is present.
    pub(super) fn information_need(
        &self,
        state: &State,
        actor: u64,
        topic: u64,
        goal: Option<u64>,
        now: u64,
    ) -> Option<WaitReason> {
        let person = state.people.get(&actor)?;
        let mind = &person.mind;
        let Some(id) = goal else {
            return match mind.belief(topic, now) {
                Belief::Unknown => Some(WaitReason::Unknown),
                Belief::Conflict => Some(WaitReason::Conflict),
                Belief::Known(_) => None,
            };
        };
        person.agenda.as_ref()?.information_need(id, topic, mind, now, self.corroboration.get(&actor))
    }

    pub(super) fn look(&self, state: &mut State, receipt: &mut Receipt) -> Result<(), String> {
        let now = state.next_tick;
        for (_, view) in self.looks.range((now, 0)..=(now, u64::MAX)) {
            if view.search.is_none() {
                self.sample(state, receipt, view, None)?;
            }
        }
        if let Some(opening) = self.searches.get(&now) {
            Arc::make_mut(&mut state.searches).extend_from_slice(opening);
        }
        if state.searches.is_empty() {
            return Ok(());
        }
        let mut choices = BTreeMap::<u64, Choice>::new();
        let mut retire = false;
        for (window, group) in state.searches.iter().enumerate() {
            let end = group.search.before;
            retire |= now + 1 == end;
            if let Some(reason) = self.seeking(state, group.actor, group.topic, group.search.goal) {
                let (last, id) = group.first().expect("active search");
                let option = Choice { window, key: (group.opening, id), last, end, reason };
                if choices.get(&group.actor).is_none_or(|old| option.rank() < old.rank()) {
                    choices.insert(group.actor, option);
                }
            }
        }

        // All choices are final before sampling the first candidate.
        for choice in choices.into_values() {
            let view = &self.looks[&choice.key];
            let seen = self.sample(state, receipt, view, Some(choice.reason))?;
            if now + 1 < choice.end {
                let group = &mut Arc::make_mut(&mut state.searches)[choice.window];
                group.attempted(now, seen);
                retire |= seen && group.first().is_none();
            }
        }
        if retire {
            Arc::make_mut(&mut state.searches).retain(|group| group.search.before > now + 1 && group.first().is_some());
        }
        Ok(())
    }
}
