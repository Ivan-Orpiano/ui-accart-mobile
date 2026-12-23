import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createClient, SETTINGS } from '../src/client.ts'
import { createGateway } from '../server/gateway.mjs'
import { restoreCart, afterSave, setQuantity, basket, filterCatalog, findProduct } from '../src/model.ts'
import { receive, initial, forget, proof } from '../src/email.ts'

test('Search, category and price sorting keep PHP products ahead of USD previews', () => {
  assert.deepEqual(
    filterCatalog('', 'Available now', 1).map((p) => p.id),
    ['SKU-2', 'SKU-1'],
  )
  assert.equal(filterCatalog('  COTTON ', 'Fashion', 0)[0].id, 'SKU-1')
  assert.equal(filterCatalog('cotton', 'Electronics', 0).length, 0)
  assert.equal(filterCatalog('', '', 1)[0].currency, 'PHP')
})
test('Cart restores safely and only clears unchanged purchased items', () => {
  assert.deepEqual(restoreCart('{'), [])
  const one = { productId: 'SKU-1', quantity: 2 }
  const saved = restoreCart(
    JSON.stringify([
      one,
      one,
      { productId: 1, quantity: 1 },
      { productId: 8, quantity: 1 },
      { productId: 'x', quantity: 4 },
    ]),
  )
  assert.equal(saved.length, 2)
  assert.equal(basket(saved).subtotal, 599.9)
  assert.deepEqual(afterSave(saved, [one]), [saved[1]])
  const edited = setQuantity(saved, findProduct('SKU-1'), 99999)
  assert.equal(edited[0].quantity, 1000)
  assert.deepEqual(afterSave(edited, [one]), edited)
  assert.deepEqual(setQuantity([], findProduct(1), 1), [])
})
test('Email links drop their fragments and separate reset from verification', () => {
  const token = 'abcd'.repeat(10) + '123'
  assert.equal(receive('accartmobile://verify-email#token=' + token), '/verify-email')
  assert.equal(initial('verify-email'), token)
  assert.equal(initial('reset-password'), '')
  forget()
  assert.equal(initial('verify-email'), '')
  assert.equal(proof('invalid'), '')
})
async function listen(t, server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  return 'http://127.0.0.1:' + server.address().port
}
test('The gateway ignores client owner headers and rejects mismatched receipts', async (t) => {
  const owner = '3457715f-4033-497f-b475-b66b42621d54'
  const another = '3457715f-4033-497f-b475-b66b42621d55'
  let forwarded
  const auth = await listen(
    t,
    createServer((req, res) =>
      res.end(JSON.stringify({ roles: ['USER'], email: 'user@example.test', id: owner })),
    ),
  )
  const checkout = await listen(
    t,
    createServer((req, res) => {
      forwarded = req.headers
      res.end(JSON.stringify({ content: [{ userId: another, id: another, items: [] }] }))
    }),
  )
  const base = await listen(t, createGateway({ auth, checkout }))
  const headers = { 'X-User-Id': another, 'X-Accart-Client': 'native' }
  assert.equal((await fetch(base + '/api/checkouts', { headers })).status, 401)
  assert.equal(forwarded, undefined)
  const result = await fetch(base + '/api/checkouts', {
    headers: { ...headers, Authorization: 'Bearer session' },
  })
  assert.equal(result.status, 502)
  assert.equal(forwarded['x-user-id'], owner)
  assert.equal(forwarded.authorization, undefined)
})
test('Concurrent failures share refresh and only replay reads for an unchanged user', async (t) => {
  let refresh = 0,
    writes = 0
  const base = await listen(
    t,
    createServer((req, res) => {
      const send = (status, data) => {
        res.writeHead(status)
        res.end(JSON.stringify(data))
      }
      if (req.url.endsWith('/login')) return send(200, { accessToken: 'initial' })
      if (req.url.endsWith('/refresh')) {
        refresh++
        return setTimeout(() => send(200, { accessToken: 'rotated' }), 50)
      }
      if (req.url.endsWith('/me')) return send(200, { roles: ['USER'], email: 'a@example.test' })
      if (req.method === 'PUT') {
        writes++
        return send(401, {})
      }
      if (req.headers.authorization === 'Bearer initial') return send(401, {})
      send(200, { ok: true })
    }),
  )
  const api = createClient(base)
  await api.login({})
  const results = await Promise.all([
    api.request(SETTINGS + '/profile'),
    api.request(SETTINGS + '/preferences'),
  ])
  assert.ok(results.every((r) => r.ok))
  assert.equal(refresh, 1)
  await assert.rejects(api.request(SETTINGS + '/profile', 'PUT', {}), { status: 401 })
  assert.equal(writes, 1)
})

test('Offline sign-out prevents a cold restart from restoring the session and allows retry', async (t) => {
  let stored = 'old-session'
  const vault = {
    get: async () => stored,
    set: async (value) => {
      stored = value
    },
  }
  const calls = []
  const base = await listen(
    t,
    createServer((req, res) => {
      calls.push([req.url, req.headers['x-accart-session']])
      res.writeHead(calls.length === 1 ? 503 : 204)
      res.end()
    }),
  )
  const api = createClient(base, vault)
  await api.logout()
  assert.equal(api.snapshot().status, 'logoutFailed')
  assert.equal(stored, null)
  const reopened = createClient(base, vault)
  await reopened.restore()
  assert.deepEqual(reopened.snapshot(), { user: null, status: 'ready' })
  await api.logout()
  assert.equal(api.snapshot().status, 'ready')
  assert.deepEqual(calls, [
    ['/api/v1/auth/logout', 'old-session'],
    ['/api/v1/auth/logout', 'old-session'],
  ])
})
