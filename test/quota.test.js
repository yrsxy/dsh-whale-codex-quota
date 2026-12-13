import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { apply, toQuotaView } from '../lib/index.js'
import { CONFIG_PATH, PROVISION_PATH, QUOTA_PATH } from '../lib/script.js'

const ORIGIN = 'http://127.0.0.1:12345'
const snapshot = { rateLimits: [
  { id: 'code_review', windows: [{ windowSeconds: 604800, usedPercent: 99 }] },
  { id: 'codex', windows: [
    { windowSeconds: 604800, usedPercent: 39, resetsAt: 1_700_000_000 },
    { windowSeconds: 18000, usedPercent: 0, resetsAt: 1_600_000_000 },
    { windowSeconds: 18000, usedPercent: 53 },
    { windowSeconds: 2592000, usedPercent: 10 },
  ] },
], sensitiveField: 'not forwarded' }

test('maps only the two Codex windows into remaining percent plus reset time', () => {
  assert.deepEqual(toQuotaView(snapshot), { ok: true, windows: [
    { key: 'rolling', label: '5小时', remaining: 100, resetAtMs: 1_600_000_000_000 },
    { key: 'weekly', label: '周', remaining: 61, resetAtMs: 1_700_000_000_000 },
  ] })
  // remainingPercent wins when the plugin provides it, and an absent reset stays null.
  assert.deepEqual(toQuotaView({ rateLimits: [{ id: 'codex', windows: [
    { windowSeconds: 18000, usedPercent: 47, remainingPercent: 53 },
  ] }] }), { ok: true, windows: [{ key: 'rolling', label: '5小时', remaining: 53, resetAtMs: null }] })
  assert.equal(toQuotaView({ rateLimits: [{ id: 'codex', windows: [{ windowSeconds: 18000, usedPercent: null }] }] }), null)
  assert.equal(toQuotaView({ rateLimits: [snapshot.rateLimits[0]] }), null)
  assert.equal(toQuotaView(undefined), null)
})

function response() {
  return Object.assign(new EventEmitter(), {
    writeHead(status, headers) { this.status = status; this.headers = headers; return this },
    end(body) {
      this.raw = body
      try { this.body = body ? JSON.parse(body) : undefined } catch { this.body = body }
    },
  })
}

function activate() {
  const routes = new Map()
  const taps = []
  const effects = []
  let injected
  let disposed = 0
  let reads = 0
  let usage = snapshot
  let fence = () => undefined
  const ctx = {
    webServer: {
      getOrigin: () => ORIGIN,
      tapIndex(fn) { taps.push(fn); return () => { taps.splice(taps.indexOf(fn), 1) } },
      register(value) {
        routes.set(value.path, value)
        return () => { routes.delete(value.path) }
      },
    },
    connection: {
      // 宿主准入闸（0.2.x）：默认放行，测试里可以让它返回状态码或抛异常；也能整个摘掉。
      requestRejection: () => fence(),
      createPeer(options) {
        assert.deepEqual(options, { principal: { kind: 'owner' }, interactions: 'none' })
        return { async dispose() { disposed++ } }
      },
      createSharedFetchHandler(channel) {
        assert.equal(channel, '/api')
        return { async fetch(request) {
          reads++
          assert.equal(request.url, `${ORIGIN}/api/codex-subscription/usage`)
          assert.equal(request.method, 'POST')
          const { type, rpcId, method, payload } = await request.json()
          assert.equal(type, 'client-request')
          assert.equal(method, 'codex-subscription/usage')
          assert.deepEqual(payload, { force: false })
          return Response.json({ type: 'server-response', rpcId, result: { ok: !!usage, value: usage } })
        } }
      },
    },
    effect(fn) { effects.push(fn()) },
    on(name, listener) {
      assert.equal(name, 'webserver/index-inject')
      injected = listener
      return () => { injected = undefined }
    },
    inject(deps, callback) {
      assert.deepEqual(deps, ['connection', 'webServer'])
      callback(ctx)
    },
  }
  apply(ctx)
  const page = ({ path, host = '127.0.0.1:12345', remoteAddress = '127.0.0.1', origin, url = path } = {}) => {
    const res = response()
    routes.get(path).handler({ method: 'GET', url, socket: { remoteAddress }, headers: { host, origin } }, res)
    return res
  }
  return {
    config: options => page({ path: CONFIG_PATH, ...options }),
    script: options => page({ path: PROVISION_PATH, ...options }),
    tap: html => taps.reduce((value, fn) => fn(value), html),
    read: async ({ capability, remoteAddress = '127.0.0.1', origin, host = '127.0.0.1:12345', method = 'GET', url = QUOTA_PATH } = {}) => {
      const res = response()
      await routes.get(QUOTA_PATH).handler({ method, url, socket: { remoteAddress }, headers: { host, origin, 'x-whale-codex-quota': capability } }, res)
      return [res.status, res.body, res.headers['Cache-Control']]
    },
    fail: () => { usage = null }, reads: () => reads, disposed: () => disposed,
    fence: (next) => { fence = next },
    withoutHostFence: () => { delete ctx.connection.requestRejection },
    routes: () => routes,
    emitInject: table => { injected(table) },
    detach: () => {
      for (const dispose of effects.reverse()) dispose()
      assert.equal(routes.size, 0)
    },
  }
}

