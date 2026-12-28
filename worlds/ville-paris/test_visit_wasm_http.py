# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

import gzip
import hashlib
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import contextmanager
from http.client import HTTPConnection
from pathlib import Path
from urllib.parse import urlsplit


WASM = "/route/bollard-motion.wasm"
SOURCE = b"\x00asm\x01\x00\x00\x00\x00\x0a\x01x12345678"


@contextmanager
def host(root, *options):
    with subprocess.Popen([sys.executable, Path(__file__).with_name("serve-visit.py"), "--port", "0", *options],
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                          env=dict(os.environ, OSAGE_VISIT_BUILT_ROOT=str(root))) as server:
        try:
            yield urlsplit(server.stdout.readline().split()[-1]).port
        finally:
            server.terminate()


def fetch(port, coding=None, condition=None, path=WASM):
    conn = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.putrequest("GET", path, skip_accept_encoding=True)
        if coding is not None:
            conn.putheader("Accept-Encoding", coding)
        if condition is not None:
            conn.putheader("If-None-Match", condition)
        conn.endheaders()
        response = conn.getresponse()
        return response.status, response.headers, response.read(), response.version
    finally:
        conn.close()


class VisitWasmHTTP(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.module = self.root / "target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm"
        self.module.parent.mkdir(parents=True)
        self.module.write_bytes(SOURCE)
        self.module.with_name("osage_grenelle_descent.wasm").write_bytes(SOURCE)

    def test_option_and_url_scope(self):
        for options, path in [((), WASM), (("--cache-bollard-wasm",), "/route/descent.wasm")]:
            with self.subTest(path=path), host(self.root, *options) as port:
                status, headers, body, version = fetch(port, "gzip", "*", path)
                self.assertEqual(version, 10)
                self.assertEqual((status, body, headers["Cache-Control"]), (200, SOURCE, "no-store"))
                for field in ("Content-Encoding", "Vary", "ETag"):
                    self.assertIsNone(headers[field])

    def test_negotiation_validation_and_hot_replacement(self):
        with host(self.root, "--cache-bollard-wasm") as port:
            tags = {}
            for request, expected in [(None, "identity"), ("", "identity"), ("br", "identity"),
                                      ("br, *;q=0.6", "gzip"), ("gzip;q=0, *;q=1", "identity"),
                                      ("gzip;q=0.5, identity;q=1", "identity"), ("br, GZip", "gzip")]:
                with self.subTest(request=request):
                    status, headers, body, version = fetch(port, request)
                    self.assertEqual((version, headers["Connection"]), (11, "close"))
                    self.assertEqual((status, headers["Content-Type"], int(headers["Content-Length"])),
                                     (200, "application/wasm", len(body)))
                    self.assertEqual((headers["Vary"], headers["Cache-Control"]), ("Accept-Encoding", "no-cache"))
                    self.assertEqual(headers.get("Content-Encoding", "identity"), expected)
                    self.assertEqual(gzip.decompress(body) if expected == "gzip" else body, SOURCE)
                    self.assertEqual(headers["ETag"], '"' + hashlib.sha256(body).hexdigest() + '"')
                    tags[expected] = headers["ETag"]
            self.assertNotEqual(tags["identity"], tags["gzip"])
            for coding, tag in tags.items():
                for condition in (tag, f'"other,tag", W/{tag}', "*"):
                    status, headers, body, version = fetch(port, coding, condition)
                    self.assertEqual((version, headers["Connection"]), (11, "close"))
                    self.assertEqual((status, body, headers["ETag"]), (304, b"", tag))
                    self.assertEqual((headers["Cache-Control"], headers["Vary"]), ("no-cache", "Accept-Encoding"))
            self.assertEqual(fetch(port, "identity", tags["gzip"])[0], 200)
            self.assertEqual(fetch(port, "gzip", tags["identity"])[0], 200)
            self.assertEqual(fetch(port, "br, *;q=0")[0], 406)

            # A rebuild may preserve size and modification time while replacing the bytes at the same URL.
            changed = SOURCE[:-1] + b"9"
            stamp = self.module.stat()
            replacement = self.module.with_suffix(".new")
            replacement.write_bytes(changed)
            os.utime(replacement, ns=(stamp.st_atime_ns, stamp.st_mtime_ns))
            replacement.replace(self.module)
            for coding, old_tag in tags.items():
                status, headers, body, _ = fetch(port, coding, old_tag)
                self.assertEqual((status, gzip.decompress(body) if coding == "gzip" else body), (200, changed))
                self.assertNotEqual(headers["ETag"], old_tag)
                self.assertEqual(fetch(port, coding, headers["ETag"])[0], 304)
            self.module.unlink()
            self.assertEqual(fetch(port, "gzip", "*")[0], 404)


if __name__ == "__main__":
    unittest.main()
