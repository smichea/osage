# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
from pathlib import Path
import runpy
import tempfile
import unittest

from reentry_clock import summarize


def row(begin, end, count, present, kind=None):
    return dict(actor='42', session='7', before=begin*1_000_000, after=end*1_000_000, count=count,
                present=present, lastDatagramTick='25',
                events=[{'sequence':count,'kind':kind}] if kind else [])


class ReentryBounds(unittest.TestCase):
    def setUp(self):
        self.release = dict(before_ns=150_000_000,after_ns=152_000_000)
        self.rows = [row(100,110,0,True),row(120,125,1,False,'left'),row(140,145,1,False),
                     row(170,173,1,False),row(210,216,2,True,'entered')]

    def test_uses_opposite_edges_of_both_brackets(self):
        self.assertEqual(summarize(self.rows,self.release,'42')['first_reentry_ms'],[18,66])

    def test_event_which_may_precede_release_has_no_elapsed_bound(self):
        del self.rows[3]
        with self.assertRaisesRegex(AssertionError,'straddles SIGCONT'):
            summarize(self.rows,self.release,'42')

    def test_state_cannot_change_without_delivery(self):
        self.rows[3]['present'] = True
        with self.assertRaisesRegex(AssertionError,'membership changed without an event'):
            summarize(self.rows,self.release,'42')

    def test_actor_watch_continues_through_every_poll(self):
        self.rows[3]['actor'] = None
        with self.assertRaisesRegex(AssertionError,'stopped watching'):
            summarize(self.rows,self.release,'42')


