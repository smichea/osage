// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Local author inspection. All output can contain private information.

use osage_scenario::{
    Brief, BuildError, Continuation, Draft, Frame, Package, Reconstruction, Refusal, Trial, archive, branch_at,
    compare, compile, diagnose,
    history::WorldSlice,
    library::{Catalogue, Library, ProductKeys, Recipe},
    planning::{Edits, Request, Review},
    run::{Run, feasibility::Verdict},
    simulate_until,
};
use std::{
    io::{Read, Write},
    process::ExitCode,
};

#[path = "inspect/questions.rs"]
mod questions;
#[path = "inspect/strategy.rs"]
mod strategy;

// Local limits of this example. Production hosts choose their own.
const LIMITS: archive::Limits = archive::Limits { bytes: 16 << 20, ticks: 200_000 };

fn restore(package: Package, file: &str) -> Result<Run<Package>, String> {
    let mut bytes = Vec::new();
    std::fs::File::open(file)
        .and_then(|f| f.take(LIMITS.bytes as u64 + 1).read_to_end(&mut bytes))
        .map_err(|why| format!("{file}: {why}"))?;
    archive::load(package, &bytes, LIMITS).map_err(|why| why.to_string())
}

fn save(run: &Run<Package>, file: &str) -> Result<(), String> {
    let bytes = archive::save(run).map_err(|why| why.to_string())?;
    if bytes.len() > LIMITS.bytes || run.cut() > LIMITS.ticks {
        return Err("this history exceeds the example's local replay limits".into());
    }
    write_new(file, &bytes)?;
    println!("Saved {} private history bytes to {file}", bytes.len());
    Ok(())
}

fn write_new(file: impl AsRef<std::path::Path>, bytes: &[u8]) -> Result<(), String> {
    let file = file.as_ref();
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options
        .open(file)
        .and_then(|mut f| {
            f.write_all(bytes)?;
            f.sync_all()
        })
        .map_err(|why| format!("{}: {why}", file.display()))
}

fn split(draft: Draft, namespace: &str, revision: &str, destination: &str) -> Result<(), String> {
    let revision = revision.parse().map_err(|_| "supply a numeric product revision")?;
    let (catalogue, recipe) =
        draft.into_library(namespace, ProductKeys::named(namespace, revision)).map_err(|why| why.to_string())?;
    write_products(&catalogue, &recipe, destination)
}

fn write_products(catalogue: &Catalogue, recipe: &Recipe, destination: &str) -> Result<(), String> {
    let mut products = serde_json::to_vec_pretty(catalogue).map_err(|why| why.to_string())?;
    let mut source = serde_json::to_vec_pretty(recipe).map_err(|why| why.to_string())?;
    products.push(b'\n');
    source.push(b'\n');

    let mut directory = std::fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        directory.mode(0o700);
    }
    directory.create(destination).map_err(|why| format!("{destination}: {why}"))?;
    let dest = std::path::Path::new(destination);
    write_new(dest.join("library.json"), &products)?;
    write_new(dest.join("recipe.json"), &source)?;
    println!("Saved three editions to {destination} · readings {} · no world started", recipe.selections.len());
    Ok(())
}

fn previews(
    brief: &Brief,
    history: impl Fn(u64) -> Result<WorldSlice, BuildError>,
    physical: impl Fn(u64) -> Result<Reconstruction, BuildError>,
) {
    let show_slice =
        |slice: &WorldSlice| println!("  {:?} {} · assertions {:?}", slice.calendar, slice.date, slice.selected.keys());
    println!("{}", brief.intent);
    for r in &brief.readings {
        println!("\n{} · {} · Author labels · {} · {}", r.id, r.label, r.place, r.period);
        match physical(r.id) {
            Ok(world) => {
                println!("  {}", world.resolved_context());
                show_slice(&world.slice);
                if let Some(site) = &world.site {
                    println!("  {}", site.report());
                }
                if let Some(terrain) = &world.terrain {
                    println!("  {}", terrain.report());
                }
                println!("  {} anchors · {} links", world.space.anchors().len(), world.space.links().len());
                for line in world.door_reports().into_iter().chain(world.passage_reports()) {
                    println!("  {line}");
                }
                for (id, person) in world.space.people() {
                    println!("  Actor {id} starts at anchor {}", person.at);
                }
            }
            Err(error) => match history(r.id) {
                Ok(slice) => {
                    show_slice(&slice);
                    println!("  Cannot construct · {error}");
                }
                Err(why) => println!("  Unresolved · {why}"),
            },
        }
    }
}

