# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import json
import struct
import unittest
from gnm_static_glb import glb


class GlbTest(unittest.TestCase):
    def test_triangle(self):
        data = glb([(0,0,0), (1,0,0), (0,1,0)], [(0,1,2)], {"fixture": True})
        self.assertEqual(struct.unpack_from("<4sII", data), (b"glTF", 2, len(data)))
        size, kind = struct.unpack_from("<I4s", data, 12)
        self.assertEqual(kind, b"JSON")
        doc = json.loads(data[20:20+size])
        self.assertEqual(doc["accessors"][0]["max"], [1,1,0])
        self.assertEqual(doc["accessors"][2]["count"], 3)
        length, kind = struct.unpack_from("<I4s", data, 20+size)
        self.assertEqual(kind, b"BIN\0")
        self.assertEqual(length, 84)
        payload = data[28+size:]
        self.assertEqual(struct.unpack_from("<3f", payload, 36), (0,0,1))
        self.assertEqual(struct.unpack_from("<3I", payload, 72), (0,1,2))

    def test_reject_invalid(self):
        for positions, faces in [([(0,0,0)], [(0,1,2)]), ([(float("nan"),0,0)], [(0,0,0)])]:
            with self.assertRaises(ValueError):
                glb(positions, faces, {})


if __name__ == "__main__":
    unittest.main()
