// Rows injected into the page run in the browser's own session, which is the only
// party Whale's REST routes accept: they admit a request through the host trust
// fence, so a plugin on the host side cannot reach them on its own. Everything the
// script needs is constant, so the row can be registered the moment the plugin
// applies — the desktop shell caches the injection table once at boot.

export const ID = 'dsh-whale-codex-quota'
// 页面自己拿配置（额度地址 + 能力票）和额度数据；两条都由宿主实时提供。
export const CONFIG_PATH = '/dsh-whale-codex-quota/v1/config.json'
export const QUOTA_PATH = '/dsh-whale-codex-quota/v1/quota.json'
export const PROVISION_PATH = '/dsh-whale-codex-quota/provision.js'
export const LOG_PATH = '/dsh-whale-codex-quota/v1/log.json'
export const MARKER = 'dsh-whale-codex-quota/provision'
// 清理用：鲸鱼自己的模型表与气泡配置。
export const MODELS_PATH = '/dsh-whale/api-models.json'
export const BUBBLE_PATH = '/dsh-whale/bubble.json'
export const TITLE = 'Codex'
// 小气泡贴着原气泡的右上角：整体架在它上边缘之上，只压住右上角一点点。
// 宽度取原气泡的 0.432（在画圈那版基础上整体缩到 60%），高 0.312；
// 字号单位 `unit` 也跟着宽度走，所以气泡和文字是一起等比缩小的。
// `inside` 表示有多少宽度压在原气泡上方、`overlap` 表示往下压多高。
export const BOX = { w: 0.43, h: 0.305, inside: 0.35, overlap: 0.07, unit: 440 }
// 整块文字相对气泡往上抬多少（单位 u；1u = 气泡宽 / BOX.unit）。
export const TEXT_LIFT = 22

// 原气泡的几何（`assets/whale-widget.js` 里的 FRAME_BOX / viewBox）：三种内置框共用同一个包络，
// 即 1026×700 的 viewBox 里 x 81..827、y 15..479 那一块才是画出来的泡泡。
// 少了这层换算，算出来的「泡泡」会往左上偏 100 多个单位 —— 小气泡就会离得老远。
export const FRAME = { view: 1026, x: 81, y: 15, w: 746, h: 464 }
// v1.1–1.3 往气泡里塞过模块，借用过这几个行号；升级时要一并收回。
export const BORROWED_ROW = 91
export const BORROWED_ROWS = 3

