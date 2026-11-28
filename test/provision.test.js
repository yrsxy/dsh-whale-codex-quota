// Drives the real injected page script inside a sandbox that models the desktop shell:
// a `dsh-app://app/` page, Whale's REST routes, and just enough DOM to read back what
// the overlay shows.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {
  BOX, BUBBLE_PATH, CONFIG_PATH, FRAME, ID, LOG_PATH, MODELS_PATH, PROVISION_SCRIPT, QUOTA_PATH,
} from '../lib/script.js'

const NOW = 1_700_000_000_000
const AUTH = 'f'.repeat(64)
const ROTATED = 'a'.repeat(64)

// Rows report these when a test wants to model an overflowing line box.
let rowBox = null

function element(tag) {
  const el = {
    tagName: tag, children: [], className: '', id: '', textContent: '',
    style: { setProperty(name, value) { this[name] = value } },
    classList: {
      values: [],
      add(value) { if (!this.values.includes(value)) this.values.push(value) },
      remove(value) { this.values = this.values.filter(item => item !== value) },
      contains(value) { return this.values.includes(value) },
    },
    attrs: {},
    setAttribute(name, value) { this.attrs[name] = String(value) },
    rect: { left: 0, top: 0, width: 0, height: 0 },
    appendChild(child) { el.children.push(child); return child },
    querySelector(selector) { return selector === '.dshwv-bshape' ? el.shape ?? null : null },
    getBoundingClientRect() {
      const { left, top, width, height } = el.rect
      return { left, top, width, height, right: left + width, bottom: top + height }
    },
  }
  Object.defineProperty(el, 'clientWidth', {
    get: () => (el.className === 'dqc-row' && rowBox ? rowBox.clientWidth : 0),
  })
  Object.defineProperty(el, 'scrollWidth', {
    get: () => (el.className === 'dqc-row' && rowBox ? rowBox.scrollWidth : 0),
  })
  return el
}

function sandbox(options = {}) {
  rowBox = options.rowBox ?? null
  const byId = new Map()
  const doc = {
    documentElement: element('html'),
    head: element('head'),
    body: element('body'),
    visibilityState: 'visible',
    getElementById(id) { return byId.get(id) ?? null },
    createElement(tag) { return element(tag) },
    createElementNS(namespace, tag) { const el = element(tag); el.namespace = namespace; return el },
    querySelectorAll(selector) {
      const one = this.querySelector(selector)
      return one ? [one] : []
    },
    querySelector(selector) {
      if (selector === '.dshwv-bshape') return options.shape ?? null
      if (selector === '.dshwv-pop .dshwv-text' || selector === '.dshwv-text') return options.text ?? null
      if (selector === '.dshwv-root > .dshwv-body > .dshwv-pop') return options.pop ?? null
      return null
    },
    addEventListener() {},
  }
  for (const host of [doc.head, doc.body]) {
    const append = host.appendChild.bind(host)
    host.appendChild = child => { append(child); if (child.id) byId.set(child.id, child); return child }
  }
  const store = new Map(Object.entries(options.storage ?? {}))
  const calls = []
  const timers = []
  const models = options.models ?? { ok: true }
  let configReads = 0
  const clock = { now: options.now ?? NOW }
  let bubble = options.bubble ?? null
  const fetch = async (url, init = {}) => {
    const target = String(url)
    calls.push({ url: target, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body })
    if (target.startsWith(LOG_PATH)) return { ok: true, status: 204, async json() { return null } }
    if (target === CONFIG_PATH) {
      if (options.config === false) return { ok: false, status: 404, async json() { return null } }
      // `rotateAuth` models a host that re-applied the plugin after the page loaded: the
      // page's ticket is dead and only a fresh config read hands out the live one.
      const issued = options.rotateAuth ? (configReads++ === 0 ? AUTH : ROTATED) : AUTH
      return { ok: true, status: 200, async json() {
        return { revision: 'rev-1', title: 'Codex', auth: issued, quotaUrl: QUOTA_PATH,
          keys: ['rolling', 'weekly'], labels: ['5小时', '周'] }
      } }
    }
    if (target === QUOTA_PATH) {
      if (options.quota === false) return { ok: false, status: 503, async json() { return { ok: false } } }
      if (options.rotateAuth && (init.headers ?? {})['X-Whale-Codex-Quota'] !== ROTATED) {
        return { ok: false, status: 404, async json() { return { ok: false } } }
      }
      return { ok: true, status: 200, async json() { return options.quota ?? { ok: true, windows: [
        { key: 'rolling', label: '5小时', remaining: 42, resetAtMs: NOW + 2 * 3600_000 + 55 * 60_000 },
        { key: 'weekly', label: '周', remaining: 61, resetAtMs: NOW + 5 * 86_400_000 + 3 * 3600_000 },
      ] } } }
    }
    if (target === MODELS_PATH) {
      return { ok: true, status: 200, async json() { return models } }
    }
    if (target === BUBBLE_PATH) {
      if (init.method === 'POST') { bubble = JSON.parse(init.body); return { ok: true, status: 200, async json() { return { ok: true, config: bubble } } } }
      return { ok: true, status: 200, async json() { return { ok: true, config: bubble } } }
    }
    return { ok: false, status: 404, async json() { return null } }
  }
  const context = {
    fetch,
    document: doc,
    location: {
      hostname: options.hostname ?? 'app',
      protocol: options.protocol ?? 'dsh-app:',
      href: `${options.protocol ?? 'dsh-app:'}//${options.hostname ?? 'app'}/`,
    },
    localStorage: {
      getItem(key) { return store.has(key) ? store.get(key) : null },
      setItem(key, value) { store.set(key, String(value)) },
    },
    setInterval(fn) { timers.push(fn); return timers.length },
    setTimeout,
    Date: { now: () => clock.now },
    encodeURIComponent,
    JSON,
    Math,
    Number,
    String,
    Array,
    Object,
    isFinite,
    console,
  }
  context.window = context
  context.innerWidth = options.innerWidth ?? 1200
  context.frames = []
  context.requestAnimationFrame = callback => { context.frames.push(callback); return context.frames.length }
  context.globalThis = context
  context.self = context
  vm.createContext(context)
  return { context, doc, byId, calls, timers, store, clock, bubble: () => bubble }
}

