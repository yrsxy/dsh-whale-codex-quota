import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CONFIG_PATH, ID, LOG_PATH, MARKER, PROVISION_PATH, PROVISION_SCRIPT, QUOTA_PATH, ROW_TEXT } from './script.js'

export const name = ID
const METHOD = 'codex-subscription/usage'
const LOG_FILE = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'dsh-whale-codex-quota.log')
// Codex 的两个额度窗口：5 小时与每周。其余窗口一概不显示。
const WINDOWS = new Map([[5 * 3600, { key: 'rolling', label: '5小时' }], [7 * 86400, { key: 'weekly', label: '周' }]])
const KEYS = ['rolling', 'weekly']
const LABELS = ['5小时', '周']
const noStore = { 'Cache-Control': 'no-store' }
const loopback = new Set(['127.0.0.1', '[::1]', 'localhost'])
const localSocket = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

/**
 * Codex 额度 → 小气泡要的三行数据。只认主窗口里 `id === 'codex'` 的那一组，
 * 只挑 5 小时与每周两个窗口，剩余百分比与重置时刻都由页面自己排版。
 */
export function toQuotaView(snapshot) {
  const main = Array.isArray(snapshot?.rateLimits)
    ? snapshot.rateLimits.find(limit => limit?.id === 'codex') : undefined
  const found = new Map()
  for (const window of Array.isArray(main?.windows) ? main.windows : []) {
    const meta = WINDOWS.get(window?.windowSeconds)
    if (!meta || found.has(meta.key)) continue
    const used = window?.usedPercent
    const remaining = Number.isFinite(window?.remainingPercent)
      ? window.remainingPercent : (Number.isFinite(used) ? 100 - used : NaN)
    if (!Number.isFinite(remaining) || remaining < 0 || remaining > 100) continue
    found.set(meta.key, {
      key: meta.key,
      label: meta.label,
      remaining: Math.round(remaining),
      resetAtMs: Number.isFinite(window?.resetsAt) ? Math.round(window.resetsAt * 1000) : null,
    })
  }
  // 固定顺序：5 小时在上，每周在下，与页面里的两行一致。
  const windows = KEYS.filter(key => found.has(key)).map(key => found.get(key))
  return windows.length ? { ok: true, windows } : null
}

/**
 * 宿主准入闸。两代宿主判法不同：
 * - 0.2.x：路由不进宿主的准入流程，插件得自己问 `connection.requestRejection(req)`
 *   （Host/Origin 与浏览器会话），通过返回 undefined，拒绝返回 401/403；它抛异常按拒绝处理。
 * - 0.3 起：宿主在进 handler 之前就按 `webserver/authorize` + 路由的 `auth`（默认 `required`）
 *   统一判定，旧方法已移除。这时我们不再自己问，交给宿主的判定。
 */
function fenceCode(ctx, req) {
  const connection = ctx.connection
  const reject = connection?.requestRejection
  if (typeof reject !== 'function') return null
  let code
  try {
    code = reject.call(connection, req)
  } catch {
    return 403
  }
  if (code === undefined || code === null || code === false) return null
  return typeof code === 'number' && code >= 400 ? code : 403
}

/** 宿主闸先判，被拒就回同样的状态码并结束响应；返回 true 表示已经答复过。 */
function refused(ctx, req, res) {
  const code = fenceCode(ctx, req)
  if (code === null) return false
  res.writeHead(code, noStore).end()
  return true
}

function fromOwnPage(req, authority) {
  // 只认本机页面自己的 GET：桌面壳转发相对请求时会抹掉 origin，网页形态同源也不会带；
  // 带 origin 的就是别处页面在借用，一律不理。
  return req.method === 'GET' && req.headers.host === authority
    && req.headers.origin === undefined
    && localSocket.has(req.socket.remoteAddress)
    && String(req.headers['sec-fetch-site'] || '').toLowerCase() !== 'cross-site'
}

function admitted(req, authority, capability) {
  const supplied = req.headers['x-whale-codex-quota']
  return fromOwnPage(req, authority) && req.url === QUOTA_PATH
    && typeof supplied === 'string' && supplied.length === capability.length
    && /^[0-9a-f]+$/.test(supplied)
    && timingSafeEqual(Buffer.from(supplied), Buffer.from(capability))
}

export function apply(ctx) {
  const disposers = []
  ctx.effect(() => () => {
    for (const dispose of disposers.splice(0).reverse()) {
      try { dispose() } catch {}
    }
  })

  // 同步注册：桌面壳在应用启动时把注入表收集一次就缓存住，晚一步订阅的行到不了页面。
  disposers.push(ctx.on('webserver/index-inject', table => {
    try {
      if (!Array.isArray(table)) return
      for (const row of table) {
        if (row?.kind === 'script' && typeof row.text === 'string' && row.text.includes(MARKER)) return
      }
      table.push({ kind: 'script', placement: 'body', text: ROW_TEXT })
    } catch {}
  }))

  ctx.inject(['connection', 'webServer'], sub => serve(sub, disposers))
}

