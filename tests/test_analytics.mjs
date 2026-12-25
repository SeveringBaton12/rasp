import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import worker from '../analytics/worker.mjs'

test('private statistics deduplicate browsers, count openings and use Minsk dates', async t => {
  const site = 'https://severingbaton12.github.io'
  const first = '8b816dcb-ac38-42eb-8c6d-45ce21327e65'
  const second = '5e7e1ffb-c601-47a0-bc9f-f061e66cda86'
  const base = 'https://rasp-analytics.example'
  const token = 'a-test-secret-that-is-long-enough'
  const sqlite = new DatabaseSync(':memory:')
  t.after(() => sqlite.close())
  sqlite.exec(readFileSync(new URL('../analytics/migrations/0001_visitors.sql', import.meta.url), 'utf8'))
  sqlite.exec(readFileSync(new URL('../analytics/migrations/0002_summary.sql', import.meta.url), 'utf8'))
  const env = {
    ADMIN_TOKEN: token,
    SITE_ORIGIN: site,
    DB: {
      prepare(sql) {
        const statement = sqlite.prepare(sql)
        return {
          bind(...args) {
            // D1 positional bindings are numbered starting at 1.
            const bindings = Object.fromEntries(args.map((value, index) => [String(index + 1), value]))
            const params = sql.includes('?1') ? [bindings] : args
            return {
              run: () => statement.run(...params),
              all: () => ({ results: statement.all(...params) }),
            }
          },
        }
      },
      batch: statements => statements.map(statement => statement.all()),
    },
  }
  let now = Date.parse('2026-12-13T20:59:00Z')
  t.mock.method(Date, 'now', () => now)
  const post = (body, origin = site) => worker.fetch(new Request(base + '/event', {
    method: 'POST', headers: { Origin: origin }, body,
  }), env)
  const read = (headers = {}, bindings = env) => worker.fetch(
    new Request(base + '/api/stats', { headers }), bindings,
  )
  const auth = { Authorization: `Bearer ${token}` }

  assert.equal((await read()).status, 401)
  assert.equal((await read({ Authorization: 'Bearer invalid' })).status, 401)
  assert.equal((await read(auth, { ...env, ADMIN_TOKEN: undefined })).status, 401)
  assert.equal((await post(`o:${first}`, 'https://another.example')).status, 403)
  assert.equal((await post('o:' + 'x'.repeat(100))).status, 400)
  assert.equal((await post('o:' + 'x'.repeat(36))).status, 400)

  const accepted = await post(`o:${first}`)
  assert.equal(accepted.status, 204)
  assert.equal(accepted.headers.get('Access-Control-Allow-Origin'), site)
  now += 60000
  await post(`p:${first}`)
  await post(`o:${first}`)
  await post(`o:${second}`)
  const res = await read(auth)
  assert.equal(res.headers.get('Cache-Control'), 'no-store')
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null)
  const { days, ...summary } = await res.json()
  assert.deepEqual(summary, { today: 2, week: 2, month: 2, opens: 2, online: 2 })
  assert.equal(days.length, 30)
  assert.deepEqual(days.slice(-2), [
    { day: '2026-12-13', visitors: 1, opens: 1 },
    { day: '2026-12-14', visitors: 2, opens: 2 },
  ])

  now += 180001
  assert.equal((await (await read(auth)).json()).online, 0)
  sqlite.exec("INSERT INTO visitors VALUES ('2025-01-01', 'expired', 0, 1)")
  assert.equal((await post('f:session'.padEnd(38))).status, 204)
  assert.equal((await post('f:unknown'.padEnd(38))).status, 400)
  await worker.scheduled(null, env)
  await worker.scheduled(null, env)
  const detail = await worker.fetch(new Request(base + '/api/insights', {headers:auth}), env)
  const info = await detail.json()
  assert.equal(info.repeatVisitors, 1)
  assert.equal(info.year, 2)
  assert.equal(info.usage[0].total, 1)
  assert.ok(!JSON.stringify(info).includes(first))
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS found FROM visitors WHERE visitor = 'expired'").get().found, 0)
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS found FROM visitors').get().found, 3)
})
