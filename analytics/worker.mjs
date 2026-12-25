import { createHash, timingSafeEqual } from 'node:crypto'

const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Minsk', year: 'numeric', month: '2-digit', day: '2-digit',
})
const day = (time, daysAgo = 0) => dayFormat.format(time - daysAgo * 86400000)
const digest = value => createHash('sha256').update(value).digest()

function authorized(request, token) {
  return token?.length >= 32 && timingSafeEqual(
    digest(request.headers.get('Authorization') || ''),
    digest(`Bearer ${token}`),
  )
}

async function record(request, db, now) {
  // The only accepted payload is an event flag and a random browser UUID.
  const reader = request.body?.getReader()
  if (!reader) return false
  const bytes = new Uint8Array(38)
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (length + value.length > bytes.length) {
      await reader.cancel()
      return false
    }
    bytes.set(value, length)
    length += value.length
  }
  if (length !== bytes.length) return false
  const value = new TextDecoder().decode(bytes)
  if (value.startsWith('f:')) {
    const name = value.slice(2).trimEnd()
    if (!features.has(name)) return false
    await countFeature(db, name, now)
    return true
  }
  const match = /^([op]):([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.exec(value)
  if (!match) return false
  const [, event, visitor] = match
  await db.prepare(`
    INSERT INTO visitors (day, visitor, seen, opens) VALUES (?, ?, ?, ?)
    ON CONFLICT (day, visitor) DO UPDATE SET
      seen = MAX(visitors.seen, excluded.seen), opens = visitors.opens + excluded.opens
  `).bind(day(now), visitor, now, Number(event === 'o')).run()
  if (event === 'o') await countFeature(db, 'hour-' + new Date(now + 3 * 3600000).getUTCHours(), now)
  return true
}

const features = new Set(['g', 't', 'r', 'session', 'share', 'calendar', 'compare', 'free', 'miss', 'save', 'install', 'mobile', 'desktop', 'search'])

async function countFeature(db, name, now) {
  await db.prepare(`INSERT INTO usage (day,feature,total) VALUES (?,?,1)
    ON CONFLICT(day,feature) DO UPDATE SET total=total+1`).bind(day(now), name).run()
}

// Linear counting. Store a daily bitmap, never a long-term list of browser IDs.
const size = 16384
function bitmap(ids) {
  const bits = new Uint8Array(size / 8)
  for (const id of ids) {
    const n = parseInt(id.slice(0, 4), 16) % size
    bits[n >> 3] |= 1 << (n & 7)
  }
  return btoa(String.fromCharCode(...bits))
}

function estimate(rows) {
  const bits = new Uint8Array(size / 8)
  for (const row of rows) {
    const bytes = atob(row.buckets)
    for (let i = 0; i < bytes.length; i++) bits[i] |= bytes.charCodeAt(i)
  }
  let occupied = 0
  for (let byte of bits) while (byte) { occupied++; byte &= byte - 1 }
  return occupied === size ? null : Math.round(-size * Math.log1p(-occupied / size))
}

async function archive(db, now) {
  const { results } = await db.prepare(`SELECT day, visitor, opens FROM visitors
    WHERE day < ? AND day NOT IN (SELECT day FROM daily) ORDER BY day`).bind(day(now)).all()
  const byDay = new Map()
  for (const row of results) {
    if (!byDay.has(row.day)) byDay.set(row.day, [])
    byDay.get(row.day).push(row)
  }
  for (const [date, records] of byDay) {
    await db.prepare('INSERT OR IGNORE INTO daily VALUES (?,?,?,?)')
      .bind(date, records.length, records.reduce((sum, r) => sum + r.opens, 0), bitmap(records.map(r => r.visitor))).run()
  }
  await db.prepare('DELETE FROM visitors WHERE day < ?').bind(day(now, 29)).run()
  await db.prepare('DELETE FROM daily WHERE day < ?').bind(day(now, 364)).run()
  await db.prepare('DELETE FROM usage WHERE day < ?').bind(day(now, 364)).run()
}

async function insights(db, now) {
  const [retention, usage, past, current, health, cohorts] = await db.batch([
    db.prepare(`WITH active AS (
      SELECT visitor, COUNT(*) AS days, MIN(day) AS firstDay, MAX(day) AS lastDay,
        MAX(day BETWEEN ?1 AND ?2) AS previous
      FROM visitors WHERE day >= ?3 GROUP BY visitor)
      SELECT COUNT(CASE WHEN days>1 THEN 1 END) AS repeatVisitors,
        COUNT(CASE WHEN days>=5 THEN 1 END) AS regular,
        COUNT(CASE WHEN firstDay>=?4 THEN 1 END) AS newWeek,
        SUM(previous) AS priorWeek,
        COUNT(CASE WHEN previous AND lastDay>=?4 THEN 1 END) AS bothWeeks FROM active`)
      .bind(day(now,13), day(now,7), day(now,29), day(now,6)),
    db.prepare('SELECT feature, SUM(total) AS total FROM usage WHERE day >= ? GROUP BY feature').bind(day(now,29)),
    db.prepare('SELECT * FROM daily WHERE day >= ? ORDER BY day').bind(day(now,364)),
    db.prepare('SELECT visitor, day FROM visitors WHERE day >= ? AND day NOT IN (SELECT day FROM daily)').bind(day(now,29)),
    db.prepare('SELECT message,checked FROM health WHERE id = ?').bind(1),
    db.prepare(`WITH first_seen AS (SELECT visitor,MIN(day) AS first FROM visitors WHERE day >= ?1 GROUP BY visitor)
      SELECT r.n, COUNT(f.visitor) AS base, COUNT(v.visitor) AS kept
      FROM (SELECT 1 AS n UNION ALL SELECT 7 UNION ALL SELECT 14) r
      LEFT JOIN first_seen f ON date(f.first,'+'||r.n||' days') < ?2
      LEFT JOIN visitors v ON v.day=date(f.first,'+'||r.n||' days') AND v.visitor=f.visitor GROUP BY r.n`)
      .bind(day(now,29), day(now)),
  ])
  const rows = [...past.results, { day:day(now), buckets:bitmap(current.results.map(r => r.visitor)) }]
  const hours = Array(24).fill(0)
  for (const row of usage.results) if (row.feature.startsWith('hour-')) hours[Number(row.feature.slice(5))] = row.total
  return { ...retention.results[0], cohorts:cohorts.results, hours,
    usage:usage.results.filter(r => features.has(r.feature)), health:health.results[0] || null,
    quarter:estimate(rows.filter(r => r.day >= day(now,89))), year:estimate(rows),
    archive:past.results.map(({day, visitors, opens}) => ({day, visitors, opens})) }
}

async function monitor(env, now) {
  const db = env.DB
  const previous = await db.prepare('SELECT dispatched FROM health WHERE id = ?').bind(1).all()
  let dispatched = previous.results[0]?.dispatched || 0
  let message
  try {
    const get = async url => {
      const response = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { 'Cache-Control':'no-cache' } })
      if (!response.ok) throw Error()
      return response
    }
    const published = await (await get(env.INDEX_URL)).json()
    const source = await (await get('https://rasp.bru.by/index.html')).text()
    const generated = /Сгенерировано:\s*([\d.]+ [\d:]+)/.exec(source)?.[1]
    if (!generated) throw Error()
    const changed = generated !== published.generated
    const late = now - Date.parse(published.checked) > 12 * 3600000
    message = changed ? 'У БРУ есть новая версия' : late ? 'Проверка публикации задерживается' : 'Версия совпадает с БРУ'
    if ((changed || late) && env.DISPATCH_TOKEN && now - dispatched > 3600000) {
      const res = await fetch('https://api.github.com/repos/SeveringBaton12/rasp/actions/workflows/sync.yml/dispatches', {
        method:'POST', headers:{ 'User-Agent':'rasp-monitor', Authorization:'Bearer ' + env.DISPATCH_TOKEN,
          'Content-Type':'application/json' }, body:JSON.stringify({ ref:'main', inputs:{ monitor:'true' } }),
      })
      if (res.ok) { dispatched = now; message += ' · запущена проверка' }
      else message += ' · запуск не удался'
    }
  } catch { message = 'Не удалось сверить сайт с БРУ' }
  await db.prepare('INSERT OR REPLACE INTO health VALUES (1,?,?,?)').bind(now, message, dispatched).run()
}

