# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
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


if __name__ == '__main__':
    unittest.main()