function serve(ctx, disposers) {
  const origin = new URL(ctx.webServer.getOrigin())
  if (!loopback.has(origin.hostname)) return

  const capability = randomBytes(32).toString('hex')
  const revision = randomUUID()
  const handler = ctx.connection.createSharedFetchHandler('/api')
  const configured = {
    revision,
    title: 'Codex',
    auth: capability,
    // 必须是**相对路径**：桌面壳的页面在 `dsh-app://app/` 下，绝对 `http://127.0.0.1:…`
    // 会变成跨源请求，带自定义头就触发预检（OPTIONS）而失败；相对路径由桌面壳转发，
    // 自带宿主 cookie、同源、无预检。
    quotaUrl: QUOTA_PATH,
    keys: KEYS,
    labels: LABELS,
  }
  const stop = new AbortController()

  disposers.push(ctx.webServer.register({
    kind: 'exact', path: CONFIG_PATH,
    // 宿主准入档位：0.3 起由 webServer 按它判定，未认证的请求进不了 handler。
    auth: 'required',
    handler(req, res) {
      if (refused(ctx, req, res)) return
      if (!fromOwnPage(req, origin.host) || req.url !== CONFIG_PATH) {
        res.writeHead(404, noStore).end()
        return
      }
      res.writeHead(200, { ...noStore, 'Content-Type': 'application/json' })
        .end(JSON.stringify(configured))
    },
  }))

  disposers.push(ctx.webServer.register({
    kind: 'exact', path: PROVISION_PATH,
    // 宿主准入档位：0.3 起由 webServer 按它判定，未认证的请求进不了 handler。
    auth: 'required',
    handler(req, res) {
      if (refused(ctx, req, res)) return
      if (!fromOwnPage(req, origin.host)) {
        res.writeHead(404, noStore).end()
        return
      }
      res.writeHead(200, { ...noStore, 'Content-Type': 'application/javascript; charset=utf-8' })
        .end(PROVISION_SCRIPT)
    },
  }))

  disposers.push(ctx.webServer.register({
    kind: 'exact', path: LOG_PATH,
    // 宿主准入档位：0.3 起由 webServer 按它判定，未认证的请求进不了 handler。
    auth: 'required',
    handler(req, res) {
      if (refused(ctx, req, res)) return
      if (!fromOwnPage(req, origin.host)) {
        res.writeHead(404, noStore).end()
        return
      }
      try { appendFileSync(LOG_FILE, `${new Date().toISOString()} ${String(req.url || '')}\n`) } catch {}
      res.writeHead(204, noStore).end()
    },
  }))

  // 第二条通道：宿主渲染的每个 index 文档都过 tapIndex，桌面壳只收一次结构化表也不影响。
  try {
    disposers.push(ctx.webServer.tapIndex(html => {
      if (typeof html !== 'string' || html.includes(PROVISION_PATH)) return html
      const tag = `<script defer src="${PROVISION_PATH}"></script>`
      return html.includes('</body>') ? html.replace('</body>', `${tag}</body>`) : `${html}${tag}`
    }))
  } catch {}

  disposers.push(ctx.webServer.register({
    kind: 'exact', path: QUOTA_PATH,
    // 宿主准入档位：0.3 起由 webServer 按它判定，未认证的请求进不了 handler。
    auth: 'required',
    async handler(req, res) {
      if (refused(ctx, req, res)) return
      if (!admitted(req, origin.host, capability)) {
        res.writeHead(404, noStore).end()
        return
      }
      const requestAbort = new AbortController()
      const closed = () => requestAbort.abort()
      res.once('close', closed)
      let status = 503
      let view = null
      let peer
      try {
        const signal = AbortSignal.any([stop.signal, requestAbort.signal, AbortSignal.timeout(12_000)])
        peer = ctx.connection.createPeer({ principal: { kind: 'owner' }, interactions: 'none' })
        const rpcId = randomUUID()
        const response = await handler.fetch(new Request(new URL(`/api/${METHOD}`, origin), {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
          body: JSON.stringify({ type: 'client-request', rpcId, method: METHOD, payload: { force: false } }),
        }), peer)
        if (response.ok) {
          const rpc = await response.json()
          if (rpc.type === 'server-response' && rpc.rpcId === rpcId && rpc.result?.ok === true) {
            view = toQuotaView(rpc.result.value)
            if (view) status = 200
          }
        }
      } catch {
        // 插件不在、未登录或读取失败：不给假数据。
      } finally {
        res.off('close', closed)
        if (peer) await peer.dispose().catch(() => {})
      }
      if (!res.destroyed) res.writeHead(status, { ...noStore, 'Content-Type': 'application/json' })
        .end(JSON.stringify(view ?? { ok: false }))
    },
  }))

  ctx.effect(() => () => stop.abort())
}
