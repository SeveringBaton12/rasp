'use strict'

function favorites() {
  const saved = store.get('favorites')
  return Array.isArray(saved) ? saved : [store.get('my')].filter(Boolean)
}

function toggleFavorite(kind, id) {
  const list = favorites()
  const rest = list.filter(x => x.kind !== kind || x.id !== id)
  if (rest.length === list.length) rest.unshift({ kind, id })
  store.set('favorites', rest)
  store.set('my', rest[0] || null)
  if (rest.length > list.length) metric('save')
}

function shortcuts() {
  const items = favorites().map(({ kind, id }) => {
    const name = ({ g: index.groups, t: index.teachers, r: index.rooms })[kind]?.find(x => x.id === id)?.name
    return name ? link(kind, id, name) : ''
  }).join('')
  return items ? '<div class="saved"><b>★ Избранное</b>' + items + '</div>' : ''
}

function matchesSub(lesson, sub) {
  return !sub || !lesson.sub || lesson.sub === sub
}

function examBlocks(lessons) {
  const list = []
  const last = new Map()
  for (const l of lessons) {
    const key = JSON.stringify([l.d, l.type, l.subj, l.room, l.teacher, l.sub, l.note])
    const prev = last.get(key)
    if (l.type === 'exam' && prev && prev.last + 1 === l.n) {
      prev.last = l.n
      prev.e = l.e
    } else {
      const row = { ...l, last: l.n }
      last.set(key, row)
      list.push(row)
    }
  }
  return list
}

const isAssessment = l => l.session || ['exam', 'consultation', 'credit', 'diff_credit', 'coursework'].includes(l.type)
function sessionList(lessons, data, now) {
  const rows = examBlocks(lessons.filter(isAssessment))
  const future = rows.filter(l => l.d > now.date || (l.d === now.date && minutes(l.e) > now.minutes))
  const past = rows.slice(0, rows.length - future.length)
  const exam = future.find(l => l.type === 'exam')
  const days = exam && Math.round((toDate(exam.d) - toDate(now.date)) / 86400000)
  const title = exam ? (days ? 'До экзамена ' + days + ' ' + plural(days, 'день', 'дня', 'дней') : 'Экзамен сегодня') : 'Сессия'
  const render = items => items.map(l => `<article class="exam-row">
    <button class="date-link" data-jump="${l.d}">${dayMonth(l.d)} · ${DAYS[weekday(l.d)]}<small>${l.s}–${l.e}</small></button>
    ${lessonHtml('g', l, '')}</article>`).join('')
  return `<section class="session-list"><div class="session-heading"><h2>${title}</h2>
    ${data.sessionSource ? `<a href="${esc(data.sessionSource)}" target="_blank" rel="noopener">Сверить с БРУ ↗</a>` : ''}</div>
    ${render(future) || '<p>Предстоящих событий в опубликованных данных нет.</p>'}
    ${past.length ? `<details><summary>Прошедшие события · ${past.length}</summary>${render(past)}</details>` : ''}</section>`
}

const metric = event => window.raspMetric?.(event)
function modal(title, content) {
  const dialog = document.createElement('dialog')
  dialog.setAttribute('aria-label', title)
  dialog.innerHTML = `<div class="modal-head"><h2>${esc(title)}</h2><button class="btn" aria-label="Закрыть">✕</button></div>${content}<p role="status"></p>`
  dialog.querySelector('button').onclick = () => dialog.close()
  dialog.addEventListener('close', () => dialog.remove())
  document.body.append(dialog)
  dialog.showModal()
  return dialog
}

async function copyText(text, dialog) {
  try {
    await navigator.clipboard.writeText(text)
    dialog.querySelector('[role=status]').textContent = 'Ссылка скопирована'
  } catch {
    const field = document.createElement('input')
    field.value = text
    field.readOnly = true
    dialog.append(field)
    field.select()
  }
}

function shareSchedule(kind, data, view) {
  const base = location.href.split('#')[0] + '#/' + kind + '/' + encodeURIComponent(data.id)
  const box = modal('Поделиться', `<label><input type="checkbox" checked> Только на ${dayMonth(view.day)}</label>
    <div class="qr"></div><div class="tools"><button class="btn on" id="copy">Скопировать ссылку</button>
    ${navigator.share ? '<button class="btn" id="send">Отправить</button>' : ''}</div>`)
  const check = box.querySelector('input')
  const address = () => base + (check.checked ? '?date=' + view.day : '')
  check.onchange = () => {
    const code = qrcode(0, 'M')
    code.addData(address())
    code.make()
    box.querySelector('.qr').innerHTML = code.createSvgTag(4, 16)
  }
  check.onchange()
  box.querySelector('#copy').onclick = () => copyText(address(), box)
  const share = box.querySelector('#send')
  if (share) share.onclick = () => navigator.share({ title: data.name, url: address() }).catch(() => {})
  metric('share')
}

