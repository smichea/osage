---
type: Attested Computation
title: The gaze bench
description: Measures how well each gaze estimator finds where a person looks on a dot-target task, in accuracy, precision, unread frames and drift; and checks itself against a simulated person whose gaze is known.
status: draft
tags: [oracle, gaze, benchmark]
runtime: shell
parameters:
  - { name: session, type: string, required: false }
executor:
  resource: https://github.com/smichea/osage/blob/main/packages/gaze/scripts/analyse.mjs
  receipt: [mode, source, screen, frames, distance, centre, fits]
attester:
  resource: https://github.com/smichea/osage/blob/main/packages/gaze/test/session.test.ts
generated: { by: "claude-code/claude-fable-5-2", at: "2026-12-07T23:26:00Z" }
---

# Computation

    npm test -w @osage/gaze
    npm run analyse -w @osage/gaze -- --synthetic
    npm run analyse -w @osage/gaze -- {session}

The first command is the bench checked against a truth that is known. A simulated person looks at the dots; the tests ask that the bench finds their gaze far better than answering the middle of the screen, sees the drift a moved head brings, counts the blinks as unread frames, reports worse figures for worse landmarks, and gives the same report for the same log. Continuous integration runs it.

The second prints the simulated person's report. The third prints the report of a session a person ran on the bench's page (`npm run dev -w @osage/gaze`) and saved. The report is the receipt.

# The task

13 calibration dots, 9 validation dots at other places, six prompted movements of the head, eight seconds each (go, then come back; the person may ask for none, and the second validation then tells how well the first repeats), the same 9 validation dots again. Each dot stays two seconds; its first half second is left out. The order of the dots comes from a seed.

# The figures

- **Accuracy:** for each validation dot, the distance from the dot to the middle of the estimates made while it was up; then the mean over the dots. In centimetres on the screen, and in degrees for the distance the person declared (`atan(cm / distance)`).
- **Precision:** the spread of a dot's estimates about their own middle (root mean square), and the root mean square of the steps between following estimates; medians over the dots. Given with the filter off and on: a filter flatters the steps.
- **Unread:** the share of the camera's frames, while the dots were up, that gave no estimate: no face, a blink, an iris outside its eye. The blink score also rises with lowered lids: at a threshold of 0.5 the first person measured lost every frame of the bottom targets, and the figures of that run flattered the estimators by leaving the hardest targets out; the threshold is 0.7.
- **Drift:** the accuracy of the second validation less that of the first.
- **Cost and age:** milliseconds to find a frame's landmarks, and from the camera taking the frame to its landmarks where the browser tells.
- **The floor:** what always answering the middle of the screen scores.

Each estimator is scored from 5, 9 and 13 calibration dots; with the models of an earlier session, also from none and from one.

# What it does not prove

A dot-target task has no reference tracker: its error is the estimator's plus the person's own unsteadiness on a dot, so an upper bound. The time from the eye's movement to the screen's light is not measured. One person is one person: a figure is for the people, glasses, light and camera it names.

# Used by

[osage-gaze](/modules/osage-gaze.md), [closed-form gaze calibration](/algorithms/closed-form-gaze-calibration.md), [filter with two states](/algorithms/fixation-gated-filter.md).
