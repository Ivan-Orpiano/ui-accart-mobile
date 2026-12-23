import { chromium, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join, resolve, extname, sep } from 'node:path'
import { createGateway } from '../server/gateway.mjs'
import assert from 'node:assert/strict'
const host = execFileSync(
  'docker',
  ['exec', 'accart-mobile-test-account-auth-service-1', 'printenv', 'MAIL_HOST'],
  { encoding: 'utf8' },
).trim()
assert.equal(host, 'mailpit')
const root = resolve('dist')
const url = (port) => 'http://127.0.0.1:' + port
const preview = 'http://localhost:18781'
const gateway = createGateway({ auth: url(28081), settings: url(28083), checkout: url(28082), preview })
const staticServer = createServer(async (req, res) => {
  try {
    const name = decodeURIComponent(new URL(req.url, preview).pathname)
    const path = join(root, extname(name) ? name : 'index.html')
    if (!path.startsWith(root + sep)) throw Error()
    const bytes = await readFile(path)
    res.writeHead(200, {
      'content-type':
        {
          '.html': 'text/html',
          '.js': 'text/javascript',
          '.webp': 'image/webp',
          '.jpg': 'image/jpeg',
          '.ttf': 'font/ttf',
        }[extname(path)] || 'application/octet-stream',
    })
    res.end(bytes)
  } catch {
    res.writeHead(404)
    res.end()
  }
})
await new Promise((resolve) => gateway.listen(8787, '127.0.0.1', resolve))
await new Promise((resolve) => staticServer.listen(18781, '127.0.0.1', resolve))
const browser = await chromium.launch({ channel: 'chrome', headless: true })

const page = await browser.newPage({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
})
page.setDefaultTimeout(6500)
const errors = []
page.on('pageerror', (e) => {
  console.error(e.message.slice(0, 200))
  errors.push(e.message)
})

await page.route('https://images.unsplash.com/**', (r) => r.abort())
const click = async (name) => page.getByRole('button', { name, exact: true }).last().click()
const see = async (text) => page.getByText(text, { exact: true }).last().waitFor({ state: 'visible' })
const fill = async (label, value) => page.getByLabel(label, { exact: true }).last().fill(value)
const shot = (name) => page.screenshot({ path: 'dist/' + name + '.png' })
try {
  await page.goto(preview)
  await see('Available now')
  await page.waitForTimeout(500)
  await shot('home')
  await expect(page.getByRole('button', { name: /^(Play|Pause) carousel$/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Shop Electronics' })).toBeInViewport()
  await click('Slide 1')
  await expect(page.getByRole('button', { name: 'Shop Fashion' })).toBeInViewport()
  await click('View Cotton shirt')
  await click('Increase quantity')
  await click('Add to cart')
  await click('View cart')
  await see('₱599.90')
  await page.reload()
  await see('₱599.90')
  await click('Proceed to checkout')
  await click('Create an account')
  const email = 'app-ui-' + randomUUID() + '@example.test',
    password = 'Test-' + randomUUID()
  await fill('Full name', 'Ana Cruz')
  await fill('Email address', email)
  await fill('New password', password)
  await fill('Confirm password', password)
  await click('Create account')
  await see('Check your email')
  const mail = url(28025) + '/api/v1'
  let token
  for (let i = 0; i < 20 && !token; i++) {
    const search = await fetch(mail + '/search?query=' + encodeURIComponent('to:' + email))
    const msg = (await search.json()).messages[0]
    if (msg)
      token = (await (await fetch(mail + '/message/' + msg.ID)).json()).Text.match(
        /verify-email#token=([\w-]{43})/,
      )?.[1]
    else await page.waitForTimeout(500)
  }
  assert.ok(token)
  await click('Enter email link')
  await fill('Email link or token', token)
  await fill('Password', password)
  await click('Verify email')
  await see('Welcome back')
  await page.waitForURL('**/login?next=checkout')
  await fill('Email address', email)
  await fill('Password', password)
  await click('Sign in')
  await see('Delivery address')
  await fill('Phone number', '+639171234567')
  await fill('Street address', '1 Main Street')
  await fill('City', 'Manila')
  await fill('Province', 'Metro Manila')
  await fill('Postal code', '1000')
  await click('Confirm checkout')
  await see('Checkout saved')
  await see('₱649.90')
  await click('Checkout history')
  await click('View details')
  await see('Checkout details')
  await page.getByText('Updated ', { exact: false }).last().waitFor({ state: 'visible' })
  await click('Cancel checkout')
  await click('Confirm cancellation')
  await see('CANCELLED')
  await page.goto(preview + '/admin')
  await see('Access denied')
  await page.goto(preview + '/account')
  await see('Ana Cruz')
  await click('Security')
  await see('This session')
  await click('Go back')
  await click('Notifications')
  await see('Promotional messages')
  await click('Go back')
  await click('Appearance')
  await click('Dark')
  await see('Currently using dark mode. System follows your device.')
  await click('Go back')
  await click('Sign out')
  await see('Welcome to AcCart')
  await page.goto(preview)
  await fill('Search products', 'Canvas')
  await page.keyboard.press('Enter')
  await see('1 of 22 products')
  await see('Canvas bag')
  assert.equal(errors.length, 0)
  console.log('PASS: phone UI, login, API, cart, checkout, cancellation, settings, sign-out and search')
} catch (e) {
  console.log(e.message.slice(0, 1500))
  process.exitCode = 1
} finally {
  await browser.close()
  staticServer.close()
  gateway.close()
}