function bootstrap(P) {
  try {
    var loc = (typeof location === 'object' && location) || {}
    var host = String(loc.hostname || '')
    var protocol = String(loc.protocol || '')
    function note(stage) {
      try { fetch(P.logUrl + '?at=' + encodeURIComponent(stage), { cache: 'no-store' }) } catch (error) {}
    }
    note('boot')
    note('host:' + host + ' ' + protocol + ' ' + String(loc.href || ''))
    // 桌面壳把页面放在 `dsh-app://app/` 下（协议 dsh-app:，hostname 是 'app'），网页形态是回环地址；
    // 两种都要放行 —— 桌面壳的 `forwardWebRequest` 会把相对请求转给宿主并带上宿主 cookie，
    // 而其它来源的页面没有理由去动本机的鲸鱼。
    var localPage = protocol === 'dsh-app:' || host === '127.0.0.1' || host === 'localhost'
      || host === '::1' || host === '[::1]'
    if (!localPage) return
    try {
      if (window.__dshWhaleCodexQuota) return
      window.__dshWhaleCodexQuota = true
    } catch (error) {}
    function read(key) { try { return localStorage.getItem(key) } catch (e) { return null } }
    function keep(key, value) { try { localStorage.setItem(key, value) } catch (e) {} }
    function request(url, body, headers) {
      var init = { credentials: 'same-origin', cache: 'no-store' }
      if (headers) init.headers = headers
      if (body !== undefined) {
        init.method = 'POST'
        init.headers = { 'Content-Type': 'application/json' }
      }
      if (body !== undefined) init.body = JSON.stringify(body)
      return fetch(url, init)
    }
    var cleanupKey = P.id + ':cleanup:v1'

    function countdown(ms, now) {
      var left = ms - (now === undefined ? Date.now() : now)
      if (!isFinite(left)) return ''
      if (left <= 0) return '即将重置'
      var m = Math.floor(left / 60000)
      var h = Math.floor(m / 60)
      var d = Math.floor(h / 24)
      if (d > 0) return d + 'd' + (h % 24) + 'h'
      if (h > 0) return h + 'h' + (m % 60) + 'm'
      return m + 'm'
    }

    // 一次性把 v1.1–1.3 留下的东西收干净：模型、气泡里的模块、图库条目、借出去的行号。
    async function cleanup() {
      if (read(cleanupKey)) return
      var removed = false
      try {
        var res = await request(P.modelsUrl, { action: 'delete', id: P.id })
        if (res.ok) {
          var out = await res.json()
          note('cleanup-model:' + !!(out && out.ok === true))
          removed = true
        }
      } catch (error) {}
      try {
        var current = await request(P.bubbleUrl)
        if (current.ok) {
          var data = await current.json()
          var cfg = data && data.config
          if (cfg && Array.isArray(cfg.items)) {
            var changed = false
            var seen = []
            for (var i = 0; i < cfg.items.length; i++) {
              var item = cfg.items[i]
              if (!item || !Array.isArray(item.modules)) continue
              for (var j = 0; j < item.modules.length; j++) {
                var module = item.modules[j]
                if (!module || typeof module !== 'object') continue
                var row = module.row
                if (typeof row === 'number' && row >= P.borrowedRow && row < P.borrowedRow + P.borrowedRows) {
                  delete module.row
                  changed = true
                }
              }
              seen.push(item)
            }
            if (changed) {
              var body = {
                v: 1, items: seen,
                lib: Array.isArray(cfg.lib) ? cfg.lib : [],
                tapAdvance: cfg.tapAdvance === true,
              }
              if (Array.isArray(cfg.frames)) body.frames = cfg.frames
              if (typeof cfg.defaultFrameId === 'string') body.defaultFrameId = cfg.defaultFrameId
              var saved = await request(P.bubbleUrl, body)
              note('cleanup-rows:' + saved.status)
            }
          }
        }
      } catch (error) {}
      if (removed) keep(cleanupKey, '1')
    }

    var style = '.dqc{position:fixed;z-index:10000;pointer-events:none;font-family:inherit;color:#1E3272;'
      + 'opacity:0;transform:scale(.62);transform-origin:18% 100%;--dqc-u:1px;'
      + 'transition:opacity .12s ease,transform .12s ease}'
      // 出场顺序照鲸鱼：两颗小尾巴（0s / .13s）→ 大泡泡（.26s 起跑、.2s 长完 ≈ .46s）。
      // 所以小气泡延后 .5s 才起跑，等原气泡彻底弹开之后再「弹」一下：.22s 的回弹曲线
      // (.34,1.56,.64,1) 会略微冲过头再收回，像被推开的一个小泡泡。收起时 .12s 立刻淡出。
      + '.dqc.dqc-on{opacity:1;transform:none;'
      + 'transition:opacity .14s ease .5s,transform .22s cubic-bezier(.34,1.56,.64,1) .5s}'
      + '.dqc-shape{position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible}'
      + '.dqc-inner{position:absolute;left:0;top:0;width:100%;height:100%;transform-origin:50% 100%}'
      // 一道白光从右往左不停扫过泡泡，宽度约 30%：只让字和底色亮 40%，不碰描边，
      // 所以裁切取椭圆的内轮廓，且这一层盖在文字上面。
      + '.dqc-sheen{position:absolute;inset:0;overflow:hidden;pointer-events:none;'
      + 'clip-path:ellipse(calc(50% - var(--dqc-stroke,4px)) calc(50% - var(--dqc-stroke,4px)) at 50% 50%)}'
      + '.dqc-sheen::before{content:\'\';position:absolute;top:-10%;bottom:-10%;left:-30%;width:30%;'
      + 'background:linear-gradient(100deg,rgba(255,255,255,0) 0%,rgba(255,255,255,.4) 50%,'
      + 'rgba(255,255,255,0) 100%);animation:dqcSheen 4.4s linear infinite}'
      + '@keyframes dqcSheen{0%{transform:translateX(430%)}100%{transform:translateX(0)}}'
      + '@media (prefers-reduced-motion:reduce){.dqc-sheen::before{animation:none;opacity:0}}'
      + '.dqc-body{position:absolute;left:0;top:0;width:100%;height:100%;box-sizing:border-box;'
      + 'padding:0 4.5%;display:flex;flex-direction:column;align-items:center;justify-content:center;'
      + 'line-height:1.1;text-align:center;transform:translateY(calc(var(--dqc-u) * -' + P.lift + '))}'
      // 配色照抄原气泡：标题/数字 #1E3272（泡泡里最深的那档）、标签 #536BA9、
      // 小字 #6174A0 —— 三级递浅，和「DeepSeek 余额 / ¥77.82 / 今日已用」一致。
      + '.dqc-title{font-size:calc(var(--dqc-u) * 66);font-weight:700}'
      // `--dqc-fit` 由 fitRows() 按实测溢出量给每一行单独设：字体度量因平台而异（macOS 是
      // 冬青黑体、Windows 是微软雅黑），同一串「5小时 42% 2h55m」宽度会差几个像素，所以不靠
      // 猜字宽，量出来再缩。
      + '.dqc-row{display:flex;align-items:baseline;justify-content:center;white-space:nowrap;'
      + 'gap:calc(var(--dqc-u) * 9 * var(--dqc-fit,1));margin-top:calc(var(--dqc-u) * 10)}'
      + '.dqc-label{font-size:calc(var(--dqc-u) * 46 * var(--dqc-fit,1));color:#536BA9}'
      + '.dqc-pct{font-size:calc(var(--dqc-u) * 60 * var(--dqc-fit,1));font-weight:700}'
      + '.dqc-reset{font-size:calc(var(--dqc-u) * 30 * var(--dqc-fit,1));color:#6174A0;'
      + 'font-variant-numeric:tabular-nums;position:relative;top:calc(var(--dqc-u) * 9)}'

    var box = null
    var body = null
    var rows = null

    function mount() {
      try {
        if (document.getElementById(P.id)) return document.getElementById(P.id)
        var head = document.head || document.documentElement
        var tag = document.createElement('style')
        tag.id = P.id + '-style'
        tag.textContent = style
        head.appendChild(tag)
        var el = document.createElement('div')
        el.id = P.id
        el.className = 'dqc'
        // 椭圆用 SVG 画：鲸鱼自己也是这么画的，且不受页面里其它 border-radius 规则干扰。
        var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        svg.setAttribute('class', 'dqc-shape')
        svg.setAttribute('preserveAspectRatio', 'none')
        var ellipse = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse')
        ellipse.setAttribute('fill', '#FFFFFF')
        ellipse.setAttribute('stroke', '#203170')
        svg.appendChild(ellipse)
        body = document.createElement('div')
        body.className = 'dqc-body'
        var title = document.createElement('div')
        title.className = 'dqc-title'
        title.textContent = P.title
        body.appendChild(title)
        rows = []
        for (var i = 0; i < P.labels.length; i++) {
          var line = document.createElement('div')
          line.className = 'dqc-row'
          var label = document.createElement('span')
          label.className = 'dqc-label'
          label.textContent = P.labels[i]
          var pct = document.createElement('span')
          pct.className = 'dqc-pct'
          pct.textContent = '--'
          var reset = document.createElement('span')
          reset.className = 'dqc-reset'
          line.appendChild(label)
          line.appendChild(pct)
          line.appendChild(reset)
          body.appendChild(line)
          rows.push({ line: line, pct: pct, reset: reset })
        }
        var inner = document.createElement('div')
        inner.className = 'dqc-inner'
        var sheen = document.createElement('div')
        sheen.className = 'dqc-sheen'
        inner.appendChild(svg)
        inner.appendChild(body)
        inner.appendChild(sheen)
        el.appendChild(inner)
        document.body.appendChild(el)
        box = { el: el, inner: inner, svg: svg, ellipse: ellipse }
        return el
      } catch (error) { return null }
    }

    // Use the live widget's bubble for both its frame and its painted outline.
    function balloonBox(node) {
      var pop = node.getBoundingClientRect()
      if (!(pop.width > 1) || !(pop.height > 1)) return null
      var shape = node.querySelector('.dshwv-bshape')
      var rect = shape && shape.getBoundingClientRect()
      if (rect && rect.width > 1 && rect.height > 1) {
        return {
          left: rect.left, top: rect.top, right: rect.left + rect.width,
          bottom: rect.top + rect.height, width: rect.width, height: rect.height,
          popWidth: pop.width,
        }
      }
      var f = P.frame
      var s = pop.width / f.view
      return {
        left: pop.left + f.x * s,
        top: pop.top + f.y * s,
        right: pop.left + (f.x + f.w) * s,
        bottom: pop.top + (f.y + f.h) * s,
        width: f.w * s,
        height: f.h * s,
        popWidth: pop.width,
      }
    }

    function place() {
      try {
        if (!box) return false
        var el = box.el
        var node = document.querySelector('.dshwv-root > .dshwv-body > .dshwv-pop')
        var anchor = node && node.classList.contains('dshwv-pop-open') ? balloonBox(node) : null
        if (!anchor) {
          el.classList.remove('dqc-on')
          return false
        }
        el.classList.add('dqc-on')
        // 鲸鱼按下去会把整个身体压扁（`scaleY(.88) scaleX(1.05)`，见 SQUISH），
        // 实测框因此比几何值矮一截。拿实测/几何的比值当缩放系数，原气泡压扁多少，
        // 小气泡就跟着压扁多少 —— 只改外层，字号与换行都不动。
        var span = anchor.popWidth / P.frame.view
        var wantW = P.frame.w * span
        var wantH = P.frame.h * span
        var sx = wantW > 1 ? anchor.width / wantW : 1
        var sy = wantH > 1 ? anchor.height / wantH : 1
        if (!(sx > 0.2) || !(sx < 3)) sx = 1
        if (!(sy > 0.2) || !(sy < 3)) sy = 1
        var w = Math.round(anchor.popWidth * P.box.w)
        var h = Math.round(anchor.popWidth * P.box.h)
        var left = Math.round(anchor.right - w * (1 - P.box.inside))
        var top = Math.round(anchor.top + h * P.box.overlap - h)
        var limit = 8
        try {
          if (left + w > window.innerWidth - limit) left = window.innerWidth - limit - w
        } catch (error) {}
        if (left < limit) left = limit
        if (top < limit) top = limit
        var unit = w / P.box.unit
        var squash = Math.round(sx * 1000) / 1000 + ',' + Math.round(sy * 1000) / 1000
        var stamp = left + ':' + top + ':' + w + ':' + h + ':' + squash
        if (box.stamp === stamp) return true
        box.stamp = stamp
        box.inner.style.transform = 'scale(' + squash + ')'
        el.style.setProperty('--dqc-u', unit + 'px')
        el.style.left = left + 'px'
        el.style.top = top + 'px'
        el.style.width = w + 'px'
        el.style.height = h + 'px'
        // 描边跟着鲸鱼的 18u 尺度走，但至少 2px，避免缩小后看不见。
        var stroke = Math.max(2, Math.round(unit * 18))
        box.svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h)
        box.ellipse.setAttribute('cx', w / 2)
        box.ellipse.setAttribute('cy', h / 2)
        box.ellipse.setAttribute('rx', Math.max(1, (w - stroke) / 2))
        box.ellipse.setAttribute('ry', Math.max(1, (h - stroke) / 2))
        box.ellipse.setAttribute('stroke-width', stroke)
        el.style.setProperty('--dqc-stroke', stroke + 'px')
        fitRows()
        return true
      } catch (error) { return false }
    }

    // 量出来后按行缩字：只缩超宽的那一行，其余保持原样；1px 以内不缩，避免抖动。
    var fitLog = ''
    function fitRows() {
      if (!rows) return
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].line && rows[i].line.style) rows[i].line.style.setProperty('--dqc-fit', '1')
      }
      for (var k = 0; k < rows.length; k++) {
        var row = rows[k].line
        if (!row) continue
        var room = row.clientWidth
        var want = row.scrollWidth
        if (!(room > 0) || !(want > room + 1)) continue
        var fit = Math.round((room / want) * 100) / 100
        if (!(fit > 0.6)) fit = 0.6
        if (fit > 1) fit = 1
        if (row.style) row.style.setProperty('--dqc-fit', String(fit))
        if (fitLog !== String(fit)) { fitLog = String(fit); note('fit:' + fit) }
      }
    }

    var lastView = null

    function update(view) {
      if (!rows) return
      if (view) lastView = view
      var windows = (view && view.windows) || []
      for (var i = 0; i < rows.length; i++) {
        var hit = null
        for (var j = 0; j < windows.length; j++) if (windows[j] && windows[j].key === P.keys[i]) hit = windows[j]
        rows[i].pct.textContent = hit && typeof hit.remaining === 'number' ? hit.remaining + '%' : '--'
        rows[i].reset.textContent = hit && hit.resetAtMs ? countdown(hit.resetAtMs) : ''
      }
      // 数字宽度会变（`--` → `100%`），换完文字立刻重量一次。
      fitRows()
    }

    // 宿主每次 apply 都会换一张新的能力票（`randomBytes(32)`），而页面只在加载时读一次配置。
    // 于是插件热重载/重新启用之后，页面手里那张票就作废了，额度会一直 404 到重启应用为止。
    // 这里把配置读取单独抽出来：票失效时重新读一次再试一次，就能自己恢复。
    async function refreshConfig() {
      var info = await request(P.configUrl)
      if (!info.ok) { note('config:' + info.status); return false }
      var setup = await info.json()
      if (!setup || typeof setup.auth !== 'string' || typeof setup.quotaUrl !== 'string') return false
      P.auth = setup.auth
      P.quotaUrl = setup.quotaUrl
      if (Array.isArray(setup.keys) && Array.isArray(setup.labels)) {
        P.keys = setup.keys
        P.labels = setup.labels
      }
      return true
    }

    async function quotaOnce() {
      var res = await request(P.quotaUrl, undefined, { 'X-Whale-Codex-Quota': P.auth })
      if (!res.ok) return { status: res.status }
      return { status: res.status, view: await res.json() }
    }

    async function poll() {
      try {
        var first = await quotaOnce()
        if (first.view) { note('quota:ok'); update(first.view); return }
        note('quota:' + first.status)
        // 404 = 票不对（多半是宿主刚热重载过）。换一张票再试一次，别让用户为此重启。
        if (first.status === 404 && (await refreshConfig())) {
          note('quota:retry')
          var second = await quotaOnce()
          if (second.view) { note('quota:ok'); update(second.view); return }
          note('quota:' + second.status)
        }
        // 拿不到新数字时也要继续走倒计时，否则画面停在旧值上像卡住了。
        if (lastView) update(lastView)
      } catch (error) { note('quota:fail ' + (error && error.message ? error.message : '')) }
    }

    ;(async function run() {
      note('config')
      if (!(await refreshConfig())) return
      await cleanup()
      mount()
      place()
      await poll()
      // 位置每帧跟一次：点鲸鱼时原气泡会用 0.2–0.3s 收缩/换气泡，
      // 采样式跟随才能贴着它走，而不是卡在旧位置挡住它。额度每 45s 取一次。
      if (typeof requestAnimationFrame === 'function') {
        var frame = function () { place(); requestAnimationFrame(frame) }
        requestAnimationFrame(frame)
      } else {
        setInterval(place, 120)
      }
      setInterval(poll, 45000)
      try {
        window.addEventListener('resize', place)
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState === 'visible') poll()
        })
      } catch (error) {}
      note('done')
    })().catch(function (error) { note('fail:' + String((error && error.message) || error)) })
  } catch (error) {}
}

