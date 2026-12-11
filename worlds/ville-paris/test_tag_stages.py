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


if __name__=='__main__':
    unittest.main()
