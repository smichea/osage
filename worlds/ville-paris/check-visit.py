# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Exercise the visit's HTTP contract with independent clients and a restarted server."""

import json
import runpy
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen


visit = runpy.run_path(str(Path(__file__).with_name("serve-visit.py")))


@contextmanager
def serve(state_file):
    with ThreadingHTTPServer(("127.0.0.1", 0), visit["Handler"]) as server:
        server.door = visit["Door"](state_file)
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            thread.join()


def read_or_set(base, opened=None):
    if opened is None:
        request = Request(base + "/state")
    else:
        request = Request(base + "/door", data=json.dumps({"open": opened}).encode(),
                          headers={"Content-Type": "application/json"})
    with urlopen(request, timeout=4) as response:
        return json.load(response)


if __name__ == "__main__":
    with TemporaryDirectory() as tmp:
        path = Path(tmp) / "door.json"
        with serve(path) as base:
            first = read_or_set(base)
            assert first == {"id": "grenelle-door", "open": False, "revision": 0}
            with ThreadPoolExecutor(max_workers=4) as clients:
                replies = list(clients.map(lambda _: read_or_set(base, True), range(10)))
            opened = dict(first, open=True, revision=1)
            assert all(reply == opened for reply in replies)
            try:
                read_or_set(base, "false")
            except HTTPError as error:
                assert error.code == 400
            else:
                raise AssertionError("The door accepted a string in place of a boolean")
            assert read_or_set(base) == opened
        with serve(path) as base:
            assert read_or_set(base) == opened
            assert read_or_set(base, False) == dict(first, revision=2)
    print("Visit door passed concurrent retries, invalid input, restart and reconnect.")
