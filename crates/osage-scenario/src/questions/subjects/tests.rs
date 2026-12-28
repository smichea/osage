// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::questions::{Guide, Index, Qualifier, words};
use std::cmp::Reverse;

fn battle() -> Draft {
    Draft::from_json(include_str!("../../../tests/data/messenger.json")).unwrap()
}

#[derive(Clone, Copy)]
struct Choice {
    mask: u8,
    places: u8,
}

// Enumerate subsets of the compatible phrases on the original words.
// Accept only a disjoint union equal to the full set of covered words.
// Independent of token compression and the path over the saved request.
fn exhaustive(need: u8, options: &[Choice], place: u8) -> bool {
    if need == 0 {
        return true;
    }
    for (i, c) in options.iter().enumerate() {
        if c.places & place != 0 && need & c.mask == c.mask && exhaustive(need ^ c.mask, &options[i + 1..], place) {
            return true;
        }
    }
    false
}

fn greedy(need: u8, options: &[Choice], place: u8) -> bool {
    let mut left = need;
    for c in options {
        if left & c.mask == c.mask {
            if c.places & place == 0 {
                return false;
            }
            left ^= c.mask;
        }
    }
    left == 0
}

#[test]
fn all_short_phrase_catalogues_match_the_disjoint_subset_oracle() {
    let draft = battle();
    let tokens = words("île rive mât quai");
    let targets = [("first".into(), Subject::Place(101)), ("second".into(), Subject::Place(102))].into();
    let mut errors = [[0usize; 2]; 4];
    let (mut cases, mut accepted) = (0, 0);
    // Four words with either reference per span. On three words also
    // include phrases mapping to both places. Empty spans never match.
    for (n, base) in [(4usize, 3usize), (3, 4)] {
        let spans: Vec<_> = (0..n).flat_map(|i| (i + 1..=n).map(move |end| (i, end))).collect();
        for mut key in 0..base.pow(spans.len() as u32) {
            let mut query = Suggestion {
                revision: draft.revision.clone(),
                matched: Default::default(),
                missing: Default::default(),
            };
            let mut options = vec![];
            let mut need = 0;
            for &(i, end) in &spans {
                let places = (key % base) as u8;
                key /= base;
                if places == 0 {
                    continue;
                }
                let mask = (1u8 << end) - (1u8 << i);
                need |= mask;
                options.push(Choice { mask, places });
                for (place, name) in [(1, "first"), (2, "second")] {
                    if places & place != 0 {
                        query
                            .matched
                            .entry(name.into())
                            .or_default()
                            .push(Span { start: tokens[i].1.start, end: tokens[end - 1].1.end });
                    }
                }
            }
            options.sort_by_key(|c| (Reverse(c.mask.count_ones()), c.mask.trailing_zeros()));
            let request = SubjectRequest::collect(&tokens[..n], &draft, &query, &targets).unwrap();
            for (reading, place) in draft.brief.readings.iter().zip([1, 2]) {
                cases += 1;
                let truth = exhaustive(need, &options, place);
                accepted += usize::from(truth);
                let compatible = |c: &Choice| c.places & place != 0;
                let answers = [
                    options.is_empty() || options.iter().any(compatible),
                    options.iter().all(compatible),
                    greedy(need, &options, place),
                    request.explain(reading).is_ok(),
                ];
                for (col, predicted) in errors.iter_mut().zip(answers) {
                    if predicted != truth {
                        col[usize::from(truth)] += 1;
                    }
                }
            }
        }
    }
    println!(
        "{cases} evaluations · {accepted} compatible · extra/missed for any, all, longest and complete {errors:?}"
    );
    assert_eq!(cases, 126290);
    assert_eq!(errors[3], [0, 0]);
    assert!(errors[..3].iter().all(|n| n[0] + n[1] > 0));
}

#[test]
fn many_overlapping_phrases_do_not_require_enumerating_interpretations() {
    let draft = battle();
    let mut guide: Guide = serde_json::from_str(include_str!("../../../tests/data/questions.json")).unwrap();
    let topic = guide.topics.iter_mut().find(|t| t.revision == draft.revision).unwrap();
    topic.qualifiers = (1..=16)
        .map(|width| Qualifier {
            name: format!("span {width}"),
            aliases: vec![vec!["dock"; width].join(" ")],
            target: Subject::Place(101),
        })
        .collect();
    let index = Index::new(guide).unwrap();
    let text = format!("Alexandre et Darius à {}", vec!["dock"; 512].join(" "));
    let prepare = || {
        let tokens = words(&text);
        let hit = index.match_cues(&tokens).pop().unwrap();
        SubjectRequest::collect(&tokens, &draft, &hit, &index.qualifiers[&draft.revision]).unwrap()
    };
    let request = prepare();
    assert_eq!(request.0.len(), 512);
    assert_eq!(request.0.iter().map(|options| options.len()).sum::<usize>(), 8072);
    assert_eq!(request.explain(&draft.brief.readings[0]).unwrap(), vec![Subject::Place(101); 32]);
    assert!(request.explain(&draft.brief.readings[1]).is_err());
    if !cfg!(debug_assertions) {
        use std::{hint::black_box, time::Instant};
        let mut samples = [vec![], vec![]];
        for _ in 0..21 {
            let begin = Instant::now();
            let req = black_box(prepare());
            samples[0].push(begin.elapsed().as_micros());
            let start = Instant::now();
            for row in &draft.brief.readings {
                black_box(req.explain(row).is_ok());
            }
            samples[1].push(start.elapsed().as_micros());
        }
        for (i, mut sample) in samples.into_iter().enumerate() {
            sample.sort_unstable();
            println!(
                "{} · 512 words and 8,072 spans · 21 samples µs min/median/max {}/{}/{}",
                ["find and bind", "check both"][i],
                sample[0],
                sample[10],
                sample[20]
            );
        }
    }
}
