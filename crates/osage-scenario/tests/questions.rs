// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    BuildError, Draft,
    library::{Library, ProductKeys},
    questions::{Cue, Guide, Index, Span, Suggestion, Topic},
};
use std::collections::{BTreeMap, BTreeSet};

fn guide() -> Guide {
    serde_json::from_str(include_str!("data/questions.json")).unwrap()
}

const EXAMPLES: [(&str, &str, u64, usize); 5] = [
    ("arrivee de magellan a Samar", include_str!("data/sighting.json"), 1, 3),
    ("arrivee de Lully a versaille", include_str!("data/score.json"), 2, 2),
    ("une journée avec François Villon", include_str!("data/verse.json"), 1, 1),
    ("la crucifiction du christ", include_str!("data/witness.json"), 1, 2),
    ("la bataille entre Alexandre le Grand et Darius", include_str!("data/messenger.json"), 2, 2),
];

#[test]
fn the_five_questions_recover_ten_distinct_readings_and_zero_prior_choices() {
    let index = Index::new(guide()).unwrap();
    let mut readings = 0;
    for (query, text, id, n) in EXAMPLES {
        let d = Draft::from_json(text).unwrap();
        let hits = index.suggest(query);
        assert_eq!(hits.len(), 1);
        assert!(hits[0].missing.is_empty(), "{query} {:?}", hits[0].missing);
        assert_eq!(hits[0].revision, d.revision);
        let before = d.brief.clone();
        let (c, proposal) = index.propose(query, d, "topic", ProductKeys::named("example", 1)).unwrap();
        assert_eq!(before.readings, proposal.brief.readings);
        assert!(before.choice.is_some() && proposal.brief.choice.is_none());
        assert_eq!(proposal.brief.readings.len(), n);
        readings += n;
        let library = Library::new(c).unwrap();
        assert!(matches!(library.compile(&proposal), Err(BuildError::Unresolved(_))));
        assert!(library.choose(&proposal, id, " ").is_err());
        let approved = library.choose(&proposal, id, "Test this reading as a hypothesis.").unwrap();
        library.compile(&approved).unwrap();
        assert!(library.choose(&approved, id, "Unexpected reselection").is_err());
        assert!(proposal.brief.choice.is_none());
        if n == 3 {
            for other in [2, 3] {
                assert!(matches!(library.choose(&proposal, other, "Try landing."), Err(BuildError::Place(_))));
            }
        }
    }
    assert_eq!(readings, 10);
}

#[test]
fn a_phrase_is_not_a_fact_or_an_instruction_to_open_a_file() {
    let index = Index::new(guide()).unwrap();
    let score = || Draft::from_json(EXAMPLES[1].1).unwrap();
    let keys = || ProductKeys::named("test", 1);
    let query = "À Versailles, pas Lully ni Jean‑Baptiste LULLY. Et François Villon ?";
    let hits = index.suggest(query);
    assert_eq!(hits.len(), 2);
    assert!(hits.iter().all(|h| h.missing.is_empty()));
    let spans: Vec<_> = hits[0].matched["musician"].iter().map(|s| &query[s.start..s.end]).collect();
    assert_eq!(spans, ["Lully", "Jean‑Baptiste LULLY", "LULLY"]);
    let (mut c, p) = index.propose(query, score(), "id", keys()).unwrap();
    let library = Library::new(c.clone()).unwrap();
    assert!(matches!(library.choose(&p, 1, "Claim a first visit"), Err(BuildError::Unresolved(_))));
    c.populations[0].data.cast.clear();
    assert!(
        matches!(Library::new(c).unwrap().choose(&p, 2, "Old choice"), Err(BuildError::Invalid{path,..}) if path == "review")
    );
    let partial = index.suggest("lully");
    assert_eq!(partial[0].missing, BTreeSet::from(["place".to_string()]));
    assert!(index.propose("Lully", score(), "id", keys()).is_err());
    assert!(index.propose(EXAMPLES[0].0, score(), "id", keys()).is_err());
    for text in ["", "Lullyville", "Villon François", "Samaritain", "../data/score.json"] {
        assert!(index.suggest(text).is_empty());
    }
}

