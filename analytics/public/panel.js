const login = document.querySelector('#login')
const input = document.querySelector('#token')
const lock = document.querySelector('#lock')
const status = document.querySelector('#status')
const stats = document.querySelector('#stats')
const history = document.querySelector('#history')
const number = new Intl.NumberFormat('ru-RU')
const date = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' })

const details = document.querySelector('#details')
const range = document.querySelector('#range')
let recent = []
let archive = []
let refreshed = 0
let token = ''
let request

function logout(message = '') {
  request?.abort()
  token = ''
  recent = []
  archive = []
  refreshed = 0
  details.hidden = true
  history.replaceChildren()
  input.value = ''
  stats.hidden = true
  lock.hidden = true
  login.hidden = false
  status.textContent = message
  input.focus()
}

function render(data) {
  for (const metric of ['online', 'today', 'opens', 'week', 'month']) {
    document.getElementById(metric).textContent = number.format(data[metric])
  }
  recent = data.days
  renderHistory()
}

function renderHistory() {
  const cutoff = Date.parse(recent.at(-1).day) - (Number(range.value) - 1) * 86400000
  const days = [...archive.filter(d => d.day < recent[0].day && Date.parse(d.day) >= cutoff), ...recent]
  const max = Math.max(1, ...days.map(day => day.visitors))
  history.replaceChildren(...days.toReversed().map(day => {
    const row = document.createElement('tr')
    row.insertCell().textContent = date.format(new Date(day.day))
    const cell = row.insertCell()
    cell.textContent = number.format(day.visitors)
    const bar = document.createElement('meter')
    bar.max = max
    bar.value = day.visitors
    bar.setAttribute('aria-hidden', 'true')
    cell.append(bar)
    row.insertCell().textContent = number.format(day.opens)
    return row
  }))
}

range.onchange = renderHistory

function cards(id, entries) {
  document.getElementById(id).replaceChildren(...entries.map(([key, value]) => {
    const item = document.createElement('div')
    const label = document.createElement('dt')
    label.textContent = key
    const count = document.createElement('dd')
    count.textContent = value == null ? '—' : number.format(value)
    item.append(label, count)
    return item
  }))
}

function showDetails(info) {
  archive = info.archive
  renderHistory()
  cards('retention', [
    ['Вернулись за 30 дней', info.repeatVisitors], ['Активны от 5 дней', info.regular],
    ['Впервые за неделю¹', info.newWeek], ['Предыдущие 7 дней', info.priorWeek],
    ['Обе недели', info.bothWeeks], ['За 90 дней ≈', info.quarter], ['За год ≈', info.year],
  ])
  document.querySelector('#cohorts').textContent = 'Возврат после первого появления за период · ' +
    info.cohorts.map(r => 'через ' + r.n + (r.n === 1 ? ' день ' : ' дней ') + (r.base ? r.kept + ' из ' + r.base : 'нет данных')).join(' · ')
  const peak = Math.max(1, ...info.hours)
  document.querySelector('#hours').replaceChildren(...info.hours.map((total, hour) => {
    const cell = document.createElement('span')
    cell.textContent = hour + ' ч · ' + total
    const bar = document.createElement('meter')
    bar.max = peak
    bar.value = total
    cell.append(bar)
    return cell
  }))
  const since = archive[0]?.day
  document.querySelector('#coverage').textContent = '¹ Среди браузеров последних 30 дней. Оценки за 90 и 365 дней основаны на доступных сводках. ' +
    (since ? 'Архив с ' + since + '.' : 'Первая сводка появится после ночной обработки.')
  document.querySelector('#sync').textContent = info.health ?
    info.health.message + ' · ' + new Date(info.health.checked).toLocaleString('ru-RU', {timeZone:'Europe/Minsk'}) : 'Ожидается проверка'
  const labels = {g:'Группы',t:'Преподаватели',r:'Аудитории',session:'Сессия',share:'Поделиться',calendar:'Календарь',
    compare:'Сравнения',free:'Поиск аудиторий',miss:'Без результатов',save:'В избранное',install:'Установки',mobile:'Сенсорный экран',desktop:'Мышь или трекпад',search:'Поиск'}
  cards('features', info.usage.map(row => [labels[row.feature], row.total]))
  details.hidden = false
}

async function refresh() {
  if (!token || document.hidden || request) return
  const controller = new AbortController()
  request = controller
  try {
    const response = await fetch('/api/stats', {
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'omit',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
    })
    if (response.status === 401) {
      logout('Ключ доступа не подошёл.')
      return
    }
    if (!response.ok) throw new Error('Stats unavailable')
    const data = await response.json()
    if (controller.signal.aborted) return
    render(data)
    login.hidden = true
    lock.hidden = false
    stats.hidden = false
    status.textContent = ''
    if (Date.now() - refreshed > 300000) {
      const extra = await fetch('/api/insights', {headers:{Authorization:`Bearer ${token}`}, credentials:'omit', signal:AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])})
      if (!extra.ok) throw Error()
      const info = await extra.json()
      if (!controller.signal.aborted) {
        showDetails(info)
        refreshed = Date.now()
      }
    }
  } catch {
    if (!controller.signal.aborted) status.textContent = 'Не удалось обновить данные. Панель попробует снова.'
  } finally {
    request = null
  }
}

login.addEventListener('submit', event => {
  event.preventDefault()
  token = input.value.trim()
  input.value = ''
  refresh()
})
lock.addEventListener('click', () => logout())
document.addEventListener('visibilitychange', refresh)
setInterval(refresh, 30000)
