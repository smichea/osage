// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Measures a session of the gaze bench from its log, outside the browser.
//
//   node scripts/analyse.mjs session.json                 the report of a saved session
//   node scripts/analyse.mjs session.json --prior a.json  … scored also from an earlier session's models
//   node scripts/analyse.mjs --synthetic [seed]           the simulated person: what the bench says of a known truth
//   … --json                                              the whole report as JSON instead of the table
//
// Node 23.6 or later reads the TypeScript sources as they are.

import { readFileSync } from "node:fs";
import { analyse, formatReport } from "../src/session.ts";
import { simulateSession } from "../src/synthetic.ts";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const after = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const read = (path) => JSON.parse(readFileSync(path, "utf8"));

let log;
if (flag("--synthetic")) {
  const seed = Number(after("--synthetic"));
  const mode = after("--mode") === "head" ? "head" : "gaze";
  log = simulateSession({ seed: Number.isFinite(seed) ? seed : 1, behaviour: { mode } });
} else {
  const path = args.find((arg, i) => !arg.startsWith("--") && args[i - 1] !== "--prior" && args[i - 1] !== "--mode");
  if (!path) {
    console.error("usage: node scripts/analyse.mjs <session.json> [--prior <report-or-session.json>] [--json]\n       node scripts/analyse.mjs --synthetic [seed] [--mode head] [--json]");
    process.exit(2);
  }
  log = read(path);
}

let prior;
const priorPath = after("--prior");
if (priorPath) {
  const earlier = read(priorPath);
  // Either a report, which holds its models, or a session, measured here to get them.
  prior = earlier.models ?? analyse(earlier).models;
}

const report = analyse(log, { prior });
console.log(flag("--json") ? JSON.stringify(report, null, 2) : formatReport(report));
