// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Review a proposed source without carrying its previous approval.

use osage_scenario::{
    Draft,
    library::{Library, ProductKeys},
    planning::Review,
    questions::Index,
};

pub(super) fn ask(guide: &str, text: &str, sources: &[String]) -> Result<(), String> {
    let index =
        Index::new(serde_json::from_str(guide).map_err(|why| why.to_string())?).map_err(|why| why.to_string())?;
    let hits = index.suggest(text);
    println!("{} possible sources · vocabulary matches only · no reading selected", hits.len());
    for hint in hits {
        println!("  {} · missing cues {:?}", hint.revision, hint.missing);
        for (name, spans) in hint.matched {
            let quotes: Vec<_> = spans.into_iter().map(|s| &text[s.start..s.end]).collect();
            println!("    {name} · {quotes:?}");
        }
    }

    let [path, selection @ ..] = sources else { return Ok(()) };
    let source = std::fs::read_to_string(path).map_err(|why| format!("{path}: {why}"))?;
    let draft = Draft::from_json(&source).map_err(|why| why.to_string())?;
    let revision = draft.revision.clone();
    let (catalogue, proposal) =
        index.propose(text, draft, &revision, ProductKeys::named(&revision, 1)).map_err(|why| why.to_string())?;
    let library = Library::new(catalogue.clone()).map_err(|why| why.to_string())?;
    if let Some(date) = proposal.requested_date {
        println!("Requested date · {date} · only readings entirely within this period can be selected");
    }
    println!("\nProposed task · {}", proposal.brief.intent);
    for r in &proposal.brief.readings {
        println!("  {} · {} · Author labels · {} · {}", r.id, r.label, r.place, r.period);
        if !proposal.requested_subjects.is_empty()
            && let Ok(path) = proposal.requested_subjects.explain(r)
        {
            println!("    Matching subjects · {path:?}");
        }
        match library.review(&proposal, r.id) {
            Ok(review) => show_review(&review),
            Err(why) => println!("    Cannot construct · {why}"),
        }
    }
    match selection {
        [] => Ok(()),
        [flag, directory] if flag == "--review" => super::write_products(&catalogue, &proposal, directory),
        [flag, id, reason, destination] if flag == "--choose" => {
            let selected = library
                .choose(&proposal, id.parse().map_err(|_| "invalid reading")?, reason)
                .map_err(|why| why.to_string())?;
            super::write_products(&catalogue, &selected, destination)
        }
        _ => Err("Use --ask GUIDE QUESTION [DRAFT [--review NEW_DIRECTORY | --choose ID REASON NEW_DIRECTORY]]".into()),
    }
}

pub(super) fn show_review(review: &Review) {
    println!("    {}", review.map.resolved_context());
    let roles: Vec<_> = review.playable().map(|id| (id, &review.cast[&id].role)).collect();
    println!("    Playable roles {roles:?} · objectives {:?}", review.objective_order);
    let slice = &review.map.slice;
    if let Some(words) = &slice.original_expression {
        println!("    Original date expression · {words}");
    }
    for (id, a) in &slice.selected {
        println!("    #{id} · {:?} · {}.{} = {}", a.status, a.subject, a.property, a.value);
        if let Some(s) = &a.source {
            println!("      {} @ {} · {}", s.locator, s.revision, s.rights);
        }
        if let Some(choice) = slice.choices.get(id) {
            println!("      Selected over {:?} because {}", slice.alternatives[id], choice.rationale);
        }
    }
    for check in review.map.boarding.values() {
        println!("    {}", check.report(&review.map.space));
    }
    for line in review.map.door_reports().into_iter().chain(review.map.passage_reports()) {
        println!("    {line}");
    }
    for track in review.motion.values() {
        println!("    {}", track.report());
    }
    for (key, reasons) in &review.map.dependencies {
        if key.starts_with("barrier_absences[") || key.starts_with("motion_absences[") {
            println!("    {key} supported by {reasons:?}");
        }
    }
    for (&id, member) in &review.cast {
        let topics: std::collections::BTreeSet<_> =
            std::iter::once(member.policy.topic).chain(member.goals.iter().map(|g| g.topic)).collect();
        for topic in topics {
            if let Some(belief) = review.initial_belief(id, topic) {
                println!("    Initial belief · actor {id} · topic {topic} · {belief:?}");
            }
        }
        if let Some(memory) = &member.travel_memory {
            println!("    Actor {id} · remember {} journeys · claims {:?}", memory.journeys, memory.evidence);
        }
        if let Some(rule) = &member.reconsider_wait {
            println!("    Actor {id} · reconsider destination before departure · claims {:?}", rule.evidence);
        }
        for g in &member.goals {
            println!("    Goal {} · actor {id} · priority {} · [{}, {})", g.id, g.priority, g.opens, g.before);
        }
    }
    for look in review.opportunities.values() {
        let timing = look.search.map_or_else(
            || format!("at {}", look.tick),
            |search| format!("from {} before {} · goal {:?}", look.tick, search.before, search.goal),
        );
        println!(
            "    View {} · actor {} · topic {} · anchor {} · subject {:?} · {} · radius {} cm · claims {:?}",
            look.id, look.actor, look.topic, look.target, look.subject, timing, look.radius_cm, look.evidence
        );
    }
    for signal in review.signals.values() {
        let opportunity =
            signal.before.map_or_else(|| signal.dispatch.to_string(), |end| format!("[{}, {end})", signal.dispatch));
        println!(
            "    Signal {} · {} → {} · topic {} · revision {} · dispatch {} · delay {} · {:?}",
            signal.id,
            signal.source,
            signal.recipient,
            signal.topic,
            match signal.revision_basis {
                osage_scenario::RevisionBasis::Fixed => signal.revision.to_string(),
                osage_scenario::RevisionBasis::Dispatch => format!("{} + send tick", signal.revision),
            },
            opportunity,
            signal.delay,
            signal.medium
        );
        if let Some(q) = &signal.inquiry {
            if q.wait {
                println!("      May wait for the nominal reply if a fallback remains feasible");
            }
            println!(
                "      Only in response to {} · ask from {} · delay {} · {:?} · goal {:?} · claims {:?}",
                signal.recipient, q.opens, q.delay, q.medium, q.goal, q.evidence
            );
        }
        if let Some(check) = &signal.check {
            println!(
                "      Compare to sights {:?} for goal {} · claims {:?}",
                check.sights, check.goal, check.evidence
            );
        }
    }
    for id in &review.objective_order {
        let g = &review.objectives[id];
        println!(
            "    Objective {id} · actor {:?} · place {:?} · [{}, {}) · verb {} · after {:?}",
            g.actor, g.place, g.start, g.end, g.verb, g.after
        );
    }
}