fn show(run: &Run<Package>) {
    let name = |actor| run.model().role(actor).unwrap_or("unknown role");
    println!("\nRun {} · {} commits", run.id(), run.cut());
    for c in run.commits() {
        let t = c.stamp.tick;
        let r = &c.receipt;
        for id in &r.missed {
            println!("  {t}  missed signal {id}");
        }
        for sound in &r.sounds {
            println!(
                "  {t}  {} heard form {} in language {}",
                name(sound.recipient),
                sound.utterance.form,
                sound.utterance.language
            );
        }
        for lesson in &r.lessons {
            let reading = lesson.value.map_or_else(|| "undecided".to_owned(), |v| format!("value {v}"));
            println!(
                "  {t}  {} associates form {} in language {} with sights {:?} · retained {:?} · {reading}",
                name(lesson.actor),
                lesson.utterance.form,
                lesson.utterance.language,
                lesson.sights,
                lesson.retained
            );
        }
        for heard in &r.heard {
            println!(
                "  {t}  {} heard signal {} from {} · {:?}{}",
                name(heard.report.recipient),
                heard.report.id,
                name(heard.report.source),
                heard.reception,
                citation(heard.cited_origin)
            );
        }
        for q in &r.questions {
            let heard = if q.heard { "heard" } else { "missed" };
            println!(
                "  {t}  {} {heard} question {} from {} · topic {}",
                name(q.recipient),
                q.signal,
                name(q.asker),
                q.topic
            );
        }
        for sight in &r.sights {
            if let Some(reason) = sight.inquiry {
                println!("  {t}  search {} · {reason:?} · {:?}", sight.id, sight.visibility);
            } else {
                println!("  {t}  sight {} · {:?}", sight.id, sight.visibility);
            }
        }
        for result in &r.assessments {
            println!(
                "  {t}  {} compared report {} with sight {} · {} · goal {}",
                name(result.actor),
                result.report,
                result.sight,
                if result.matched { "agreed" } else { "differed" },
                result.goal
            );
        }
        for ask in &c.input.asks {
            let status = if r.ask_result(t, ask.actor).is_ok() { "attempted" } else { "refused" };
            println!(
                "  {t}  {} asks {} · topic {} · request {status}",
                name(ask.actor),
                name(ask.recipient),
                ask.topic
            );
        }
        for a in &r.asking {
            println!("  {t}  question {} · {:?} · {:?}", a.signal, a.reason, a.result);
        }
        for claim in &c.input.statements {
            let status = if r.statement_result(t, claim.actor).is_ok() { "attempted" } else { "refused" };
            println!(
                "  {t}  {} to {} · topic {} = {} · statement {status}",
                name(claim.actor),
                name(claim.recipient),
                claim.topic,
                claim.value
            );
        }
        for claim in &c.input.contradictions {
            let status = if r.statement_result(t, claim.actor).is_ok() { "attempted" } else { "refused" };
            println!(
                "  {t}  {} to {} · topic {} · belief {} · proposed {} · {status}",
                name(claim.actor),
                name(claim.recipient),
                claim.topic,
                claim.believed,
                claim.said
            );
        }
        for (signal, believed, said) in r.contradictions() {
            println!("  {t}  signal {signal} · believed {believed} · said {said}");
        }
        for dispatch in &r.dispatches {
            println!("  {t}  {dispatch:?}");
        }
        for f in r.forecasts.values().flatten() {
            if let Some(trip) = f.samples.last() {
                let durations: Vec<_> = f.samples.iter().map(|s| s.arrived - s.began).collect();
                println!(
                    "  {t}  {} estimates {} ticks for goal {} · {} to {} · floor {} · past durations {durations:?}",
                    name(f.actor),
                    f.estimated_ticks,
                    f.goal,
                    trip.from,
                    trip.to,
                    f.floor
                );
            }
        }
        for decision in &r.deferred {
            println!(
                "  {t}  {} postponed goal {} (place {}) until tick {} for question {} about goal {}",
                name(decision.actor),
                decision.fallback,
                decision.target,
                decision.until,
                decision.signal,
                decision.preferred
            );
        }
        for (actor, goal, why) in &r.waiting {
            println!("  {t}  {} · goal {goal} · {why:?}", name(*actor));
        }
        for attempt in &r.attempts {
            let from = match (attempt.order.pursue, &attempt.proposal) {
                (Some(goal), Some(p)) => format!("player goal {goal} · evidence {:?}", p.evidence),
                (Some(goal), None) => format!("player goal {goal}"),
                (None, Some(p)) => format!("evidence {:?}", p.evidence),
                (None, None) => "player".into(),
            };
            let result = match &attempt.result {
                Ok(route) => format!("scheduled arrival {}", route.arrival),
                Err(Refusal::AlreadyThere) if attempt.replaced.is_some() => "stayed at the origin".into(),
                Err(Refusal::AlreadyThere) if attempt.goal.is_some() => "already at the chosen place".into(),
                Err(why) => format!("refused · {why:?}"),
            };
            println!("  {t}  {} chose anchor {} · {from} · {result}", name(attempt.order.actor), attempt.order.target);
            for conflict in &attempt.conflicts {
                let occupants = conflict
                    .occupants_at_end
                    .iter()
                    .map(|b| format!("{} (#{}) booked at {}", name(b.actor), b.actor, b.tick))
                    .collect::<Vec<_>>()
                    .join(", ");
                println!(
                    "    Link {} · attempted departure {} · passage {} full on [{}, {}) · last occupied by {occupants}",
                    conflict.link, conflict.depart, conflict.passage, conflict.full_from, conflict.until
                );
            }
            for hit in &attempt.encounters {
                let reason = if hit.conservative { "reserved area" } else { "swept contact" };
                println!(
                    "    Link {} · attempted departure {} · {reason} at step {} with {} (#{}) on link {} booked at {} · retry from {} after {} geometric exclusion{}",
                    hit.link,
                    hit.depart,
                    hit.at,
                    name(hit.booking.actor),
                    hit.booking.actor,
                    hit.other_link,
                    hit.booking.tick,
                    hit.until,
                    hit.probes,
                    if hit.probes == 1 { "" } else { "s" }
                );
            }
            if let Some(began) = attempt.replaced {
                println!("    Replaced the wait begun at tick {began}");
            }
            if let Ok(route) = &attempt.result {
                let mut ready = t;
                for step in &route.crossings {
                    let wait = step.depart - ready;
                    let unit = if wait == 1 { "tick" } else { "ticks" };
                    println!(
                        "    Link {} · wait {wait} {unit} · depart {} · arrive {}",
                        step.link, step.depart, step.arrive
                    );
                    ready = step.arrive;
                }
            }
            if let Some(preference) = attempt.proposal.as_ref().and_then(|p| p.preference.as_deref()) {
                println!(
                    "    Disputed claim · other reports {:?} · personal checks {:?}",
                    preference.other_reports, preference.checks
                );
            }
        }
        for (actor, change) in &r.interruptions {
            println!(
                "  {t}  {} risks missing goal {} · {:?} · needs {} ticks · meeting goal {}",
                name(*actor),
                change.urgent,
                change.reason,
                change.estimated_ticks,
                change.commitment
            );
        }
        for (actor, resolution) in &r.resolutions {
            println!(
                "  {t}  {} · personal goal {} · {:?} · activated {:?}",
                name(*actor),
                resolution.goal,
                resolution.outcome,
                resolution.activated
            );
        }
        for feedback in &r.feedback {
            let o = &feedback.observation;
            println!(
                "  {t}  {} · personal memory {} · topic {} · value {} · {:?}",
                name(o.recipient),
                o.id,
                o.topic,
                o.value,
                feedback.reception
            );
        }
        for wait in &r.recipient_waits {
            println!(
                "  {t}  {} waits for {} at place {} · first contact needed before {}",
                name(wait.actor),
                name(wait.recipient),
                wait.place,
                wait.before
            );
        }
        for event in &r.events {
            let group =
                event.simultaneous_with.map(|id| format!(" · simultaneous with event {id}")).unwrap_or_default();
            let mut clock = String::new();
            if let Some(timeline) = run.model().program().timeline()
                && let Some(label) = timeline.clock.at(t)
            {
                clock = format!(" · {}", label.instant);
                if label.sub_tick != 0 {
                    clock.push_str(&format!(" + {}/{} s", label.sub_tick, timeline.clock.ticks_per_second()));
                }
            }
            println!(
                "  {t}  event {} · {} · verb {} · place {}{group}{clock}",
                event.id,
                name(event.actor),
                event.verb,
                event.place
            );
        }
        for (actor, why) in &r.failed_exchanges {
            println!("  {t}  {} · {why:?}", name(*actor));
        }
    }
    if let Some(last) = run.commits().next_back() {
        for outcome in &last.receipt.outcomes {
            println!("  Objective {} · {:?}", outcome.objective, outcome.status);
            if let Ok(d) = diagnose(run, outcome.objective) {
                if !d.unmet.is_empty() {
                    println!("    Still missing prerequisites {:?}", d.unmet);
                }
                for miss in d.candidates {
                    println!(
                        "    Event {} at {} · {:?} for [{}, {}) · missing then {:?}",
                        miss.event, miss.tick, miss.timing, d.start, d.end, miss.missing
                    );
                }
            }
        }
    }
}

