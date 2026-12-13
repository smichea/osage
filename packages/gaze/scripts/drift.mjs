// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Measures the drift in a recording of clicks made on the page that follows the eyes.
//
//   node scripts/drift.mjs gaze-drift-….json [more.json …]   the report of each recording
//   … --json                                                the reports as JSON
//   … --corrector out.json                                  also writes the head's corrector fitted on all the clicks given

import { readFileSync, writeFileSync } from "node:fs";
import { analyseDrift, clickSamples, fitCorrector, formatDriftReport } from "../src/drift.ts";

const args = process.argv.slice(2);
const out = args.includes("--corrector") ? args[args.indexOf("--corrector") + 1] : undefined;
const paths = args.filter((arg, i) => !arg.startsWith("--") && args[i - 1] !== "--corrector");
if (!paths.length) {
  console.error("usage: node scripts/drift.mjs <gaze-drift.json> [more.json …] [--json] [--corrector out.json]");
  process.exit(2);
}
const recordings = paths.map((path) => JSON.parse(readFileSync(path, "utf8")));
const reports = recordings.map((recording) => analyseDrift(recording));
if (args.includes("--json")) console.log(JSON.stringify(reports, null, 2));
else reports.forEach((report, i) => console.log(`${paths[i]}\n${formatDriftReport(report)}\n`));
if (out) {
  const samples = recordings.flatMap((recording) => clickSamples(recording));
  writeFileSync(out, JSON.stringify({ format: "osage-gaze-corrector/1", clicks: samples.length, ...fitCorrector(samples) }));
  console.log(`corrector fitted on ${samples.length} clicks: ${out}`);
}
