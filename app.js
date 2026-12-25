import qrcode from './vendor/qrcode.mjs'
import { openRoom, genCode, genId, roomUrl, parseJoinPayload } from './net.js?v=5'
import * as G from './game.js?v=17'

const app = document.getElementById('app')
const toastEl = document.getElementById('toast')

/* ------------------------------------------------------------------ */
/* tiny helpers                                                        */
/* ------------------------------------------------------------------ */

const $ = sel => document.querySelector(sel)
function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}
function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/)
  return (parts.map(w => w[0] || '').join('').slice(0, 2) || '?').toUpperCase()
}
function fmtTime(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}
function fmtSec(ms) {
  return (Math.max(0, ms) / 1000).toFixed(1) + 's'
}
function clampPct(n) { return Math.max(0, Math.min(100, n * 100)) }
function patch(el, html) {
  if (!el) return
  if (el._html !== html) { el.innerHTML = html; el._html = html }
}
let toastTimer = 0
function toast(msg) {
  if (!toastEl) return
  toastEl.textContent = msg
  toastEl.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastEl.hidden = true }, 2600)
}

/* ------------------------------------------------------------------ */
/* localStorage                                                        */
/* ------------------------------------------------------------------ */

function loadName() { try { return localStorage.getItem('orderup-name') || '' } catch (e) { return '' } }
function saveName(name) { try { localStorage.setItem('orderup-name', String(name || '').trim().slice(0, 18)) } catch (e) {} }
function playerKey(code) { return 'orderup-player-' + String(code || '').toUpperCase() }
function loadPlayerRecord(code) {
  try {
    const rec = JSON.parse(localStorage.getItem(playerKey(code)) || 'null')
    return rec && typeof rec.id === 'string' && rec.id ? rec : null
  } catch (e) { return null }
}
function savePlayerRecord(code, name, id) {
  try { localStorage.setItem(playerKey(code), JSON.stringify({ name, id, at: Date.now() })) } catch (e) {}
}
function clearPlayerRecord(code) {
  try { localStorage.removeItem(playerKey(code)) } catch (e) {}
}
function loadVolume(key, fallback = 100) {
  try {
    const raw = localStorage.getItem(key)
    if (raw == null) return fallback
    const v = Number(raw)
    return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : fallback
  } catch (e) { return fallback }
}
function saveVolume(key, v) { try { localStorage.setItem(key, String(Math.max(0, Math.min(100, Math.round(v))))) } catch (e) {} }
let musicSetting = loadVolume('orderup-music-volume', 100)
let sfxSetting = loadVolume('orderup-sfx-volume', 100)

/* ------------------------------------------------------------------ */
/* sound                                                               */
/* ------------------------------------------------------------------ */

const canOgg = (() => {
  try { return new Audio().canPlayType('audio/ogg; codecs="vorbis"') !== '' } catch (e) { return false }
})()
const AUDIO_EXT = canOgg ? 'ogg' : 'mp3'
const audioUrl = (kind, file) => `audio/${kind}/${file}.${AUDIO_EXT}`

const MUSIC_TRACKS = {
  home: { file: 'music_lobby', vol: 0.38 },
  level0: { file: 'music_level1_ice_cream', vol: 0.38 },
  level1: { file: 'music_level2_toastie', vol: 0.36 },
  level2: { file: 'music_level3_pizza', vol: 0.36 }
}
const SFX_VOL = {
  newOrder: 0.8, served: 0.8, walkout: 0.7, burn: 0.75, ready: 0.8,
  levelStart: 0.75, failed: 0.7, washed: 0.65, washStart: 0.55,
  passSent: 0.6, passAccepted: 0.7, passDeclined: 0.65, passExpired: 0.55,
  placed: 0.75, taken: 0.7, bought: 0.7, error: 0.6,
  uiTap: 0.5, pickup: 0.6, topping: 0.55
}
let audioUnlocked = false
let desiredMusic = ''
let musicKey = ''
let musicEl = null
let musicDuckFactor = 1
let musicDuckTimer = null

function audioPlay(el, vol) {
  try {
    el.volume = Math.max(0, Math.min(1, vol))
    const p = el.play()
    if (p && p.catch) p.catch(() => {})
  } catch (e) {}
}

function fadeAudio(el, to, ms, done) {
  if (!el) return
  if (el._fadeTimer) clearInterval(el._fadeTimer)
  const from = el.volume
  const t0 = performance.now()
  el._fadeTimer = setInterval(() => {
    const t = Math.min(1, (performance.now() - t0) / Math.max(1, ms))
    try { el.volume = Math.max(0, Math.min(1, from + (to - from) * t)) } catch (e) {}
    if (t >= 1) {
      clearInterval(el._fadeTimer)
      el._fadeTimer = null
      if (done) done()
    }
  }, 35)
}

function startMusic(key) {
  const tr = MUSIC_TRACKS[key]
  if (!tr) return
  if (musicKey === key && musicEl) return
  const old = musicEl
  if (old) fadeAudio(old, 0, 320, () => { try { old.pause() } catch (e) {} })
  clearTimeout(musicDuckTimer)
  musicDuckFactor = 1
  musicKey = key
  const el = new Audio(audioUrl('music', tr.file))
  el.loop = true
  el.preload = 'auto'
  el.volume = 0
  el._targetVol = tr.vol * (musicSetting / 100)
  musicEl = el
  audioPlay(el, 0)
  fadeAudio(el, el._targetVol, 420)
}

function ensureMusic() {
  if (!audioUnlocked || !desiredMusic) return
  const tr = MUSIC_TRACKS[desiredMusic]
  if (!tr) return
  if (musicKey !== desiredMusic || !musicEl) { startMusic(desiredMusic); return }
  if (musicEl.paused) {
    const target = musicEl._targetVol ?? tr.vol * (musicSetting / 100)
    audioPlay(musicEl, target)
    if (musicEl.volume < 0.01) fadeAudio(musicEl, target, 350)
  }
}

function setMusic(key) {
  if (!MUSIC_TRACKS[key]) return
  desiredMusic = key
  ensureMusic()
}

function updateMusicFor(snap) {
  if (!snap) { setMusic('home'); return }
  if (snap.phase === 'playing') {
    const idx = Math.max(0, Math.min(2, Number(snap.levelIndex) || 0))
    setMusic('level' + idx)
  } else {
    setMusic('home')
  }
}

function duckMusic(ms = 2400, factor = 0.35) {
  musicDuckFactor = factor
  if (musicEl) musicEl.volume = (musicEl._targetVol ?? 0.35) * factor
  clearTimeout(musicDuckTimer)
  musicDuckTimer = setTimeout(() => {
    musicDuckFactor = 1
    if (musicEl) fadeAudio(musicEl, musicEl._targetVol ?? 0.35, 280)
  }, ms)
}

function setMusicLevel(v) {
  musicSetting = Math.max(0, Math.min(100, Number(v) || 0))
  saveVolume('orderup-music-volume', musicSetting)
  const tr = MUSIC_TRACKS[desiredMusic] || MUSIC_TRACKS[musicKey]
  if (musicEl && tr) {
    musicEl._targetVol = tr.vol * (musicSetting / 100)
    fadeAudio(musicEl, Math.max(0, musicEl._targetVol * musicDuckFactor), 120)
  }
}

function setSfxLevel(v) {
  sfxSetting = Math.max(0, Math.min(100, Number(v) || 0))
  saveVolume('orderup-sfx-volume', sfxSetting)
}

function unlockAudio() {
  audioUnlocked = true
  ensureMusic()
}

function playSfx(name) {
  if (!audioUnlocked) return
  const vol = SFX_VOL[name]
  if (vol == null) return
  try {
    const el = new Audio(audioUrl('sfx', name))
    el.preload = 'auto'
    audioPlay(el, vol * (sfxSetting / 100))
  } catch (e) {}
}

function sfx(type) {
  if (type === 'levelComplete' || type === 'finished') {
    if (!audioUnlocked) return
    try {
      const el = new Audio(audioUrl('music', 'jingle_victory'))
      el.preload = 'auto'
      audioPlay(el, 0.6 * (musicSetting / 100))
    } catch (e) {}
    duckMusic(2600, 0.3)
    return
  }
  if (type === 'passCancelled') type = 'passDeclined'
  playSfx(type)
}
document.addEventListener('pointerdown', unlockAudio, { passive: true })

/* ------------------------------------------------------------------ */
/* app state                                                           */
/* ------------------------------------------------------------------ */

let mode = 'home' // 'home' | 'host' | 'player'
let host = null
let guest = null
let bootBroker = null
const ui = { viewKey: '', lastEventSeq: -1, name: loadName() }


/* ------------------------------------------------------------------ */
/* pause menu                                                          */
/* ------------------------------------------------------------------ */

function pauseOpen() { return !!document.getElementById('pause-menu') }

function pauseMenuHTML() {
  const code = host ? host.code : guest ? guest.code : ''
  if (!code) return ''
  const broker = host ? host.broker : (guest && guest.broker != null ? guest.broker : 0)
  const url = roomUrl(code, broker)
  const isHost = mode === 'host'
  return `
    <div class="pause-card panel" role="document">
      <div class="pause-head">
        <div><div class="kicker">Kitchen menu</div><h2>⏸️ Paused</h2></div>
        <button class="btn small" data-pause-close>Resume</button>
      </div>
      <div class="pause-qr-wrap">
        <button type="button" class="pause-qr" data-pause-bigqr title="Tap to enlarge the QR code" aria-label="Enlarge QR code">${qrSvg(url, 6)}</button>
        <div class="pause-code">
          <span class="kicker">Join the kitchen</span>
          <b>${esc(code)}</b>
          <small>Scan with a phone camera, or tap the QR to enlarge it.</small>
        </div>
      </div>
      <div class="pause-sliders">
        <label class="pause-slider">
          <span>🎵 Music</span>
          <input type="range" id="pause-music" min="0" max="100" step="1" value="${Math.round(musicSetting)}" aria-label="Music volume">
          <output data-music-val>${Math.round(musicSetting)}%</output>
        </label>
        <label class="pause-slider">
          <span>🔊 Sounds</span>
          <input type="range" id="pause-sfx" min="0" max="100" step="1" value="${Math.round(sfxSetting)}" aria-label="Sound effects volume">
          <output data-sfx-val>${Math.round(sfxSetting)}%</output>
        </label>
      </div>
      <div class="pause-actions">
        <button class="btn danger" data-pause-end>${isHost ? 'End game' : 'Leave game'}</button>
      </div>
    </div>`
}

function closePauseMenu() {
  const el = document.getElementById('pause-menu')
  if (el) el.remove()
  document.body.classList.remove('pause-open')
  if (host) host.paused = false
}

function openPauseMenu() {
  if (pauseOpen()) return
  if (!host && !guest) return
  const qr = document.getElementById('qr-full')
  if (qr) { qr.remove(); document.body.classList.remove('qr-open') }
  const el = document.createElement('div')
  el.id = 'pause-menu'
  el.setAttribute('role', 'dialog')
  el.setAttribute('aria-modal', 'true')
  el.setAttribute('aria-label', 'Paused')
  el.innerHTML = `<div class="pause-backdrop" data-pause-close></div>${pauseMenuHTML()}`
  document.body.appendChild(el)
  document.body.classList.add('pause-open')
  if (host && host.state.phase === 'playing') host.paused = true
  const musicInput = el.querySelector('#pause-music')
  const sfxInput = el.querySelector('#pause-sfx')
  musicInput.addEventListener('input', () => {
    const v = Number(musicInput.value)
    setMusicLevel(v)
    const out = el.querySelector('[data-music-val]')
    if (out) out.textContent = Math.round(v) + '%'
  })
  sfxInput.addEventListener('input', () => {
    const v = Number(sfxInput.value)
    setSfxLevel(v)
    const out = el.querySelector('[data-sfx-val]')
    if (out) out.textContent = Math.round(v) + '%'
    playSfx('uiTap')
  })
  el.addEventListener('click', e => {
    if (e.target.closest('[data-pause-bigqr]')) { showQrFull(); return }
    if (e.target.closest('[data-pause-close]')) { closePauseMenu(); return }
    if (e.target.closest('[data-pause-end]')) {
      const isHost = mode === 'host'
      const msg = isHost ? 'End the game and close the kitchen for everyone?' : 'Leave the game and exit the kitchen?'
      if (!window.confirm(msg)) return
      closePauseMenu()
      if (isHost) endHost(true)
      else leaveRoom()
    }
  })
}

/* ------------------------------------------------------------------ */
/* QR                                                                  */
/* ------------------------------------------------------------------ */

function qrSvg(url, cellSize = 4) {
  try {
    const qr = qrcode(0, 'M')
    qr.addData(url)
    qr.make()
    return qr.createSvgTag({ cellSize, margin: 2, scalable: true })
  } catch (e) { return '' }
}

