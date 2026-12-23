import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSessions } from '../server/sessions.mjs'
import { matchOperation } from '../server/http.mjs'
import { checkReceipts } from '../server/checkout.mjs'

test('Session rotation invalidates the old native handle and keeps the cookie server-side', () => {
  const sessions = createSessions()
  const headers = new Headers()
  function issue(id, handle, value) {
    const upstream = new Response('{}', {
      headers: { 'Set-Cookie': 'accart_rt=' + value + '; Max-Age=60; HttpOnly' },
    })
    sessions.update({
      id,
      handle,
      native: true,
      upstream,
      res: { setHeader: (key, value) => headers.set(key, value) },
    })
    return headers.get('x-accart-session')
  }
  const cookie = (key) => sessions.cookie({ 'x-accart-session': key }, true)
  const old = issue('login', undefined, 'first')
  assert.equal(headers.has('set-cookie'), false)
  assert.equal(cookie(old), 'accart_rt=first')
  const current = issue('refreshSession', old, 'second')
  assert.notEqual(current, old)
  assert.equal(cookie(old), undefined)
  assert.equal(cookie(current), 'accart_rt=second')
  issue('logout', current, 'unused')
  assert.equal(cookie(current), undefined)
})

test('The gateway only forwards supported methods and consent purposes', () => {
  const path = '/api/v1/settings/privacy/consents/'
  assert.ok(matchOperation('PUT', path + 'analytics').operationId)
  assert.throws(() => matchOperation('PUT', path + 'everything'), { status: 404 })
  assert.throws(() => matchOperation('DELETE', '/api/checkouts'), { status: 404 })
})

test('Checkout detail and list responses must belong to the authenticated shopper', () => {
  const owner = '3457715f-4033-497f-b475-b66b42621d54'
  const row = { id: 'cff211a6-f91b-4d4c-9eb6-7e9e408502a5', userId: owner, items: [] }
  checkReceipts(JSON.stringify(row), owner, 'getCheckout')
  assert.throws(() => checkReceipts(JSON.stringify(row), 'different', 'getCheckout'), { status: 502 })
  const content = [row, { ...row, userId: 'different' }]
  assert.throws(() => checkReceipts(JSON.stringify({ content }), owner, 'listCheckouts'), {
    status: 502,
  })
})