fn assess(package: Package, text: &str) -> Result<(), String> {
    let trial: Trial = serde_json::from_str(text).map_err(|why| why.to_string())?;
    let report = package.assess(&trial)?;
    println!("Trial for {:?} · {} transitions · {} rejected", trial.objectives, report.attempts, report.rejected);
    match report.verdict {
        Verdict::Witness(inputs) => {
            let mut run = Run::new(1, package);
            for input in inputs {
                if input != Frame::default() {
                    println!("  Tick {} · {input:?}", run.state().next_tick());
                }
                run.advance(input).map_err(|why| why.to_string())?;
            }
            println!("Witness replayed in {} ticks", run.cut());
            show(&run);
        }
        Verdict::Contradiction => println!("No witness within this trial's choices and duration"),
        Verdict::Unknown => println!("Undetermined within this budget and set of admitted inputs"),
    }
    Ok(())
}

fn print_edits<K: std::fmt::Debug + Ord + Clone>(name: &str, edits: &Edits<K>) {
    if !edits.is_empty() {
        println!("    {name} · added {:?} · removed {:?} · changed {:?}", edits.added, edits.removed, edits.modified);
    }
}

fn print_changes(left: &Review, right: &Review) -> Result<(), String> {
    let d = left.changes_to(right).map_err(|why| why.to_string())?;
    println!("  Reading {} → {}", left.map.reading.id, right.map.reading.id);
    for (name, changed) in [
        ("Evidence lineage", d.lineage),
        ("Civil clock or deadlines", d.timeline),
        ("Coordinate frame", d.frame),
        ("Site binding", d.site),
        ("Grid", d.grid),
        ("Separate travellers", d.separate_travellers),
        ("Vocabulary", d.vocabulary),
        ("Objective order", d.objective_order),
    ] {
        if changed {
            println!("    {name} changed");
        }
    }
    print_edits("Claims", &d.claims);
    print_edits("Presence assumptions", &d.assumptions);
    print_edits("Shared transitions", &d.transitions);
    print_edits("Implied presence", &d.implied);
    print_edits("Cells", &d.cells);
    print_edits("Points", &d.points);
    print_edits("Anchors", &d.anchors);
    print_edits("Paths", &d.links);
    print_edits("Door courses", &d.door_paths);
    print_edits("Standing rooms", &d.standing);
    print_edits("Aisles (actor, link)", &d.aisles);
    print_edits("Barriers", &d.barriers);
    print_edits("Motion", &d.motion);
    print_edits("Boarding", &d.boarding);
    print_edits("Actor editions", &d.actor_editions);
    print_edits("Placements", &d.people);
    print_edits("Assignments", &d.assignments);
    print_edits("Required routes", &d.routes);
    print_edits("Roles", &d.cast);
    print_edits("Private states", &d.minds);
    print_edits("Earlier events", &d.earlier);
    print_edits("Earlier lessons", &d.earlier_lessons);
    print_edits("Custody", &d.objects);
    print_edits("Sight opportunities", &d.opportunities);
    print_edits("Signals", &d.signals);
    print_edits("Agreements", &d.agreements);
    print_edits("Dependencies", &d.dependencies);
    print_edits("Objectives", &d.objectives);
    for a in d.access {
        let tick = |t: Option<u64>| t.map_or_else(|| "unreachable".to_string(), |t| format!("tick {t}"));
        println!(
            "    Earliest from spawn · actor {} to {} · {} → {}",
            a.actor,
            a.anchor,
            tick(a.before),
            tick(a.after)
        );
    }
    Ok(())
}

