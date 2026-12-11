# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""The offline fault must touch only one known Simple Cache entry in a disposable profile."""
from pathlib import Path
import runpy
import struct
import tempfile
import unittest

probe = runpy.run_path(str(Path(__file__).with_name('check-partial-cache.py')))


class PartialCache(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.data = self.root / 'Default/Cache/Cache_Data'
        self.data.mkdir(parents=True)
        self.urls = {role:'http://local.test/objects/'+role for role in ('visual', 'contact')}
        self.removed = self.root / 'quarantine'

    def entry(self, name, role, version=5):
        key = b'partition ' + self.urls[role].encode()
        header = struct.pack('<QIIII', probe['SIMPLE_MAGIC'], version, len(key), 0, 0)
        path = self.data / name
        path.write_bytes(header + key + b'body')
        return path

    def test_only_visual_entry_is_moved(self):
        visual = self.entry('0000000000000001_0', 'visual')
        sidecar = self.data / '0000000000000001_1'
        sidecar.write_bytes(b'other stream')
        contact = self.entry('0000000000000002_0', 'contact')
        evidence = probe['evict'](self.root, self.removed, self.urls)
        self.assertEqual([f['file'] for f in evidence['files']], [visual.name, sidecar.name])
        self.assertTrue(contact.is_file())
        self.assertEqual(evidence['retained_keys'], ['contact'])

    def test_unknown_sibling_aborts_before_any_move(self):
        visual = self.entry('0000000000000001_0', 'visual')
        self.entry('0000000000000002_0', 'contact')
        (self.data / '0000000000000001_unknown').touch()
        with self.assertRaisesRegex(ValueError, 'Unknown sibling'):
            probe['evict'](self.root, self.removed, self.urls)
        self.assertTrue(visual.is_file())
        self.assertFalse(self.removed.exists())

    def test_ambiguous_or_unsupported_version_leaves_cache_intact(self):
        visual = self.entry('0000000000000001_0', 'visual')
        self.entry('0000000000000002_0', 'contact', version=7)
        with self.assertRaisesRegex(ValueError, 'missing entries'):
            probe['evict'](self.root, self.removed, self.urls)
        self.entry('0000000000000002_0', 'contact')
        self.entry('0000000000000003_0', 'visual')
        with self.assertRaisesRegex(ValueError, 'Ambiguous'):
            probe['evict'](self.root, self.removed, self.urls)
        self.assertTrue(visual.is_file())
        self.assertFalse(self.removed.exists())


if __name__ == '__main__':
    unittest.main()