#[test]
fn bad_labels_are_rejected_and_file_order_has_no_effect() {
    for case in 0..6 {
        let mut g = guide();
        match case {
            0 => g.version = 2,
            1 => g.topics[0].revision.clear(),
            2 => g.topics.push(g.topics[0].clone()),
            3 => g.topics[0].cues.clear(),
            4 => g.topics[0].cues[0].aliases = vec!["…".into()],
            _ => g.topics[0].cues[1].name = g.topics[0].cues[0].name.clone(),
        }
        assert!(Index::new(g).is_err());
    }
    let mut g = guide();
    g.topics.reverse();
    for t in &mut g.topics {
        t.cues.reverse();
    }
    let text = "Lully, Darius, François Villon et Magellan";
    assert_eq!(Index::new(guide()).unwrap().suggest(text), Index::new(g).unwrap().suggest(text));
}

#[test]
fn prefix_index_matches_every_direct_scan_including_overlaps_and_shared_cues() {
    let mut g = guide();
    let topic = |revision: &str, patterns: &[(&str, &[&str])]| Topic {
        revision: revision.to_string(),
        qualifiers: vec![],
        cues: patterns
            .iter()
            .map(|(name, aliases)| Cue {
                name: name.to_string(),
                aliases: aliases.iter().map(|s| s.to_string()).collect(),
            })
            .collect(),
    };
    g.topics = vec![
        topic("a", &[("one", &["a", "a a", "a a b", "a"]), ("two", &["b a", "b"])]),
        topic("b", &[("one", &["b", "a b", "b a b"]), ("three", &["c c"])]),
    ];
    let index = Index::new(g.clone()).unwrap();
    for len in 0..=6 {
        for mut variant in 0..3_usize.pow(len) {
            let tokens: Vec<_> = (0..len)
                .map(|_| {
                    let t = ["a", "b", "c"][variant % 3];
                    variant /= 3;
                    t
                })
                .collect();
            let query = tokens.join(" ");
            let mut expected = Vec::new();
            for topic in &g.topics {
                let mut row =
                    Suggestion { revision: topic.revision.clone(), matched: BTreeMap::new(), missing: BTreeSet::new() };
                for cue in &topic.cues {
                    let mut spans = BTreeSet::new();
                    for spelling in &cue.aliases {
                        let phrase: Vec<_> = spelling.split_whitespace().collect();
                        for (i, window) in tokens.windows(phrase.len()).enumerate() {
                            if window == phrase {
                                spans.insert(Span { start: 2 * i, end: 2 * i + spelling.len() });
                            }
                        }
                    }
                    if spans.is_empty() {
                        row.missing.insert(cue.name.clone());
                    } else {
                        row.matched.insert(cue.name.clone(), spans.into_iter().collect());
                    }
                }
                if !row.matched.is_empty() {
                    expected.push(row);
                }
            }
            assert_eq!(index.suggest(&query), expected, "{query}");
        }
    }
}

#[test]
fn the_same_words_cannot_supply_both_commanders() {
    for spelling in ["Darius", "DARIUS!", " Darius—III "] {
        let mut g = guide();
        g.topics[4].cues[0].aliases.push(spelling.to_string());
        assert!(matches!(Index::new(g), Err(BuildError::Invalid { path, .. }) if path == "aliases"));
    }
    let hints = Index::new(guide()).unwrap().suggest("Darius");
    assert_eq!(hints[0].missing, BTreeSet::from(["first commander".to_string()]));
}