fn plan(library: &Library, text: &str, selection: &[String]) -> Result<(), String> {
    let q: Request = serde_json::from_str(text).map_err(|why| why.to_string())?;
    let plan = library.plan(&q).map_err(|why| why.to_string())?;
    println!("{} · {:?} · no world started", q.intent, q.calendar);
    let mut previous = None;
    for c in plan.candidates() {
        println!("\n{} · {}", c.id, c.period);
        let review = match &c.review {
            Err(why) => {
                println!("  Cannot construct · {why}");
                continue;
            }
            Ok(r) => r,
        };
        questions::show_review(review);
        if let Some(left) = previous {
            print_changes(left, review)?;
        }
        previous = Some(review);
    }
    match selection {
        [] => Ok(()),
        [flag, file] if flag == "--review" => {
            if plan.proposal().brief.readings.is_empty() {
                return Err("no valid reading to review".into());
            }
            write_recipe(plan.proposal(), file)
        }
        [flag, id, reason, file] if flag == "--choose" => {
            let selected =
                plan.choose(id.parse().map_err(|_| "invalid reading")?, reason).map_err(|why| why.to_string())?;
            write_recipe(&selected, file)
        }
        _ => Err("Use --plan REQUEST [--review NEW_PROPOSAL | --choose ID REASON NEW_RECIPE]".into()),
    }
}

