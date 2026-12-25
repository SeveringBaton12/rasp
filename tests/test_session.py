import datetime as dt
import unittest
from unittest.mock import patch
from scripts import sync, publish


class SessionChecks(unittest.TestCase):
    def setUp(self):
        self.html = '''<div class="period-range">14.12.2026 — 25.01.2027</div>
        <div class="day-card "><span class="date">Вторник, 05.01.2027</span>
        <div class="event"><div class="event-time">08:30–10:05 · время согласовать</div>
        <div class="event-body"><span class="event-kind kind-exam">Экзамен</span>
        <div class="event-discipline">История &amp; право</div>
        <div class="event-details"><span>👤 Иванов И.И</span><span>📍 1 корпус, ауд. 101</span></div>
        </div></div></div>'''

    def test_display_name_in_directory(self):
        def fetch(path):
            if path == 'full_time/session/index.html':
                return '<a href="А/index.html" class="faculty-link"><span class="faculty-count">1 группа</span></a>'
            return '<a href="other.html" class="group-link"><span class="group-name">Г-1</span></a>'
        with patch.object(sync, 'fetch', fetch):
            self.assertEqual(sync.crawl_sessions(), {('А', 'Г-1'): 'full_time/session/А/other.html'})

    def test_merge_and_note(self):
        period, events = sync.parse_session(self.html)
        self.assertEqual(events[0]['d'], '2027-01-05')
        self.assertEqual(events[0]['subj'], 'История & право')
        group = {'period_dates': (dt.date(2026, 12, 21), dt.date(2027, 1, 3)),
                 'lessons': [dict(events[0], note='', session=False)]}
        sync.merge_session(group, period, events)
        self.assertEqual(group['period_dates'], period)
        self.assertEqual(group['lessons'], events)
        self.assertEqual(events[0]['note'], 'время согласовать')
        with self.assertRaises(ValueError):
            sync.parse_session(self.html.replace('event-kind', 'other'))

    def test_calendar_blocks_and_subgroups(self):
        _, (a,) = sync.parse_session(self.html)
        b = dict(a, n=2, s='10:25', e='12:00')
        c = dict(a, type='lab', sub='Г-1-2')
        item = {'name': 'Г-1', 'lessons': [a, c, b]}
        result = publish.calendar(item, 'g/Г-1', '20261220T000000Z', 'Г-1-1')
        self.assertEqual(result.count('BEGIN:VEVENT'), 1)
        self.assertIn('DTSTART:20270105T053000Z', result)
        self.assertIn('DTEND:20270105T090000Z', result)
        self.assertTrue(all(len(line.encode()) <= 75 for line in result.splitlines()))
        self.assertEqual(len(publish.joined([a, dict(b, room='другая')])), 2)

    def test_missing_teacher_room_and_deduplication(self):
        _, (a,) = sync.parse_session(self.html)
        teacher = dict(name='Иванов Иван Иванович', id='И', lessons=[dict(a, rid='room', groups='Г-1')])
        rooms = {}
        sync.supplement_rooms(rooms, [teacher, teacher])
        self.assertEqual(len(rooms['room']['lessons']), 1)
        self.assertEqual(next(iter(rooms['room']['lessons'].values()))['groups'], ['Г-1'])
