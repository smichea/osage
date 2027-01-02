## What and why

<!-- One or two sentences; link the task. -->

## Oracle

<!-- Which checks you ran and what they printed (tests, bench before and after with the machine and tier, reference images). -->

<!-- For loading, delivery or presentation changes, link the relevant
     design/19-progressive-entry.md evidence or identify unmeasured gates.
     Include cold/warm time to control, device-specific bytes and how
     the playable base behaves when optional resources stall or arrive. -->

## Checklist

- [ ] Commits are signed off by a person (`git commit -s`); AI agents are credited with `Co-Authored-By`, never sign off
- [ ] New files carry the SPDX header of their directory; new dependencies pass `cargo deny check`
- [ ] Clean sources: nothing from commercial games, decompilations, ports or proprietary SDKs
- [ ] New content is listed in the asset manifest with its licence
- [ ] A changed decision is a new entry in `design/decisions.md`