test('serves the page config and script only to the loopback page', async () => {
  const plugin = activate()
  try {
    assert.equal(plugin.routes().size, 4)
    for (const options of [{ host: 'example.test' }, { remoteAddress: '192.0.2.1' },
      { origin: 'https://cross.site' }]) {
      assert.equal(plugin.config(options).status, 404)
      assert.equal(plugin.script(options).status, 404)
    }
    // 配置只认那一个地址，脚本本身允许带缓存指纹。
    assert.equal(plugin.config({ url: `${CONFIG_PATH}?x=1` }).status, 404)
    const { body } = plugin.config()
    assert.equal(body.title, 'Codex')
    assert.deepEqual(body.keys, ['rolling', 'weekly'])
    assert.deepEqual(body.labels, ['5小时', '周'])
    // A relative path: the desktop page lives on `dsh-app://app/`, and an absolute
    // loopback URL would turn the capability header into a CORS preflight.
    assert.equal(body.quotaUrl, QUOTA_PATH)
    assert.equal(typeof body.auth, 'string')
    assert.equal(body.auth.length, 64)
    const script = plugin.script()
    assert.match(script.headers['Content-Type'], /^application\/javascript/)
    assert.match(script.body, /\(function bootstrap\(P\)/)
  } finally { plugin.detach() }
})

test('only the loopback capability can read the Codex quota view', async () => {
  const plugin = activate()
  try {
    const capability = plugin.config().body.auth
    for (const input of [{}, { capability: 'a'.repeat(64) }, { capability, remoteAddress: '192.0.2.1' },
      { capability, origin: 'https://example.test' }, { capability, host: 'example.test' },
      { capability, method: 'POST' }, { capability, url: `${QUOTA_PATH}?unexpected=1` }]) {
      assert.deepEqual(await plugin.read(input), [404, undefined, 'no-store'])
    }
    assert.equal(plugin.reads(), 0)
    assert.deepEqual(await plugin.read({ capability }), [200, toQuotaView(snapshot), 'no-store'])
    plugin.fail()
    assert.deepEqual(await plugin.read({ capability }), [503, { ok: false }, 'no-store'])
    assert.equal(plugin.reads(), 2)
    assert.equal(plugin.disposed(), 2)
  } finally { plugin.detach() }
})

test('delegates every route to the host admission fence and fails closed', async () => {
  const plugin = activate()
  try {
    const capability = plugin.config().body.auth
    // 0.2.x：宿主判跨站/未认证，同一个状态码原样回给调用方，插件自己的判断还没轮到。
    plugin.fence(() => 403)
    assert.equal(plugin.config().status, 403)
    assert.equal(plugin.script().status, 403)
    assert.deepEqual(await plugin.read({ capability }), [403, undefined, 'no-store'])
    assert.equal(plugin.reads(), 0)
    plugin.fence(() => 401)
    assert.equal(plugin.config().status, 401)
    // 栅栏自己抛异常：不能当成"放行"。
    plugin.fence(() => { throw new Error('fence exploded') })
    assert.deepEqual(await plugin.read({ capability }), [403, undefined, 'no-store'])
    // 恢复后照常工作，说明拒绝只来自栅栏。
    plugin.fence(() => undefined)
    assert.equal(plugin.config().status, 200)
    assert.deepEqual(await plugin.read({ capability }), [200, toQuotaView(snapshot), 'no-store'])
    assert.equal(plugin.reads(), 1)
  } finally { plugin.detach() }
})

test('leaves admission to the host on 0.3, where routes are authorized before the handler', async () => {
  const plugin = activate()
  try {
    // 0.3 起 requestRejection 已移除：宿主按路由的 auth 档位在 handler 之前判定。
    plugin.withoutHostFence()
    const capability = plugin.config().body.auth
    assert.equal(plugin.config().status, 200)
    assert.match(plugin.script().body, /\(function bootstrap\(P\)/)
    assert.deepEqual(await plugin.read({ capability }), [200, toQuotaView(snapshot), 'no-store'])
    // 每条路由都显式要求认证，宿主据此拒绝未认证的请求。
    for (const route of plugin.routes().values()) assert.equal(route.auth, 'required')
    // 插件自己的第二层检查照旧：能力票不对仍是 404。
    assert.deepEqual(await plugin.read({ capability: 'a'.repeat(64) }), [404, undefined, 'no-store'])
  } finally { plugin.detach() }
})

test('never registers routes on a host bound to a network address', () => {
  const routes = []
  apply({
    webServer: { getOrigin: () => 'http://0.0.0.0:12345', register(value) { routes.push(value) }, tapIndex() { return () => {} } },
    effect() {},
    on() { return () => {} },
    inject(deps, callback) { callback({
      webServer: { getOrigin: () => 'http://0.0.0.0:12345', register(value) { routes.push(value) }, tapIndex() { return () => {} } },
    }) },
  })
  assert.deepEqual(routes, [])
})

test('pushes exactly one page row and never duplicates it', () => {
  const plugin = activate()
  try {
    const table = []
    plugin.emitInject(table)
    plugin.emitInject(table)
    assert.equal(table.length, 1)
    assert.equal(table[0].kind, 'script')
    assert.equal(table[0].placement, 'body')
    assert.match(table[0].text, /^\/\* dsh-whale-codex-quota\/provision \*\//)
    assert.ok(table[0].text.includes(PROVISION_PATH))
    plugin.emitInject(null)
  } finally { plugin.detach() }
})

test('adds the script tag to rendered index documents exactly once', () => {
  const plugin = activate()
  try {
    const once = plugin.tap('<html><body><div id="root"></div></body></html>')
    assert.equal(once.match(/\/dsh-whale-codex-quota\/provision\.js/g).length, 1)
    assert.match(once, /<\/script><\/body>/)
    assert.equal(plugin.tap(once), once)
    assert.match(plugin.tap('<html></html>'), /<\/script>$/)
  } finally { plugin.detach() }
})