fn write_recipe(recipe: &Recipe, file: &str) -> Result<(), String> {
    let mut data = serde_json::to_vec_pretty(recipe).map_err(|why| why.to_string())?;
    data.push(b'\n');
    write_new(file, &data)?;
    let kind = if recipe.brief.choice.is_some() { "selected recipe" } else { "unselected proposal" };
    println!("Saved {kind} to {file}");
    Ok(())
}

fn describe_event(model: &Package, e: &osage_scenario::mission::Event) -> String {
    let actor = model.role(e.actor).unwrap_or("unknown role");
    let mut line = format!("verb {} at {} by {actor} (#{}), place {}", e.verb, e.tick, e.actor, e.place);
    if let Some(person) = e.recipient {
        line.push_str(&format!(", recipient {} (#{person})", model.role(person).unwrap_or("unknown role")));
    }
    if let Some(object) = e.object {
        line.push_str(&format!(", object {object}"));
    }
    if let Some(leader) = e.simultaneous_with {
        line.push_str(&format!(", simultaneous with event {leader}"));
    }
    line
}

fn describe_proof(run: &Run<Package>, o: Option<osage_scenario::mission::Outcome>) -> String {
    use osage_scenario::mission::Status;
    let Some(o) = o else { return "absent".into() };
    let proof = match o.status {
        Status::Met { tick, event } => {
            let row = run.commits().nth(tick as usize).expect("committed witness tick");
            let fact = row.receipt.events.iter().find(|e| e.id == event).expect("proving event");
            format!("met by {}", describe_event(run.model(), fact))
        }
        other => format!("{other:?}"),
    };
    format!("objective {} {proof}", o.objective)
}

