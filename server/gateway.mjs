// Development only. The phone gets a rotating handle, never the HttpOnly
// cookie. Only the integrated Auth service can provide a checkout owner.
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const spec = JSON.parse(
  readFileSync(new URL('../storefront/mobile-spec/accart.openapi.json', import.meta.url)),
)
const routes = Object.entries(spec.paths).map(([route, ops]) => ({
  pattern: new RegExp(
    '^' +
      route.replace('{id}', '[a-zA-Z0-9_-]+').replace('{purpose}', '(analytics|email|push|sms)') +
      '$',
  ),
  ops,
}))
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const authPath = '/api/v1/auth'
export function createGateway({
  auth = process.env.ACCART_AUTH_TARGET || 'http://127.0.0.1:18081',
  settings = process.env.ACCART_SETTINGS_TARGET || 'http://127.0.0.1:8083',
  checkout = process.env.ACCART_CHECKOUT_TARGET || 'http://127.0.0.1:18082',
  origin = process.env.ACCART_WEB_ORIGIN || 'http://localhost:5173',
  preview = process.env.ACCART_PREVIEW_ORIGIN || 'http://localhost:8081',
} = {}) {
  const sessions = new Map()
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    function send(status, body) {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(body)
    }
    const fail = (status, error) => send(status, JSON.stringify({ error }))
    try {
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || ''))
        return fail(403, 'INVALID_HOST')
      const browser = req.headers.origin
      const native = !browser && req.headers['x-accart-client'] === 'native'
      if (browser) {
        if (browser !== preview) return fail(403, 'INVALID_ORIGIN')
        res.setHeader('Access-Control-Allow-Origin', preview)
        res.setHeader('Access-Control-Allow-Credentials', 'true')
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE')
        res.setHeader('Access-Control-Expose-Headers', 'Retry-After')
        res.setHeader('Vary', 'Origin')
        if (req.method === 'OPTIONS') return send(204)
      }
      const url = new URL(req.url, 'http://localhost')
      const path = url.pathname
      const op = routes.find((r) => r.pattern.test(path))?.ops[req.method.toLowerCase()]
      if (!op || (!native && !browser && req.method !== 'GET')) return fail(404, 'NOT_FOUND')
      const id = op.operationId
      const cookieCall = ['logout', 'refreshSession'].includes(id)
      const bearer = req.headers.authorization
      const handle = req.headers['x-accart-session']
      const isCheckout = path.startsWith('/api/checkouts')
      const isAuth = path.startsWith(authPath + '/')
      const headers = { 'User-Agent': native ? 'AcCart Mobile' : 'AcCart Web Preview' }
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        body += chunk
        if (body.length > 131072) return fail(413, 'REQUEST_TOO_LARGE')
      }
      if (body && !op.requestBody) return fail(400, 'BAD_REQUEST')
      if (body) headers['Content-Type'] = 'application/json'
      const signal = AbortSignal.timeout(13500)
      const request = (endpoint, options) => fetch(endpoint, { ...options, signal, redirect: 'error' })
      let owner
      if (isCheckout) {
        if (!bearer) return fail(401, 'INVALID_SESSION')
        const verify = async (suffix) => {
          const reply = await request(auth + authPath + suffix, { headers: { Authorization: bearer } })
          if (!reply.ok) {
            fail(reply.status, 'INVALID_SESSION')
            return
          }
          return reply.json()
        }
        const user = await verify('/me')
        if (!user) return
        if (!user.roles?.includes('USER')) return fail(403, 'FORBIDDEN')
        const identity = await verify('/settings/identity')
        if (!identity) return
        owner = identity.id
        if (!uuid.test(owner) || identity.email !== user.email) return fail(403, 'INVALID_OWNER')
        headers['X-User-Id'] = owner
      } else if (cookieCall) {
        headers.Origin = origin
        for (const [key, s] of sessions) if (s.until <= Date.now()) sessions.delete(key)
        const cookie = native
          ? sessions.get(handle)?.cookie
          : req.headers.cookie?.match(/(?:^|; *)(accart_rt=[^;]+)/)?.[1]
        if (!cookie) return id === 'logout' ? send(204) : fail(401, 'INVALID_SESSION')
        headers.Cookie = cookie
      } else if (bearer && !op.security) headers.Authorization = bearer
      const upstream = await request(
        (isCheckout ? checkout : isAuth ? auth : settings) + path + url.search,
        { method: req.method, headers, body: body || undefined },
      )
      const text = await upstream.text()
      const retry = upstream.headers.get('retry-after')
      if (retry) res.setHeader('Retry-After', retry)
      if (upstream.ok && isCheckout) {
        const record = JSON.parse(text)
        const rows = id === 'listCheckouts' ? record.content : [record]
        if (
          !Array.isArray(rows) ||
          rows.some((r) => r.userId !== owner || !uuid.test(r.id) || !Array.isArray(r.items))
        )
          return fail(502, 'INVALID_CHECKOUT')
      }
      if (isAuth && (cookieCall || id === 'login')) {
        const cookie = upstream.headers.get('set-cookie')
        if (native) {
          if (cookieCall && (upstream.ok || upstream.status === 401)) sessions.delete(handle)
          if (upstream.ok && id !== 'logout') {
            const value = cookie?.match(/^accart_rt=[^;]+/)?.[0]
            const seconds = Number(cookie?.match(/Max-Age=(\d+)/i)?.[1])
            if (!value || !seconds) return fail(502, 'INVALID_SESSION')
            const key = randomBytes(32).toString('base64url')
            sessions.set(key, { cookie: value, until: Date.now() + seconds * 1000 })
            res.setHeader('X-Accart-Session', key)
          }
        } else if (cookie) res.setHeader('Set-Cookie', cookie)
      }
      send(upstream.status, text)
    } catch {
      fail(502, 'SERVICE_UNAVAILABLE')
    }
  })
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.ACCART_MOBILE_PORT || 8787)
  createGateway().listen(port, '127.0.0.1', () =>
    console.log('AcCart mobile gateway listening on http://localhost:' + port),
  )
}
