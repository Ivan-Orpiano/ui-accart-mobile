// Isolated Docker smoke test. Run only with the test Compose overrides.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createGateway } from '../server/gateway.mjs'
import { createClient } from '../src/api/client.ts'
import { createAuthApi } from '../src/api/auth.ts'
import { createAccountApi } from '../src/api/account.ts'
import { createPrivacyApi } from '../src/api/privacy.ts'
import { createSecurityApi } from '../src/api/security.ts'
import { createCheckoutApi } from '../src/api/checkout.ts'
const url = (port) => 'http://127.0.0.1:' + port
const mail = url(28025) + '/api/v1'
test('AcCart mobile session, Settings, checkout and cancellation against Spring', async (t) => {
  const host = execFileSync(
    'docker',
    ['exec', 'accart-mobile-test-account-auth-service-1', 'printenv', 'MAIL_HOST'],
    { encoding: 'utf8' },
  ).trim()
  assert.equal(host, 'mailpit')
  const gateway = createGateway({ auth: url(28081), checkout: url(28082), settings: url(28083) })
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve))
  t.after(() => gateway.close())
  let handle = null
  const vault = {
    get: async () => handle,
    set: async (key) => {
      handle = key
    },
  }
  const base = url(gateway.address().port)
  const api = createAuthApi(createClient(base, vault))
  const email = 'accart-mobile-' + randomUUID() + '@example.test',
    password = 'Test-' + randomUUID()
  await api.register({ fullName: 'Mobile Tester', email, password })
  let token
  for (let i = 0; i < 20 && !token; i++) {
    const search = await fetch(mail + '/search?query=' + encodeURIComponent('to:' + email))
    const message = (await search.json()).messages[0]
    if (message) {
      const detail = await fetch(mail + '/message/' + message.ID)
      token = (await detail.json()).Text.match(/verify-email#token=([a-zA-Z0-9_-]{43})/)?.[1]
    } else await new Promise((resolve) => setTimeout(resolve, 500))
  }
  assert.ok(token, 'Verification link did not arrive')
  await api.verifyEmail(token, password)
  await api.login({ email, password })
  assert.ok(handle)
  const first = handle
  const restored = createClient(base, vault)
  await restored.restore()
  assert.ok(handle && handle !== first)
  assert.equal(restored.snapshot().user?.email, email)
  const account = createAccountApi(restored)
  const privacy = createPrivacyApi(restored)
  const security = createSecurityApi(restored)
  const checkouts = createCheckoutApi(restored)
  const profile = await account.saveProfile('New Name', null)
  assert.equal(profile.fullName, 'New Name')
  const addr = {
    name: 'Mobile Tester',
    phone: '+639175551212',
    line1: '1 Test Street',
    city: 'Manila',
    province: 'Metro Manila',
    postalCode: '1000',
    country: 'PH',
  }
  const saved = await account.addAddress(addr)
  assert.equal(saved.defaultShipping, true)
  const preferences = await account.setTheme('DARK')
  assert.equal(preferences.theme, 'DARK')
  const policy = await privacy.policy()
  const consent = await privacy.changeConsent('analytics', true, policy.version)
  assert.equal(consent.analytics, true)
  await privacy.changeConsent('analytics', false, policy.version)
  assert.ok((await security.sessions()).some((s) => s.current))
  const body = {
    currency: 'PHP',
    paymentMethod: 'COD',
    shippingAddress: addr,
    items: [{ productId: 'SKU-1', quantity: 2 }],
  }
  const checkout = await checkouts.save(body)
  assert.equal(checkout.status, 'PENDING')
  assert.equal(checkout.subtotal, 599.9)
  assert.equal((await checkouts.list(0)).totalElements, 1)
  assert.equal((await checkouts.details(checkout.id)).id, checkout.id)
  assert.equal((await checkouts.cancel(checkout.id)).status, 'CANCELLED')
  await account.deleteAddress(saved.id)
  await restored.logout()
  assert.equal(handle, null)
  assert.equal(restored.snapshot().status, 'ready')
})