function showQrFull() {
  const code = host ? host.code : guest ? guest.code : ''
  if (!code) return
  const existing = document.getElementById('qr-full')
  if (existing) { existing.remove(); document.body.classList.remove('qr-open'); return }
  const broker = host ? host.broker : (guest && guest.broker != null ? guest.broker : 0)
  const url = roomUrl(code, broker)
  const el = document.createElement('div')
  el.id = 'qr-full'
  el.setAttribute('role', 'dialog')
  el.setAttribute('aria-label', 'Room QR code')
  el.innerHTML = `
    <div class="qr-big">${qrSvg(url, 10)}</div>
    <div class="qr-join-code">${esc(code)}</div>
    <div class="qr-close">Tap anywhere to close</div>`
  const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
  function close() {
    el.remove()
    document.body.classList.remove('qr-open')
    document.removeEventListener('keydown', onKey)
  }
  el.addEventListener('click', close)
  document.addEventListener('keydown', onKey)
  document.body.appendChild(el)
  document.body.classList.add('qr-open')
}

/* ------------------------------------------------------------------ */
/* QR scanner                                                          */
/* ------------------------------------------------------------------ */

const scan = { active: false, stream: null, raf: 0, last: 0, onKey: null }

async function openScanner() {
  if (scan.active) return
  if (!window.jsQR) { toast('QR scanning is not available here. Type the room code instead.'); return }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    toast('This browser cannot open the camera. Type the room code instead.'); return
  }
  scan.active = true
  const el = document.createElement('div')
  el.id = 'scanner'
  el.setAttribute('role', 'dialog')
  el.setAttribute('aria-label', 'Scan a room QR code')
  el.innerHTML = `
    <video id="scan-video" playsinline muted autoplay></video>
    <div class="scan-overlay">
      <div class="scan-copy"><strong>Scan the host's QR code</strong><span>Line the code up inside the frame</span></div>
      <div class="scan-frame" aria-hidden="true"></div>
      <button class="btn scan-cancel" data-scan-cancel>Cancel</button>
    </div>
    <canvas id="scan-canvas" hidden></canvas>`
  el.addEventListener('click', e => { if (e.target.closest('[data-scan-cancel]')) closeScanner() })
  document.body.appendChild(el)
  document.body.classList.add('scan-open')
  const onKey = e => { if (e.key === 'Escape') closeScanner() }
  document.addEventListener('keydown', onKey)
  scan.onKey = onKey
  try {
    scan.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    })
    if (!scan.active) { scan.stream.getTracks().forEach(t => t.stop()); return }
    const video = document.getElementById('scan-video')
    video.srcObject = scan.stream
    await video.play()
    scan.raf = requestAnimationFrame(scanTick)
  } catch (err) {
    closeScanner()
    toast('Camera not available. Type the room code instead.')
  }
}

function scanTick() {
  if (!scan.active) return
  const now = Date.now()
  if (now - scan.last < 120) { scan.raf = requestAnimationFrame(scanTick); return }
  scan.last = now
  const video = document.getElementById('scan-video')
  const canvas = document.getElementById('scan-canvas')
  if (video && canvas && video.readyState >= 2 && video.videoWidth) {
    const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight))
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (ctx) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const found = window.jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })
      if (found) {
        const payload = parseJoinPayload(found.data)
        if (payload.code) {
          closeScanner()
          const nameEl = document.getElementById('name')
          const name = nameEl ? nameEl.value.trim() : ui.name
          saveName(name)
          joinRoom(payload.code, { broker: payload.broker, fixed: payload.broker != null, name })
          return
        }
      }
    }
  }
  scan.raf = requestAnimationFrame(scanTick)
}

function closeScanner() {
  if (!scan.active && !document.getElementById('scanner')) return
  scan.active = false
  if (scan.raf) { cancelAnimationFrame(scan.raf); scan.raf = 0 }
  if (scan.stream) {
    try { scan.stream.getTracks().forEach(t => t.stop()) } catch (e) {}
    scan.stream = null
  }
  const el = document.getElementById('scanner')
  if (el) el.remove()
  document.body.classList.remove('scan-open')
  if (scan.onKey) { document.removeEventListener('keydown', scan.onKey); scan.onKey = null }
}

/* ------------------------------------------------------------------ */
/* home                                                                */
/* ------------------------------------------------------------------ */

function renderHome(prefillCode = '', note = '') {
  closePauseMenu()
  closePassPicker()
  mode = 'home'
  host = null
  guest = null
  setMusic('home')
  document.body.classList.remove('in-game')
  ui.viewKey = 'home'
  const params = new URLSearchParams(location.search)
  const b = params.get('b')
  bootBroker = b != null && /^\d+$/.test(b) ? Number(b) : null
  app.innerHTML = `
    <div class="screen home">
      <div class="home-top">
        <div class="brand-hero">
          <div class="mark">🍳</div>
          <div class="kicker">A co-op kitchen relay for phones</div>
          <h1>Order Up!</h1>
          <p class="lead">One kitchen, one team, a crowd of hungry customers. Pick a station, pass dishes down the line and feed everyone before time runs out.</p>
          <div class="home-points">
            <span>📱 Phones are the controllers</span>
            <span>🧽 Wash up or the line jams</span>
            <span>🍕 Three escalating menus</span>
          </div>
        </div>
        <div class="panel home-panel">
          <div class="field">
            <label for="name">Your chef name</label>
            <input id="name" type="text" maxlength="18" autocomplete="nickname" placeholder="e.g. Alex" value="${esc(ui.name)}">
          </div>
          <div class="divider">Join a kitchen</div>
          <div class="field">
            <label for="code">Room code</label>
            <input id="code" class="code-input" type="text" maxlength="6" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="ABC123" value="${esc(prefillCode)}">
          </div>
          <button class="btn primary big" data-act="join-room">Join room</button>
          <button class="btn scan-btn" data-act="scan-qr">📷 Scan QR code</button>
          <p class="hint">Point your camera at the host's screen, or just type the 6-character code.</p>
        </div>
      </div>
      <div class="host-cta">
        <div class="divider">Hosting?</div>
        <button class="btn host-btn big" data-act="host-room">Open a kitchen 🍽️</button>
        <p class="hint">The host's screen is the game board and the referee. Keep that tab open and awake — closing or reloading it ends the room for everyone.</p>
      </div>
      ${note ? `<p class="home-note">${esc(note)}</p>` : ''}
    </div>`
  if (prefillCode) { const c = $('#code'); if (c) c.focus() } else { const n = $('#name'); if (n) n.focus() }
}

/* ------------------------------------------------------------------ */
/* host                                                                */
/* ------------------------------------------------------------------ */

const HEARTBEAT_MS = 900
const SNAP_MS = 200

function createHostRoom() {
  const nameEl = $('#name')
  const name = (nameEl && nameEl.value.trim()) || ui.name || 'Chef'
  ui.name = name
  saveName(name)
  const code = genCode()
  const id = genId()
  const st = G.newState(id, code)
  st.hostName = name
  G.addPlayer(st, id, name, true)
  const net = openRoom({ code, id, broker: 0 })
  host = {
    code, id, net, state: st, tickTimer: 0, lastTick: performance.now(),
    lastSnap: 0, broker: 0, qrBroker: -1, qrHtml: '', wakeLock: null,
    disconnected: false, ending: false, lastLobbyKey: '', paused: false
  }
  mode = 'host'
  ui.lastEventSeq = -1
  history.replaceState(null, '', location.pathname)
  const self = host
  net.onIntent((msg, from) => { if (host === self) hostOnIntent(from, msg) })
  net.onEvent(() => {})
  net.onOpen(b => {
    if (host !== self) return
    self.broker = b
    self.disconnected = false
    self.qrBroker = -1
    hostPushSnap(true)
    requestWakeLock()
    if (mode === 'host') updateHost(true)
  })
  net.onClose(() => {
    if (host === self && !self.ending) { self.disconnected = true; updateHost(false) }
  })
  host.lastTick = performance.now()
  host.tickTimer = setInterval(hostLoop, 100)
  updateHost(true)
}

function hostLoop() {
  if (!host) return
  const now = performance.now()
  const dt = now - host.lastTick
  host.lastTick = now
  const st = host.state
  G.prunePresence(st, Date.now())
  if (!host.paused) G.tick(st, dt)
  // snapshots: every ~200ms while playing, heartbeat otherwise
  const t = Date.now()
  if (st.phase === 'playing') hostPushSnap(false)
  else if (t - host.lastSnap >= HEARTBEAT_MS) hostPushSnap(true)
  updateHost(false)
}

function hostPushSnap(force) {
  if (!host) return
  const now = Date.now()
  const playing = host.state.phase === 'playing'
  if (!force && playing && now - host.lastSnap < SNAP_MS) return
  if (!force && !playing && now - host.lastSnap < HEARTBEAT_MS) return
  host.lastSnap = now
  host.net.sendSnap(G.makeSnapshot(host.state))
}

function hostOnIntent(from, msg) {
  if (!host || !msg) return
  const st = host.state
  if (msg.type === 'join') {
    const res = G.addPlayer(st, from, msg.name, from === st.hostId)
    if (!res.ok && res.full) {
      host.net.sendEvent({ type: 'room_full', max: G.MAX_PLAYERS }, from)
      return
    }
    G.touchPlayer(st, from)
    host.net.sendSnap(G.makeSnapshot(st), from)
    hostPushSnap(true)
    updateHost(false)
    return
  }
  if (msg.type === 'ping') { G.touchPlayer(st, from); return }
  if (host.paused) return
  const res = G.applyIntent(st, from, msg)
  if (!res.ok) host.net.sendEvent({ type: 'err', msg: res.error }, from)
  hostPushSnap(true)
  updateHost(false)
}

function hostChefIntent(msg) {
  if (!host || host.paused) return
  const res = G.applyIntent(host.state, host.id, msg)
  if (!res.ok) { toast(res.error); sfx('error') }
  hostPushSnap(true)
  updateHost(false)
}

function hostCommand(cmd) {
  if (!host) return
  const st = host.state
  let res = { ok: true }
  if (cmd === 'toggle-host-plays') G.setHostPlays(st, !st.hostPlays)
  else if (cmd.act === 'pick-level') res = G.selectLevel(st, cmd.index)
  else if (cmd === 'start-level') res = G.startLevel(st, st.selectedLevel)
  else if (cmd === 'next-level') res = G.nextLevel(st)
  else if (cmd === 'retry-level') res = G.retryLevel(st)
  else if (cmd === 'play-again') res = G.playAgain(st)
  else if (cmd === 'host-lobby') res = G.backToLobby(st)
  else if (cmd.act === 'buy') res = G.buyItem(st, cmd.itemId, host.id)
  if (!res.ok && res.error) { toast(res.error); sfx('error'); return }
  hostPushSnap(true)
  updateHost(true)
}

function endHost(notify) {
  if (!host) return
  const h = host
  h.ending = true
  if (h.tickTimer) clearInterval(h.tickTimer)
  try { if (h.wakeLock) h.wakeLock.release() } catch (e) {}
  if (notify) {
    try { h.net.sendEvent({ type: 'ended' }) } catch (e) {}
    // give the relay a moment to pass the goodbye on before closing the socket
    setTimeout(() => { try { h.net.close() } catch (e) {} }, 450)
  } else {
    try { h.net.close() } catch (e) {}
  }
  host = null
  history.replaceState(null, '', location.pathname)
  renderHome()
}

async function requestWakeLock() {
  if (mode !== 'host' || !host || !('wakeLock' in navigator)) return
  try {
    if (!host.wakeLock) {
      host.wakeLock = await navigator.wakeLock.request('screen')
      host.wakeLock.addEventListener('release', () => { if (host) host.wakeLock = null })
    }
  } catch (e) {}
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return
  if (mode === 'host') requestWakeLock()
  if (mode === 'player' && guest && guest.net) guest.net.sendIntent({ type: 'join', name: guest.name })
})
window.addEventListener('focus', () => {
  if (mode === 'player' && guest && guest.net) guest.net.sendIntent({ type: 'join', name: guest.name })
})

/* -------------------------- host views ---------------------------- */

function updateHost(force) {
  if (!host) return
  const snap = G.makeSnapshot(host.state)
  updateMusicFor(snap)
  if (snap.phase !== 'playing') closePassPicker()
  maybeSound(snap)
  let key = 'host-' + snap.phase
  if (snap.phase !== 'playing') key += '|' + (snap.cash || 0) + ':' + (snap.owned || []).join(',')
  if (ui.viewKey !== key || force) {
    ui.viewKey = key
    app.innerHTML = buildHostView(snap)
    if (snap.phase === 'playing') refreshChefParts(snap, 'host')
  }
  if (snap.phase === 'lobby') updateHostLobby(snap)
  else if (snap.phase === 'playing') updateHostPlaying(snap)
}

function buildHostView(snap) {
  if (snap.phase === 'lobby') return buildHostLobby(snap)
  if (snap.phase === 'playing') return buildHostPlayingShell(snap)
  if (snap.phase === 'levelComplete') return buildHostResult(snap, 'levelComplete')
  if (snap.phase === 'failed') return buildHostResult(snap, 'failed')
  return buildHostFinished(snap)
}