fn describe_input(input: Option<osage_scenario::Perception>) -> String {
    use osage_scenario::Perception::*;
    match input {
        Some(Message { speaker, admitted, .. }) => {
            format!("from {speaker}, topic {} = {}{}", admitted.topic, admitted.value, citation(admitted.cited_origin))
        }
        Some(Speech { speaker, utterance, admitted, .. }) => {
            let heard = admitted.map_or_else(
                || "no admitted meaning".to_owned(),
                |a| format!("topic {} = {}{}", a.topic, a.value, citation(a.cited_origin)),
            );
            format!("from {speaker}, language {} form {} ({heard})", utterance.language, utterance.form)
        }
        Some(Sight { admitted, .. }) => format!("saw topic {} = {}", admitted.topic, admitted.value),
        Some(Question { asker, topic, .. }) => format!("question from {asker} on topic {topic}"),
        None => "absent".into(),
    }
}

fn inspect() -> Result<(), String> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let (mut catalogue, mut read_from, mut save_to) = (None, None, None);
    let mut args = args.as_slice();
    while let [flag, file, tail @ ..] = args {
        let target = match flag.as_str() {
            "--library" => &mut catalogue,
            "--load" => &mut read_from,
            "--save" => &mut save_to,
            _ => break,
        };
        if target.replace(file).is_some() {
            return Err(format!("repeated {flag}"));
        }
        args = tail;
    }
    let read = |file: &String| std::fs::read_to_string(file).map_err(|why| format!("{file}: {why}"));
    if let [flag, text, files @ ..] = args
        && flag == "--strategy"
    {
        if read_from.is_some() || save_to.is_some() {
            return Err("strategy search needs fresh builds without a recorded history".into());
        }
        return strategy::check(text, files, catalogue, None);
    }
    if let [flag, cap, text, files @ ..] = args
        && flag == "--tolerance"
    {
        if read_from.is_some() || save_to.is_some() {
            return Err("tolerance search needs fresh builds without a recorded history".into());
        }
        let cap = cap.parse().map_err(|_| "supply a nonnegative delay cap in ticks")?;
        return strategy::check(text, files, catalogue, Some(cap));
    }
    if let [flag, guide, text, sources @ ..] = args
        && flag == "--ask"
    {
        if read_from.is_some() || save_to.is_some() || catalogue.is_some() {
            return Err("a question takes an explicit guide and optional draft".into());
        }
        return questions::ask(&read(guide)?, text, sources);
    }
    if let [flag, file, namespace, revision, destination] = args
        && flag == "--split"
    {
        if read_from.is_some() || save_to.is_some() || catalogue.is_some() {
            return Err("split a standalone draft without a library or history".into());
        }
        let draft = Draft::from_json(&read(file)?).map_err(|why| why.to_string())?;
        return split(draft, namespace, revision, destination);
    }
    if let [flag, proposal, id, reason, file] = args
        && flag == "--choose"
    {
        if read_from.is_some() || save_to.is_some() {
            return Err("a choice has no run history".into());
        }
        let catalogue = catalogue.ok_or("--choose needs --library CATALOGUE")?;
        let library = Library::new(serde_json::from_str(&read(catalogue)?).map_err(|why| why.to_string())?)
            .map_err(|why| why.to_string())?;
        let proposal: Recipe = serde_json::from_str(&read(proposal)?).map_err(|why| why.to_string())?;
        let recipe = library
            .choose(&proposal, id.parse().map_err(|_| "invalid reading")?, reason)
            .map_err(|why| why.to_string())?;
        return write_recipe(&recipe, file);
    }
    if let [flag, request, selection @ ..] = args
        && flag == "--plan"
    {
        if read_from.is_some() || save_to.is_some() {
            return Err("a plan has no run history".into());
        }
        let catalogue = catalogue.ok_or("--plan needs --library CATALOGUE")?;
        let library = Library::new(serde_json::from_str(&read(catalogue)?).map_err(|why| why.to_string())?)
            .map_err(|why| why.to_string())?;
        return plan(&library, &read(request)?, selection);
    }
    let (args, continuation) = match args {
        [rest @ .., last] if last == "--resubmit" => (rest, Continuation::Resubmit),
        _ => (args, Continuation::Autonomous),
    };
    let (path, branch, trial) = match args {
        [option, path] if option == "--preview" => (path, None, None),
        [option, path, trial] if option == "--assess" => (path, None, Some(trial)),
        [path] => (path, None, None),
        [path, tick, change] => (
            path,
            Some((
                tick.parse::<u64>().map_err(|why| why.to_string())?,
                serde_json::from_str::<Frame>(change).map_err(|why| why.to_string())?,
            )),
            None,
        ),
        _ => return Err(
            "Usage: inspect [--library CATALOGUE] [--load ARCHIVE] [--save NEW_ARCHIVE] SOURCE [BEFORE_TICK FRAME_JSON [--resubmit]] or inspect [--library CATALOGUE] --preview SOURCE or --assess SOURCE TRIAL_JSON or [--library CATALOGUE] --strategy STUDY_JSON SOURCE... or [--library CATALOGUE] --tolerance CAP STUDY_JSON SOURCE... or --library CATALOGUE --plan REQUEST [--review NEW_PROPOSAL | --choose ID REASON NEW_RECIPE] or --library CATALOGUE --choose PROPOSAL ID REASON NEW_RECIPE or --split DRAFT NAMESPACE REVISION NEW_DIRECTORY or --ask GUIDE QUESTION [DRAFT [--review NEW_DIRECTORY | --choose ID REASON NEW_DIRECTORY]]"
                .into(),
        ),
    };
    if continuation == Continuation::Resubmit && branch.is_none() {
        return Err("--resubmit requires a tick and a replacement input".into());
    }
    if (args.len() == 2 || trial.is_some()) && (read_from.is_some() || save_to.is_some()) {
        return Err("use --load and --save on histories only".into());
    }
    let source = read(path)?;
    let package = if let Some(catalogue) = catalogue {
        let library = Library::new(serde_json::from_str(&read(catalogue)?).map_err(|why| why.to_string())?)
            .map_err(|why| why.to_string())?;
        let recipe: Recipe = serde_json::from_str(&source).map_err(|why| why.to_string())?;
        if args.len() == 2 {
            previews(&recipe.brief, |id| library.resolve_history(&recipe, id), |id| library.preview(&recipe, id));
            return Ok(());
        }
        library.compile(&recipe)
    } else {
        let draft = Draft::from_json(&source).map_err(|why| why.to_string())?;
        if args.len() == 2 {
            previews(&draft.brief, |id| draft.resolve_history(id), |id| draft.preview(id));
            return Ok(());
        }
        compile(&draft)
    }
    .map_err(|why| why.to_string())?;
    println!("{}", package.report());
    let scope = package.scope(Default::default()).map_err(|why| why.to_string())?;
    println!(
        "Mobile roles can reach {:?} · required beyond those routes {:?} · sight targets {:?} · channel endpoints {:?}",
        scope.reachable, scope.remote, scope.visible, scope.audible
    );
    if let Some(text) = trial {
        return assess(package, text);
    }
    let duration = package.duration();
    let run = if let Some(file) = read_from {
        restore(package, file)?
    } else {
        let mut run = Run::new(1, package);
        simulate_until(&mut run, duration).map_err(|why| why.to_string())?;
        run
    };
    show(&run);
    if let Some((tick, input)) = branch {
        let id = run.id().checked_add(1).ok_or("choose a new run ID in the host")?;
        let reason = match continuation {
            Continuation::Autonomous => "author comparison",
            Continuation::Resubmit => "author comparison, resubmit subsequent inputs",
        };
        let other = branch_at(&run, tick, id, reason, input, continuation)
            .map_err(|why| format!("{why}. To revalidate later recorded inputs, append --resubmit."))?;
        println!("Continuation {continuation:?} · both runs stop before tick {}", run.state().next_tick());
        show(&other);
        let diff = compare(&run, &other).map_err(|why| why.to_string())?;
        println!("\n{} shared commits", diff.shared_commits);
        for (actor, change) in diff.first_perceptions {
            let item = change.difference;
            println!(
                "First changed perception · {} (#{actor}) at {} · input {} · {} → {}",
                run.model().role(actor).unwrap_or("unknown role"),
                change.tick,
                item.index + 1,
                describe_input(item.left),
                describe_input(item.right)
            );
        }
        if let Some(change) = diff.first_feedback {
            let show = |entry: Option<osage_scenario::Feedback>| {
                entry.map_or_else(
                    || "absent".into(),
                    |entry| {
                        let o = entry.observation;
                        format!(
                            "actor {} at {} · topic {} · value {} · {:?}",
                            o.recipient, o.delivered, o.topic, o.value, entry.reception
                        )
                    },
                )
            };
            println!("First changed personal memory · {} → {}", show(change.left), show(change.right));
        }
        if let Some(heard) = diff.first_heard {
            let when = |value: Option<osage_scenario::Heard>| {
                value.map_or_else(
                    || "absent".into(),
                    |h| {
                        let o = h.report;
                        format!(
                            "signal {} at {} ({:?}) · {} → {}, topic {} = {}, revision {}, sent at {}{}",
                            o.id,
                            o.delivered,
                            h.reception,
                            o.source,
                            o.recipient,
                            o.topic,
                            o.value,
                            o.revision,
                            o.observed,
                            citation(h.cited_origin)
                        )
                    },
                )
            };
            println!("First changed reception · {} → {}", when(heard.left), when(heard.right));
        }
        if let Some(event) = diff.first_event {
            let when = |value: Option<osage_scenario::mission::Event>| {
                value.map_or_else(|| "absent".into(), |e| describe_event(run.model(), &e))
            };
            println!("First changed event · {} → {}", when(event.left), when(event.right));
        }
        if let Some(witness) = diff.first_outcome_difference {
            println!(
                "First changed proof · {} → {}",
                describe_proof(&run, witness.left),
                describe_proof(&other, witness.right)
            );
        }
        println!("Changed objective results · {:?}", diff.changed_objectives);
        if let Some(file) = save_to {
            save(&other, file)?;
        }
    } else if let Some(file) = save_to {
        save(&run, file)?;
    }
    Ok(())
}

fn main() -> ExitCode {
    match inspect() {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("{why}");
            ExitCode::FAILURE
        }
    }
}

fn citation(origin: Option<u64>) -> String {
    origin.map_or_else(String::new, |id| format!(" · cited origin {id}"))
}
