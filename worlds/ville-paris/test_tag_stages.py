# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import unittest

stage = runpy.run_path(str(Path(__file__).with_name('check-tag-stages.py')))


class TestBatch(unittest.TestCase):
    @staticmethod
    def trace(last=120, count=2, second=110, scope=1):
        return ('osage_publication: dispatch=1 session=1 entity=12 kind="change" digest=f before_us=105 after_us=107 accepted=true\n'
                f'osage_publication: dispatch=1 session=2 entity=12 kind="change" digest=f before_us={second} after_us=115 accepted=true\n'
                f'osage_publication_batch: dispatch={scope} entity=12 kind="change" digest=f count={count} '
                f'received_us=100 locked_us=102 delivered_us={last} synchronous=false\n')

    def parse(self, source, mode='deferred'):
        with TemporaryDirectory() as tmp:
            p = Path(tmp)/'region.log'
            p.write_text(source)
            return stage['read_events'](p, mode)

    def test_buffer_has_one_enqueued_stamp_per_session(self):
        book, stamps, _ = self.parse(self.trace())
        self.assertEqual(book['osage_publication_batch'][0]['sessions'], [1,2])
        self.assertEqual(len(stamps), 2)

    def test_missing_timestamp(self):
        with self.assertRaisesRegex(ValueError, 'incomplete batch'):
            self.parse(self.trace(count=3))

    def test_repeated_session(self):
        with self.assertRaisesRegex(ValueError, 'incomplete batch'):
            self.parse(self.trace().replace('session=2', 'session=1'))

    def test_regressing_recipient_clock(self):
        with self.assertRaisesRegex(ValueError, 'impossible'):
            self.parse(self.trace(second=104))

    def test_wrong_mode_or_missing_dispatch(self):
        with self.assertRaisesRegex(ValueError, 'wrong emission mode'):
            self.parse(self.trace(), 'sync')
        with self.assertRaisesRegex(ValueError, 'missing or reordered'):
            self.parse(self.trace(scope=2))


class TestReaderOwnership(unittest.TestCase):
    def test_only_strict_containment_proves_the_competing_reader(self):
        a = [dict(tick=8, before_us=90, read_us=100, after_us=180, revision=9, outcome='ok')]
        b = [dict(tick=k, before_us=lo, after_us=hi, outcome='WouldBlock') for k, (lo,hi) in
             enumerate([(98,101), (110,125), (172,180), (190,201)])]
        rows = stage['competing_reader'](a,b)
        self.assertEqual([rows[k]['classification'] for k in range(4)],
                         ['unattributed','A_refresh','unattributed','unattributed'])
        self.assertEqual(rows[1]['source_revision'],9)

    def test_successful_holders_cannot_overlap(self):
        a = [dict(tick=k, before_us=lo, read_us=lo, after_us=hi, revision=1, outcome='ok')
             for k, (lo,hi) in enumerate([(20,25),(27,48)])]
        b = [dict(tick=5, before_us=24, read_us=25, after_us=35, revision=1, outcome='ok')]
        with self.assertRaisesRegex(ValueError,'simultaneous ownership'):
            stage['competing_reader'](a,b)
        b[0]['after_us']=27
        self.assertEqual(stage['competing_reader'](a,b),{})

    def test_shared_readers_overlap_without_attributing_a_busy_attempt_to_a_peer_reader(self):
        source = [dict(tick=1, lock='shared', before_us=1, read_us=2, after_us=40, outcome='ok', revision=7)]
        target = [dict(tick=2, lock='shared', before_us=3, read_us=4, after_us=6, outcome='ok', revision=7),
                  dict(tick=3, lock='shared', before_us=8, after_us=12, outcome='WouldBlock')]
        self.assertEqual(stage['competing_reader'](source,target), {3: {'classification':'unattributed'}})
        # Mixed deployments still conflict when either side uses the exclusive sidecar protocol.
        target[1].pop('lock')
        self.assertEqual(stage['competing_reader'](source,target)[3]['classification'], 'A_refresh')
        target[1]['lock'] = 'shared'
        source[0].pop('lock')
        with self.assertRaisesRegex(ValueError, 'simultaneous ownership'):
            stage['competing_reader'](source,target)
        self.assertEqual(stage['competing_reader'](source,target[1:])[3]['classification'], 'A_refresh')

    def test_unknown_reader_mode_is_rejected(self):
        invalid = dict(tick=1, lock='unlocked', before_us=1, read_us=2, after_us=3, outcome='ok', revision=4)
        with self.assertRaisesRegex(ValueError, 'unknown regional transaction lock mode'):
            stage['competing_reader']([invalid],[invalid])


if __name__=='__main__':
    unittest.main()
