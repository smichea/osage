#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Boundary and attribution controls for full-window native writes."""
from pathlib import Path
import runpy
import unittest

AUDIT = runpy.run_path(str(Path(__file__).with_name("check-door-hinted-ingress.py")))


class HintedIngress(unittest.TestCase):
    def test_clock_overlap_keeps_a_possible_fifo_extension_uncertain(self):
        self.assertEqual(AUDIT["head_at"](5, (4, 4)), "exactly_next_in_fifo")
        self.assertEqual(AUDIT["head_at"](5, (4, 5)), "clock_overlap")
        self.assertEqual(AUDIT["head_at"](5, (5, 5)), "already_in_regional_history")
        self.assertEqual(AUDIT["head_at"](6, (4, 4)), "skips_unadmitted_input")
        for lo, hi, label in ((99, 99.9, "before_cut"), (100, 101, "boundary_overlap"),
                              (102, 199, "during_cut"), (199, 201, "boundary_overlap"),
                              (202, 203, "after_restoration")):
            self.assertEqual(AUDIT["phase_at"](lo, hi, (100, 102), (200, 202)), label)

    def test_second_half_must_cover_the_required_start_for_every_possible_source(self):
        measure = AUDIT["fixed_second_packet"]
        options = [dict(ordinary_first=head) for head in (5, 7)]
        self.assertEqual(measure(28, options), "skips_required_command")
        self.assertEqual(measure(29, options), "depends_on_source_write")
        self.assertEqual(measure(31, options), "covers_required_command")

    def test_repeated_heads_are_counted_per_visit_and_generation(self):
        base = dict(kind="shifted", phase="after_restoration", bounded=True, generation=1,
                    first=4, ordinary_first=2, hint_tail=3, fifo_start="exactly_next_in_fifo", head_location="not_yet_at_gateway",
                    newly_covered_missing=[28, 29])
        cells = [dict(cell=name, sender="admitted-prefix", offers=[base, base],
                      fifo_extensions_with_a_possible_shifted_source=[]) for name in ("page", "worker")]
        group, = AUDIT["summarize"](cells)
        self.assertEqual((group["offers"], group["not_yet_at_gateway"], group["distinct_missing_heads"]), (4, 4, 2))
        self.assertEqual(group["distinct_newly_covered_missing"], 4)

    def test_an_extension_inside_the_filter_bracket_keeps_both_first_candidates(self):
        extensions = [dict(first=1, last=3, admitted_host_ms=10, possible_writes=[8]),
                      dict(first=4, last=4, admitted_host_ms=12, possible_writes=[12, 13])]
        states = [(7, 0, 0), (10, 0, 3), (11, 1, 3), (12, 1, 4)]
        result = AUDIT["first_restored_extension"](extensions, states, [s[0] for s in states], (10, 11),
                                                  {8: "ordinary", 12: "shifted", 13: "ordinary"})
        self.assertEqual(result["fifo_depth_at_removal"], [0, 3])
        self.assertEqual([r["first"] for r in result["candidates"]], [1, 4])
        self.assertEqual(result["candidates"][1]["source_types"], ["ordinary", "shifted"])

    def test_fifo_attribution_keeps_all_compatible_native_writes(self):
        def write(ident, first, last, at):
            return dict(id=ident, first=first, last=last, atUnixMs=at)
        writes = [write(1, 1, 7, 1), write(2, 10, 12, 2), write(3, 7, 12, 3),
                  write(4, 8, 12, 7), write(5, 8, 12, 9)]
        states = [(7, 0, 7), (10, 0, 12), (11, 1, 12)]
        hits = [(5, 7), (8, 12)]
        reduced = AUDIT["fifo_extensions"](writes, states, hits, 0, 11)
        self.assertEqual([(r["first"], r["last"], r["possible_writes"]) for r in reduced],
                         [(1, 7, [1]), (8, 12, [3, 4])])
        # A wider clock bracket also admits the final offer as a possible cause.
        reduced = AUDIT["fifo_extensions"](writes, states, hits, -2, 11)
        self.assertEqual(reduced[-1]["possible_writes"], [3, 4, 5])
        with self.assertRaisesRegex(ValueError, "no compatible"):
            AUDIT["fifo_extensions"](writes[:2], states, hits, 0, 11)


if __name__ == "__main__":
    unittest.main()
