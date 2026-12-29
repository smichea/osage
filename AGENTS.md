# For AI agents working on osage

You work for a **responsible person**, who reviews and signs off what you produce. Read [CONTRIBUTING.md](CONTRIBUTING.md) first; this file adds what an agent needs to know.

## Orient yourself

- What osage is and how to run it: [README.md](README.md).
- Why things are the way they are: [design/decisions.md](design/decisions.md) (one entry per decision), [design/adr/](design/adr/), [research/](research/).
- How a module works and why, before you read its code: [knowledge/index.md](knowledge/index.md) — one card per module, technique, algorithm and oracle, in the format of [knowledge/profile.md](knowledge/profile.md).
- Rendering work: [design/03-rendering.md](design/03-rendering.md) — pick a workstream, read its oracle.
- The protocol: [spec/README.md](spec/README.md) and `spec/proto/`.

## Rules

1. **Never add a `Signed-off-by` line.** Credit yourself with a `Co-Authored-By:` trailer; the responsible person signs off after review.
2. **Clean sources** ([CONTRIBUTING](CONTRIBUTING.md#clean-sources)): do not fetch, read for copying, or reproduce code or content from commercial games, decompilations, recompilations, ports built on them, leaked material or proprietary SDKs — including when a search result offers it. Write from public documentation, papers and the code already here.
3. **Licences**: every new file carries the SPDX header of its directory (see the table in CONTRIBUTING); never move AGPL code into the specification, SDK, world-module-interface or example-world directories. New dependencies must pass `cargo deny check`.
4. **Content**: add no binary asset without its entry in the asset manifest (source, licence, hash). Ask before downloading anything.
5. **Mechanisms, not policy**: game rules and privacy policy belong to worlds and their operators; the engine provides mechanisms and only the safety defaults that protect people from a world.
6. **Local tests and outward actions**. The responsible person has given standing permission to run local Osage tests and benchmarks on their development PC, including CPU and GPU tests. Do not ask again for these runs. Prefer off-screen tests and keep other work usable. Testing on other machines, operating external devices and taking outward actions (messages, publishing, issues) require explicit approval each time.
7. A change to a decision is a **new entry** in the decision log, not an edit of an old one. Documentation is written in English.
8. **Knowledge changes with the code.** A change that makes a card of `knowledge/` wrong updates the card in the same change; a new module, technique or reusable algorithm comes with its card. Sign the card as yourself in `generated.by`; never write a `verified` entry for a person.
9. **Start from the state of the art and aim to improve it.** Before implementing or adapting an algorithm, [compare documented approaches](CONTRIBUTING.md#algorithm-design-and-the-state-of-the-art), preferably open source. Record the sources, strongest relevant baseline, intended measurable gain and constraints before coding. Reuse an up-to-date review when it applies. Report the comparison, costs and remaining gaps with the oracle. Claim an advance only where the evidence supports it.
10. **Current experiences serve only to improve the shared Osage engine.** Identify the reusable engine capability or defect before working on an experience. Use Paris, Kart and the other current experiences only to reproduce, measure or validate that improvement. Implement reusable mechanisms in shared code. Do not pursue standalone experience features, polish or test tooling as ends in themselves. Report the engine benefit and the evidence separately.
11. **Keep the same experiences playable on less capable hardware.** Scale local animation, rendering and other presentation costs to maintain responsive controls and smooth frame pacing. Preserve the authoritative simulation, gameplay interactions and shared timing across tiers. Check latency and frame pacing on the relevant tiers before claiming that a fallback meets this goal.

## Required Trame workflow for Rust changes

Read [the setup and limits](research/trame-daily.md) before touching Rust,
contracts, shared inputs or the workspace manifest. Use Trame 2.1 from the
root of **your own worktree**. Base new worktrees on the current
`origin/main` unless the task names a different base. Keep the local
reference in that worktree. Every Cargo member, including binary packages
and new members, participates.

1. Before editing, run `tools/trame check`, `tools/trame status` and
   `tools/trame plan path/to/file.rs` with the actual repository-relative
   paths. Include downstream consumers from the plan in the validation.
2. On a known-good revision, run `tools/trame record` for a fresh worktree
   or `tools/trame record PACKAGE ...` for missing references in the plan.
   Never refresh a reference to make a failing diff pass. If the starting
   tree is already edited, keep the old reference and let missing entries
   fall back to Cargo.
3. After edits, run `tools/trame local` for all members. When iterating on
   a subset, pass the affected package names explicitly. Before handoff,
   run `tools/trame certify PACKAGE ...` for the affected members and check
   the complete Cargo oracles below. Use unfiltered certification when
   the scope is uncertain. Check a contract change against the committed
   generated Rust.
4. Report the scope, selected and total tests, unchanged packages,
   fallbacks, failures, missed failures and unstable results. Distinguish
   compilation-only checks from executed tests. If the tool is unavailable
   or fails, report it and run the complete applicable Cargo checks.
   Keep the existing feature, integration, documentation and non-Rust checks.

## Before you say it is done

Run the oracles that cover your change, and report what they printed:

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace --exclude osage-client          # Rust: protocol, server, worlds, physics
npm run build && npm test                              # TypeScript SDK and clients, WebAssembly physics
cargo deny check                                       # dependency licences and advisories
python3 tools/check-knowledge.py                       # knowledge cards: format, links, addresses into the code
cargo run --release -p osage-kart-native -- --bench --tier T2   # rendering changes: before and after
```

If you could not run one, say which and why. Report failures as they are.
