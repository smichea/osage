// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::{Draft, Library, Package, Recipe, compile, describe_input, describe_proof};
use osage_scenario::{
    run::strategy::Verdict,
    strategy::{Information, Plan, Study},
};

fn read(file: &str) -> Result<String, String> {
    std::fs::read_to_string(file).map_err(|why| format!("{file}: {why}"))
}

fn selected(file: &str, library: Option<&Library>) -> Result<Package, String> {
    let source = read(file)?;
    if let Some(library) = library {
        let recipe: Recipe = serde_json::from_str(&source).map_err(|why| why.to_string())?;
        library.compile(&recipe)
    } else {
        compile(&Draft::from_json(&source).map_err(|why| why.to_string())?)
    }
    .map_err(|why| format!("{file}: {why}"))
}

pub(super) fn check(
    text: &str,
    files: &[String],
    catalogue: Option<&String>,
    cap: Option<usize>,
) -> Result<(), String> {
    let study: Study = serde_json::from_str(text).map_err(|why| why.to_string())?;
    let library = match catalogue {
        None => None,
        Some(file) => {
            let products = serde_json::from_str(&read(file)?).map_err(|why| why.to_string())?;
            Some(Library::new(products).map_err(|why| why.to_string())?)
        }
    };
    let models = files.iter().map(|file| selected(file, library.as_ref())).collect::<Result<Vec<_>, _>>()?;
    println!(
        "Role {} · objectives {:?} · {} selected builds · {} transition budget",
        study.actor,
        study.objectives,
        models.len(),
        study.attempts
    );
    for (i, (file, model)) in files.iter().zip(&models).enumerate() {
        println!("  Build {i} · {file} · {} · {}", model.revision(), model.reading().label);
    }
    if let Some(cap) = cap {
        let limits = study.tolerance(&models, cap)?;
        println!("Observation delay · up to {} additional ticks · {} total transitions", cap, limits.attempts);
        for p in &limits.probes {
            println!("  Delay {} · {:?} · {} transitions · {} rejected", p.delay, p.outcome, p.attempts, p.rejected);
        }
        if !limits.complete() {
            println!("  Undetermined within this budget · the following bounds are partial");
        }
        if let Some(too_late) = limits.impossible_from {
            println!("  No common strategy starting at {too_late} extra ticks");
        }
        if let Some((ticks, plan)) = limits.witnessed {
            println!("  Verified delay · {ticks} extra ticks at {} Hz", models[0].ticks_per_second());
            verify(&study, &models, Information::Delayed(ticks), &plan)?;
        }
        return Ok(());
    }
    for (mode, label) in
        [(Information::Fixed, "Fixed sequence"), (Information::Participant, "Participant observations")]
    {
        let report = study.search(&models, mode)?;
        println!("{label} · {} transitions · {} rejected", report.attempts, report.rejected);
        match report.verdict {
            Verdict::Contradiction => println!("  No common strategy within this menu and duration"),
            Verdict::Unknown => println!("  Undetermined within this budget and set of admitted inputs"),
            Verdict::Witness(plan) => verify(&study, &models, mode, &plan)?,
        }
    }
    Ok(())
}

fn verify(study: &Study, models: &[Package], mode: Information, plan: &Plan) -> Result<(), String> {
    let delay = match mode {
        Information::Fixed => None,
        Information::Participant => Some(0),
        Information::Delayed(ticks) => Some(ticks),
    };
    println!("  Common strategy · {} decisions including waits", plan.decisions());
    for (i, model) in models.iter().enumerate() {
        let run = study.replay(model.clone(), mode, plan)?;
        println!("  Build {i} · verified with a fresh writer through tick {}", run.cut() - 1);
        for (tick, commit) in run.commits().enumerate() {
            for order in &commit.input.orders {
                println!("    Tick {tick} · requested destination {}", order.target);
            }
            if let Some(source) = delay.and_then(|d| tick.checked_sub(d)) {
                let mut perceptions = Vec::new();
                run.commits().nth(source).unwrap().receipt.append_perceptions(study.actor, &mut perceptions);
                for input in perceptions {
                    let text = describe_input(Some(input));
                    if source == tick {
                        println!("    Tick {tick} · {text}");
                    } else {
                        println!("    Tick {tick} · feedback from tick {source} · {text}");
                    }
                }
            }
        }
        if let Some(last) = run.commits().next_back() {
            for outcome in &last.receipt.outcomes {
                if study.objectives.contains(&outcome.objective) {
                    println!("    {}", describe_proof(&run, Some(outcome.clone())));
                }
            }
        }
    }
    Ok(())
}
