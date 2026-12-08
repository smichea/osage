---
type: Module
title: osage-gaze
description: "Where a player looks, or points their head, from an ordinary webcam: features read from face landmarks, a calibration in closed form, a filter with two states, and the bench that measures them on a dot-target task."
resource: https://github.com/smichea/osage/tree/main/packages/gaze
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [gaze, webcam, calibration, bench, browser, engine]
generated: { by: "claude-code/claude-fable-5-2", at: "2026-12-07T23:26:00Z" }
---

# Purpose

Tell where on the screen a player looks, with the webcam they already have, and say how well. The survey behind it ([research 14](https://github.com/smichea/osage/blob/main/research/14-gaze-tracking.md)) found that a webcam's gaze designates rather than aims, and that no open tracker publishes its accuracy. So the module starts with the measurement (D-248): a bench, and baselines that need no model trained on gaze data.

It is an engine mechanism. What a world does with a gaze, and whether it asks for one, is the world's choice.

# Concepts

- **Frame:** what is kept of one picture of the camera: 24 landmarks of the face (the corners, lids and iris of each eye, six points of the rigid face), ten blendshapes (two blinks, eight looks) and the head's place as a 4×4 matrix. Coordinates only; the picture is never kept.
- **Estimator:** a named way to read a frame into a few numbers. Five baselines: `head` (the head's turn and place), `look` (the landmark model's eye-look blendshapes), `geometry` (each iris from the middle of its eye's corners, in eye widths), and the last two with the head added.
- **Calibration:** a map from an estimator's numbers to a point of the screen, fitted for one person from the frames taken while they looked at known targets.
- **Session:** one run of the task, logged: the screen, the steps shown and when, and every frame.
- **Report:** what a session measures: accuracy, precision, unread frames and drift for every estimator and calibration budget, filter off and on.

# Architecture

The package is plain TypeScript with no dependency but the landmark model's package, which only the page uses.

- `frame` names the landmarks and blendshapes kept, by their indices and names in MediaPipe's face landmarker.
- `features` holds the estimators. An estimator answers null for a frame it cannot read: no face, a blink, an iris outside its eye.
- `ridge` fits and applies a calibration ([closed-form gaze calibration](/algorithms/closed-form-gaze-calibration.md)).
- `filter` steadies a stream of points ([filter with two states](/algorithms/fixation-gated-filter.md)).
- `protocol` builds the steps of the task from a seed: 13 calibration dots, 9 validation dots, six prompts to move the head, eight seconds each with words before and after, the 9 validation dots again.
- `metrics` defines the figures. `session` makes the report from a log, as a pure function: every frame is answered by each fitted model, and each validation dot is scored from the frames taken while it was up, less its first half second.
- `synthetic` is a simulated person: two eyeballs in a head before a pinhole camera, with an angle between the eye's axis and the line of sight, and plain noise. It writes the same log a camera would.
- `bench/` is the page: questions about the session, the screen sized with a card, the camera and its landmarks, the dots, the report, the log saved as a file.
- `calibration` is what a session leaves for later: each estimator's model, the screen and camera it was fitted on, its accuracy at the validation, and its dots as lessons (`seen`) for the learner below. One look at a known place moves a model for a person who sits elsewhere than at the calibration. 
- `drift` measures how a calibration goes wrong with time. On the calibration's screen of the second page the pointer is a cross; a click says the person is looking at it. A recording holds the clicks, every frame of the camera and the model as fitted. From it: the miss at each click, its growth a minute, how it moves with time and with each number of the head, and what is left by four remedies scored on the same later clicks — one centring, centring at every click, a correction foretold from the head alone by a ridge fitted on earlier clicks, and both. On the simulated person a head that wanders gives a drift the head's corrector takes most of; on a person nothing is established yet.
- The page learns from the clicks as they come (`Learner` in `drift`): each dot of the calibration and each click on the cross is a lesson — all that was read of the eyes (`eyesRead`: the eye-look blendshapes and the irises in their eyes, whichever estimator the calibration answers with), the head, the place of the cross and what the calibration missed it by. The calibration keeps its dots as lessons (`seen`, 31 of them: every dot is a known place), so what follows the eyes is one fit that starts from the dots and goes on with the clicks; a calibration made before that has none, and until eight clicks its own answer is moved by the mean miss of the last five. From eight lessons, a ridge from the eyes and the head to the place of the cross answers in the calibration's stead, refitted at every click, as strict as leaving a tenth of the clicks out says it must be (chosen again every ten clicks): on a straight line at first, with the squares and products of the eyes' reading from 25 clicks, and from 60 with the head's squares and the products of the eyes with the head, once 40 lessons were taken with the head moved. Each number of the head has a floor under the spread it is taken to have in the fit (1.7° of turn, half a centimetre of place): a head that stayed through the lessons has only its jitter to show, and the fit must not answer from it when the head does move. The lessons are kept in the browser with the calibration, and travel in the calibration's file when it is saved (`taught`), so that one file brings both back; they are one calibration's and one estimator's, and the last 300 clicks are kept. Every experiment of the page follows the eyes through the same learner. The calibration is one screen, full from its first dot to its last click: the dots when there are none yet or when it is started over, then the cross to click on. That screen is light unless the person chooses the dark one: the screen is a lamp before the face, and a person calibrated on a dark screen found the sharp disc well above their eyes on a page of text (not yet measured apart from the fault below). When the following begins on an experiment, and whenever the person asks, they look at the middle for two seconds: a new sitting begins, and what the learner still misses in the mean on the places known in this sitting — that look, then the clicks — is added to its answers, a constant, with nothing learnt lost. The day the dots became lessons that look had stopped doing anything, since it moved the calibration's own model, which no longer answered; the tracker's test with the simulated person now holds it. A head drawn in 3D in a corner shows the head as read, over an outline of where it was when the following began.
- `iris` fits a circle to the edge between an iris and the white of the eye in the camera's own picture, along the sides the lids leave bare, to a fraction of a pixel: the landmark model works on a small copy of the face, and a degree of gaze is about half a pixel of the iris at 1280 by 720. The page carries the fitted centres in each frame, and the estimator `refined` is `geometry` with them. On drawn eyes the fit lands within a quarter of a pixel; what it gains on a person is for the bench to say. The pages let the person pick the camera and the size of its picture, so that a phone plugged in as a webcam can be tried.
- What 206 clicks of one person with a still head said (2026-12-08, a webcam of 1280 by 720, an eye 64 pixels wide, an iris 20): learning from the clicks levels off near 2.5 cm at 50 cm whatever the number of clicks; the eye-look blendshapes are not a straight line of where the eyes look (3.9 cm linear, 2.7 cm with squares and products, which the correction learns from 40 clicks on); the iris fitted in the picture with its radius fixed is the truest reading (2.3 cm) and the noisiest from frame to frame (1.7 cm, against 0.9 cm for the landmark model's iris, which is smoother and further off); no channel of the picture nor a blur fits better than the red. The page therefore fits the irises on the pictures between two runs of the landmark model, which is slow, to have more fits to average; and a click is read from the half second that ends a tenth of a second before it. The person's eyes were half covered by their lids and dimly lit, the camera looking down at eyes that look down at the screen: where the camera sits and the light on the face are part of the measure.
- What 247 clicks of the same person said, the head turned by 17° and 26° and tilted over seven minutes, its place hardly moved (a spread of 1.4 cm in distance, which followed the head's pitch at -0.85) (2026-12-08, the same webcam, eyes kept): the calibration alone missed by 6.5 cm; each click answered from the ones before it, the earlier correction (fitted irises curved, head on a straight line, fitted to the calibration's miss) left 5.0 cm, and the `Learner` as it is leaves 3.0 cm — 2.4 to 2.6 cm past the hundredth click — and 2.2 cm on the 206 clicks with the head still. Three things made the difference, each measured on clicks the fit had not seen: the blendshapes and the fitted irises together (2.4 cm) rather than the better of the two (2.75 cm); the head's squares and the products of the eyes' reading with the head, which a head on a straight line cannot give (for the blendshapes, 3.2 cm without them and 2.75 cm with); and fitting the place of the cross rather than the calibration's miss, because a calibration made with the head still answers wildly once the head has moved (4.1 cm against 3.0 cm). A kernel ridge and small networks of 8 to 32 units on the same readings did no better than the ridge with products (2.4 cm): what is left is in the readings, not in the shape of the fit. Clicks left out at random were missed by 0.4 to 0.6 cm less than clicks left out in blocks of time: something slow that neither the eyes' reading nor the head's says is still there. Of the head it is the turn that counted: without it 3.6 cm, without the head's place 2.9 cm, as with it. What moving nearer or further does is not measured yet. The floor under the head was found on this recording: the person began to turn their head after the thirtieth click, the fit had read the jitter of a still head as signal, and clicks 25 to 60 were missed by 4.8 cm; with the floor by 2.5 cm, and all of them by 2.5 cm in place of 3.0. From the 31 dots of a session made three hours earlier, with no click yet, the first eight clicks of three recordings were missed by 1.8 to 2.2 cm, where the calibration's own models missed those recordings by 3.0 to 6.5 cm; over whole recordings the learner left 2.5, 2.2 and 1.8 cm from the dots as from nothing.
- `fovea` is the curve that says how much is kept at a distance from the place looked at: everything within an inner radius, a tenth at an outer radius, a Gaussian between and beyond. It also records the two radii a person keeps, as sizes and as angles. `letters` swaps the letters of a word for others of a like shape, more of them as less is kept.
- `view/` is the second page, which follows the eyes with a stored calibration. Five experiments share the curve: a text and a picture blurred away from the gaze (five layers of growing blur stand for the curve), a black screen with the point and the two discs alone, a scene in 3D whose balls take fewer faces away from the gaze, and a text that stays sharp but whose letters are swapped away from it. The person sets the two radii with sliders, the arrows or the wheel, and keeps them; `F` turns the following off to compare. The calibration and the radii stay in the browser's own storage.

# Interfaces

- `analyse(log, { prior })` gives the report of a session; `formatReport` prints it as a table. With `prior`, the models of an earlier session are scored as they were and moved by one target.
- `npm run dev -w @osage/gaze` serves the bench's page. `?source=synthetic` runs it with the simulated person, `?seed=` fixes the order of dots, `?move=` sets the seconds of head movement, `?delegate=GPU` moves the landmarks to the graphics card.
- `npm run analyse -w @osage/gaze -- session.json [--prior earlier.json] [--json]` measures a saved session outside the browser; `--synthetic [seed] [--mode head]` measures the simulated person.
- `view.html` of the same server follows the eyes. It calibrates on its own screen (a minute of dots, eyes only, then clicks on a cross for as long as the person likes) or takes a saved calibration or session log; `?source=mouse` lets the pointer stand for the eyes, with no camera, and `?blur=` sets the blur outside the disc.
- `npm run drift -w @osage/gaze -- gaze-drift-….json [--corrector out.json]` reports the drift of saved recordings and may write the head's corrector fitted on all their clicks.
- The landmark model is an asset of the manifest (`assets/mediapipe/face_landmarker.task`, Apache-2.0), fetched by `python3 tools/fetch-assets.py`. The page says so when it is missing.

# Invariants

- The camera's pictures stay in the page's memory. The page fetches its own files from the machine that served it and nothing else: the model and the landmark code are served locally, never from a third party.
- A log holds coordinates, not pictures, and leaves the page only when the person saves it. It names nobody.
- A report is a pure function of its log: the same log gives the same report, also after being written as JSON and read again.
- No estimator uses weights trained on a gaze dataset. The landmark model is the only learnt part, under Apache-2.0.
- Figures state their definitions and their distance: accuracy is the distance from a target to the middle of its samples; degrees are for the distance the person declared.

# Knowledge

- [Closed-form gaze calibration](/algorithms/closed-form-gaze-calibration.md)
- [Filter with two states](/algorithms/fixation-gated-filter.md)
- [The gaze bench](/oracles/gaze-bench.md)

# Reuse

The frame format, the features and the report are independent of the browser: a native client that produces the same frames gets the same report. The simulated person and the dot-target task serve any tracker that outputs a point of the screen.

# Limits

- Nothing has been measured on a person yet. The figures in the tests are the simulated person's: they check the bench, not a face.
- The landmarks run on the page's main thread; a game needs them on a worker.
- Latency is measured from the camera's frame to its landmarks, where the browser tells when the frame was taken. From the eye's movement to the screen's light takes a light and a sensor, which the bench does not have.
- The distance from the eyes to the screen is what the person says. The estimate from the iris needs the camera's field of view, which is assumed.
- A calibration made with a still head does not know what a moved head does: the estimators with the head added can be worse after the head has moved.
- The browser client only. A native client needs the landmark model outside MediaPipe's own runtime.
