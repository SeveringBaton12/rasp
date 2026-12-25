"""Generate calendar feeds and crawlable group pages from one verified snapshot."""
import datetime as dt
import hashlib
import html
import json
import os
from pathlib import Path
from urllib.parse import quote
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1] / 'docs'
SITE = os.getenv('SITE_URL', 'https://severingbaton12.github.io/rasp/').rstrip('/') + '/'
MINSK = ZoneInfo('Europe/Minsk')


def joined(lessons):
    """Collapse only adjacent blocks of the same exam, respecting parallel classes."""
    events = []
    last = {}
    for lesson in sorted(lessons, key=lambda x: (x['d'], x['s'])):
        key = tuple(str(lesson.get(k, '')) for k in ('d', 'type', 'subj', 'room', 'teacher', 'groups', 'sub', 'note'))
        prev = last.get(key)
        if lesson['type'] == 'exam' and prev and lesson['n'] == prev['last'] + 1:
            prev.update(e=lesson['e'], last=lesson['n'])
        else:
            last[key] = dict(lesson, last=lesson['n'])
            events.append(last[key])
    return events


def escape(value):
    return str(value).replace('\\', '\\\\').replace('\r', '').replace('\n', '\\n').replace(',', '\\,').replace(';', '\\;')


def fold(line):
    parts = ['']
    for char in line:
        if len((parts[-1] + char).encode()) > 75:
            parts.append(' ')
        parts[-1] += char
    return '\r\n'.join(parts)


def utc(date):
    return date.astimezone(dt.timezone.utc).strftime('%Y%m%dT%H%M%SZ')


def calendar(item, tag, stamp, sub=''):
    lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BRU Timetable//RU',
             'X-WR-CALNAME:' + escape(sub or item['name'])]
    lessons = [l for l in item['lessons'] if not sub or not l.get('sub') or sub == l['sub']]
    seen = {}
    for l in joined(lessons):
        def time(key):
            return utc(dt.datetime.fromisoformat(l['d'] + 'T' + l[key]).replace(tzinfo=MINSK))
        key = json.dumps([tag, l['d'], l['s'], l['subj'], l.get('sub'), l['type']])
        seen[key] = seen.get(key, 0) + 1
        uid = hashlib.sha256(f'{key}/{seen[key]}'.encode()).hexdigest()[:32]
        groups = l.get('groups', '')
        who = ', '.join(groups) if isinstance(groups, list) else groups
        detail = ' · '.join(filter(None, [l.get('teacher'), l.get('sub') or who, l.get('note')]))
        lines.extend(['BEGIN:VEVENT', 'UID:' + uid + '@rasp.bru', 'DTSTAMP:' + stamp,
                      'DTSTART:' + time('s'), 'DTEND:' + time('e'),
                      'SUMMARY:' + escape(l['label'] + ' · ' + l['subj']),
                      'LOCATION:' + escape(l.get('room') or (item['name'] if tag.startswith('r/') else '')),
                      'DESCRIPTION:' + escape(detail), 'END:VEVENT'])
    return '\r\n'.join(map(fold, lines + ['END:VCALENDAR', '']))


def main(root=ROOT):
    data = root / 'data'
    index = json.loads((data / 'index.json').read_text())
    stamp = utc(dt.datetime.fromisoformat(index['synced']))
    urls = [SITE]
    for kind, field in [('g', 'groups'), ('t', 'teachers'), ('r', 'rooms')]:
        folder = data / 'calendar' / kind
        folder.mkdir(parents=True, exist_ok=True)
        for ref in index[field]:
            ident = ref['id']
            item = json.loads((data / kind / (ident + '.json')).read_text())
            for sub in [''] + item.get('subs', []):
                suffix = '~' + sub.replace('/', '_') if sub else ''
                path = folder / (ident + suffix + '.ics')
                path.write_bytes(calendar(item, kind + '/' + ident, stamp, sub).encode())
            if kind != 'g':
                continue
            url = SITE + 'data/group/' + quote(ident) + '/'
            urls.append(url)
            dest = data / 'group' / ident
            dest.mkdir(parents=True, exist_ok=True)
            title = html.escape(item['name']) + ' · Расписание БРУ'
            rows = ''.join(f'<li>{l["d"]} · {l["s"]}–{l["e"]} · {html.escape(l["label"])} · '
                           f'{html.escape(l["subj"])} · {html.escape(l["room"])} {html.escape(l["sub"])} '
                           f'{html.escape(l.get("note", ""))}</li>' for l in joined(item['lessons']))
            (dest / 'index.html').write_text(f'''<!doctype html><html lang="ru"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{title}</title>
<link rel="canonical" href="{html.escape(url)}"><link rel="stylesheet" href="../../../style.css">
<main class="static-group"><h1>{title}</h1><p>{html.escape(item['faculty'])}</p>
<a class="btn on" href="../../../#/g/{quote(ident)}">Открыть интерактивное расписание →</a>
<ul>{rows or '<li>Занятия не опубликованы</li>'}</ul><a href="{item['source']}">Источник БРУ</a></main></html>''')
    (root / 'sitemap.xml').write_text('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        ''.join('<url><loc>' + html.escape(url) + '</loc></url>' for url in urls) + '</urlset>')


if __name__ == '__main__':
    main()