function shelfHTML(snap, emptyText = '') {
  const owned = (snap.owned || []).map(id => (G.SHOP_ITEMS || []).find(i => i.id === id)).filter(Boolean)
  if (!owned.length) return emptyText ? `<div class="shelf empty"><span class="hint">${esc(emptyText)}</span></div>` : ''
  return `<div class="shelf" title="Kitchen trinkets">${owned.map(i => `<span class="shelf-item" title="${esc(i.name)}">${i.icon}</span>`).join('')}</div>`
}

function shopHTML(snap) {
  const cash = snap.cash || 0
  const owned = new Set(snap.owned || [])
  const items = snap.shopItems || G.SHOP_ITEMS || []
  return `<section class="panel shop-panel">
    <div class="shop-head">
      <div><div class="kicker">Kitchen shop</div><h2>🛍️ Treats &amp; trinkets</h2></div>
      <div class="wallet"><span>💵</span><b data-live="wallet">$${cash}</b></div>
    </div>
    <p class="hint">Spend your tips on fun decorations. They sit on the kitchen shelf and never change the rules.</p>
    ${shelfHTML(snap, 'Nothing on the shelf yet — buy your first trinket!')}
    <div class="shop-grid">
      ${items.map(item => {
        const has = owned.has(item.id)
        const can = !has && cash >= item.price
        return `<div class="shop-item${has ? ' owned' : ''}">
          <span class="shop-icon" aria-hidden="true">${item.icon}</span>
          <div class="shop-info"><b>${esc(item.name)}</b><small>${esc(item.blurb)}</small></div>
          <button class="btn small ${has ? '' : 'primary'}" data-act="buy" data-item="${item.id}" ${can ? '' : 'disabled'}>${has ? 'Owned ✓' : `$${item.price}`}</button>
        </div>`
      }).join('')}
    </div>
  </section>`
}

function resultShellHTML(snap, cardHTML) {
  return `<div class="result-shell">${cardHTML}${shopHTML(snap)}</div>`
}

function crewHTML(snap, compact = false) {
  const players = snap.order.map(id => snap.players[id]).filter(Boolean)
  if (!players.length) return `<p class="hint">No chefs yet. Turn on "Play on this device" below or let a phone join.</p>`
  return players.map(p => `
    <span class="crew-chip ${p.connected ? '' : 'off'}" style="--c:${p.color}">
      <i class="dot"></i>${esc(p.name)}${p.isHost && snap.hostPlays ? ' <span class="crown" title="Host is playing">👑</span>' : ''}${p.connected ? '' : ' <small>offline</small>'}
    </span>`).join('')
}

function levelPickHTML(snap) {
  return G.LEVELS.map((lv, i) => `
    <button class="level-card ${snap.selectedLevel === i ? 'active' : ''}" data-act="pick-level" data-index="${i}">
      <span class="level-emoji">${lv.icon}</span>
      <span class="level-info">
        <b>Level ${i + 1} · ${esc(lv.name)}</b>
        <small>${lv.quota} customers · ${fmtTime(lv.timeSec * 1000)} · $${lv.cashBase}/order · ${lv.stations.length} stations</small>
      </span>
    </button>`).join('')
}

function buildHostLobby(snap) {
  return `
  <div class="screen lobby">
    <header class="topbar">
      <div class="brand"><span class="logo">🍳</span><div><b>Order Up!</b><span class="muted">host board</span></div></div>
      <div class="topbar-right">
        ${shelfHTML(snap)}
        <span class="wallet"><span>💵</span><b data-live="wallet">$${snap.cash || 0}</b></span>
        <button class="btn small ghost" data-act="end-room">Close room</button>
      </div>
    </header>
    <div class="lobby-grid">
      <section class="panel join-panel">
        <div class="kicker">Room code</div>
        <div class="code-big">${esc(snap.code)}</div>
        <button type="button" class="qr-box" id="lobby-qr" data-act="show-qr" aria-label="Show big QR code" title="Tap to enlarge"></button>
        <div class="join-actions">
          <button class="btn small" data-act="copy-link">Copy invite link</button>
          <button class="btn small ghost" data-act="show-qr">Big QR</button>
        </div>
        <p class="hint">Scan the QR with a phone camera, or open this page on the phone and type the code. No app, no account.</p>
      </section>
      <section class="panel lobby-main">
        <div class="kicker">Kitchen crew</div>
        <h1 id="lobby-count">Kitchen is open</h1>
        <div id="lobby-crew" class="crew">${crewHTML(snap)}</div>
        <div class="setting-row">
          <button class="toggle-btn" data-act="toggle-host-plays">
            <span class="toggle-dot ${snap.hostPlays ? 'on' : ''}"></span>
            Play as a chef on this device
          </button>
          <span class="hint">${snap.hostPlays ? 'Your controls appear beside the board.' : 'You are just refereeing this round.'}</span>
        </div>
        <div class="setting-label">Start at</div>
        <div id="lobby-levels" class="level-list">${levelPickHTML(snap)}</div>
        <button class="btn primary big start-btn" id="start-btn" data-act="start-level">Start level 1</button>
        <p class="hint">Only the host starts the round. Reloading or closing this tab ends the room for everyone.</p>
      </section>
    </div>
    <section class="how-row">
      <div class="how-card"><b>1 · Pick a station</b><span>Every station fits a set number of chefs. Tap a location to move there.</span></div>
      <div class="how-card"><b>2 · Follow the flow</b><span>Storage → Prep → then cook or serve. Prep tools and plates get dirty as you use them.</span></div>
      <div class="how-card"><b>3 · Wash up</b><span>When tools run out, someone walks to Cleaning and washes that station's tools.</span></div>
      <div class="how-card"><b>4 · Beat the clock</b><span>Serve every customer before their patience runs out. On cooked menus, burnt food clogs the cooking slots.</span></div>
    </section>
    ${shopHTML(snap)}
  </div>`
}

function updateHostLobby(snap) {
  const count = snap.order.filter(id => snap.players[id]?.connected).length
  patch($('#lobby-crew'), crewHTML(snap))
  const countEl = $('#lobby-count')
  if (countEl) {
    const txt = count === 0 ? 'Waiting for chefs…' : `${count} chef${count === 1 ? '' : 's'} ready`
    if (countEl.textContent !== txt) countEl.textContent = txt
  }
  patch($('#lobby-levels'), levelPickHTML(snap))
  const btn = $('#start-btn')
  if (btn) {
    const lv = G.LEVELS[snap.selectedLevel] || G.LEVELS[0]
    btn.disabled = count === 0
    const txt = count === 0 ? 'Waiting for a chef…' : `Start level ${snap.selectedLevel + 1} · ${lv.name}`
    if (btn.textContent !== txt) btn.textContent = txt
  }
  const qrBox = $('#lobby-qr')
  if (qrBox && host && (host.qrBroker !== host.broker || !host.qrHtml)) {
    host.qrBroker = host.broker
    host.qrHtml = qrSvg(roomUrl(host.code, host.broker), 4)
  }
  if (qrBox && host) patch(qrBox, host.qrHtml)
  const toggle = document.querySelector('.toggle-btn')
  if (toggle) {
    const dot = toggle.querySelector('.toggle-dot')
    if (dot) dot.classList.toggle('on', !!snap.hostPlays)
  }
  const disc = $('.conn-warn')
  if (host && host.disconnected && !disc) {
    const top = $('.topbar')
    if (top && !top.querySelector('.conn-warn')) {
      const w = document.createElement('span')
      w.className = 'conn-warn'
      w.textContent = 'Reconnecting to relay…'
      top.appendChild(w)
    }
  } else if (disc && host && !host.disconnected) disc.remove()
}

const STATION_SCENES = {
  storage: 'storage',
  prep: 'prep',
  finish: 'finish',
  service: 'service',
  cleaning: 'cleaning'
}

function stationSceneSrc(lv, stationId, stage = false) {
  if (!lv || !stationId) return ''
  let file = ''
  if (stationId === 'cook') {
    if (lv.id === 'pizzeria') file = 'oven'
    else if (lv.id === 'toasties') file = 'press'
  } else {
    file = STATION_SCENES[stationId] || ''
  }
  if (!file) return ''
  return stage ? `img/stations/stage/${file}.jpg` : `img/stations/${file}.jpg`
}

function stationSceneHTML(lv, stationId, stage = false) {
  const src = stationSceneSrc(lv, stationId, stage)
  if (!src) return ''
  const st = lv.stations.find(s => s.id === stationId)
  const label = st ? st.name : stationId
  const w = stage ? 900 : 960, h = stage ? 900 : 525, v = stage ? 1 : 2
  return `<figure class="station-scene${stage ? ' stage-photo' : ''}">
    <img src="${src}?v=${v}" alt="View from the ${esc(label)} at the ${esc(lv.name)}" width="${w}" height="${h}" decoding="async" draggable="false">
    <figcaption><span class="scene-kicker">You are at</span><b>${st?.icon || ''} ${esc(label)}</b></figcaption>
  </figure>`
}

const preloadedScenes = new Set()

function preloadScenes(lv, stage = false) {
  if (!lv) return
  for (const st of lv.stations) {
    const src = stationSceneSrc(lv, st.id, stage)
    if (!src) continue
    const url = `${src}?v=${stage ? 1 : 2}`
    if (preloadedScenes.has(url)) continue
    preloadedScenes.add(url)
    const im = new Image()
    im.src = url
    im.decode?.().catch(() => {})
  }
}

function patchScene(el, lv, stationId, stage = false) {
  if (!el) return
  const key = `${stage ? 'stage' : 'banner'}:${lv?.id || ''}:${stationId || ''}`
  if (el._sceneKey === key) return
  const first = el._sceneKey === undefined
  el._sceneKey = key
  const html = stationSceneHTML(lv, stationId, stage)
  if (!html) { el.innerHTML = ''; return }
  const prev = el.querySelector('.station-scene:not(.scene-leaving)')
  if (first || !prev) { el.innerHTML = html; return }
  el.querySelectorAll('.station-scene.scene-leaving').forEach(n => n.remove())
  prev.classList.remove('scene-entering')
  prev.classList.add('scene-leaving')
  el.insertAdjacentHTML('beforeend', html)
  const next = el.querySelector('.station-scene:last-child')
  next.classList.add('scene-entering')
  let done = false
  const cleanup = () => { if (done) return; done = true; prev.remove() }
  prev.addEventListener('animationend', cleanup, { once: true })
  setTimeout(cleanup, 750)
}

function heldReady(lv, h) {
  if (!h) return false
  if (lv.noCook) return G.missingGroups(lv, h).length === 0
  return !!h.cooked
}

function heldStatusHTML(lv, h) {
  if (lv.noCook) {
    return heldReady(lv, h)
      ? `<span class="held-status ok">✅ Ready to serve</span>`
      : `<span class="held-status">⏳ Finish at Prep</span>`
  }
  const ok = !!h?.cooked
  return `<span class="held-status ${ok ? 'ok' : ''}">${ok ? '✅ ' + esc(lv.cookedWord) : '⏳ needs ' + esc(lv.cookName)}</span>`
}

