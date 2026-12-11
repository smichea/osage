# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
from copy import deepcopy
from pathlib import Path
import runpy
import unittest

AUDIT=runpy.run_path(str(Path(__file__).with_name('check-score-codec.py')))


class LedgerTests(unittest.TestCase):
    def test_exact_classification_includes_welcome_and_contiguous_byte_ranges(self):
        row=dict(name='b',wireEnd=105,welcomeFrame={'end':20},
                 wireCounts={'welcome':{'frames':1,'bytes':20},'pose-suffix':{'frames':2,'bytes':85}},
                 reliableClasses=[[20,'welcome'],[105,'pose-suffix']])
        AUDIT['validate_ledger'](row)
        for key,val in [('wireEnd',106),('reliableClasses',[[21,'welcome'],[105,'pose-suffix']]),
                        ('reliableClasses',[[20,'welcome'],[50,'pose-suffix'],[105,'pose-suffix']])]:
            bad=deepcopy(row)
            bad[key]=val
            with self.assertRaises(ValueError):
                AUDIT['validate_ledger'](bad)
