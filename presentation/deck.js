/* TrueCell deck engine. No dependencies; works from file:// or any static server.
   Keys: → / Space / PageDown next · ← / PageUp previous · Home / End · F fullscreen
         S speaker view (second window) · N notes drawer · R replay this slide's animations
   URL:  #/5 opens slide 5 · ?static shows every slide in its final, fully built state
         ?presenter is the speaker view itself (opened with S). */
;(function () {
  'use strict'

  const params = new URLSearchParams(location.search)
  const STATIC = params.has('static')
  const PRESENTER = params.has('presenter')
  const TEAM = window.TEAM || {}
  const SCRIPT = window.SCRIPT || []
  const byId = Object.fromEntries(SCRIPT.map((s) => [s.id, s]))

  const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
  const smooth = (t) => t * t * (3 - 2 * t)
  const span = (p, a, b) => clamp((p - a) / (b - a))
  const pad2 = (n) => String(n).padStart(2, '0')
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
  const SVGNS = 'http://www.w3.org/2000/svg'
  const svg = (tag, attrs = {}, text) => {
    const el = document.createElementNS(SVGNS, tag)
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
    if (text != null) el.textContent = text
    return el
  }
  const fmtTime = (s) => `${Math.floor(s / 60)}:${pad2(Math.floor(s % 60))}`

  if (PRESENTER) {
    presenterView()
    return
  }

  const stage = document.getElementById('stage')
  const slides = [...document.querySelectorAll('.slide')]
  const N = slides.length
  let index = -1
  let timers = []
  const later = (fn, ms) => timers.push(setTimeout(fn, ms))
  const frame = (fn) => {
    const id = requestAnimationFrame(fn)
    timers.push({ raf: id })
  }
  const clearTimers = () => {
    for (const t of timers) typeof t === 'object' ? cancelAnimationFrame(t.raf) : clearTimeout(t)
    timers = []
  }

  if (STATIC) document.body.classList.add('static')

  /* ------------------------------------------------------------------ scale */

  function fit() {
    const s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080)
    stage.style.setProperty('--scale', s)
  }
  window.addEventListener('resize', fit)
  fit()

  /* ------------------------------------------------------------------ builders */

  function buildTeam() {
    const order = []
    for (const s of SCRIPT) if (!order.includes(s.speaker)) order.push(s.speaker)
    const ol = document.getElementById('team')
    ol.innerHTML = order
      .map((id, i) => {
        const p = TEAM[id] || { name: id, initials: '?', part: '' }
        const part = i === 0 ? `Team lead · ${p.part}` : p.part
        return `<li class="rise"><div class="who"><span class="avatar">${esc(p.initials)}</span><span class="name">${esc(p.name)}</span></div><span class="part">${esc(part)}</span></li>`
      })
      .join('')
  }

  function buildGanttWeeks() {
    const el = document.getElementById('gantt-weeks')
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    let html = ''
    for (let w = 0; w < 10; w++) {
      const d = new Date(2026, 8, 5 + w * 7) // calendar days, so the DST change can't shift a date
      html += `<span><b>W${w + 1}</b>${months[d.getMonth()]} ${d.getDate()}</span>`
    }
    el.innerHTML = html
  }

  function buildSpecimen() {
    const data = window.SHOWCASE
    if (!data) return
    const regions = [...data.regions]
    const ranked = [...regions].sort((a, b) => b.c - a.c)
    const pct = (c) => `${Math.round(c * 100)}%`

    // Layer 02: outlined cells with vertices, like the app's stacked view.
    const cells = document.getElementById('cells-svg')
    const tags = document.getElementById('cells-tags')
    for (const r of regions) {
      const pts = r.p.map(([x, y]) => `${(x * data.w).toFixed(1)},${(y * data.h).toFixed(1)}`).join(' ')
      cells.append(svg('polygon', { class: 'halo', points: pts }))
      cells.append(svg('polygon', { class: `line ${r.s ? '' : 'benign'}`, points: pts }))
      r.p.forEach(([x, y], i) => {
        if (i % 2 === 0) cells.append(svg('circle', { class: 'vertex', cx: x * data.w, cy: y * data.h, r: 3.2 }))
      })
      const tag = document.createElement('span')
      tag.className = 'region-tag'
      tag.style.left = `${(r.b[0] + r.b[2] / 2) * 100}%`
      tag.style.top = `${r.b[1] * 100}%`
      tag.textContent = `${r.id} ${pct(r.c)}`
      tags.append(tag)
    }

    // Layer 04: a box on the top-scoring cell and a pin on the next, as a clinician would mark them.
    const review = document.getElementById('review-pane')
    const [a, b] = ranked
    if (a) {
      const p = 0.018
      const box = document.createElement('div')
      box.className = 'mark-box'
      Object.assign(box.style, {
        left: `${(a.b[0] - p) * 100}%`,
        top: `${(a.b[1] - p * 1.33) * 100}%`,
        width: `${(a.b[2] + 2 * p) * 100}%`,
        height: `${(a.b[3] + 2 * p * 1.33) * 100}%`,
      })
      box.innerHTML = `<span class="lbl">Blast · ${pct(a.c)}</span>`
      review.append(box)
    }
    if (b) {
      const pin = document.createElement('div')
      pin.className = 'mark-pin'
      pin.style.left = `${(b.b[0] + b.b[2] * 0.85) * 100}%`
      pin.style.top = `${(b.b[1] + b.b[3] * 0.2) * 100}%`
      pin.innerHTML = '<span class="sq"></span><span class="lbl">Reviewed</span>'
      review.append(pin)
    }

    // Objective slide: pulsing markers on the stat tile (the app's green stat panel).
    const tile = document.getElementById('objective-tile')
    ranked.slice(0, 5).forEach((r, i) => {
      const m = document.createElement('span')
      m.className = 'marker'
      m.style.left = `${(r.b[0] + r.b[2] / 2) * 100}%`
      m.style.top = `${(r.b[1] + r.b[3] / 2) * 100}%`
      m.style.animationDelay = `${i * 0.25}s`
      tile.append(m)
    })
  }

  function buildUseCases() {
    const g = document.getElementById('uc-rows')
    const rows = [
      { y: 360, actor: 'Authorized user', id: 'UC01', name: 'Access account' },
      { y: 520, actor: 'Medical user', id: 'UC02', name: 'Analyze case' },
      { y: 680, actor: 'Reviewer', id: 'UC03', name: 'Review findings' },
      { y: 840, actor: 'Administrator', id: 'UC04', name: 'Manage access & audit' },
    ]
    rows.forEach((r, i) => {
      const d = 420 + i * 170
      const ax = 250
      const actor = svg('g', { class: 'pop', style: `--d: ${d}` })
      actor.append(svg('circle', { class: 'actor', cx: ax, cy: r.y - 42, r: 14 }))
      actor.append(svg('path', { class: 'actor', d: `M${ax} ${r.y - 28}V${r.y + 8}M${ax - 22} ${r.y - 14}H${ax + 22}M${ax} ${r.y + 8}L${ax - 17} ${r.y + 36}M${ax} ${r.y + 8}L${ax + 17} ${r.y + 36}` }))
      actor.append(svg('text', { class: 'actor-name', x: ax, y: r.y + 66 }, r.actor))
      g.append(actor)
      g.append(svg('path', { class: 'assoc draw', pathLength: 1, d: `M${ax + 44} ${r.y - 4}L560 ${r.y}`, style: `--d: ${d + 200}` }))
      const uc = svg('g', { class: 'pop', style: `--d: ${d + 120}` })
      uc.append(svg('ellipse', { class: 'ellipse', cx: 810, cy: r.y, rx: 250, ry: 56 }))
      uc.append(svg('text', { class: 'uc-id', x: 810, y: r.y - 12 }, r.id))
      uc.append(svg('text', { class: 'uc-name', x: 810, y: r.y + 22 }, r.name))
      g.append(uc)
    })
  }

  function buildSequence() {
    const root = document.getElementById('seq')
    const L = [
      { x: 240, name: 'Reviewer' },
      { x: 570, name: 'Dashboard' },
      { x: 900, name: 'ReviewService' },
      { x: 1230, name: 'Store' },
    ]
    const M = [
      { a: 0, b: 1, t: 'open assigned case' },
      { a: 1, b: 2, t: 'loadFindings(caseId)', code: true },
      { a: 2, b: 3, t: 'check assignment, load result', badge: 1 },
      { a: 3, b: 2, t: 'result + version', ret: true },
      { a: 2, b: 1, t: 'findings', ret: true },
      { a: 0, b: 1, t: 're-upload original', opt: 'start' },
      { a: 1, b: 2, t: 'restoreContext(image)', code: true },
      { a: 2, b: 3, t: 'read saved digest' },
      { a: 3, b: 2, t: 'digest', ret: true },
      { a: 2, b: 2, t: 'match digest, release image', badge: 2 },
      { a: 0, b: 1, t: 'submit decision + notes', opt: 'end' },
      { a: 1, b: 2, t: 'submit(decision, version)', code: true },
      { a: 2, b: 3, t: 'atomic: review + status + audit', badge: 3 },
      { a: 3, b: 2, t: 'saved | conflict', ret: true, badge: 4 },
      { a: 2, b: 1, t: 'review outcome', ret: true },
    ]
    const ys = [320, 360, 400, 440, 480, 568, 606, 644, 682, 720, 806, 846, 886, 926, 966]
    const delay = (i) => 450 + i * 230

    L.forEach((l, i) => {
      const g = svg('g', { class: 'fade', style: `--d: ${200 + i * 80}` })
      g.append(svg('line', { class: 'lifeline', x1: l.x, y1: 282, x2: l.x, y2: 988 }))
      g.append(svg('rect', { class: 'll-box', x: l.x - 110, y: 230, width: 220, height: 52, rx: 10 }))
      g.append(svg('text', { class: 'll-name', x: l.x, y: 262 }, l.name))
      root.append(g)
    })

    const frame = svg('g', { class: 'fade', style: `--d: ${delay(5) - 120}` })
    frame.append(svg('rect', { class: 'frame', x: 128, y: 504, width: 1214, height: 262, rx: 8 }))
    frame.append(svg('path', { class: 'frame-tag', d: 'M128 512a8 8 0 0 1 8-8H418V526L406 536H128Z' }))
    frame.append(svg('text', { class: 'frame-text', x: 144, y: 525 }, 'opt  [image context needed]'))
    root.append(frame)

    const badgeAt = (x, y, n, d) => {
      const b = svg('g', { class: 'badge pop', style: `--d: ${d}` })
      b.append(svg('circle', { cx: x, cy: y, r: 14 }))
      b.append(svg('text', { x, y: y + 5 }, String(n)))
      return b
    }

    M.forEach((m, i) => {
      const y = ys[i]
      const d = delay(i)
      const g = svg('g', { class: 'fade', style: `--d: ${d}` })
      if (m.a === m.b) {
        const x = L[m.a].x
        g.append(svg('path', { class: 'msg draw', pathLength: 1, d: `M${x} ${y - 14}H${x + 56}V${y + 14}H${x + 4}`, style: `--d: ${d}` }))
        g.append(svg('path', { class: 'arrowhead', d: `M${x + 16} ${y + 7}L${x + 4} ${y + 14}L${x + 16} ${y + 21}` }))
        g.append(svg('text', { class: 'label', x: x + 72, y: y + 6, 'text-anchor': 'start', style: 'text-anchor: start' }, m.t))
        root.append(g)
        if (m.badge) root.append(badgeAt(x + 72 + m.t.length * 9.2 + 22, y, m.badge, d))
        return
      }
      const x1 = L[m.a].x
      const x2 = L[m.b].x
      const dir = Math.sign(x2 - x1)
      const lineAttrs = { class: `msg ${m.ret ? 'ret' : 'draw'}`, d: `M${x1} ${y}H${x2 - dir * 2}`, style: `--d: ${d}` }
      if (!m.ret) lineAttrs.pathLength = 1
      g.append(svg('path', lineAttrs))
      g.append(svg('path', { class: 'arrowhead', d: `M${x2 - dir * 13} ${y - 7}L${x2 - dir * 1} ${y}L${x2 - dir * 13} ${y + 7}` }))
      const mid = (x1 + x2) / 2
      g.append(svg('text', { class: `label ${m.code ? 'code' : ''}`, x: mid, y: y - 10 }, m.t))
      root.append(g)
      if (m.badge) {
        const w = m.t.length * (m.code ? 9.4 : 8.9)
        root.append(badgeAt(mid - w / 2 - 22, y - 16, m.badge, d))
      }
    })

    // Right-hand notes light up with the message that carries their badge.
    const notes = document.querySelectorAll('#seq-notes li')
    const at = { 1: 2, 2: 9, 3: 12, 4: 13 }
    notes.forEach((li, i) => li.style.setProperty('--d', delay(at[i + 1])))
  }

  function buildClasses() {
    const uml = document.getElementById('uml')
    const lines = document.getElementById('uml-lines')
    const W = 330
    const C = [
      { n: 'Session', x: 105, y: 270, a: ['- tokenHash; userId', '- expiresAt; active'], m: ['+ valid()', '+ invalidate()'] },
      { n: 'User', x: 555, y: 270, a: ['- id: UUID', '- role: Role'], m: ['+ canAccess(case)', '+ setRole(role)'] },
      { n: 'Case', x: 1005, y: 270, a: ['- id: UUID', '- status; version'], m: ['+ assignReviewer(user)', '+ transition(status)'] },
      { n: 'ImageMetadata', x: 1455, y: 270, a: ['- digest: SHA256', '- mime; size; dimensions'], m: ['+ matches(image)', '+ validate()'] },
      { n: 'AuditEvent', x: 105, y: 590, a: ['- actorId; action; time', '- resourceId; outcome'], m: ['+ record()', '+ redactSecrets()'] },
      { n: 'Review', x: 555, y: 590, a: ['- decision; notes; reviewerId', '- replacementLabel'], m: ['+ validate()', '+ submit(version)'] },
      { n: 'AnalysisResult', x: 1005, y: 590, a: ['- label; score; modelVersion', '- regions: Region[]'], m: ['+ findings()', '+ isLocalized()'] },
      { n: 'StorePort', x: 1455, y: 590, stereo: '«interface»', a: [], m: ['+ read(query)', '+ transact(changes)'] },
    ]
    C.forEach((c, i) => {
      const box = document.createElement('div')
      box.className = 'klass pop'
      box.style.cssText = `left:${c.x}px;top:${c.y}px;width:${W}px;height:200px;--d:${260 + i * 110}`
      box.innerHTML =
        `<h4>${c.stereo ? `<small>${esc(c.stereo)}</small>` : ''}${esc(c.n)}</h4>` +
        (c.a.length ? `<ul>${c.a.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '') +
        `<ul>${c.m.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`
      uml.append(box)
    })

    // [points], relation label [x, y, anchor], multiplicities [[x, y, text, anchor]], dependency?
    const E = [
      { p: [[435, 370], [555, 370]], rel: ['sessions', 495, 360], mult: [[443, 392, '0..*'], [547, 392, '1', 'end']] },
      { p: [[885, 330], [1005, 330]], rel: ['owns', 945, 320], mult: [[893, 352, '1'], [997, 352, '0..*', 'end']] },
      { p: [[885, 420], [1005, 420]], rel: ['assigned', 945, 410], mult: [[893, 442, '0..*'], [997, 442, '0..*', 'end']] },
      { p: [[1335, 370], [1455, 370]], rel: ['contains', 1395, 360], mult: [[1343, 392, '1'], [1447, 392, '0..*', 'end']] },
      { p: [[720, 270], [720, 236], [1620, 236], [1620, 270]], rel: ['uploads', 1170, 226], mult: [[730, 262, '1'], [1630, 262, '0..*']] },
      { p: [[1620, 470], [1620, 530], [1170, 530], [1170, 590]], rel: ['produces', 1395, 520], mult: [[1630, 492, '1'], [1180, 582, '0..1']] },
      { p: [[640, 470], [640, 530], [270, 530], [270, 590]], rel: ['actor', 455, 520], mult: [[650, 492, '0..1'], [280, 582, '0..*']] },
      { p: [[790, 470], [790, 590]], rel: ['submits', 802, 536, 'start'], mult: [[802, 492, '1'], [802, 582, '0..*']] },
      { p: [[885, 690], [1005, 690]], rel: ['final review', 945, 680], mult: [[893, 712, '0..1'], [997, 712, '1', 'end']] },
      { p: [[720, 790], [720, 838], [1580, 838], [1580, 792]], rel: ['«use»', 1150, 828], dep: true },
      { p: [[270, 790], [270, 880], [1700, 880], [1700, 792]], rel: ['«use»', 985, 870], dep: true },
    ]
    E.forEach((e, j) => {
      const d = 1250 + j * 110
      const g = svg('g', { class: 'fade', style: `--d: ${d}` })
      const path = `M${e.p.map((q) => q.join(' ')).join('L')}`
      const attrs = { class: e.dep ? 'dep' : 'assoc draw', d: path, style: `--d: ${d}` }
      if (!e.dep) attrs.pathLength = 1
      g.append(svg('path', attrs))
      if (e.dep) {
        const [x, y] = e.p[e.p.length - 1]
        g.append(svg('path', { class: 'arrow', d: `M${x - 8} ${y + 13}L${x} ${y}L${x + 8} ${y + 13}` }))
      }
      const [t, rx, ry, anchor] = e.rel
      g.append(svg('text', { class: 'rel', x: rx, y: ry, 'text-anchor': anchor || 'middle' }, t))
      for (const [mx, my, mt, ma] of e.mult || []) g.append(svg('text', { x: mx, y: my, 'text-anchor': ma || 'start' }, mt))
      lines.append(g)
    })
  }

  function buildMatrix() {
    const el = document.getElementById('matrix')
    const cols = [
      { name: 'PathAssist Derm', by: 'PathAI [1]' },
      { name: 'Paige', by: 'Paige AI [2]' },
      { name: 'Path Foundation', by: 'Google [3]' },
      { name: 'TrueCell', by: 'Team 02 · this project', ours: true },
    ]
    const Y = (n) => ['yes', n]
    const P = (n) => ['part', n]
    const X = (n) => ['no', n]
    const rows = [
      ['Focus', [['', 'Dermatopathology'], ['', 'Multi-cancer clinical suite'], ['', 'Embedding model for developers'], ['', 'Blood smears + lung/colon tissue']]],
      ['Highlights regions with confidence scores', [Y(''), Y(''), X('Returns embeddings'), Y('Per cell or region')]],
      ['Clinician review & sign-off interface', [P('Worklist sorting'), Y(''), X('Backend API only'), Y('Annotate, sign, report')]],
      ['Runs locally, no cloud dependency', [X('Specific scanners'), X('Enterprise cloud'), P('You build the app'), Y('Fully local')]],
      ['No proprietary hardware or enterprise licence', [X(''), X(''), Y(''), Y('')]],
      ['Regulatory clearance', [X('Research use'), Y('FDA-authorized'), X('Developer tool'), X('Coursework')]],
    ]
    const mark = { yes: '✓', part: '◐', no: '—' }
    let html = '<div class="cell colhead rise" style="--d:250"></div>'
    cols.forEach((c, ci) => {
      html += `<div class="cell colhead rise ${c.ours ? 'ours' : ''}" style="--d:${300 + ci * 260}"><h4>${esc(c.name)}</h4><span>${esc(c.by)}</span></div>`
    })
    rows.forEach(([feat, vals], ri) => {
      const last = ri === rows.length - 1
      html += `<div class="cell feat rise" style="--d:${300 + ri * 60}">${esc(feat)}</div>`
      vals.forEach(([k, note], ci) => {
        const ours = cols[ci].ours
        const d = 380 + ci * 260 + ri * 60
        const m = k ? `<span class="mk ${k}">${mark[k]}</span>` : ''
        html += `<div class="cell rise ${ours ? 'ours' : ''} ${ours && last ? 'last' : ''}" style="--d:${d}">${m}${note ? `<span class="note">${esc(note)}</span>` : ''}</div>`
      })
    })
    el.innerHTML = html
  }

  function splitWords() {
    for (const p of document.querySelectorAll('.words')) {
      const words = p.textContent.trim().split(/\s+/)
      p.innerHTML = words.map((w) => `<span>${esc(w)} </span>`).join('')
    }
  }

  function applyStagger() {
    for (const box of document.querySelectorAll('[data-stagger]')) {
      const step = Number(box.dataset.stagger) || 100
      const base = Number(box.dataset.base) || 0
      ;[...box.children].forEach((c, i) => {
        if (!c.style.getPropertyValue('--d')) c.style.setProperty('--d', base + i * step)
      })
    }
  }

  /* ------------------------------------------------------------------ per-slide motion */

  const delayOf = (el) => Number(getComputedStyle(el).getPropertyValue('--d')) || 0

  function runWords(slide, final) {
    for (const p of slide.querySelectorAll('.words')) {
      const spans = [...p.children]
      if (final) {
        spans.forEach((s) => s.classList.add('lit'))
        continue
      }
      spans.forEach((s) => s.classList.remove('lit'))
      const start = Number(p.dataset.words) || 600
      spans.forEach((s, i) => later(() => s.classList.add('lit'), start + i * 62))
    }
  }

  function runCounts(slide, final) {
    for (const el of slide.querySelectorAll('[data-count]')) {
      const to = Number(el.dataset.count)
      const prefix = el.dataset.prefix || ''
      const show = (v) => (el.textContent = prefix + Math.round(v).toLocaleString('en-US'))
      if (final) {
        show(to)
        continue
      }
      show(0)
      const wait = delayOf(el) + 250
      const dur = 1100
      later(() => {
        const t0 = performance.now()
        const tick = (now) => {
          const t = clamp((now - t0) / dur)
          show(to * (1 - Math.pow(1 - t, 3)))
          if (t < 1) frame(tick)
        }
        frame(tick)
      }, wait)
    }
  }

  // Time-driven version of the app's scroll scrub: lie back, turn toward the text, then peel.
  function runPeel(slide, final) {
    const stack = slide.querySelector('[data-peel]')
    if (!stack) return
    const dir = Number(stack.dataset.peel) || 1
    const set = (p) => {
      const tilt = smooth(span(p, 0, 0.3))
      slide.style.setProperty('--tilt', tilt.toFixed(4))
      slide.style.setProperty('--turn', (tilt * dir).toFixed(4))
      slide.style.setProperty('--spread', span(p, 0.2, 1).toFixed(4))
    }
    if (final) return set(1)
    set(0)
    const start = 700
    const dur = 3400
    later(() => {
      const t0 = performance.now()
      const tick = (now) => {
        const t = clamp((now - t0) / dur)
        set(t < 1 ? 0.5 - Math.cos(Math.PI * t) / 2 : 1)
        if (t < 1) frame(tick)
      }
      frame(tick)
    }, start)
  }

  function runRunner(slide, final) {
    const card = slide.querySelector('#runner')
    if (!card) return
    const rows = [...card.querySelectorAll('tbody tr')]
    const count = card.querySelector('#runner-count')
    const total = rows.reduce((n, r) => n + Number(r.dataset.runs || 1), 0)
    const set = (done) => {
      card.style.setProperty('--done', done / total)
      count.innerHTML = `<b>${done}</b> / ${total} passed${done === total ? ' · 0.12 s' : ''}`
    }
    const status = (r, html) => (r.querySelector('.status').innerHTML = html)
    if (final) {
      rows.forEach((r) => {
        r.className = 'pass'
        status(r, '✓ PASS')
      })
      return set(total)
    }
    rows.forEach((r) => {
      r.className = ''
      status(r, 'QUEUED')
    })
    set(0)
    let done = 0
    rows.forEach((r, i) => {
      const t = 1000 + i * 430
      later(() => {
        r.className = 'running'
        status(r, '<i class="spinner"></i>RUN')
      }, t)
      later(() => {
        r.className = 'pass'
        status(r, '✓ PASS')
        done += Number(r.dataset.runs || 1)
        set(done)
      }, t + 300)
    })
  }

  function enter(slide, final) {
    runWords(slide, final)
    runCounts(slide, final)
    runPeel(slide, final)
    runRunner(slide, final)
  }

  /* ------------------------------------------------------------------ navigation */

  const persona = document.getElementById('persona')
  const navItems = [...document.querySelectorAll('#nav span')]
  let lastSpeaker = null

  function chrome(slide, i) {
    const p = TEAM[slide.dataset.speaker] || { name: '', initials: '' }
    document.getElementById('persona-name').textContent = p.name
    document.getElementById('persona-avatar').textContent = p.initials
    if (lastSpeaker !== null && lastSpeaker !== slide.dataset.speaker && !STATIC) {
      persona.classList.remove('swap')
      void persona.offsetWidth
      persona.classList.add('swap')
    }
    lastSpeaker = slide.dataset.speaker
    stage.dataset.ambient = slide.dataset.ambient || 'full'
    navItems.forEach((n) => n.classList.toggle('active', n.dataset.section === slide.dataset.section))
    document.getElementById('counter').innerHTML = `<b>${pad2(i + 1)}</b> / ${pad2(N)}`
    stage.style.setProperty('--progress', (i + 1) / N)
    document.getElementById('progress').style.setProperty('--progress', (i + 1) / N)
  }

  function go(i, opts = {}) {
    i = clamp(i, 0, N - 1)
    if (i === index && !opts.replay) return
    clearTimers()
    const prev = slides[index]
    stage.classList.toggle('backwards', i < index)
    for (const s of slides) s.classList.remove('is-leaving')
    if (prev && prev !== slides[i]) {
      prev.classList.remove('is-active')
      if (!STATIC) {
        prev.classList.add('is-leaving')
        later(() => prev.classList.remove('is-leaving'), 700)
      }
    }
    const next = slides[i]
    next.classList.remove('is-active')
    void next.offsetWidth // restart CSS animations
    next.classList.add('is-active')
    index = i
    chrome(next, i)
    enter(next, STATIC)
    renderNotes()
    if (!opts.silent) history.replaceState(null, '', `${location.pathname}${location.search}#/${i + 1}`)
    broadcast()
  }

  const next = () => go(index + 1)
  const prev = () => go(index - 1)

  function fromHash() {
    const m = location.hash.match(/#\/(\d+)/)
    return m ? Number(m[1]) - 1 : 0
  }

  window.addEventListener('hashchange', () => go(fromHash(), { silent: true }))

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const k = e.key
    if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(k)) {
      e.preventDefault()
      next()
    } else if (['ArrowLeft', 'PageUp', 'Backspace'].includes(k)) {
      e.preventDefault()
      prev()
    } else if (k === 'Home') go(0)
    else if (k === 'End') go(N - 1)
    else if (k === 'f' || k === 'F') toggleFullscreen()
    else if (k === 's' || k === 'S') openSpeaker()
    else if (k === 'n' || k === 'N') document.body.classList.toggle('notes-open')
    else if (k === 'r' || k === 'R') go(index, { replay: true })
  })

  stage.addEventListener('click', (e) => {
    if (e.button !== 0 || STATIC) return
    e.clientX < window.innerWidth * 0.2 ? prev() : next()
  })

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen()
    else document.documentElement.requestFullscreen?.()
  }

  /* ------------------------------------------------------------------ notes + speaker view */

  function linesHtml(lines) {
    return (lines || []).map(([kind, text]) => `<p class="${kind === 'do' ? 'do' : 'say'}">${esc(text)}</p>`).join('')
  }

  function renderNotes() {
    const s = byId[slides[index].dataset.id]
    const drawer = document.getElementById('notes-drawer')
    if (!s) return (drawer.innerHTML = '')
    const p = TEAM[s.speaker] || {}
    drawer.innerHTML = `<div class="who">${esc(p.name || '')} · ${esc(s.title)} · ~${fmtTime(s.seconds)}</div>${linesHtml(s.lines)}`
  }

  let speakerWin = null
  function openSpeaker() {
    if (speakerWin && !speakerWin.closed) return speakerWin.focus()
    speakerWin = window.open(`${location.pathname}?presenter`, 'truecell-speaker', 'width=1280,height=800')
    setTimeout(broadcast, 400)
    setTimeout(broadcast, 1200)
  }

  function broadcast() {
    if (speakerWin && !speakerWin.closed) speakerWin.postMessage({ type: 'deck-state', index, n: N, id: slides[index].dataset.id }, '*')
  }

  window.addEventListener('message', (e) => {
    const d = e.data || {}
    if (d.type !== 'deck-nav') return
    if (d.to === 'next') next()
    else if (d.to === 'prev') prev()
    else if (typeof d.to === 'number') go(d.to)
    else if (d.to === 'hello') broadcast()
  })

  /* ------------------------------------------------------------------ boot */

  buildTeam()
  buildGanttWeeks()
  buildSpecimen()
  buildUseCases()
  buildSequence()
  buildClasses()
  buildMatrix()
  splitWords()
  applyStagger()

  const boot = () => {
    document.body.classList.remove('deck-loading')
    go(fromHash(), { silent: true })
    setTimeout(() => document.getElementById('help').classList.add('hidden'), 4500)
  }
  ;(document.fonts ? document.fonts.ready : Promise.resolve()).then(boot)

  window.deck = { go, next, prev, count: N, get index() { return index } }

  /* ================================================================== speaker view */

  function presenterView() {
    document.body.className = 'presenter'
    document.body.innerHTML = `
      <div class="pv">
        <header class="pv-top">
          <div class="pv-who"><span class="avatar" id="pv-av"></span><div><div class="pv-cap mono">Now presenting</div><div class="pv-name" id="pv-name"></div></div></div>
          <div class="pv-timers mono"><span>Slide <b id="pv-slide-t">0:00</b></span><span>Since start <b id="pv-total-t">0:00</b></span><button id="pv-reset">Reset</button></div>
        </header>
        <div class="pv-body">
          <section class="pv-main">
            <div class="pv-title"><span class="mono" id="pv-count"></span><h1 id="pv-title"></h1><span class="pv-rubric mono" id="pv-rubric"></span></div>
            <div class="pv-script" id="pv-script"></div>
          </section>
          <aside class="pv-side">
            <div class="pv-next"><div class="pv-cap mono">Up next</div><div id="pv-next"></div></div>
            <ol class="pv-run" id="pv-run"></ol>
            <div class="pv-keys mono">← → navigate the deck from here</div>
          </aside>
        </div>
      </div>`
    let state = { index: 0 }
    let slideStart = Date.now()
    let runStart = Date.now()
    const opener = window.opener
    const send = (to) => opener && opener.postMessage({ type: 'deck-nav', to }, '*')

    // Per-speaker blocks for the running order.
    const blocks = []
    SCRIPT.forEach((s, i) => {
      const last = blocks[blocks.length - 1]
      if (last && last.speaker === s.speaker) {
        last.seconds += s.seconds
        last.to = i
      } else blocks.push({ speaker: s.speaker, seconds: s.seconds, from: i, to: i })
    })

    function render() {
      const s = SCRIPT[state.index]
      if (!s) return
      const p = TEAM[s.speaker] || {}
      document.getElementById('pv-av').textContent = p.initials || ''
      document.getElementById('pv-name').textContent = `${p.name || ''} · ${p.part || ''}`
      document.getElementById('pv-count').textContent = `${pad2(state.index + 1)} / ${pad2(SCRIPT.length)} · target ${fmtTime(s.seconds)}`
      document.getElementById('pv-title').textContent = s.title
      document.getElementById('pv-rubric').textContent = s.rubric || ''
      document.getElementById('pv-script').innerHTML = linesHtml(s.lines)
      const n = SCRIPT[state.index + 1]
      document.getElementById('pv-next').innerHTML = n
        ? `<h3>${esc(n.title)}</h3><p>${esc((TEAM[n.speaker] || {}).name || '')}${n.speaker !== s.speaker ? ' · <b>hand-off</b>' : ''}</p>`
        : '<h3>End of deck</h3>'
      document.getElementById('pv-run').innerHTML = blocks
        .map((b) => {
          const on = state.index >= b.from && state.index <= b.to
          const done = state.index > b.to
          return `<li class="${on ? 'on' : ''} ${done ? 'done' : ''}"><span>${esc((TEAM[b.speaker] || {}).name || b.speaker)}</span><span class="mono">${fmtTime(b.seconds)}</span></li>`
        })
        .join('')
    }

    window.addEventListener('message', (e) => {
      const d = e.data || {}
      if (d.type !== 'deck-state') return
      if (d.index !== state.index) slideStart = Date.now()
      state = d
      render()
    })
    document.addEventListener('keydown', (e) => {
      if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(e.key)) {
        e.preventDefault()
        send('next')
      } else if (['ArrowLeft', 'PageUp', 'Backspace'].includes(e.key)) {
        e.preventDefault()
        send('prev')
      }
    })
    document.getElementById('pv-reset').addEventListener('click', () => {
      runStart = Date.now()
      slideStart = Date.now()
    })
    setInterval(() => {
      document.getElementById('pv-slide-t').textContent = fmtTime((Date.now() - slideStart) / 1000)
      document.getElementById('pv-total-t').textContent = fmtTime((Date.now() - runStart) / 1000)
    }, 500)
    render()
    send('hello')
  }
})()