function minimapHTML(snap, myId, big = false) {
  const level = snap.level
  if (!level) return ''
  const players = snap.order.map(id => snap.players[id]).filter(p => p && p.connected)
  const stationName = id => level.stations.find(s => s.id === id)?.name || ''
  const at = id => players.filter(p => p.station === id)
  const chip = p => `<span class="km-chip ${p.id === myId ? 'mine' : ''}" style="--c:${p.color}" title="${esc(p.name)} · ${esc(stationName(p.station) || 'Hallway')}"><i class="km-dot">${esc(initials(p.name))}</i><b>${esc(p.name)}</b></span>`
  const people = list => list.map(chip).join('')
  const zoneCls = list => (list.length ? ' occupied' : '') + (list.some(p => p.id === myId) ? ' mine' : '')
  const mapIds = new Set(['cleaning', 'storage', 'service', 'prep', 'cook', 'finish'])
  const bench = players.filter(p => !p.station || !mapIds.has(p.station) || !stationName(p.station))
  const hasCook = level.stations.some(s => s.id === 'cook')
  const hasFin = level.stations.some(s => s.id === 'finish')
  const fin = (level.finishDefs && level.finishDefs.length) ? level.stations.find(s => s.id === 'finish') : null
  const splitIsland = hasCook && !!fin
  const cells = new Array(6).fill(null)
  if (!splitIsland) {
    const cookCells = [0, 2, 1, 3, 4, 5]
    for (const p of at('cook')) { const i = cookCells.find(c => !cells[c]); if (i != null) cells[i] = p }
    if (hasFin) {
      for (const p of at('finish')) { const i = [5, 4, 3, 1, 0, 2].find(c => !cells[c]); if (i != null) cells[i] = p }
    }
  }
  const cookSub = `${level.cookIcon || '🍳'} ${esc(level.cookName || 'Cooking')}${fin ? ` · ${fin.icon} ${esc(fin.name)}` : ''}`
  const zoneLabels = big
    ? { cleaning: 'Cleaning<br>/ Washing', service: 'Service Area', storage: 'Storage / Receiving', prep: 'Food<br>Preparation' }
    : { cleaning: 'Wash', service: 'Service', storage: 'Storage', prep: 'Prep' }
  const islandMain = hasCook ? (big ? 'Meal Cooking' : `${level.cookIcon || '🍳'} ${esc(level.cookName || 'Cooking')}`) : (big ? 'No Cooking' : 'No Cook')
  const islandSub = hasCook ? cookSub : (big ? `${level.icon || '🍦'} Scoop, top & serve` : `${level.icon || '🍦'} Scoop & serve`)
  const summary = players.map(p => `${p.name} at ${stationName(p.station) || 'hallway'}`).join('; ')
  const legend = players.length ? `<div class="km-legend">${players.map(p => `
      <span class="km-legend-item ${p.id === myId ? 'me' : ''}"><i class="km-dot" style="--c:${p.color}">${esc(initials(p.name))}</i><span>${esc(p.name)}${p.id === myId ? ' (you)' : ''}${bench.some(b => b.id === p.id) ? ' · hallway' : ''}</span></span>`).join('')}</div>` : ''
  const me = snap.players[myId]
  const outgoingPass = (snap.passes || []).some(x => x.from === myId)
  const canGo = id => {
    const st = level.stations.find(s => s.id === id)
    if (!st || !me || !me.connected || me.busy || outgoingPass) return false
    if (me.station === id) return true
    const cap = G.stationCap(snap, st)
    return players.filter(p => p.id !== myId && p.station === id).length < cap
  }
  const hallAble = !!(me && me.connected && !me.busy && !outgoingPass)
  const onHall = !!me && !me.station
  const hallwayBtn = `<button type="button" class="km-hallway${bench.length ? ' occupied' : ''}${onHall ? ' mine' : ''}${hallAble ? '' : ' map-inactive'}" data-act="move" data-station="hallway" ${hallAble ? '' : 'disabled'} aria-label="Hallway: step away from stations" title="${hallAble ? 'Step into the hallway (no station)' : 'Finish washing first'}"${onHall ? ' aria-current="location"' : ''}>
      <span class="km-bench-label">🚪 Hallway</span><span class="km-people">${people(bench)}</span>
    </button>`
  const zoneButton = (id, cls, label) => {
    const able = canGo(id)
    const name = stationName(id)
    const extra = able ? '' : (me?.station === id ? '' : ' (unavailable)')
    return `<button type="button" class="km-zone ${cls}${zoneCls(at(id))}${able ? '' : ' map-inactive'}" data-act="move" data-station="${id}" ${able ? '' : 'disabled'} aria-label="${esc(name)}: go to station" title="${esc((able ? 'Go to ' : '') + name + extra)}"${me?.station === id ? ' aria-current="location"' : ''}>
        <span class="km-zone-label">${label}</span>
        <span class="km-people">${people(at(id))}</span>
      </button>`
  }
  const cellButton = (p, i) => {
    const target = p?.station || (hasFin && i === 5 ? 'finish' : (hasCook ? 'cook' : ''))
    const cls = `km-cell${p ? ' occupied' : ''}${p && p.id === myId ? ' mine' : ''}`
    const inner = p ? chip(p) : ''
    if (!target) return `<div class="${cls}">${inner}</div>`
    const able = canGo(target)
    const name = stationName(target)
    const extra = able ? '' : (me?.station === target ? '' : ' (unavailable)')
    return `<button type="button" class="${cls}${able ? '' : ' map-inactive'}" data-act="move" data-station="${target}" ${able ? '' : 'disabled'} aria-label="${esc(name)}: go to station" title="${esc((able ? 'Go to ' : '') + name + extra)}"${me?.station === target ? ' aria-current="location"' : ''}>${inner}</button>`
  }
  const halfButton = (id, extraCls, labelHTML) => {
    const list = at(id)
    const able = canGo(id)
    const name = stationName(id)
    const extra = able ? '' : (me?.station === id ? '' : ' (unavailable)')
    const cls = `km-island-half ${extraCls}${list.length ? ' occupied' : ''}${list.some(p => p.id === myId) ? ' mine' : ''}`
    return `<button type="button" class="${cls}${able ? '' : ' map-inactive'}" data-act="move" data-station="${id}" ${able ? '' : 'disabled'} aria-label="${esc(name)}: go to station" title="${esc((able ? 'Go to ' : '') + name + extra)}"${me?.station === id ? ' aria-current="location"' : ''}>
      <span class="km-half-label">${labelHTML}</span>
      <span class="km-people">${people(list)}</span>
    </button>`
  }
  return `
  <div class="kitchen-map ${big ? 'big' : ''}" role="group" aria-label="Kitchen map: ${esc(summary || 'no chefs yet')}">
    <div class="km-floor">
      ${zoneButton('cleaning', 'km-cleaning', zoneLabels.cleaning)}
      ${zoneButton('service', 'km-service', zoneLabels.service)}
      ${zoneButton('storage', 'km-storage', zoneLabels.storage)}
      ${zoneButton('prep', 'km-prep', zoneLabels.prep)}
      <i class="km-dots km-dots-v1"></i>
      <i class="km-dots km-dots-h1"></i>
      <i class="km-dots km-dots-v2"></i>
      <i class="km-dots km-dots-h2"></i>
      ${splitIsland ? `
      <div class="km-island split${at('cook').length || at('finish').length ? ' occupied' : ''}">
        ${halfButton('cook', 'km-oven', `<b>${esc(level.cookName || 'Oven')}</b>${big ? '<small>🔥 Left side · bake here</small>' : ''}`)}
        ${halfButton('finish', 'km-dips', big
          ? `<b>${esc(level.finishName || 'Dipping Sauces')}</b><small>${(level.finishDefs || []).map(d => `${d.icon} ${esc(d.name)}`).join(' · ')}</small>`
          : `<b>Dipping<br>Sauces</b>`)}
      </div>` : `
      <div class="km-island ${hasCook ? '' : 'no-cook'}${cells.some(Boolean) ? ' occupied' : ''}">
        ${cells.map((p, i) => cellButton(p, i)).join('')}
        <div class="km-island-label"><b>${islandMain}</b><span>${islandSub}</span></div>
      </div>`}
    </div>
    ${hallwayBtn}
    ${legend}
  </div>`
}

function pipsHTML(clean, dirty, maxShow = 6) {
  const c = Math.min(clean, maxShow)
  const d = Math.min(dirty, maxShow)
  let out = ''
  for (let i = 0; i < c; i++) out += '<i class="pip clean"></i>'
  for (let i = 0; i < d; i++) out += '<i class="pip dirty"></i>'
  if (clean > maxShow) out += `<span class="pip-more">+${clean - maxShow}</span>`
  return `<span class="pips">${out || '<i class="pip dirty"></i>'}</span>`
}

function toolsHTML(snap) {
  const lv = snap.level
  return `
    <div class="tool-row">
      <span class="tool-label">Prep tools</span>
      ${pipsHTML(snap.tools.prep.clean, snap.tools.prep.dirty)}
      <span class="tool-num ${snap.tools.prep.clean === 0 ? 'zero' : ''}">${snap.tools.prep.clean} clean${snap.tools.prep.dirty ? ` · ${snap.tools.prep.dirty} dirty` : ''}</span>
    </div>
    <div class="tool-row">
      <span class="tool-label">Plates & spoons</span>
      ${pipsHTML(snap.tools.service.clean, snap.tools.service.dirty)}
      <span class="tool-num ${snap.tools.service.clean === 0 ? 'zero' : ''}">${snap.tools.service.clean} clean${snap.tools.service.dirty ? ` · ${snap.tools.service.dirty} dirty` : ''}</span>
    </div>`
}

function readyAlertsHTML(snap) {
  const lv = snap.level
  if (!lv || !snap.slots || !snap.slots.length) return ''
  const ready = snap.slots.map((s, i) => ({ s, i })).filter(x => x.s && x.s.state === 'ready')
  if (!ready.length) return ''
  return `<div class="cook-alerts" role="alert" aria-live="assertive">
    ${ready.map(({ s, i }) => `
      <div class="cook-alert" data-ready-alert="${i}">
        <span class="cook-alert-ico" aria-hidden="true">🔔</span>
        <span class="cook-alert-text">
          <b>${esc(s.item?.name || 'Dish')} is ready in the ${esc(lv.cookName)}!</b>
          <small>Take it to ${lv.finishDefs?.length ? esc(lv.finishName) + ' or ' : ''}Service before it burns</small>
        </span>
        <span class="cook-alert-time" data-burn-left="${i}"></span>
      </div>`).join('')}
  </div>`
}

function boardSlotsHTML(snap) {
  const lv = snap.level
  const cards = snap.slots.map((slot, i) => {
    if (!slot) return `<div class="slot empty"><span class="slot-num">${i + 1}</span><span class="slot-status">Empty</span></div>`
    const icons = slot.item.icons.map(x => `<span>${x}</span>`).join('')
    const cls = slot.state
    return `
      <div class="slot ${cls}">
        <span class="slot-num">${i + 1}</span>
        <div class="slot-item"><span class="slot-icons">${icons}</span><span class="slot-name">${esc(slot.item.name)}</span></div>
        <div class="bar"><i class="bar-fill" data-slot-fill="${i}"></i></div>
        <div class="slot-status" data-slot-status="${i}"></div>
        ${cls === 'burnt' ? `<button class="btn small" data-act="clearSlot" data-slot="${i}">Scrape & toss</button>` : ''}
      </div>`
  }).join('')
  return `<div class="slot-cards-inner">${cards}</div>`
}

function ticketsHTML(snap, opts = {}) {
  if (!snap.orders.length) {
    return `<div class="ticket ticket-empty">${snap.queueLen > 0 ? 'No one at the counter yet — customers are on their way.' : 'No customers waiting.'}</div>`
  }
  const list = [...snap.orders].sort((a, b) => a.id - b.id)
  return list.map(o => `
    <div class="ticket" data-ticket="${o.id}">
      <div class="ticket-top">
        <span class="customer" title="Customer">${o.customer}</span>
        <span class="ticket-icons">${o.recipe.icons.map(x => `<span>${x}</span>`).join('')}</span>
      </div>
      <div class="ticket-name">${esc(o.recipe.name)}</div>
      <div class="bar" data-patience="${o.id}"><i class="bar-fill"></i></div>
    </div>`).join('')
}

function sideInfoHTML(snap) {
  const lv = snap.level
  return `
    <div class="kicker">Host briefing</div>
    <h2>${lv.icon} ${esc(lv.name)}</h2>
    <p class="hint">${esc(lv.tagline || '')}</p>
    <ul class="tip-list">${(lv.tips || []).map(t => `<li>${esc(t)}</li>`).join('')}</ul>
    <div class="legend">
      <div><i class="pip clean"></i> clean tool &nbsp; <i class="pip dirty"></i> dirty tool — wash at Cleaning</div>
      ${lv.noCook
        ? `<div>✅ ready to serve — no cooking station on this menu</div>`
        : `<div>⏳ ${esc(lv.cookProgress)} &nbsp; ✅ ready &nbsp; 🔥 burnt</div>`}
    </div>`
}

function buildHostPlayingShell(snap) {
  const lv = snap.level
  const hasCook = lv.stations.some(s => s.id === 'cook')
  const chefName = snap.players[snap.hostId]?.name || 'Host'
  return `
  <div class="screen host">
    <div id="host-bg" class="host-bg" aria-hidden="true">${snap.hostPlays ? stationSceneHTML(lv, snap.players[snap.hostId]?.station, false) : ''}</div>
    <header class="host-head">
      <div class="brand">
        <span class="logo">🍳</span>
        <div><b>Order Up!</b><span class="muted">Level ${snap.levelIndex + 1}/${snap.levelCount} · ${esc(lv.name)}</span></div>
      </div>
      <div class="hud">
        <div class="hud-chip timer-chip"><span class="hud-ico">⏱️</span><b data-live="timer">–</b></div>
        <div class="hud-chip cash-chip"><span class="hud-ico">💵</span><b data-live="cash">$${snap.cash || 0}</b></div>
        <div class="hud-chip"><span class="hud-ico">⭐</span><b data-live="score">0</b></div>
        <div class="hud-chip"><span class="hud-ico">🛎️</span><b data-live="served">0</b><span>/</span><span data-live="quota">${lv.quota}</span></div>
        <div class="hud-chip"><span class="hud-ico">😠</span><b data-live="walkouts">0</b><span>/</span>${lv.maxWalkouts}</div>
        <div class="hud-chip"><span class="hud-ico">🔥</span><b data-live="streak">0</b><span>combo</span></div>
      </div>
      <div class="host-room">
        <span class="room-pill">Room <b>${esc(snap.code)}</b></span>
        <button class="btn small pause-open-btn" data-act="pause">⏸ Pause</button>
      </div>
    </header>
    <div class="host-grid ${snap.hostPlays ? 'with-chef' : 'solo-host'}">
      <main class="board">
        <div class="host-top">
          <section class="board-block orders-block">
            <div class="block-head"><span class="muted" data-live="queue"></span></div>
            <div id="host-tickets" class="tickets board-tickets"></div>
          </section>
          <section class="board-block host-map-panel">
            <div class="block-head"><span class="muted">Tap to Move to a Section.</span></div>
            <div id="board-minimap" class="minimap">${minimapHTML(snap, snap.hostId, false)}</div>
          </section>
        </div>
        <div id="host-alerts" class="host-alerts">${readyAlertsHTML(snap)}</div>
      </main>
      ${snap.hostPlays ? `
      <aside class="chef-card panel">
        <div class="chef-head"><span class="kicker">You are on shift too</span><b class="chef-name"><i class="dot" style="--c:${snap.players[snap.hostId]?.color || '#e4572e'}"></i>${esc(chefName)}</b></div>
        <div id="host-hands"></div>
        <div id="host-actions"></div>
      </aside>` : `
      <aside class="host-side panel">${sideInfoHTML(snap)}</aside>`}
    </div>
    <section class="board-block kitchen-block host-kitchen-bottom">
      <div class="kitchen-meta ${hasCook ? '' : 'no-slots'}">
        <div id="board-tools" class="tools-box">${toolsHTML(snap)}</div>
        ${hasCook ? `<div id="board-slots" class="slot-cards">${boardSlotsHTML(snap)}</div>` : ''}
      </div>
    </section>
    <p class="host-foot">Host screen · keep this tab open and awake. Players join with code <b>${esc(snap.code)}</b>.</p>
  </div>`
}