async function stats(db, now) {
  const today = day(now)
  const start = day(now, 29)
  const [totals, active, history] = await db.batch([
    db.prepare(`
      SELECT COUNT(DISTINCT CASE WHEN day = ?1 THEN visitor END) AS today,
             COUNT(DISTINCT CASE WHEN day >= ?2 THEN visitor END) AS week,
             COUNT(DISTINCT visitor) AS month,
             COALESCE(SUM(CASE WHEN day = ?1 THEN opens END), 0) AS opens
      FROM visitors WHERE day BETWEEN ?3 AND ?1
    `).bind(today, day(now, 6), start),
    db.prepare('SELECT COUNT(DISTINCT visitor) AS online FROM visitors WHERE seen >= ?')
      .bind(now - 180000),
    db.prepare(`
      SELECT day, COUNT(*) AS visitors, SUM(opens) AS opens
      FROM visitors WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day
    `).bind(start, today),
  ])
  const byDay = new Map(history.results.map(row => [row.day, row]))
  const days = Array.from({ length: 30 }, (_, i) => {
    const date = day(now, 29 - i)
    return byDay.get(date) || { day: date, visitors: 0, opens: 0 }
  })
  return { ...totals.results[0], ...active.results[0], days }
}

function response(status, headers = {}) {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
}

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url)
    if (pathname === '/event') {
      if (request.method !== 'POST') return response(405, { Allow: 'POST' })
      if (request.headers.get('Origin') !== env.SITE_ORIGIN) return response(403)
      const headers = { 'Access-Control-Allow-Origin': env.SITE_ORIGIN, Vary: 'Origin' }
      return response(await record(request, env.DB, Date.now()) ? 204 : 400, headers)
    }

    if (request.method !== 'GET') return response(405, { Allow: 'GET' })
    if (pathname === '/api/stats' || pathname === '/api/insights') {
      if (!authorized(request, env.ADMIN_TOKEN)) return response(401)
      const now = Date.now()
      const data = await (pathname === '/api/stats' ? stats : insights)(env.DB, now)
      if (pathname === '/api/insights' && ctx && env.INDEX_URL && (!data.health || now - data.health.checked > 90 * 60000))
        ctx.waitUntil(monitor(env, now))
      return Response.json(data, {
        headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      })
    }

    if (pathname !== '/' && pathname !== '/panel.js' && pathname !== '/panel.css') return response(404)
    const asset = await env.ASSETS.fetch(request)
    const result = new Response(asset.body, asset)
    result.headers.set('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    result.headers.set('X-Robots-Tag', 'noindex, nofollow')
    result.headers.set('X-Content-Type-Options', 'nosniff')
    result.headers.set('Referrer-Policy', 'no-referrer')
    return result
  },

  async scheduled(event, env) {
    if (event?.cron === '37 * * * *') return monitor(env, Date.now())
    await archive(env.DB, Date.now())
  },
}