const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)) }

function run(env) {
  vm.runInContext(PROVISION_SCRIPT, env.context)
  return settle()
}

function texts(el, out = []) {
  if (!el) return out
  if (el.textContent) out.push(el.textContent)
  for (const child of el.children ?? []) texts(child, out)
  return out
}

test('lays the small Codex bubble over the whale widget and drops the borrowed rows', async () => {
  const text = Object.assign(element('div'), { rect: { left: 150, top: 320, width: 264, height: 176 } })
  const pop = Object.assign(element('div'), { rect: { left: 100, top: 200, width: 400, height: 273 } })
  pop.classList.add('dshwv-pop-open')
  const env = sandbox({
    text, pop,
    bubble: { v: 1, items: [{ kind: 'custom', modules: [
      { type: 'text', text: 'DeepSeek 余额', size: 8 },
      { type: 'balance', size: 20, row: 91 },
      { type: 'today', size: 4, row: 92 },
    ] }], lib: [], tapAdvance: false },
  })
  await run(env)

  const overlay = env.byId.get(ID)
  assert.ok(overlay, 'the overlay is mounted')
  assert.deepEqual(overlay.classList.values, ['dqc-on'])
  assert.deepEqual(texts(overlay), ['Codex', '5小时', '42%', '2h55m', '周', '61%', '5d3h'])
  // The painted balloon is the FRAME envelope inside the pop's 1026×700 viewBox, so its
  // top/right come from scaling x=81..827 / y=15..479 — not from the pop box itself.
  const scale = 400 / FRAME.view
  const balloonRight = 100 + (FRAME.x + FRAME.w) * scale
  const balloonTop = 200 + FRAME.y * scale
  const w = Math.round(400 * BOX.w)
  const h = Math.round(400 * BOX.h)
  assert.equal(overlay.style.width, `${w}px`)
  assert.equal(overlay.style.height, `${h}px`)
  assert.equal(overlay.style.left, `${Math.round(balloonRight - w * (1 - BOX.inside))}px`)
  assert.equal(overlay.style.top, `${Math.round(balloonTop + h * BOX.overlap - h)}px`)
  assert.equal(overlay.style['--dqc-u'], `${w / BOX.unit}px`)
  // An SVG ellipse, so no CSS border-radius can flatten it into a rounded rectangle.
  const inner = overlay.children[0]
  assert.equal(inner.className, 'dqc-inner')
  // Untouched balloon: the inner layer is at 1:1, no squash.
  assert.equal(inner.style.transform, 'scale(1,1)')
  const ellipse = inner.children[0].children[0]
  assert.equal(ellipse.tagName, 'ellipse')
  assert.equal(ellipse.attrs.fill, '#FFFFFF')
  assert.equal(ellipse.attrs.stroke, '#203170')
  assert.equal(ellipse.attrs.cx, String(w / 2))
  assert.equal(Number(ellipse.attrs['stroke-width']), Math.max(2, Math.round((w / BOX.unit) * 18)))
  // The light sweep is clipped to the fill so it never crosses the outline, and it is painted
  // last so it brightens both the filled background and the glyphs.
  assert.equal(inner.children[1].className, 'dqc-body')
  // The whole text block rides slightly above the bubble's centre line.
  assert.match(PROVISION_SCRIPT, /translateY\(calc\(var\(--dqc-u\) \* -' \+ P\.lift \+ '\)\)/)
  assert.match(PROVISION_SCRIPT, /"lift":22/)
  assert.equal(inner.children[2].className, 'dqc-sheen')
  assert.equal(overlay.style['--dqc-stroke'], `${Math.max(2, Math.round((w / BOX.unit) * 18))}px`)

  // The old model and its borrowed row keys are gone, the user's own modules stay.
  const del = env.calls.find(call => call.url === MODELS_PATH && call.method === 'POST')
  assert.deepEqual(JSON.parse(del.body), { action: 'delete', id: ID })
  const writes = env.calls.filter(call => call.url === BUBBLE_PATH && call.method === 'POST')
  assert.equal(writes.length, 1)
  const saved = JSON.parse(writes[0].body)
  assert.deepEqual(saved.items[0].modules, [
    { type: 'text', text: 'DeepSeek 余额', size: 8 }, { type: 'balance', size: 20 }, { type: 'today', size: 4 },
  ])
  assert.equal(saved.tapAdvance, false)
  assert.equal(env.store.get(`${ID}:cleanup:v1`), '1')

  // The quota read carries the host capability, and only once per poll.
  const reads = env.calls.filter(call => call.url === QUOTA_PATH)
  assert.equal(reads.length, 1)
  assert.equal(reads[0].headers['X-Whale-Codex-Quota'], AUTH)
  // Only the 45s quota poll is a timer now: the placement loop runs on animation frames.
  assert.equal(env.timers.length, 1)
  assert.equal(env.context.frames.length, 1)
})