function updateHostPlaying(snap) {
  const lv = snap.level
  preloadScenes(lv, false)
  patch($('#host-tickets'), ticketsHTML(snap))
  patch($('#host-alerts'), readyAlertsHTML(snap))
  patch($('#board-minimap'), minimapHTML(snap, snap.hostId, false))
  patch($('#board-tools'), toolsHTML(snap))
  if ($('#board-slots')) patch($('#board-slots'), boardSlotsHTML(snap))
  if (snap.hostPlays) refreshChefParts(snap, 'host')
  const warn = $('.conn-warn')
  if (host && host.disconnected && !warn) {
    const head = $('.host-head')
    if (head) { const w = document.createElement('span'); w.className = 'conn-warn'; w.textContent = 'Reconnecting…'; head.appendChild(w) }
  } else if (warn && host && !host.disconnected) warn.remove()
  updateLive(app, snap, snap.hostId)
}

function resultStars(stars) {
  return '★'.repeat(stars) + '☆'.repeat(Math.max(0, 3 - stars))
}

function buildHostResult(snap, kind) {
  const r = snap.results || {}
  const lv = snap.level
  const last = snap.levelIndex + 1 >= snap.levelCount
  if (kind === 'levelComplete') {
    return `
    <div class="screen result-screen">
      ${resultShellHTML(snap, `
      <div class="result-card panel">
        <div class="stars">${resultStars(r.stars || 1)}</div>
        <div class="kicker">Level ${snap.levelIndex + 1} cleared</div>
        <h1>Orders up! 🎉</h1>
        <p class="sub">${esc(lv?.name || '')}</p>
        ${shelfHTML(snap)}
        <div class="stat-grid">
          <div><b>${r.served}/${r.quota}</b><span>orders served</span></div>
          <div><b>${r.walkouts}</b><span>walked out</span></div>
          <div><b>+$${r.tipsEarned || 0}</b><span>tips earned</span></div>
          <div><b>+$${r.cashEarned || 0}</b><span>cash earned</span></div>
          <div><b>+${r.servePoints}</b><span>serve points</span></div>
          <div><b>+${r.timeBonus}</b><span>time bonus</span></div>
          <div><b>${r.totalScore}</b><span>this level</span></div>
          <div><b>${snap.totalScore}</b><span>overall score</span></div>
          <div><b>$${snap.cash || 0}</b><span>wallet</span></div>
        </div>
        <div class="result-actions">
          <button class="btn primary big" data-act="next-level">${last ? 'See final results 🏆' : 'Next level →'}</button>
          <button class="btn ghost" data-act="retry-level">Retry level 🔁</button>
          <button class="btn ghost" data-act="host-lobby">Back to lobby</button>
        </div>
      </div>`)}
    </div>`
  }
  return `
    <div class="screen result-screen">
      ${resultShellHTML(snap, `
      <div class="result-card panel fail">
        <div class="stars fail-mark">💥</div>
        <div class="kicker">Level ${snap.levelIndex + 1} not cleared</div>
        <h1>Kitchen chaos!</h1>
        <p class="sub">${esc(r.text || G.FAIL_TEXT[r.reason] || 'The shift did not make it.')}</p>
        ${shelfHTML(snap)}
        <div class="stat-grid">
          <div><b>${r.served}/${r.quota}</b><span>orders served</span></div>
          <div><b>${r.walkouts}</b><span>walked out</span></div>
          <div><b>${r.wasted}</b><span>burnt &amp; tossed</span></div>
          <div><b>+$${r.tipsEarned || 0}</b><span>tips earned</span></div>
          <div><b>+$${r.cashEarned || 0}</b><span>cash earned</span></div>
          <div><b>${snap.totalScore}</b><span>overall score</span></div>
          <div><b>$${snap.cash || 0}</b><span>wallet</span></div>
        </div>
        <div class="result-actions">
          <button class="btn primary big" data-act="retry-level">Try again 🔁</button>
          <button class="btn ghost" data-act="host-lobby">Back to lobby</button>
        </div>
      </div>`)}
    </div>`
}

function buildHostFinished(snap) {
  const rows = snap.history.map(h => `
    <div class="history-row">
      <span class="history-icon">${h.icon || '🍽️'}</span>
      <span class="history-name">${esc(h.name)}</span>
      <span class="history-stars">${resultStars(h.stars)}</span>
      <span class="history-score">${h.score} pts</span>
    </div>`).join('')
  return `
    <div class="screen result-screen">
      ${resultShellHTML(snap, `
      <div class="result-card panel win">
        <div class="stars">🏆</div>
        <div class="kicker">All ${snap.levelCount} levels cleared</div>
        <h1>Service complete!</h1>
        <p class="sub">The whole menu served. The kitchen can finally breathe.</p>
        ${shelfHTML(snap)}
        <div class="final-score"><b>${snap.totalScore}</b><span>total points</span></div>
        <div class="wallet big-wallet"><span>💵</span><b>$${snap.cash || 0}</b><span>in the till</span></div>
        <div class="history">${rows}</div>
        <div class="result-actions">
          <button class="btn primary big" data-act="play-again">Play again from level 1</button>
          <button class="btn ghost" data-act="host-lobby">Back to lobby</button>
        </div>
      </div>`)}
    </div>`
}

/* ------------------------------------------------------------------ */
/* player                                                              */
/* ------------------------------------------------------------------ */