// 推给页面的一行：**内联加载器**，而不是把整段脚本塞进注入表。桌面壳在应用启动时把这张表
// 收集一次就缓存住，内联整段脚本意味着每次改脚本都要用户重启整个应用；换成加载器后，
// 脚本本身由宿主实时提供，页面每次加载都拿到当前版本。
export const ROW_TEXT = `/* ${MARKER} */`
  + '(function(){try{var d=document.body||document.head||document.documentElement;if(!d)return;'
  + 'var s=document.createElement(\'script\');s.src=\'' + PROVISION_PATH + '\';'
  + 's.onerror=function(){};d.appendChild(s)}catch(e){}})()'

export const PROVISION_SCRIPT = `/* ${MARKER} */`
  + `(${bootstrap.toString()})(${JSON.stringify({
    id: ID,
    title: TITLE,
    labels: ['5小时', '周'],
    keys: ['rolling', 'weekly'],
    box: BOX,
    frame: FRAME,
    lift: TEXT_LIFT,
    borrowedRow: BORROWED_ROW,
    borrowedRows: BORROWED_ROWS,
    configUrl: CONFIG_PATH,
    quotaUrl: QUOTA_PATH,
    modelsUrl: MODELS_PATH,
    bubbleUrl: BUBBLE_PATH,
    logUrl: LOG_PATH,
    auth: '',
  })})`