test('sticks to the painted balloon while it shrinks on a tap', async () => {
  const pop = Object.assign(element('div'), { rect: { left: 100, top: 200, width: 400, height: 273 } })
  pop.classList.add('dshwv-pop-open')
  // Whale scales the frame to 70% while the bubble is closing: the shape's measured box is
  // the truth, the pop box is not.
  const shape = Object.assign(element('path'), { rect: { left: 160, top: 230, width: 282, height: 175 } })
  pop.shape = shape
  const env = sandbox({ pop, shape, storage: { [`${ID}:cleanup:v1`]: '1' } })
  await run(env)
  const overlay = env.byId.get(ID)
  const w = Math.round(400 * BOX.w)
  const h = Math.round(400 * BOX.h)
  // Bottom edge rides on the (shrunken) frame's top edge, right edge hangs off to the right.
  assert.equal(overlay.style.width, `${w}px`)
  assert.equal(overlay.style.height, `${h}px`)
  assert.equal(overlay.style.left, `${Math.round(442 - w * (1 - BOX.inside))}px`)
  assert.equal(overlay.style.top, `${Math.round(230 + h * BOX.overlap - h)}px`)
  // 282 / (746 × 400/1026) ≈ 0.97 horizontally, 175 / (464 × 400/1026) ≈ 0.967 vertically.
  const inner = overlay.children[0]
  assert.equal(inner.style.transform, 'scale(0.97,0.967)')
})