function joinRoom(codeRaw, opts = {}) {
  const code = String(codeRaw || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (code.length < 4) { toast('Enter a 4–6 character room code.'); return }
  const rec = loadPlayerRecord(code)
  const name = (opts.name && opts.name.trim()) || rec?.name || ui.name || 'Chef'
  ui.name = name
  saveName(name)
  const id = rec?.id || genId()
  savePlayerRecord(code, name, id)
  const broker = opts.broker != null ? Number(opts.broker) : 0
  const fixed = !!opts.fixed
  if (guest) cleanupGuest()
  const net = openRoom({ code, id, broker, fixedBroker: fixed })
  guest = {
    code, id, name, net, snap: null, lastSnap: Date.now(), lastNudge: 0,
    broker, fixed, full: false, gone: false, joined: false, lastEventSeq: -1,
    hello: 0, ping: 0, live: 0, ended: false
  }
  mode = 'player'
  ui.lastEventSeq = -1
  document.body.classList.add('in-game')
  const query = '?room=' + encodeURIComponent(code) + (fixed ? '&b=' + broker : '')
  try { history.replaceState(null, '', location.pathname + query) } catch (e) {}
  net.onSnap(snap => playerOnSnap(snap))
  net.onEvent(evt => playerOnEvent(evt))
  net.onOpen(() => {
    if (!guest) return
    guest.net.sendIntent({ type: 'join', name: guest.name })
  })
  net.onClose(() => { if (guest) guest.netOffline = true })
  const helloNow = () => {
    if (!guest || guest.ended || !guest.net) return
    const snap = guest.snap
    if (!snap || !snap.players || !snap.players[guest.id]) {
      guest.net.sendIntent({ type: 'join', name: guest.name })
    }
  }
  helloNow()
  guest.hello = setInterval(helloNow, 2500)
  guest.ping = setInterval(() => {
    if (guest && guest.net) { guest.net.sendIntent({ type: 'ping' }); guest.netOffline = false }
  }, 4000)
  guest.live = setInterval(() => {
    if (!guest || guest.ended || guest.full) return
    if (document.hidden) return
    const now = Date.now()
    const quiet = now - guest.lastSnap
    if (quiet > 30000) {
      if (!guest.gone) { guest.gone = true; updatePlayer(true) }
      return
    }
    if (quiet > 8000 && now - guest.lastNudge > 2600) {
      guest.lastNudge = now
      if (guest.net) guest.net.sendIntent({ type: 'join', name: guest.name })
    }
  }, 1000)
  updatePlayer(true)
}

function cleanupGuest() {
  if (!guest) return
  guest.ended = true
  clearInterval(guest.hello); clearInterval(guest.ping); clearInterval(guest.live)
  try { guest.net.close() } catch (e) {}
  guest = null
}

function playerOnSnap(snap) {
  if (!guest || !snap) return
  if (snap.code && snap.code !== guest.code) return
  const first = !guest.snap
  guest.snap = snap
  guest.lastSnap = Date.now()
  guest.gone = false
  guest.netOffline = false
  const inRoom = !!(snap.players && snap.players[guest.id])
  if (inRoom) {
    guest.joined = true
    if (snap.players[guest.id].name) {
      guest.name = snap.players[guest.id].name
      savePlayerRecord(guest.code, guest.name, guest.id)
    }
  } else {
    guest.joined = false
  }
  if (first) ui.lastEventSeq = snap.eventSeq
  maybeSound(snap)
  updatePlayer(false)
}

function playerOnEvent(evt) {
  if (!guest || !evt) return
  if (evt.type === 'room_full') {
    guest.full = true
    clearInterval(guest.hello)
    updatePlayer(true)
    return
  }
  if (evt.type === 'ended') {
    const endedCode = guest.code
    cleanupGuest()
    clearPlayerRecord(endedCode)
    document.body.classList.remove('in-game')
    history.replaceState(null, '', location.pathname)
    renderHome('', 'The host ended the room.')
    return
  }
  if (evt.type === 'err') {
    toast(evt.msg || 'That did not work.')
    sfx('error')
  }
  if (evt.type === 'snap') {
    playerOnSnap(evt.snap)
  }
}

function leaveRoom() {
  if (!guest) { renderHome(); return }
  const g = guest
  const code = g.code
  g.ended = true
  clearInterval(g.hello); clearInterval(g.ping); clearInterval(g.live)
  try { g.net.sendIntent({ type: 'leave' }) } catch (e) {}
  setTimeout(() => { try { g.net.close() } catch (e) {} }, 350)
  guest = null
  clearPlayerRecord(code)
  document.body.classList.remove('in-game')
  history.replaceState(null, '', location.pathname)
  renderHome()
}

function guestSend(msg) {
  if (!guest || !guest.net) return
  unlockAudio()
  guest.net.sendIntent(msg)
}

function updatePlayer(force) {
  if (!guest) return
  const g = guest
  const snap = g.snap
  let key
  if (g.full) key = 'player-full'
  else if (!snap || !snap.players) key = g.gone ? 'player-gone' : 'player-connect'
  else if (g.gone && snap.phase === 'playing') key = 'player-gone'
  else key = 'player-' + snap.phase
  let viewKey = key
  if (snap && snap.players && key !== 'player-playing') viewKey += '|' + (snap.cash || 0) + ':' + (snap.owned || []).join(',')
  if (key !== 'player-playing') closePassPicker()
  updateMusicFor(snap && snap.players ? snap : null)
  if (snap && snap.players) maybeSound(snap)
  if (ui.viewKey !== viewKey || force) {
    ui.viewKey = viewKey
    app.innerHTML = buildPlayerView(key, snap, g)
    if (key === 'player-playing') refreshChefParts(snap, 'p')
  }
  if (key === 'player-playing') {
    updatePlayerPlaying(snap, g)
  } else if (key === 'player-lobby') {
    patch($('#p-crew'), crewHTML(snap))
  }
}

function buildPlayerView(key, snap, g) {
  if (key === 'player-full') {
    return `<div class="screen phone center-screen"><div class="panel">
      <div class="big-emoji">🚪</div><h1>This kitchen is full</h1>
      <p class="hint">Up to ${G.MAX_PLAYERS} chefs fit in one room. Ask the host to try again in a moment.</p>
      <button class="btn ghost" data-act="leave-confirm">Back</button></div></div>`
  }
  if (key === 'player-connect' || key === 'player-gone') {
    const gone = key === 'player-gone'
    return `<div class="screen phone center-screen"><div class="panel">
      <div class="big-emoji">${gone ? '📡' : '👋'}</div>
      <h1>${gone ? 'Lost the host screen' : 'Joining room ' + esc(g.code) + '…'}</h1>
      <p class="hint">${gone ? 'The host tab went quiet. Keep this open — if the host is still there, you will reconnect automatically. Reloading the host tab ends the room.' : 'Hold tight, the host will let you in. Make sure the host screen is open.'}</p>
      <button class="btn ghost" data-act="leave-confirm">Leave</button></div></div>`
  }
  if (!snap) return ''
  const lv = snap.level
  const me = snap.players[g.id]
  if (key === 'player-lobby') {
    return `<div class="screen phone lobby-phone">
      <div class="panel join-ok">
        <div class="kicker">You're in · Room ${esc(snap.code)}</div>
        <h1>Hi ${esc(me?.name || g.name)}! 👋</h1>
        <p class="hint">Waiting for the host to start. Keep this tab open — your seat is saved if your screen locks.</p>
        <div id="p-crew" class="crew">${crewHTML(snap)}</div>
        <div class="mini-how">
          <div><b>1</b><span>Pick a station. Each spot has a capacity.</span></div>
          <div><b>2</b><span>Follow the flow: Storage → Prep → Cooking → Service.</span></div>
          <div><b>3</b><span>Wash dirty tools at Cleaning before you run out.</span></div>
        </div>
        <button class="btn ghost" data-act="leave-confirm">Leave room</button>
      </div>
      ${shopHTML(snap)}
    </div>`
  }
  if (key === 'player-levelComplete' || key === 'player-failed' || key === 'player-finished') {
    return buildPlayerResult(snap, key)
  }
  if (key === 'player-playing') {
    const p = me || { name: g.name, color: '#e4572e' }
    return `
    <div class="screen phone playing">
      <header class="p-head">
        <span class="who"><i class="dot" style="--c:${p.color}"></i><b>${esc(p.name)}</b></span>
        <span class="p-title">L${snap.levelIndex + 1} · ${esc(lv.name)}</span>
        <span class="cash-chip"><span aria-hidden="true">💵</span><b data-live="cash">$${snap.cash || 0}</b></span>
        <span class="timer-chip" data-live="timer">–</span>
        <button class="btn small pause-open-btn" data-act="pause">⏸ Pause</button>
      </header>
      <div class="phone-top">
        <section class="panel tickets-panel">
          <div class="panel-title"><span>Customer orders</span><span class="muted" data-live="queue"></span></div>
          <div id="p-tickets" class="tickets strip">${ticketsHTML(snap)}</div>
        </section>
        <section class="panel mm-panel">
          <div class="panel-title">Kitchen map</div>
          <div id="p-minimap">${minimapHTML(snap, g.id, false)}</div>
        </section>
      </div>
      <section id="p-alerts" class="p-alerts">${readyAlertsHTML(snap)}</section>
      <section id="p-passes"></section>
      <section class="phone-stage">
        <div id="p-scene-bg" class="stage-bg">${stationSceneHTML(lv, me?.station, true)}</div>
        <div class="stage-shade" aria-hidden="true"></div>
        <div class="stage-controls">
          <section id="p-hands"></section>
          <section id="p-actions"></section>
        </div>
      </section>
    </div>`
  }
  return ''
}

function buildPlayerResult(snap, key) {
  const r = snap.results || {}
  if (key === 'player-finished') {
    return `<div class="screen phone center-screen result-phone">
      ${resultShellHTML(snap, `<div class="panel result-card win">
        <div class="stars">🏆</div>
        <div class="kicker">All levels cleared</div>
        <h1>Service complete!</h1>
        ${shelfHTML(snap)}
        <div class="final-score"><b>${snap.totalScore}</b><span>total points</span></div>
        <div class="wallet big-wallet"><span>💵</span><b>$${snap.cash || 0}</b><span>in the till</span></div>
        <p class="hint">Waiting for the host to choose what's next…</p>
      </div>`)}
    </div>`
  }
  if (key === 'player-levelComplete') {
    return `<div class="screen phone center-screen result-phone">
      ${resultShellHTML(snap, `<div class="panel result-card">
        <div class="stars">${resultStars(r.stars || 1)}</div>
        <div class="kicker">Level ${snap.levelIndex + 1} cleared</div>
        <h1>Orders up! 🎉</h1>
        ${shelfHTML(snap)}
        <div class="stat-grid">
          <div><b>${r.served}/${r.quota}</b><span>served</span></div>
          <div><b>${r.walkouts}</b><span>walked out</span></div>
          <div><b>+$${r.tipsEarned || 0}</b><span>tips</span></div>
          <div><b>+$${r.cashEarned || 0}</b><span>cash earned</span></div>
          <div><b>${r.totalScore}</b><span>level score</span></div>
          <div><b>$${snap.cash || 0}</b><span>wallet</span></div>
        </div>
        <p class="hint">Waiting for the host to retry or start the next level…</p>
      </div>`)}
    </div>`
  }
  return `<div class="screen phone center-screen result-phone">
    ${resultShellHTML(snap, `<div class="panel result-card fail">
      <div class="stars fail-mark">💥</div>
      <div class="kicker">Level ${snap.levelIndex + 1} not cleared</div>
      <h1>Kitchen chaos!</h1>
      <p class="hint">${esc(r.text || G.FAIL_TEXT[r.reason] || 'The shift did not make it.')}</p>
      ${shelfHTML(snap)}
      <div class="stat-grid">
        <div><b>${r.served}/${r.quota}</b><span>served</span></div>
        <div><b>${r.walkouts}</b><span>walked out</span></div>
        <div><b>+$${r.cashEarned || 0}</b><span>cash earned</span></div>
        <div><b>$${snap.cash || 0}</b><span>wallet</span></div>
      </div>
      <p class="hint">Waiting for the host to retry or return to the lobby…</p>
    </div>`)}
  </div>`
}

function updatePlayerPlaying(snap, g) {
  const p = snap.players[g.id]
  preloadScenes(snap.level, true)
  patch($('#p-minimap'), minimapHTML(snap, g.id, false))
  patch($('#p-alerts'), readyAlertsHTML(snap))
  patch($('#p-tickets'), ticketsHTML(snap))
  if (!p) {
    patchScene($('#p-scene-bg'), null, null, true)
    patch($('#p-hands'), '')
    patch($('#p-passes'), '')
    patch($('#p-actions'), `<div class="panel action-panel"><p class="hint">Rejoining the kitchen… your spot will come back in a moment.</p></div>`)
    updateLive(app, snap, g.id)
    return
  }
  refreshChefParts(snap, 'p')
  updateLive(app, snap, g.id)
}

/* ------------------------------------------------------------------ */
/* controller parts (shared by phone and host chef card)               */
/* ------------------------------------------------------------------ */

function refreshChefParts(snap, prefix) {
  const myId = prefix === 'host' ? snap.hostId : (guest ? guest.id : '')
  const p = snap.players[myId]
  const parts = controllerParts(snap, myId, prefix)
  patchScene($('#' + (prefix === 'p' ? 'p-scene-bg' : 'host-bg')), snap.level, p?.station, prefix === 'p')
  patch($('#' + prefix + '-hands'), parts.hands)
  patch($('#' + prefix + '-actions'), parts.actions)
  if (prefix === 'p') {
    patch($('#p-passes'), p ? incomingPassesHTML(snap, p) : '')
  }
}

function controllerParts(snap, myId, prefix = 'host') {
  const p = snap.players[myId]
  if (!p) return { stations: '', hands: '', actions: '' }
  return {
    stations: stationsHTML(snap, p),
    hands: handsHTML(snap, p),
    actions: actionsHTML(snap, p, prefix !== 'p')
  }
}

function stationsHTML(snap, p) {
  const lv = snap.level
  return lv.stations.map(st => {
    const here = snap.order.filter(id => snap.players[id]?.connected && snap.players[id].station === st.id)
    const cur = p.station === st.id
    const cap = G.stationCap(snap, st)
    const full = !cur && here.length >= cap
    return `
      <button class="loc-btn ${cur ? 'active' : ''} ${full ? 'full' : ''}" data-act="move" data-station="${st.id}" ${full || p.busy ? 'disabled' : ''}>
        <span class="loc-ico">${st.icon}</span>
        <span class="loc-name">${esc(st.name)}</span>
        <span class="loc-cap">${cur ? 'You are here' : full ? 'Full' : `${here.length}/${cap}`}</span>
      </button>`
  }).join('')
}

function closePassPicker() {
  const el = document.getElementById('pass-sheet')
  if (!el) return
  if (el._onKey) document.removeEventListener('keydown', el._onKey)
  el.remove()
}

function openPassPicker() {
  closePassPicker()
  const snap = mode === 'player' ? guest?.snap : host ? G.makeSnapshot(host.state) : null
  const myId = mode === 'player' ? guest?.id : host?.id
  const p = snap?.players?.[myId]
  if (!p || !p.held || !snap.level) return
  const targets = passTargets(snap, p)
  const el = document.createElement('div')
  el.id = 'pass-sheet'
  el.setAttribute('role', 'dialog')
  el.setAttribute('aria-label', 'Pass item to another station')
  const buttons = targets.map(st => {
    const who = snap.order
      .filter(id => id !== myId && snap.players[id]?.connected && snap.players[id].station === st.id)
      .map(id => snap.players[id].name)
    return `
      <button class="pass-target" data-pass-to="${st.id}">
        <span class="loc-ico">${st.icon}</span>
        <span class="pass-target-info"><b>${esc(st.name)}</b><small>${esc(who.join(', '))}</small></span>
        <span class="pass-target-go">Pass →</span>
      </button>`
  }).join('')
  el.innerHTML = `
    <div class="pass-sheet-card panel">
      <div class="kicker">Pass item</div>
      <h3>Who gets your ${p.held.icons.join(' ')} ${esc(p.held.name)}?</h3>
      <p class="hint">Choose a station. A chef there has to accept before it leaves your hands.</p>
      <div class="pass-targets">${buttons || '<p class="hint">No chef is at another station right now.</p>'}</div>
      <button class="btn ghost" data-pass-close>Cancel</button>
    </div>`
  const onKey = e => { if (e.key === 'Escape') close() }
  el._onKey = onKey
  function close() { el.remove(); document.removeEventListener('keydown', onKey) }
  el.addEventListener('click', e => {
    if (e.target.closest('[data-pass-close]') || e.target === el) { close(); return }
    const btn = e.target.closest('[data-pass-to]')
    if (!btn) return
    const to = btn.dataset.passTo
    close()
    dispatchChefAction('pass', { to })
  })
  document.addEventListener('keydown', onKey)
  document.body.appendChild(el)
}

function passTargets(snap, p) {
  if (!p || !snap?.level) return []
  return snap.level.stations.filter(st => st.id !== p.station &&
    snap.order.some(id => id !== p.id && snap.players[id]?.connected && snap.players[id].station === st.id))
}

function incomingPassesHTML(snap, p) {
  const list = (snap.passes || []).filter(x => x.to === p.station && x.from !== p.id && x.item)
  if (!list.length) return ''
  const lv = snap.level
  const canAccept = !p.busy && !p.held && p.connected
  const why = p.busy ? 'Finish washing first.' : p.held ? 'Hands full — drop or pass your item first.' : ''
  const offers = list.map(x => {
    const from = snap.players[x.from]
    return `
      <div class="pass-offer" data-pass-offer="${x.id}">
        <div class="pass-offer-title"><i class="dot" style="--c:${from?.color || '#e4572e'}"></i><b>${esc(from?.name || 'Chef')}</b> wants to pass you</div>
        <div class="held pass-held">
          <span class="held-icons">${x.item.icons.map(i => `<span>${i}</span>`).join('')}</span>
          <span class="held-name">${esc(x.item.name)}</span>
          ${heldStatusHTML(lv, x.item)}
        </div>
        <div class="pass-offer-btns">
          <button class="btn primary" data-act="pass-accept" data-pass="${x.id}" ${canAccept ? '' : 'disabled'}>Accept</button>
          <button class="btn ghost" data-act="pass-decline" data-pass="${x.id}">Decline</button>
        </div>
        ${why && !canAccept ? `<p class="hint">${esc(why)}</p>` : ''}
      </div>`
  }).join('')
  return `<div class="panel action-panel pass-incoming"><h3>🤝 Pass for you</h3>${offers}</div>`
}

function handsHTML(snap, p) {
  const lv = snap.level
  if (p.busy) {
    return `
      <div class="hands busy">
        <div class="hands-main">
          <span class="hands-label">Working…</span>
          <div class="busy-line"><span class="busy-text">${esc(p.busy.label)}…</span></div>
        </div>
      </div>`
  }
  if (!p.held) {
    return `<div class="hands empty"><span class="hands-label">Empty hands</span><span class="hands-hint">Collect a base at Storage</span></div>`
  }
  const h = p.held
  const heldInfo = `
    <span class="hands-label">In your hands</span>
    <div class="held">
      <span class="held-icons">${h.icons.map(x => `<span>${x}</span>`).join('')}</span>
      <span class="held-name">${esc(h.name)}</span>
      ${heldStatusHTML(lv, h)}
    </div>`
  const outgoing = (snap.passes || []).find(x => x.from === p.id)
  if (outgoing) {
    const to = lv.stations.find(st => st.id === outgoing.to)
    return `
      <div class="hands pass-pending">
        <div class="hands-main">
          ${heldInfo}
          <div class="pass-line">⏳ Offering to <b>${esc(to?.name || 'station')}</b> · waiting for a chef to accept <span class="pass-ttl">${Math.ceil(outgoing.left / 1000)}s</span></div>
        </div>
        <button class="btn small ghost" data-act="pass-cancel">Cancel pass</button>
      </div>`
  }
  const targets = passTargets(snap, p)
  return `
    <div class="hands">
      <div class="hands-main">${heldInfo}</div>
      <div class="hands-btns">
        <button class="btn small pass-btn" data-act="pass-open" ${targets.length ? '' : 'disabled'} title="${targets.length ? 'Pass this item to another station' : 'No chef at another station to pass to'}">Pass</button>
        <button class="btn small ghost" data-act="drop">Drop</button>
      </div>
    </div>`
}

function busyCardHTML(p) {
  return `
    <div class="panel action-panel">
      <h3>🧽 Working</h3>
      <p class="hint">${esc(p.busy.label)}…</p>
      <div class="bar big-bar"><i class="bar-fill" data-busy-fill="${p.id}"></i></div>
      <div class="busy-big"><b data-busy-time="${p.id}"></b></div>
    </div>`
}

function actionShell(title, body, extraClass = '') {
  return `<div class="panel action-panel ${extraClass}"><h3>${title}</h3>${body}</div>`
}

function actionsHTML(snap, p, showPasses = true) {
  const lv = snap.level
  if (!p.connected) {
    return actionShell('👋 Offline', `<p class="hint">Reconnecting you to the kitchen…</p>`)
  }
  const passCards = showPasses ? incomingPassesHTML(snap, p) : ''
  if (p.busy) return passCards + busyCardHTML(p)
  if (!p.station) {
    return passCards + actionShell('🚪 You are in the hallway', `<p class="hint">You are off station for now. Tap a station on the map when you want to jump back in.</p>`)
  }
  const st = lv.stations.find(s => s.id === p.station)
  if (!st) return passCards + actionShell('Pick a station', `<p class="hint">Choose where to work above.</p>`)
  let base = ''
  switch (p.station) {
    case 'storage': base = storageHTML(snap, p); break
    case 'prep': base = prepHTML(snap, p); break
    case 'cook': base = cookHTML(snap, p); break
    case 'finish': base = finishHTML(snap, p); break
    case 'service': base = serviceHTML(snap, p); break
    case 'cleaning': base = cleaningHTML(snap, p); break
    default: base = actionShell(esc(st.name), '')
  }
  return passCards + base
}

function storageHTML(snap, p) {
  const lv = snap.level
  const btns = lv.baseDefs.map(b => `
    <button class="btn big action" data-act="takeBase" data-id="${b.id}" ${p.busy ? 'disabled' : ''}>
      <span class="btn-ico">${b.icon}</span> Take ${esc(b.name)}
    </button>`).join('')
  return actionShell(`📦 Storage`, `
    <p class="hint">Grab a base and carry it to Prep.${p.held ? ' This replaces what you are holding.' : ''}</p>
    <div class="btn-grid">${btns}</div>`)
}

function prepHTML(snap, p) {
  const lv = snap.level
  const tools = snap.tools.prep
  const toolRow = `
    <div class="tool-inline ${tools.clean === 0 ? 'warn-row' : ''}">
      <span class="tool-label">Clean prep tools</span>${pipsHTML(tools.clean, tools.dirty)}
      <span class="tool-num">${tools.clean} left${tools.dirty ? ` · ${tools.dirty} dirty` : ''}</span>
    </div>
    ${tools.clean === 0 ? `<p class="warn">🧽 No clean prep tools! Someone has to wash them at Cleaning.</p>` : ''}`
  if (!p.held) {
    return actionShell(`🥄 Prep`, `${toolRow}<p class="hint">Bring a base from Storage first — it is sitting on the shelf at the top left of the map.</p>`)
  }
  if (!lv.noCook && p.held.cooked) {
    return actionShell(`🥄 Prep`, `${toolRow}<p class="hint">That is already ${esc(lv.cookedWord.toLowerCase())}. Take it to ${lv.finishDefs.length ? esc(lv.finishName) + ' or ' : ''}Service.</p>`)
  }
  if (p.held.finish) {
    return actionShell(`🥄 Prep`, `${toolRow}<p class="hint">That one is finished — take it to Service.</p>`)
  }
  const groups = []
  for (const d of lv.addDefs) if (!groups.includes(d.group)) groups.push(d.group)
  const groupBlocks = groups.map(group => {
    const defs = lv.addDefs.filter(d => d.group === group)
    const used = p.held.adds.filter(id => defs.some(d => d.id === id)).length
    const max = lv.groupMax[group] ?? 99
    const full = used >= max
    const btns = defs.map(d => {
      const has = p.held.adds.includes(d.id)
      const disabled = full || has || tools.clean <= 0
      return `<button class="btn action ${has ? 'chosen' : ''}" data-act="add" data-id="${d.id}" ${disabled ? 'disabled' : ''}>
        <span class="btn-ico">${d.icon}</span> ${esc(d.name)}${has ? ' ✓' : ''}
      </button>`
    }).join('')
    return `
      <div class="ing-group">
        <div class="ing-head"><span>${esc(lv.groupLabels[group] || group)}</span><span class="muted">${used}/${max}</span></div>
        <div class="btn-grid">${btns}</div>
      </div>`
  }).join('')
  const missing = G.missingGroups(lv, p.held)
  return actionShell(`🥄 Prep`, `
    ${toolRow}
    <div class="current-build"><span class="muted">Building</span> <b>${p.held.icons.join(' ')} ${esc(p.held.name)}</b></div>
    ${groupBlocks}
    ${missing.length
      ? `<p class="hint">Still needed: <b>${esc(missing.join(' and '))}</b></p>`
      : lv.noCook
        ? `<p class="ok-line">✓ Ready to serve — take it to Service.</p>`
        : `<p class="ok-line">✓ Ready for the ${esc(lv.cookName)}</p>`}`)
}

function cookHTML(snap, p) {
  const lv = snap.level
  const slotCards = snap.slots.map((slot, i) => {
    if (!slot) {
      return `<div class="slot empty"><span class="slot-num">${i + 1}</span><span class="slot-status">Empty slot</span></div>`
    }
    const icons = slot.item.icons.map(x => `<span>${x}</span>`).join('')
    if (slot.state === 'cooking') {
      return `
        <div class="slot cooking">
          <span class="slot-num">${i + 1}</span>
          <div class="slot-item"><span class="slot-icons">${icons}</span><span class="slot-name">${esc(slot.item.name)}</span></div>
          <div class="bar"><i class="bar-fill" data-slot-fill="${i}"></i></div>
          <div class="slot-status" data-slot-status="${i}"></div>
        </div>`
    }
    if (slot.state === 'ready') {
      const ready = p.held ? '<span class="muted">Hands full</span>' : ''
      return `
        <div class="slot ready">
          <span class="slot-num">${i + 1}</span>
          <div class="slot-item"><span class="slot-icons">${icons}</span><span class="slot-name">${esc(slot.item.name)}</span></div>
          <div class="bar"><i class="bar-fill" data-slot-fill="${i}"></i></div>
          <div class="slot-status" data-slot-status="${i}"></div>
          <button class="btn primary" data-act="take" data-slot="${i}" ${p.held || p.busy ? 'disabled' : ''}>Take ${esc(lv.cookedWord)} ${esc(slot.item.name)}</button>
          ${ready}
        </div>`
    }
    return `
      <div class="slot burnt">
        <span class="slot-num">${i + 1}</span>
        <div class="slot-item"><span class="slot-icons">${icons}</span><span class="slot-name">${esc(slot.item.name)}</span></div>
        <div class="slot-status">Burnt! 🔥</div>
        <button class="btn" data-act="clearSlot" data-slot="${i}" ${p.busy ? 'disabled' : ''}>Scrape & toss</button>
      </div>`
  }).join('')

  let placeArea = ''
  const emptySlot = snap.slots.some(s => !s)
  if (p.held && !p.held.cooked) {
    const missing = G.missingGroups(lv, p.held)
    if (missing.length) {
      placeArea = `<p class="warn">Not ready — still needs <b>${esc(missing.join(' and '))}</b> from Prep.</p>`
    } else if (!emptySlot) {
      placeArea = `<p class="warn">${esc(lv.cookName)} is full. Wait for a slot to free up, or scrape a burnt one.</p>`
    } else {
      placeArea = `<button class="btn primary big action" data-act="place" ${p.busy ? 'disabled' : ''}>
        <span class="btn-ico">${lv.cookIcon}</span> ${esc(lv.cookVerb)} ${p.held.icons.join(' ')} ${esc(p.held.name)}
      </button>`
    }
  } else if (p.held && p.held.cooked) {
    placeArea = `<p class="ok-line">Already ${esc(lv.cookedWord.toLowerCase())} — take it to ${lv.finishDefs.length ? 'Finish or ' : ''}Service.</p>`
  } else {
    placeArea = `<p class="hint">Bring an unprepared dish from Prep to put in the ${esc(lv.cookName)}.</p>`
  }
  return actionShell(`${lv.cookIcon} ${esc(lv.cookName)}`, `
    ${placeArea}
    <div class="slot-cards">${slotCards}</div>
    <p class="hint">${esc(lv.cookProgress)} takes ${fmtSec(lv.cookTimeMs)}. Leave it too long and it burns.</p>`)
}

function finishHTML(snap, p) {
  const lv = snap.level
  const defs = lv.finishDefs || []
  if (!defs.length) return actionShell(`${lv.finishIcon} Finish`, `<p class="hint">Nothing to finish on this menu.</p>`)
  if (!p.held) {
    return actionShell(`${lv.finishIcon} ${esc(lv.finishName)}`, `<p class="hint">Bring a ${esc(lv.cookedWord.toLowerCase())} dish from the ${esc(lv.cookName)} for a dip. Not every order needs one.</p>`)
  }
  if (!p.held.cooked) {
    return actionShell(`${lv.finishIcon} ${esc(lv.finishName)}`, `<p class="hint">${esc(lv.cookVerb)} it in the ${esc(lv.cookName)} first.</p>`)
  }
  if (p.held.finish) {
    return actionShell(`${lv.finishIcon} ${esc(lv.finishName)}`, `<p class="hint">Already finished with ${esc(p.held.name)}. Take it to Service.</p>`)
  }
  const btns = defs.map(d => `
    <button class="btn big action" data-act="finish" data-id="${d.id}" ${p.busy ? 'disabled' : ''}>
      <span class="btn-ico">${d.icon}</span> Add ${esc(d.name)}
    </button>`).join('')
  return actionShell(`${lv.finishIcon} ${esc(lv.finishName)}`, `
    <p class="hint">Current dish: <b>${p.held.icons.join(' ')} ${esc(p.held.name)}</b></p>
    <p class="hint">Only add a dip if the order asks for it. Otherwise head straight to Service.</p>
    <div class="btn-grid">${btns}</div>`)
}

function serviceHTML(snap, p) {
  const lv = snap.level
  const tools = snap.tools.service
  const toolRow = `
    <div class="tool-inline ${tools.clean === 0 ? 'warn-row' : ''}">
      <span class="tool-label">Clean plates & spoons</span>${pipsHTML(tools.clean, tools.dirty)}
      <span class="tool-num">${tools.clean} left${tools.dirty ? ` · ${tools.dirty} dirty` : ''}</span>
    </div>
    ${tools.clean === 0 ? `<p class="warn">🧽 No clean plates! Someone has to wash dishes at Cleaning.</p>` : ''}`
  if (!snap.orders.length) {
    return actionShell(`🛎️ Service`, `${toolRow}<p class="hint">No customers waiting right now.${snap.queueLen > 0 ? ' More are on their way.' : ''}</p>`)
  }
  const list = [...snap.orders].sort((a, b) => a.id - b.id).map(o => {
    const match = p.held && G.heldMatchesRecipe(p.held, o.recipe)
    let cta = ''
    if (match) {
      if (tools.clean > 0) {
        cta = `<button class="btn primary big serve-btn" data-act="serve" data-order="${o.id}" ${p.busy ? 'disabled' : ''}>Serve ${o.customer} →</button>`
      } else {
        cta = `<button class="btn big" disabled>No clean plates</button>`
      }
    }
    return `
      <div class="order-card ${match ? 'match' : ''}">
        <div class="order-top">
          <span class="customer big">${o.customer}</span>
          <span class="ticket-icons">${o.recipe.icons.map(x => `<span>${x}</span>`).join('')}</span>
        </div>
        <div class="order-name">${esc(o.recipe.name)}</div>
        <div class="bar" data-patience="${o.id}"><i class="bar-fill"></i></div>
        ${cta}
      </div>`
  }).join('')
  const ready = heldReady(lv, p.held)
  const notCooked = p.held && !ready && !lv.noCook ? `<p class="hint">Your dish is not ${esc(lv.cookedWord.toLowerCase())} yet.</p>` : ''
  const notBuilt = p.held && !ready && lv.noCook
    ? `<p class="hint">Not ready yet — add <b>${esc(G.missingGroups(lv, p.held).join(' and '))}</b> at Prep.</p>` : ''
  const noMatch = p.held && ready && !snap.orders.some(o => G.heldMatchesRecipe(p.held, o.recipe))
    ? `<p class="hint">Nobody ordered <b>${esc(p.held.name)}</b> right now. Check the tickets, or drop it with the Drop button above.</p>` : ''
  return actionShell(`🛎️ Service`, `${toolRow}${notCooked}${notBuilt}${noMatch}<div class="order-list">${list}</div>`)
}

function cleaningHTML(snap, p) {
  const lv = snap.level
  const rows = [
    { key: 'prep', label: 'Prep tools', icon: '🥄' },
    { key: 'service', label: 'Plates & spoons', icon: '🍽️' }
  ].map(r => {
    const t = snap.tools[r.key]
    const can = t.dirty > 0 && !p.busy
    return `
      <div class="wash-row">
        <div class="wash-info">
          <b>${r.icon} ${r.label}</b>
          <span class="wash-detail">${t.clean} clean · ${t.dirty} dirty</span>
          ${pipsHTML(t.clean, t.dirty, 8)}
        </div>
        <button class="btn ${t.dirty > 0 ? 'primary' : ''}" data-act="wash" data-target="${r.key}" ${can ? '' : 'disabled'}>
          ${t.dirty > 0 ? `Wash ${t.dirty} · ${fmtSec(lv.washMs)}` : 'All clean'}
        </button>
      </div>`
  }).join('')
  return actionShell(`🧽 Cleaning`, `
    <p class="hint">Washing frees every dirty tool for that station. You cannot move while washing.</p>
    <div class="wash-list">${rows}</div>`)
}

/* ------------------------------------------------------------------ */
/* live values (bars, timers)                                          */
/* ------------------------------------------------------------------ */

function updateLive(root, snap, myId) {
  if (!root) return
  const lv = snap.level
  root.querySelectorAll('[data-live="timer"]').forEach(el => {
    const t = fmtTime(snap.timeLeft)
    if (el.textContent !== t) el.textContent = t
    el.classList.toggle('urgent', snap.timeLeft <= 20000)
  })
  const setTxt = (name, val) => root.querySelectorAll(`[data-live="${name}"]`).forEach(el => { if (el.textContent !== String(val)) el.textContent = String(val) })
  setTxt('cash', `$${snap.cash || 0}`)
  setTxt('wallet', `$${snap.cash || 0}`)
  setTxt('score', snap.levelScore)
  setTxt('served', snap.served)
  setTxt('quota', lv ? lv.quota : 0)
  setTxt('walkouts', snap.walkouts)
  setTxt('streak', snap.streak)
  setTxt('queue', snap.queueLen > 0 ? `· ${snap.queueLen} more on the way` : '· last customers')

  root.querySelectorAll('[data-patience]').forEach(bar => {
    const id = Number(bar.dataset.patience)
    const o = snap.orders.find(x => x.id === id)
    if (!o) return
    const f = Math.max(0, Math.min(1, o.patienceLeft / o.patienceTotal))
    const fill = bar.querySelector('.bar-fill')
    if (fill) fill.style.width = clampPct(f) + '%'
    bar.classList.toggle('urgent', f < 0.25)
    bar.classList.toggle('mid', f >= 0.25 && f < 0.55)
  })

  root.querySelectorAll('[data-slot-fill]').forEach(el => {
    const i = Number(el.dataset.slotFill)
    const slot = snap.slots[i]
    if (!slot || !lv) return
    const f = slot.state === 'cooking'
      ? 1 - slot.cookLeft / lv.cookTimeMs
      : slot.burnLeft / lv.holdTimeMs
    el.style.width = clampPct(Math.max(0, Math.min(1, f))) + '%'
  })
  root.querySelectorAll('[data-burn-left]').forEach(el => {
    const i = Number(el.dataset.burnLeft)
    const slot = snap.slots[i]
    if (!slot || slot.state !== 'ready') return
    const text = `burns in ${fmtSec(slot.burnLeft)}`
    if (el.textContent !== text) el.textContent = text
    const card = el.closest('.cook-alert')
    if (card) card.classList.toggle('urgent', slot.burnLeft <= 3500)
  })
  root.querySelectorAll('[data-slot-status]').forEach(el => {
    const i = Number(el.dataset.slotStatus)
    const slot = snap.slots[i]
    if (!slot || !lv) return
    let text = ''
    if (slot.state === 'cooking') text = `${lv.cookProgress}… ${fmtSec(slot.cookLeft)}`
    else if (slot.state === 'ready') text = `Ready! burns in ${fmtSec(slot.burnLeft)}`
    else if (slot.state === 'burnt') text = 'Burnt! 🔥'
    if (el.textContent !== text) el.textContent = text
  })

  const p = myId ? snap.players[myId] : null
  root.querySelectorAll('[data-busy-fill]').forEach(el => {
    const pid = el.dataset.busyFill
    const bp = snap.players[pid]
    const busy = bp && bp.busy
    if (!busy) return
    const f = 1 - busy.left / busy.total
    el.style.width = clampPct(Math.max(0, Math.min(1, f))) + '%'
  })
  root.querySelectorAll('[data-busy-time]').forEach(el => {
    const pid = el.dataset.busyTime
    const bp = snap.players[pid]
    const text = bp && bp.busy ? fmtSec(bp.busy.left) : ''
    if (el.textContent !== text) el.textContent = text
  })
}

function maybeSound(snap) {
  if (!snap) return
  const seq = snap.eventSeq || 0
  if (ui.lastEventSeq === -1) { ui.lastEventSeq = seq; return }
  if (seq <= ui.lastEventSeq) return
  ui.lastEventSeq = seq
  const ev = snap.lastEvent
  if (!ev || !ev.type) return
  sfx(ev.type)
  const myId = mode === 'player' ? guest?.id : (mode === 'host' ? host?.id : '')
  if (!myId) return
  const myP = snap.players?.[myId]
  const nameOf = id => snap.players?.[id]?.name || 'Chef'
  if (ev.type === 'passSent' && ev.by !== myId && myP && myP.station === ev.to) {
    toast(`${nameOf(ev.by)} wants to pass you ${ev.itemName} — accept or decline.`)
  } else if (ev.type === 'passAccepted') {
    if (ev.from === myId) toast(`${nameOf(ev.by)} accepted your ${ev.itemName} pass ✓`)
    else if (ev.by === myId) toast(`You accepted ${nameOf(ev.from)}'s ${ev.itemName} ✓`)
  } else if (ev.type === 'passDeclined' && ev.from === myId) {
    toast(`${nameOf(ev.by)} declined the ${ev.itemName} pass.`)
  } else if (ev.type === 'passExpired' && ev.from === myId) {
    toast('Pass expired — nobody accepted in time.')
  } else if (ev.type === 'bought') {
    toast(`${ev.icon || '🛍️'} ${ev.name} is now on the kitchen shelf!`)
  } else if (ev.type === 'served' && ev.by === myId) {
    const tipTxt = ev.cashTip > 0 ? ` · +$${ev.cashTip} tip` : ' · no tip'
    toast(`Order served · +$${ev.cashPay || G.CASH_BASE}${tipTxt}`)
  } else if (ev.type === 'ready') {
    const dish = ev.itemName || 'Food'
    const where = snap.level?.cookName ? ` in the ${snap.level.cookName}` : ''
    toast(`🔔 ${dish} is ready${where}! Take it before it burns.`)
    try { if (navigator.vibrate) navigator.vibrate([140, 70, 140]) } catch (e) {}
  }
}

/* ------------------------------------------------------------------ */
/* actions                                                             */
/* ------------------------------------------------------------------ */

function handleAction(act, el) {
  unlockAudio()
  const ds = el.dataset
  switch (act) {
    case 'host-room': {
      const nameEl = $('#name')
      if (nameEl) ui.name = nameEl.value.trim() || ui.name
      closeScanner()
      createHostRoom()
      break
    }
    case 'join-room': {
      const nameEl = $('#name'); const codeEl = $('#code')
      const name = (nameEl && nameEl.value.trim()) || ui.name || 'Chef'
      const code = (codeEl && codeEl.value.trim().toUpperCase()) || ''
      if (code.length < 4) { toast('Enter the room code from the host screen.'); if (codeEl) codeEl.focus(); break }
      ui.name = name
      saveName(name)
      closeScanner()
      joinRoom(code, { name, broker: bootBroker, fixed: bootBroker != null })
      break
    }
    case 'scan-qr': openScanner(); break
    case 'copy-link': {
      if (!host) break
      const url = roomUrl(host.code, host.broker)
      const done = () => toast('Invite link copied ✓')
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(done).catch(() => { window.prompt('Copy this invite link:', url) })
      } else window.prompt('Copy this invite link:', url)
      break
    }
    case 'pause': openPauseMenu(); break
    case 'show-qr': showQrFull(); break
    case 'pass-open': openPassPicker(); break
    case 'toggle-host-plays': hostCommand('toggle-host-plays'); break
    case 'pick-level': hostCommand({ act: 'pick-level', index: Number(ds.index) }); break
    case 'start-level': hostCommand('start-level'); break
    case 'next-level': hostCommand('next-level'); break
    case 'retry-level': hostCommand('retry-level'); break
    case 'play-again': hostCommand('play-again'); break
    case 'host-lobby': hostCommand('host-lobby'); break
    case 'buy':
      if (mode === 'host') hostCommand({ act: 'buy', itemId: ds.item })
      else if (mode === 'player') guestSend({ type: 'buy', itemId: ds.item })
      break
    case 'end-room':
      if (window.confirm('Close the kitchen for everyone?')) endHost(true)
      break
    case 'leave-confirm':
      if (window.confirm('Leave the kitchen?')) leaveRoom()
      break
    default:
      dispatchChefAction(act, ds)
  }
}

