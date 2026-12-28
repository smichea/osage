# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Regression checks for regional/session attribution of the first public score publication."""
import hashlib
import json
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import unittest

publication = runpy.run_path(str(Path(__file__).with_name('check-tag-publication.py')))
audit = publication['audit']


class TestPublication(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.cell = Path(tmp.name)
        logs = {'A': [], 'B': []}
        admissions = [{'name': name, 'region': region, 'sessionId': session}
                      for name, region, session in [('a', 'A', '1'), ('a', 'A', '4'), ('b', 'B', '1'), ('o', 'B', '2')]]
        stamps = []
        rounds = []
        for rev in (1, 2):
            payload = [8, 1, 16, rev, 24, rev]
            digest = hashlib.sha256(bytes(payload)).hexdigest()
            readings = {}
            for a in admissions:
                if a['sessionId'] == '4' and rev == 1:
                    continue
                reconnect = a['sessionId'] == '4'
                micro = 10000 * rev + (5000 if reconnect else 100)
                logs[a['region']].append(f"osage_publication: session={a['sessionId']} entity=17 "
                                         f"kind={'enter' if reconnect else 'change'} digest={digest} "
                                         f"before_us={micro} after_us={micro+1} accepted=true")
                read = dict(entity='17', scoreBytes=payload, session=a['sessionId'], startOfCallbackMs=micro//1000+2,
                            beforeApplyMs=micro//1000+2, afterReadMs=micro//1000+2)
                readings[a['name']] = {'target': read}
                if rev == 1:
                    logs[a['region']].append(logs[a['region']][-1].replace('entity=17', 'entity=42'))
                    readings[a['name']]['action'] = dict(read, entity='42')
            stamps.append(readings)
            rounds.append(dict(revision=rev, decision=1, epoch=1, sequence=rev, commitTick=rev*3,
                               scoreObservations=readings, scoreEnvelopeTcpRetransmits=0))
            logs['A'].append(f"osage_tag_commit: region=A epoch=1 actor=42 sequence={rev} tick={rev*3} revision={rev} "
                             f"save_begin_us={10000*rev-1} committed_us={10000*rev}")
        self.trial = dict(subjects={'a':'42','b':'17'}, transport='websocket', admissions=admissions,
                          rounds=rounds[:1], retry={'answer':rounds[1]}, cut=dict(cutScoreObservations=stamps[1]))
        (self.cell/'server.log').write_text('\n'.join(logs['A']))
        (self.cell/'target-server.log').write_text('\n'.join(logs['B']))

    def write_sources(self):
        (self.cell/'probe.log').write_text(json.dumps(self.trial))
        (self.cell/'score-latency.json').write_text(json.dumps(publication['SCORE']['audit'](self.cell)))

    def report(self):
        self.write_sources()
        return audit(self.cell)

    def test_changed_score_interval_is_rejected_even_with_correct_probe_hash(self):
        self.write_sources()
        p = self.cell/'score-latency.json'
        recorded = json.loads(p.read_bytes())
        recorded['rows'][0]['post_save_to_sdk_ms']['target']['a'][1] += 5
        p.write_text(json.dumps(recorded))
        with self.assertRaisesRegex(ValueError, 'differs from the original'):
            audit(self.cell)

    def test_reconnect_is_distinct_from_first_regional_publication(self):
        row = self.report()['rows'][-1]
        self.assertEqual(row['regions']['A']['first']['session'], '1')
        self.assertEqual(row['readers']['a']['publication']['session'], '4')
        self.assertEqual(row['readers']['a']['publication']['kind'], 'enter')

    def test_different_component_bytes_cannot_use_another_publication(self):
        self.trial['rounds'][0]['scoreObservations']['b']['target']['scoreBytes'] = [8]
        with self.assertRaisesRegex(ValueError, 'missing matching FIFO publication'):
            self.report()

    def test_region_b_can_publish_first(self):
        p = self.cell/'server.log'
        p.write_text(p.read_text().replace('before_us=10100 after_us=10101', 'before_us=10600 after_us=10601'))
        skew = self.report()['rows'][0]['first_B_minus_A_ms']
        self.assertEqual(skew, [-.501, -.499])

    def test_observer_cannot_claim_targets_session(self):
        self.trial['rounds'][0]['scoreObservations']['o']['target']['session'] = '1'
        with self.assertRaisesRegex(ValueError, 'wrong reader'):
            self.report()

    def test_score_cannot_be_read_before_its_publication(self):
        self.trial['rounds'][0]['scoreObservations']['a']['target'].update(beforeApplyMs=9, afterReadMs=9, startOfCallbackMs=9)
        with self.assertRaisesRegex(ValueError, 'impossible temporal order'):
            self.report()


if __name__ == '__main__':
    unittest.main()