test('flattens with the balloon when the whale is pressed', async () => {
  const pop = Object.assign(element('div'), { rect: { left: 100, top: 200, width: 400, height: 273 } })
  pop.classList.add('dshwv-pop-open')
  // SQUISH = scaleY(.88) scaleX(1.05) applied to the whale body on press.
  const span = 400 / FRAME.view
  const shape = Object.assign(element('path'), {
    rect: {
      left: 100, top: 230, width: FRAME.w * span * 1.05, height: FRAME.h * span * 0.88,
    },
  })
  pop.shape = shape
  const env = sandbox({ pop, shape, storage: { [`${ID}:cleanup:v1`]: '1' } })
  await run(env)
  const inner = env.byId.get(ID).children[0]
  assert.equal(inner.style.transform, 'scale(1.05,0.88)')
})

test('never cleans up or mounts twice', async () => {
  const env = sandbox({ root: element('div'), storage: { [`${ID}:cleanup:v1`]: '1' } })
  await run(env)
  assert.equal(env.calls.filter(call => call.url === MODELS_PATH).length, 0)
  assert.equal(env.calls.filter(call => call.url === BUBBLE_PATH).length, 0)
  await run(env)
  assert.equal(env.calls.filter(call => call.url === QUOTA_PATH).length, 1)
  assert.equal(env.doc.body.children.filter(child => child.id === ID).length, 1)
})