function dispatchChefAction(act, ds) {
  let msg = null
  switch (act) {
    case 'move': msg = { type: 'move', station: ds.station }; break
    case 'takeBase': msg = { type: 'takeBase', baseId: ds.id }; break
    case 'add': msg = { type: 'add', addId: ds.id }; break
    case 'finish': msg = { type: 'finish', addId: ds.id }; break
    case 'place': msg = { type: 'place' }; break
    case 'take': msg = { type: 'take', slot: Number(ds.slot) }; break
    case 'clearSlot': msg = { type: 'clearSlot', slot: Number(ds.slot) }; break
    case 'wash': msg = { type: 'wash', target: ds.target }; break
    case 'serve': msg = { type: 'serve', orderId: Number(ds.order) }; break
    case 'drop': msg = { type: 'drop' }; break
    case 'pass': msg = { type: 'pass', to: ds.to }; break
    case 'pass-accept': msg = { type: 'passAccept', passId: Number(ds.pass) }; break
    case 'pass-decline': msg = { type: 'passDecline', passId: Number(ds.pass) }; break
    case 'pass-cancel': msg = { type: 'passCancel' }; break
    default: return
  }
  if (act === 'takeBase') sfx('pickup')
  else if (act === 'add' || act === 'finish') sfx('topping')
  else if (act === 'move') sfx('uiTap')
  if (mode === 'host') hostChefIntent(msg)
  else if (mode === 'player') guestSend(msg)
}

