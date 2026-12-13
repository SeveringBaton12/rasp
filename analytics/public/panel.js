const login = document.querySelector('#login')
const input = document.querySelector('#token')
const lock = document.querySelector('#lock')
const status = document.querySelector('#status')
const stats = document.querySelector('#stats')
const history = document.querySelector('#history')
const number = new Intl.NumberFormat('ru-RU')
const date = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' })

let token = ''
let request

function logout(message = '') {
  request?.abort()
  token = ''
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
  const max = Math.max(1, ...data.days.map(day => day.visitors))
  history.replaceChildren(...data.days.toReversed().map(day => {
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