function calendarDialog(kind, data, sub) {
  const file = encodeURIComponent(data.id + (sub ? '~' + sub.replaceAll('/', '_') : '')) + '.ics'
  const url = new URL('data/calendar/' + kind + '/' + file, location.href)
  const box = modal('Календарь · ' + (sub || data.name), `<p>Подписка обновляется по графику вашего календаря. Для разового импорта скачайте файл.</p>
    <div class="tools"><a class="btn on" href="${esc(url.href.replace(/^https?:/, 'webcal:'))}">Подписаться</a>
    <button class="btn" id="feed">Скопировать адрес</button></div>
    <label>Напоминание в файле <select><option value="">Без напоминания</option><option>10</option><option>30</option><option>60</option></select> мин</label>
    <button class="btn" id="ics">Скачать .ics</button>`)
  box.querySelector('#feed').onclick = () => copyText(url.href, box)
  box.querySelector('#ics').onclick = async () => {
    try {
      const response = await fetch(url)
      const calendar = await response.text()
      if (!response.ok || !calendar.startsWith('BEGIN:VCALENDAR')) throw Error()
      const delay = box.querySelector('select').value
      const text = delay ? calendar.replaceAll('END:VEVENT', `BEGIN:VALARM\r\nTRIGGER:-PT${delay}M\r\nACTION:DISPLAY\r\nDESCRIPTION:Занятие\r\nEND:VALARM\r\nEND:VEVENT`) : calendar
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/calendar' }))
      a.download = (sub || data.name) + '.ics'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    } catch { box.querySelector('[role=status]').textContent = 'Не удалось получить календарь. Проверьте подключение.' }
  }
  metric('calendar')
}

function freeRooms(day = minskNow().date) {
  const buildings = [...new Set(index.rooms.map(r => r.name.split(',')[0]))]
  const box = modal('Свободные аудитории', `<div class="tools"><input type="date" aria-label="Дата" value="${day}">
    <select aria-label="Пара" id="pair">${Object.entries(PAIRS).map(([n, times]) => `<option value="${n}">${n} пара · ${times[0]}</option>`).join('')}</select>
    <select aria-label="Корпус" id="building">${buildings.filter(b => !b.startsWith('0 ')).map(b => `<option>${esc(b)}</option>`).join('')}</select></div>
    <p>По опубликованным занятиям БРУ. Фактическая занятость может отличаться.</p><div class="saved"></div>`)
  const out = box.querySelector('.saved')
  getJson('data/busy.json').then(data => {
    const draw = () => {
      const date = box.querySelector('input').value
      const building = box.querySelector('#building').value
      const taken = new Set(data.dates[date]?.[box.querySelector('#pair').value])
      if (date < data.from || date > data.to || !data.dates[date]) {
        out.textContent = 'На эту дату недостаточно данных о занятости.'
        return
      }
      out.innerHTML = index.rooms.filter(r => r.name.startsWith(building + ',') && !taken.has(r.id))
        .map(r => `<a href="#/r/${encodeURIComponent(r.id)}?date=${date}">${esc(r.name.split('ауд. ').pop())}</a>`).join('') || 'Свободных аудиторий нет.'
    }
    box.onchange = draw
    box.onclick = e => { if (e.target.closest('a')) box.close() }
    draw()
  }).catch(() => { out.textContent = 'Не удалось проверить занятость.' })
  metric('free')
}

function compareGroups(data, lessons, day) {
  const box = modal('Сравнить группы', `<div class="tools"><b>${esc(data.name)}</b><select aria-label="Вторая группа">${index.groups.filter(g => g.id !== data.id).map(g => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('')}</select>
    <input type="date" aria-label="День сравнения" value="${day}"></div><div class="comparison"></div>`)
  let version = 0
  box.onchange = async () => {
    const v = ++version
    const out = box.querySelector('.comparison')
    out.textContent = 'Загрузка…'
    try {
      const date = box.querySelector('input').value
      const other = await getJson('data/g/' + encodeURIComponent(box.querySelector('select').value) + '.json')
      if (v !== version) return
      const column = (group, list) => `<section><b>${esc(group.name)}</b>${list.filter(l => l.d === date).sort((a,b) => a.n-b.n).map(l => `<p>${l.s} · ${esc(l.subj)}<br>${esc(l.room)} ${esc(l.sub)}</p>`).join('') || '<p>Нет записей на этот день</p>'}</section>`
      out.innerHTML = column(data, lessons) + column(other, other.lessons)
    } catch { if (v === version) out.textContent = 'Не удалось загрузить группу.' }
  }
  box.onchange()
  metric('compare')
}