app.addEventListener('click', e => {
  const el = e.target.closest('[data-act]')
  if (!el || el.disabled) return
  handleAction(el.dataset.act, el)
})

app.addEventListener('input', e => {
  const t = e.target
  if (!t || !t.id) return
  if (t.id === 'name') { ui.name = t.value; saveName(t.value) }
  if (t.id === 'code') {
    const v = t.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
    if (t.value !== v) t.value = v
    bootBroker = null
  }
})

app.addEventListener('keydown', e => {
  if (e.key !== 'Enter') return
  const t = e.target
  if (!t || !t.id) return
  if (t.id === 'code') { const b = $('.btn.primary.big'); if (b) b.click() }
  else if (t.id === 'name') { const c = $('#code'); if (c) { const code = c.value.trim(); if (code) handleAction('join-room', c); else c.focus() } }
})

window.addEventListener('beforeunload', () => {
  if (host) { try { host.net.sendEvent({ type: 'ended' }) } catch (e) {} }
})

window.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return
  const q = document.getElementById('qr-full')
  if (q) { q.remove(); document.body.classList.remove('qr-open'); return }
  if (pauseOpen()) closePauseMenu()
})

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */

function boot() {
  const payload = parseJoinPayload(location.href)
  ui.name = loadName()
  if (payload.code) {
    const rec = loadPlayerRecord(payload.code)
    if (rec && rec.id) {
      joinRoom(payload.code, { broker: payload.broker, fixed: payload.broker != null, name: rec.name || ui.name })
      return
    }
  }
  renderHome(payload.code)
}

boot()

// Small debug/testing handle (harmless in production)
window.__orderup = {
  get mode() { return mode },
  get host() { return host },
  get guest() { return guest },
  handleAction: (act, ds = {}) => handleAction(act, { dataset: ds, disabled: false }),
  hostState: () => (host ? host.state : null),
  guestSnap: () => (guest ? guest.snap : null)
}
