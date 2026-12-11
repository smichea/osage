#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Stop a managed Paris process while its walker transaction is held by the probe."""
import fcntl
import json
import os
from pathlib import Path
import signal
import sys
import time


def stop_between_transactions(journal, pid):
    # The production journal keeps this sidecar across snapshot renames.
    start = time.monotonic_ns()
    with Path(str(journal) + '.transaction.lock').open('rb') as guard:
        while True:
            try:
                fcntl.flock(guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic_ns() - start > 2_000_000_000:
                    raise TimeoutError('walker transaction did not become available')
                time.sleep(.001)
        acquired = time.monotonic_ns()
        os.kill(pid, signal.SIGSTOP)
        state_path = Path(f'/proc/{pid}/status')
        while True:
            state = next(line.split()[1] for line in state_path.read_text().splitlines() if line.startswith('State:'))
            if state == 'T':
                break
            if time.monotonic_ns() - acquired > 1_000_000_000:
                raise TimeoutError('kernel did not acknowledge the process stop')
            time.sleep(.001)
        fcntl.flock(guard, fcntl.LOCK_UN)
        released = time.monotonic_ns()
    return {'lockWaitMs': (acquired-start)/1e6, 'lockHeldMs': (released-acquired)/1e6}


if __name__ == '__main__':
    print(json.dumps(stop_between_transactions(Path(sys.argv[1]), int(sys.argv[2]))))
