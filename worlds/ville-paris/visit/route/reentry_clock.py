# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Bound SDK membership changes with the same kernel monotonic clock that sends SIGCONT."""
import json
import socket
import threading
import time


class ObserverSampling:
    def __init__(self, out):
        self.channel, self.child = socket.socketpair()
        self.path = out / 'observer-samples.jsonl'
        self.thread = threading.Thread(target=self._read, daemon=True)
        self.error = None
        self.latest = {}

    def start(self):
        self.child.close()
        self.thread.start()

    def _read(self):
        try:
            with self.channel.makefile('rb') as source, self.path.open('w') as dest:
                while True:
                    before = time.monotonic_ns()
                    self.channel.sendall(b'?\n')
                    reply = source.readline()
                    after = time.monotonic_ns()
                    if not reply:
                        break
                    data = json.loads(reply)
                    self.latest = data
                    dest.write(json.dumps(dict(before=before, after=after, **data))+'\n')
                    dest.flush()
                    time.sleep(.009)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as error:
            self.error = error

    def finish(self):
        try:
            self.channel.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        self.thread.join(5)
        self.channel.close()
        if self.thread.is_alive():
            raise RuntimeError('observer sampler did not stop')
        if self.error:
            raise self.error


def summarize(samples, release, actor):
    start = next(i for i,r in enumerate(samples) if r['actor']==actor)
    rows = samples[start:]
    assert all(r['actor']==actor for r in rows), 'observer stopped watching the same actor'
    assert rows and len({r['session'] for r in rows}) == 1
    previous = None
    seen = 0
    events = []
    for row in rows:
        assert row['before'] <= row['after']
        if previous:
            assert previous['after'] <= row['before']
            present = previous['present']
            for e in row['events']:
                assert (e['kind']=='entered') != present, 'membership transition disagrees with previous state'
                present = e['kind']=='entered'
            assert row['present']==present,'SDK membership changed without an event'
        assert row['count'] == seen + len(row['events']), 'missing or repeated SDK event'
        for e in row['events']:
            seen += 1
            assert e['sequence'] == seen
            events.append({**e, 'lower_ns': previous['before'] if previous else None, 'upper_ns': row['after']})
        previous = row
    before = [r for r in rows if r['after'] < release['before_ns']][-1]
    after = next(r for r in rows if r['before'] > release['after_ns'])
    assert not before['present'], 'contested walker still present in the last observation before release'
    assert any(e['kind'] == 'left' and e['upper_ns'] <= release['before_ns'] for e in events)
    post = []
    for e in events:
        if e['upper_ns'] <= release['before_ns']:
            continue
        assert e['lower_ns'] is not None and e['lower_ns'] >= release['after_ns'], 'event straddles SIGCONT'
        post.append({**e, 'since_release_ms': [(e['lower_ns'] - release['after_ns']) / 1e6,
                                                (e['upper_ns'] - release['before_ns']) / 1e6]})
    assert post and post[0]['kind']=='entered' and rows[-1]['present']
    return {'clock':'CLOCK_MONOTONIC (Python time.monotonic_ns)', 'release':release,
            'session':rows[0]['session'], 'actor':actor, 'samples':len(rows),
            'last_datagram_ticks_bracketing_release':[before['lastDatagramTick'],after['lastDatagramTick']],
            'events':events, 'events_after_release':post, 'first_reentry_ms':post[0]['since_release_ms'],
            'last_reentry_ms':post[-1]['since_release_ms']}