test('matches the whale font scale and keeps the bubble hidden until it is placed', async () => {
  const env = sandbox({})
  await run(env)
  const overlay = env.byId.get(ID)
  assert.ok(overlay)
  // No balloon on screen yet: mounted, but not shown, and no size applied.
  assert.deepEqual(overlay.classList.values, [])
  assert.equal(overlay.style.width, undefined)
  // Once the balloon opens the next interval places it.
  const text = Object.assign(element('div'), { rect: { left: 300, top: 400, width: 660, height: 448 } })
  const pop = Object.assign(element('div'), { rect: { left: 150, top: 200, width: 1000, height: 682 } })
  pop.classList.add('dshwv-pop-open')
  env.context.document.querySelector = selector =>
    (selector === '.dshwv-root > .dshwv-body > .dshwv-pop' ? pop : selector === '.dshwv-pop .dshwv-text' || selector === '.dshwv-text' ? text : null)
  env.context.frames.splice(0).forEach(callback => callback())
  assert.deepEqual(overlay.classList.values, ['dqc-on'])
  // The bubble is BOX.w of the pop width.
  assert.equal(overlay.style.width, `${Math.round(1000 * BOX.w)}px`)

  // A preview matching the generic class must not keep the overlay open.
  const preview = element('div')
  preview.classList.add('dshwv-pop-open')
  env.context.document.querySelector = selector =>
    selector === '.dshwv-root > .dshwv-body > .dshwv-pop' ? pop : preview
  pop.classList.remove('dshwv-pop-open')
  let measurements = 0
  pop.getBoundingClientRect = () => { measurements++; return pop.rect }
  env.context.frames.splice(0).forEach(callback => callback())
  assert.deepEqual(overlay.classList.values, [])
  assert.equal(measurements, 0)
  const css = env.byId.get(`${ID}-style`).textContent
  assert.match(css, /color:#6174A0;font-variant-numeric:tabular-nums/)
  assert.ok(css.includes('clip-path:ellipse(calc(50% - var(--dqc-stroke,4px)) calc(50% - var(--dqc-stroke,4px))'))
})

test('stays silent outside the desktop shell or a loopback page', async () => {
  for (const page of [{ hostname: 'example.test', protocol: 'https:' }, { hostname: 'app', protocol: 'https:' }]) {
    const env = sandbox(page)
    await run(env)
    assert.equal(env.byId.get(ID), undefined)
    // Only the two boot beacons, so the log names the page that was refused.
    const stages = env.calls.map(call => decodeURIComponent(call.url.split('?at=')[1]))
    assert.equal(stages[0], 'boot')
    assert.match(stages[1], /^host:/)
    assert.ok(env.calls.every(call => call.url.startsWith(LOG_PATH)))
  }
})

test('shows placeholders when nothing can be read, and never invents numbers', async () => {
  const pop = Object.assign(element('div'), { rect: { left: 100, top: 200, width: 400, height: 273 } })
  pop.classList.add('dshwv-pop-open')
  const quiet = sandbox({ pop, quota: false })
  await run(quiet)
  const overlay = quiet.byId.get(ID)
  assert.deepEqual(texts(overlay), ['Codex', '5小时', '--', '周', '--'])
  // The bubble still stands where the quota cannot be read: dashes, not invented numbers.
  assert.deepEqual(overlay.classList.values, ['dqc-on'])

  const refused = sandbox({ root: element('div'), config: false })
  await run(refused)
  assert.equal(refused.byId.get(ID), undefined)
  assert.equal(refused.calls.filter(call => call.url === MODELS_PATH).length, 0)
})

test('shrinks only the row that overflows, and leaves a fitting row alone', async () => {
  // 125px of text in a 100px box: the whole line scales to 80% instead of spilling out.
  const pop = Object.assign(element('div'), { rect: { left: 100, top: 200, width: 400, height: 273 } })
  pop.classList.add('dshwv-pop-open')
  const env = sandbox({ pop, rowBox: { clientWidth: 100, scrollWidth: 125 } })
  await run(env)
  const body = env.byId.get(ID).children[0].children[1]
  const lines = body.children.filter(child => child.className === 'dqc-row')
  assert.equal(lines.length, 2)
  for (const line of lines) assert.equal(line.style['--dqc-fit'], '0.8')
  assert.ok(env.calls.some(call => decodeURIComponent(call.url.split('?at=')[1]) === 'fit:0.8'))

  // A row that already fits keeps its full size, so no note is written.
  const fits = sandbox({ pop, rowBox: { clientWidth: 100, scrollWidth: 100 } })
  await run(fits)
  const fitted = fits.byId.get(ID).children[0].children[1]
  for (const line of fitted.children.filter(child => child.className === 'dqc-row')) {
    assert.equal(line.style['--dqc-fit'], '1')
  }
  assert.ok(!fits.calls.some(call => decodeURIComponent(call.url.split('?at=')[1]).startsWith('fit:')))
})

test('picks up a rotated capability by itself instead of waiting for an app restart', async () => {
  const pop = Object.assign(element('div'), { rect: { left: 100, top: 200, width: 400, height: 273 } })
  pop.classList.add('dshwv-pop-open')
  // The host re-applied the plugin after this page booted: the first ticket is dead.
  const env = sandbox({ pop, rotateAuth: true })
  await run(env)

  const overlay = env.byId.get(ID)
  assert.deepEqual(texts(overlay), ['Codex', '5小时', '42%', '2h55m', '周', '61%', '5d3h'])
  assert.equal(env.calls.filter(call => call.url === CONFIG_PATH).length, 2, 'the config is read a second time')
  const stages = env.calls.map(call => decodeURIComponent(call.url.split('?at=')[1]))
  assert.ok(stages.includes('quota:404'), 'the dead ticket is reported')
  assert.ok(stages.includes('quota:retry'), 'and a retry is announced')
  assert.equal(stages.filter(stage => stage === 'quota:ok').length, 1, 'exactly one successful read')
})

test('keeps the countdowns ticking on a failed read instead of freezing the numbers', async () => {
  const pop = Object.assign(element('div'), { rect: { left: 100, top: 200, width: 400, height: 273 } })
  pop.classList.add('dshwv-pop-open')
  const env = sandbox({ pop, rotateAuth: true })
  await run(env)
  const overlay = env.byId.get(ID)
  const before = texts(overlay).slice()
  // The host is gone now: the next poll cannot read anything.
  env.context.fetch = async url => String(url).startsWith(LOG_PATH)
    ? { ok: true, status: 204, async json() { return null } }
    : { ok: false, status: 503, async json() { return { ok: false } } }
  env.clock.now += 30 * 60_000
  await env.timers[0]()
  await settle()
  // The percentages stay put, but the countdown moves on with the clock instead of freezing.
  const after = texts(overlay)
  assert.ok(before.includes('2h55m'), 'boot shows the original countdown')
  assert.ok(after.includes('2h25m'), `the countdown advanced, got ${JSON.stringify(after)}`)
  assert.deepEqual(after.filter(text => text.endsWith('%')), ['42%', '61%'])
})