let installPrompt
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e })
window.addEventListener('appinstalled', () => { installPrompt = null; metric('install') })
function widgetDialog() {
  const repo = 'https://github.com/SeveringBaton12/rasp-widget'
  modal('Виджет для Android', `<p>Ближайшая пара, время и аудитория прямо на рабочем столе. Для Android 8 и новее.</p>
    <div class="tools"><a class="btn on" href="${repo}/releases/latest/download/pairs-widget.apk" rel="noreferrer">Скачать APK с GitHub ↓</a>
    <a class="btn" href="${repo}" target="_blank" rel="noopener noreferrer">Исходный код ↗</a></div>
    <p>После установки удерживайте свободное место на рабочем столе. Откройте «Виджеты», выберите «пары. · БРУ» и укажите группу и подгруппу.</p>
    <p>Виджет обновляется примерно раз в 30 минут. При нажатии открывается сайт.</p>
    <a href="${repo}/releases/latest" target="_blank" rel="noopener noreferrer">Версия и контрольная сумма ↗</a>`)
}

function installSite() {
  if (installPrompt) {
    installPrompt.prompt()
    installPrompt = null
    return
  }
  modal('Установить «пары.»', `<p>На iPhone откройте сайт в Safari, нажмите «Поделиться» и выберите «На экран Домой».</p>
    <p>В Chrome откройте меню браузера и выберите «Установить приложение» или «Добавить на главный экран».</p>
    <p>Для офлайн-доступа заранее откройте нужное расписание с подключением к сети.</p>`)
}

function campusMap() {
  const buildings = [...new Set(index.rooms.map(r => r.name.split(',')[0]))].filter(b => !b.startsWith('0 '))
  modal('Корпуса БРУ', `<p>Поиск корпуса в Яндекс Картах, Могилёв. Перед поездкой проверьте адрес.</p><div class="saved">${buildings.map(b => {
    const query = 'Могилёв Белорусско-Российский университет ' + b
    return `<a target="_blank" rel="noopener noreferrer" href="https://yandex.by/maps/?text=${encodeURIComponent(query)}">${esc(b)} ↗</a>`
  }).join('')}</div>`)
}

function scheduleActions(kind, data, view, lessons, sub, go, redraw) {
  const box = modal(data.name, `<label>Перейти к дате <input type="date" value="${view.day}"></label>
    <div class="action-list"><button id="compact">${store.get('compact') ? 'Показать окна' : 'Компактный режим'}</button>
    <button id="share-link">Поделиться · QR-код</button><button id="feed">Календарь и напоминания</button>
    ${kind === 'g' ? '<button id="compare">Сравнить с другой группой</button>' : ''}
    <button id="rooms">Свободные аудитории</button><button id="campus">Корпуса на карте</button>
    <button id="widget">Виджет Android · скачать APK</button><button id="install">Установить сайт</button></div>
    ${data.source ? `<p><a href="${esc(data.source)}" target="_blank" rel="noopener">Открыть источник БРУ ↗</a></p>` : ''}`)
  const date = box.querySelector('input')
  date.onchange = () => {
    if (!date.value) return
    const [start, end] = data.period || [lessons[0]?.d, lessons.at(-1)?.d]
    if (mondayOf(date.value) !== mondayOf(minskNow().date) && (date.value < start || date.value > end)) {
      box.querySelector('[role=status]').textContent = 'На эту дату нет опубликованного расписания.'
      return
    }
    box.close()
    go(date.value)
  }
  const actions = {
    compact: () => { store.set('compact', !store.get('compact')); redraw() },
    'share-link': () => shareSchedule(kind, data, view),
    feed: () => calendarDialog(kind, data, sub),
    compare: () => compareGroups(data, lessons, view.day),
    rooms: () => freeRooms(view.day),
    campus: campusMap, install: installSite, widget: widgetDialog,
  }
  box.querySelector('.action-list').onclick = e => {
    if (actions[e.target.id]) {
      box.close()
      actions[e.target.id]()
    }
  }
}
