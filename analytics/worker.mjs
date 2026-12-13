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
  const match = /^([op]):([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.exec(new TextDecoder().decode(bytes))
  if (!match) return false
  const [, event, visitor] = match
  await db.prepare(`
    INSERT INTO visitors (day, visitor, seen, opens) VALUES (?, ?, ?, ?)
    ON CONFLICT (day, visitor) DO UPDATE SET
      seen = MAX(visitors.seen, excluded.seen), opens = visitors.opens + excluded.opens
  `).bind(day(now), visitor, now, Number(event === 'o')).run()
  return true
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
  async fetch(request, env) {
    const { pathname } = new URL(request.url)
    if (pathname === '/event') {
      if (request.method !== 'POST') return response(405, { Allow: 'POST' })
      if (request.headers.get('Origin') !== env.SITE_ORIGIN) return response(403)
      const headers = { 'Access-Control-Allow-Origin': env.SITE_ORIGIN, Vary: 'Origin' }
      return response(await record(request, env.DB, Date.now()) ? 204 : 400, headers)
    }

    if (request.method !== 'GET') return response(405, { Allow: 'GET' })
    if (pathname === '/api/stats') {
      if (!authorized(request, env.ADMIN_TOKEN)) return response(401)
      return Response.json(await stats(env.DB, Date.now()), {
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

  async scheduled(_event, env) {
    await env.DB.prepare('DELETE FROM visitors WHERE day < ?').bind(day(Date.now(), 29)).run()
  },
}