class ContinuousCadence(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        audit = Path(__file__).resolve().parents[3] / 'paris/server/tests/experiments/check-walker-reentry.py'
        methods = runpy.run_path(str(audit))
        cls.check = staticmethod(methods['continuous_cadence'])
        cls.catchup = staticmethod(methods['peer_catchup'])

    def setUp(self):
        self.release = dict(tick=796, after_ns=1000000000)
        self.rows = []
        for i in range(1, 61):
            due = self.release['after_ns'] + i*1000000000//30
            self.rows.append(dict(tick=796+i, before_ns=due, after_ns=due+100000))

    def test_deadlines_start_at_resume(self):
        report = self.check(self.rows, self.release, 856)
        self.assertEqual(report['tickets'], 60)
        self.assertEqual(report['max_late_ms'], .1)
        self.assertAlmostEqual(report['hz'], 30, places=2)

    def test_pause_then_burst_cannot_pass_on_average_rate(self):
        self.rows[12]['after_ns'] = self.rows[13]['before_ns']
        with self.assertRaisesRegex(AssertionError, 'missed 30 Hz slot at 809'):
            self.check(self.rows, self.release, 856)

    def test_first_ticket_cannot_be_early(self):
        self.rows[0]['before_ns'] -= 1
        with self.assertRaisesRegex(AssertionError, 'missed 30 Hz slot at 797'):
            self.check(self.rows, self.release, 856)

    def test_missing_last_ticket(self):
        with self.assertRaisesRegex(AssertionError, 'incomplete recovery clock'):
            self.check(self.rows[:-1], self.release, 856)


    def test_worker_and_region_must_both_match(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            lines = []
            for t, (external, local) in enumerate([(798,797),(798,799),(799,799)], 797):
                lines.append(f'shared region update tick={t} released={external}')
                lines.append(f'walker checkpoint finished worker_tick={t} released_tick={local} actor=42 present=true')
            log = path/'region-B.log'
            log.write_text('\n'.join(lines))
            result = self.catchup(path, '42', 796, 797, 799)
            self.assertEqual(result['first_aligned_tick'], 799)
            self.assertEqual(result['world_lag_at_entry'], 1)
            self.assertEqual(result['worker_lag_at_entry'], 0)
            log.write_text('\n'.join(lines[:-1]))
            with self.assertRaisesRegex(AssertionError, 'missing or unordered'):
                self.catchup(path, '42', 796, 797, 799)


class MirrorCost(unittest.TestCase):
    def setUp(self):
        audit = Path(__file__).resolve().parents[3] / 'paris/server/tests/experiments/check-walker-reentry.py'
        oracle = runpy.run_path(str(audit))
        self.reduce = oracle['mirror_cost']
        self.successor = oracle['successor_timing']
        self.logs = {
            'A': b"""durable walker transaction region=A old_start=701 old_finish=701 started=702 finished=701 lock_us=1 change_us=2 save_us=3
durable walker transaction region=A old_start=702 old_finish=701 started=702 finished=702 lock_us=1 change_us=2 save_us=3""",
            'B': b"""durable walker transaction region=B old_start=701 old_finish=701 started=702 finished=702 lock_us=2 change_us=3 save_us=4
osage_walker_recovery: settled mirror phases actor=42 tick=702 offered=false decision_ns=1000 home_ns=10000 observe_ns=2000 confirm_ns=12000 total_ns=25000
walker checkpoint finished worker_tick=702 released_tick=796 actor=42 present=true"""
        }

    def measure(self):
        return self.reduce(self.logs, '42', 700, 703, [.03, .04], True)

    def test_save_stages_cover_each_transaction_once(self):
        for region, duration in [('A', 3), ('B', 4)]:
            marker = f'save_us={duration}'.encode()
            parts = (f' save_ns={duration*1000+5} create_ns=100 encode_flush_ns=200 '
                     f'file_sync_ns={duration*1000-600} rename_ns=100 directory_sync_ns=200 return_ns=5')
            self.logs[region] = self.logs[region].replace(marker, marker+parts.encode())

        def stages():
            return self.reduce(self.logs, '42', 700, 703, [.03, .04], saves=True)['save_stages']

        self.assertEqual(stages()['batch']['ms']['file_sync'], .0024)
        self.assertEqual(stages()['checkpoint']['saves'], 1)
        self.assertEqual(stages()['direct']['ms']['file_sync'], .0034)
        base = self.logs['A']
        for field, replacement in [(b'save_us=3', b'save_us=2'), (b'return_ns=5', b''),
                                   (b'rename_ns=100', b'rename_ns=101'),
                                   (b'create_ns=100', b'create_ns=100 create_ns=100')]:
            self.logs['A'] = base.replace(field, replacement, 1)
            with self.assertRaises(AssertionError):
                stages()

    def test_journal_times_are_nested_not_added(self):
        result = self.measure()
        self.assertEqual(result['A']['saves'], 2)
        self.assertEqual(result['B']['save_ms'], .004)
        self.assertEqual(result['worker_ms']['confirm'], .012)
        self.assertAlmostEqual(result['other_ms'][0], .005)

    def test_fold_timing_uses_durable_save_even_if_visible_earlier(self):
        self.logs['A'] += b"""
committed mirror receipt with home checkpoint region=A observed_tick=702 confirmed_tick=703
osage_walker_recovery: saved mirror receipt tick=702 saved_ns=8000"""
        self.logs['B'] = (b"osage_walker_recovery: sealed mirror receipt actor=42 tick=702 start_ns=1000 "
                          b"lease_ns=2000 seen_ns=6000 guard_ns=10000 synced_ns=11000 elapsed_ns=10100 "
                          b"polls=4 exclusive=false\n" +
                          self.logs['B'].split(b'\n', 1)[1].replace(b'offered=false', b'offered=true'))

        def receipt():
            return self.reduce(self.logs, '42', 700, 703, [.03, .04], require_fold=True)['receipt']

        self.assertEqual(receipt()['visible_before_save'], 1)
        self.assertEqual(receipt()['ms'], dict(lease=.001, successor=.006, reacquire=.002, sync=.001, remainder=.002))
        base = self.logs['B']
        for field, replacement in [(b'sealed mirror receipt', b'missing'), (b'guard_ns=10000', b'guard_ns=7000'),
                                   (b'elapsed_ns=10100', b'elapsed_ns=13000'), (b'actor=42', b'actor=43')]:
            self.logs['B'] = base.replace(field, replacement, 1)
            with self.assertRaises(AssertionError):
                receipt()

    def test_successor_clips_work_before_lease_and_requires_following_tick(self):
        log = self.logs['A'].decode() + """
osage_walker_recovery: simulated home batch tick=702 batch_ns=1000 persisted_ns=8000 active_ns=9000 simulated_ns=11000"""
        home = {701:dict(wait_ns=12000, ready_ns=14000, saved_ns=21000)}

        def split(source, lease):
            return self.successor(source, [701], home, {701:dict(lease_ns=lease)})

        self.assertEqual(split(log, 5000), dict(before_batch=0, batch=3000, activate=1000, simulate=2000,
                                                read=1000, receipt=2000, prepare=4000, save=3000))
        self.assertEqual(split(log, 20000)['save'], 1000)
        self.assertEqual(sum(split(log, 22000).values()), 0)
        for key, value in [('tick=702', 'tick=701'), ('active_ns=9000', 'active_ns=7000'),
                           ('save_us=3', 'save_us=7'), ('started=702', 'started=703')]:
            with self.assertRaises(AssertionError):
                split(log.replace(key, value), 5000)

    def test_incomplete_or_inconsistent_phase_records_fail(self):
        base = self.logs['B']
        for field, replacement in [(b'total_ns=25000', b'total_ns=25001'),
                                   (b'save_us=4', b'save_us=50'),
                                   (b'settled mirror phases', b'missing')]:
            self.logs['B'] = base.replace(field, replacement)
            with self.assertRaises(AssertionError):
                self.measure()


if __name__ == '__main__':
    unittest.main()