#[test]
fn an_unselected_proposal_keeps_its_documentary_choices_and_binds_the_reviewed_deadline() {
    use osage_scenario::library::{Catalogue, Recipe};
    let (query, source, id, _) = EXAMPLES[1];
    let (c, p) = Index::new(guide())
        .unwrap()
        .propose(query, Draft::from_json(source).unwrap(), "test", ProductKeys::named("test", 1))
        .unwrap();
    let mut disk: Catalogue = serde_json::from_slice(&serde_json::to_vec_pretty(&c).unwrap()).unwrap();
    let proposal: Recipe = serde_json::from_slice(&serde_json::to_vec_pretty(&p).unwrap()).unwrap();
    assert!(proposal.brief.choice.is_none());
    let l = Library::new(disk.clone()).unwrap();
    let view = l.review(&proposal, id).unwrap();
    assert_eq!(view.map.slice.alternatives[&12], [11]);
    assert_eq!(view.map.slice.choices[&12].rationale, "Test the revised meeting at B.");
    assert_eq!(view.objectives[&102].end, 120);
    let r = l.choose(&proposal, id, "Test the meeting.").unwrap();
    assert!(l.compile(&r).is_ok());
    disk.missions[0].data.objectives[2].end = 119;
    assert!(matches!(Library::new(disk).unwrap().choose(&proposal, id, "Same choice"),
        Err(BuildError::Invalid {path, ..}) if path == "review"));
}

#[test]
fn every_constructible_reading_replays_all_its_cuts_and_rejects_the_other_six_builds() {
    use osage_scenario::{
        archive::{Error, Limits, load, save},
        run::Run,
        simulate_until,
    };
    let index = Index::new(guide()).unwrap();
    let mut builds = Vec::new();
    let mut blocked = Vec::new();
    for (query, text, _, _) in EXAMPLES {
        let d = Draft::from_json(text).unwrap();
        let (c, proposal) = index.propose(query, d, "topic", ProductKeys::named("example", 1)).unwrap();
        let library = Library::new(c).unwrap();
        for row in &proposal.brief.readings {
            match library.choose(&proposal, row.id, "Check replay of this reading in isolation.") {
                Ok(chosen) => builds.push(library.compile(&chosen).unwrap()),
                Err(BuildError::Place(_)) => blocked.push((query, row.id, "place")),
                Err(BuildError::Unresolved(_)) => blocked.push((query, row.id, "unresolved")),
                Err(other) => panic!("{query} reading {} failed unexpectedly: {other}", row.id),
            }
        }
        assert!(proposal.brief.choice.is_none());
    }
    assert_eq!(blocked, [(EXAMPLES[0].0, 2, "place"), (EXAMPLES[0].0, 3, "place"), (EXAMPLES[1].0, 1, "unresolved")]);
    assert_eq!(builds.len(), 7);
    let mut checks = (0, 0);
    for (i, build) in builds.iter().enumerate() {
        // Reuse the same label and exact cut for every reader. They
        // supply no evidence that a different package is compatible.
        let mut reference = Run::new(1, build.clone());
        simulate_until(&mut reference, build.duration()).unwrap();
        let mut writer = Run::new(1, build.clone());
        for tick in 0..=build.duration() {
            simulate_until(&mut writer, tick).unwrap();
            let bytes = save(&writer).unwrap();
            let limits = Limits { bytes: bytes.len(), ticks: writer.cut() };
            for (j, other) in builds.iter().enumerate() {
                let restored = load(other.clone(), &bytes, limits);
                if i == j {
                    let replay = restored.unwrap();
                    assert!(replay.is_replay());
                    assert!(replay.commits().eq(writer.commits()));
                    assert_eq!(replay.state(), writer.state());
                    assert_eq!(save(&replay).unwrap(), bytes);
                    let mut child =
                        replay.fork_writer(2 + tick, "Continue with the original autonomous inputs.").unwrap();
                    simulate_until(&mut child, build.duration()).unwrap();
                    assert!(child.commits().eq(reference.commits()));
                    assert_eq!(child.state(), reference.state());
                    checks.0 += 1;
                } else {
                    assert!(matches!(restored, Err(Error::WrongBuild)));
                    checks.1 += 1;
                }
            }
        }
    }
    assert_eq!(checks, (188, 1128));
}
