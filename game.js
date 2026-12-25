// game.js — pure rules for Order Up! No DOM, no network, safe to unit test.

export const MAX_PLAYERS = 12
export const MAX_SLOTS = 2
export const COLORS = [
  '#e4572e', '#2a9d8f', '#d99a00', '#8e5bd9', '#3d7dd8', '#4f9d45',
  '#d64d8f', '#f28c28', '#2f9fb5', '#9c6644', '#b83b3b', '#188f7e'
]
const CUSTOMERS = ['🧑', '👩', '👨', '👵', '👴', '🧒', '👧', '🧕', '👱', '🧔', '👩‍🦰', '👨‍🦱']

export const CASH_BASE = 8
export const SHOP_ITEMS = [
  { id: 'plant', name: 'Kitchen Plant', icon: '🪴', price: 15, blurb: 'A little green friend for the counter.' },
  { id: 'duck', name: 'Rubber Duck', icon: '🦆', price: 20, blurb: 'Squeaks whenever the service bell rings.' },
  { id: 'spatula', name: 'Golden Spatula', icon: '🥄', price: 30, blurb: 'Shiny and lucky, but only for show.' },
  { id: 'jukebox', name: 'Diner Jukebox', icon: '📻', price: 35, blurb: 'Plays something jazzy for the waiting crowd.' },
  { id: 'disco', name: 'Disco Ball', icon: '🪩', price: 45, blurb: 'Turns prep into a dance floor.' },
  { id: 'cat', name: 'Lucky Cat', icon: '🐱', price: 50, blurb: 'Waves a paw for every happy customer.' },
  { id: 'trophy', name: 'Golden Trophy', icon: '🏆', price: 75, blurb: 'Proof the kitchen can really cook.' }
]

// Tip drops as the customer's patience runs out: quick service earns the most, last-minute orders earn nothing.
export function tipFor(frac) {
  const f = Math.max(0, Math.min(1, Number(frac) || 0))
  if (f >= 0.8) return 6
  if (f >= 0.6) return 4
  if (f >= 0.4) return 2
  if (f >= 0.25) return 1
  return 0
}

const DISCONNECT_MS = 15000
const STALE_MS = 60000
const PASS_TTL_MS = 20000

function cloneBuild(b) {
  return { base: b.base, adds: [...b.adds], finish: b.finish || null, cooked: !!b.cooked }
}

function cap(s) { return s ? s[0].toUpperCase() + s.slice(1) : s }

function sameMultiset(a, b) {
  if (!a || !b || a.length !== b.length) return false
  const x = [...a].sort()
  const y = [...b].sort()
  return x.every((v, i) => v === y[i])
}

function byId(list, id) { return list.find(x => x.id === id) || null }

/* ------------------------------------------------------------------ */
/* ingredients & recipes                                               */
/* ------------------------------------------------------------------ */

function makeIceCreamLevel() {
  const baseDefs = [{ id: 'cone', name: 'Cone', icon: '🍦' }]
  const addDefs = [
    { id: 'vanilla', name: 'Vanilla', icon: '🌼', group: 'flavour' },
    { id: 'chocolate', name: 'Chocolate', icon: '🍫', group: 'flavour' },
    { id: 'strawberry', name: 'Strawberry', icon: '🍓', group: 'flavour' },
    { id: 'sauce', name: 'Choc sauce', icon: '🍯', group: 'topping' },
    { id: 'sprinkles', name: 'Sprinkles', icon: '🌈', group: 'topping' }
  ]
  const recipes = []
  for (const fl of ['vanilla', 'chocolate', 'strawberry']) {
    const f = byId(addDefs, fl)
    recipes.push({
      id: fl, base: 'cone', adds: [fl], finish: null,
      name: `${cap(f.name)} Cone`, icons: ['🍦', f.icon]
    })
    for (const tp of ['sauce', 'sprinkles']) {
      const t = byId(addDefs, tp)
      recipes.push({
        id: `${fl}-${tp}`, base: 'cone', adds: [fl, tp], finish: null,
        name: `${cap(f.name)} Cone + ${t.name}`, icons: ['🍦', f.icon, t.icon]
      })
    }
  }
  recipes.forEach(r => { r.noCook = true })
  return {
    id: 'ice-cream', name: 'Ice Cream Truck', icon: '🍦', tagline: 'Scoop, top, serve.',
    noCook: true, cashBase: 5,
    timeSec: 240, quota: 5, maxActive: 2, spawnGapMs: 5000, patienceSec: 90, maxWalkouts: 5,
    washMs: 1400,
    finishName: 'Finish', finishIcon: '🌿', finishVerb: 'Finish',
    baseDefs, addDefs, finishDefs: [],
    groupMax: { flavour: 1, topping: 1 }, groupMin: { flavour: 1 },
    groupLabels: { flavour: 'Flavour (pick 1)', topping: 'Topping (optional)' },
    cookSlots: 0, prepCap: 1,
    stations: [
      { id: 'storage', name: 'Storage', icon: '📦', cap: 1 },
      { id: 'prep', name: 'Prep', icon: '🥄', cap: 1 },
      { id: 'service', name: 'Service', icon: '🛎️', cap: 1 },
      { id: 'cleaning', name: 'Cleaning', icon: '🧽', cap: 1 }
    ],
    assignOrder: ['storage', 'prep', 'service', 'cleaning'],
    tools: { prep: 4, service: 5 },
    recipes,
    fixedQueue: ['vanilla', 'chocolate', 'strawberry', 'vanilla-sauce', 'chocolate-sprinkles', 'strawberry-sauce'],
    warmup: [],
    tips: [
      'Flow: Storage → Prep → Service. No cooking on the ice cream truck — scoop it, top it, serve it!',
      'Each scoop uses a clean prep tool. When they run out, wash them at Cleaning.',
      'Cones are ready as soon as the order is built. Watch the patience bars!'
    ]
  }
}

function makeToastieLevel() {
  const baseDefs = [{ id: 'bread', name: 'Bread', icon: '🍞' }]
  const addDefs = [
    { id: 'cheese', name: 'Cheese', icon: '🧀', group: 'filling' },
    { id: 'ham', name: 'Ham', icon: '🥓', group: 'filling' },
    { id: 'tomato', name: 'Tomato', icon: '🍅', group: 'filling' },
    { id: 'pickle', name: 'Pickles', icon: '🥒', group: 'filling' }
  ]
  const recipes = []
  const ids = addDefs.map(a => a.id)
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = addDefs[i], b = addDefs[j]
      recipes.push({
        id: `${a.id}-${b.id}`, base: 'bread', adds: [a.id, b.id], finish: null,
        name: `${cap(a.name)} & ${cap(b.name)} Toastie`, icons: ['🍞', a.icon, b.icon]
      })
    }
  }
  const cookName = 'Press'
  return {
    id: 'toasties', name: 'Toastie Truck', icon: '🥪', tagline: 'Two fillings, one hot press, no time to sit.',
    cashBase: 10,
    timeSec: 210, quota: 8, maxActive: 4, spawnGapMs: 4800, patienceSec: 90, maxWalkouts: 4,
    washMs: 2000, cookTimeMs: 4200, holdTimeMs: 10500,
    cookName, cookIcon: '♨️', cookVerb: 'Press', cookProgress: 'Pressing', cookedWord: 'Toasted',
    finishName: 'Finish', finishIcon: '🌿', finishVerb: 'Finish',
    baseDefs, addDefs, finishDefs: [],
    groupMax: { filling: 2 }, groupMin: { filling: 2 },
    groupLabels: { filling: 'Fillings (pick 2)' },
    cookSlots: 2,
    stations: [
      { id: 'storage', name: 'Storage', icon: '📦', cap: 1 },
      { id: 'prep', name: 'Prep', icon: '🔪', cap: 2 },
      { id: 'cook', name: cookName, icon: '♨️', cap: 1 },
      { id: 'service', name: 'Service', icon: '🛎️', cap: 2 },
      { id: 'cleaning', name: 'Cleaning', icon: '🧽', cap: 1 }
    ],
    assignOrder: ['storage', 'prep', 'cook', 'service', 'cleaning'],
    tools: { prep: 4, service: 4 },
    recipes,
    fixedQueue: [],
    warmup: [],
    tips: [
      'Prep is big enough for two chefs now, and Service has two slots.',
      'A toastie needs exactly two fillings before it goes in the Press.',
      'Burnt toasties clog a slot. Scrape them out, then try again.'
    ]
  }
}

function makePizzaLevel() {
  const baseDefs = [{ id: 'dough', name: 'Dough', icon: '🫓' }]
  const addDefs = [
    { id: 'tomato', name: 'Tomato sauce', icon: '🥫', group: 'sauce' },
    { id: 'bbq', name: 'BBQ sauce', icon: '🍯', group: 'sauce' },
    { id: 'mozzarella', name: 'Mozzarella', icon: '🧀', group: 'cheese' },
    { id: 'vegan', name: 'Vegan cheese', icon: '🌱', group: 'cheese' },
    { id: 'pepperoni', name: 'Pepperoni', icon: '🍖', group: 'topping' },
    { id: 'mushroom', name: 'Mushrooms', icon: '🍄', group: 'topping' },
    { id: 'olive', name: 'Olives', icon: '🫒', group: 'topping' },
    { id: 'pepper', name: 'Peppers', icon: '🫑', group: 'topping' }
  ]
  const finishDefs = [
    { id: 'garlic', name: 'Garlic sauce', icon: '🧄', group: 'finish' },
    { id: 'ranch', name: 'Ranch', icon: '🥛', group: 'finish' },
    { id: 'marinara', name: 'Marinara', icon: '🍅', group: 'finish' }
  ]
  const allDefs = [...addDefs, ...finishDefs]
  const ic = id => byId(allDefs, id).icon
  const nm = id => byId(allDefs, id).name
  const defs = [
    ['r1', 'tomato', 'mozzarella', ['pepperoni'], null],
    ['r2', 'tomato', 'mozzarella', ['mushroom'], null],
    ['r3', 'tomato', 'mozzarella', ['pepperoni', 'mushroom'], 'garlic'],
    ['r4', 'tomato', 'mozzarella', ['olive', 'pepper'], null],
    ['r5', 'bbq', 'mozzarella', ['pepperoni', 'olive'], null],
    ['r6', 'bbq', 'vegan', ['mushroom', 'pepper'], 'marinara'],
    ['r7', 'tomato', 'vegan', ['olive'], 'ranch'],
    ['r8', 'tomato', 'mozzarella', [], 'garlic'],
    ['r9', 'bbq', 'mozzarella', ['pepper'], 'marinara'],
    ['r10', 'tomato', 'mozzarella', ['mushroom', 'olive'], null],
    ['r11', 'bbq', 'vegan', [], null],
    ['r12', 'tomato', 'mozzarella', ['pepper', 'pepperoni'], 'ranch']
  ]
  const recipes = defs.map(([id, sauce, cheese, tops, finish]) => {
    const adds = [sauce, cheese, ...tops]
    const prefix = (sauce === 'bbq' ? 'BBQ ' : '') + (cheese === 'vegan' ? 'Vegan ' : '')
    const toppingNames = tops.map(t => cap(nm(t)))
    const core = toppingNames.length ? `${toppingNames.join(' & ')} Pizza` : 'Cheese Pizza'
    const suffix = finish ? ` + ${nm(finish)}` : ''
    return {
      id, base: 'dough', adds, finish,
      name: prefix + core + suffix,
      icons: ['🫓', ic(sauce), ic(cheese), ...tops.map(ic), ...(finish ? [ic(finish)] : [])]
    }
  })
  const cookName = 'Oven'
  return {
    id: 'pizzeria', name: 'Pizza Night', icon: '🍕', tagline: 'Six stations. Twelve recipes. One tiny kitchen.',
    cashBase: 15,
    timeSec: 300, quota: 8, maxActive: 3, spawnGapMs: 4500, patienceSec: 80, maxWalkouts: 4,
    washMs: 1600, cookTimeMs: 4200, holdTimeMs: 14000,
    cookName, cookIcon: '🔥', cookVerb: 'Bake', cookProgress: 'Baking', cookedWord: 'Baked',
    finishName: 'Dipping Sauces', finishIcon: '🥣', finishVerb: 'Dip',
    baseDefs, addDefs, finishDefs,
    groupMax: { sauce: 1, cheese: 1, topping: 2, finish: 1 },
    groupMin: { sauce: 1, cheese: 1 },
    groupLabels: { sauce: 'Sauce (pick 1)', cheese: 'Cheese (pick 1)', topping: 'Toppings (up to 2)', finish: 'Finishing touch (optional)' },
    cookSlots: 2,
    stations: [
      { id: 'storage', name: 'Storage', icon: '📦', cap: 1 },
      { id: 'prep', name: 'Prep', icon: '🔪', cap: 2 },
      { id: 'cook', name: cookName, icon: '🔥', cap: 2 },
      { id: 'finish', name: 'Dipping Sauces', icon: '🥣', cap: 1 },
      { id: 'service', name: 'Service', icon: '🛎️', cap: 2 },
      { id: 'cleaning', name: 'Cleaning', icon: '🧽', cap: 1 }
    ],
    assignOrder: ['storage', 'prep', 'cook', 'service', 'cleaning', 'finish'],
    tools: { prep: 5, service: 6 },
    recipes,
    fixedQueue: [],
    warmup: ['r1', 'r2', 'r4', 'r5', 'r11'],
    tips: [
      'Dipping Sauces: some pizzas get garlic, ranch or marinara after the Oven.',
      'Sauce and cheese go on at Prep, then bake, then dip, then serve.',
      'The Oven has two slots and Dipping Sauces has one. Talk to each other!'
    ]
  }
}

export const LEVELS = [makeIceCreamLevel(), makeToastieLevel(), makePizzaLevel()]

/* ------------------------------------------------------------------ */
/* lookups & matching                                                  */
/* ------------------------------------------------------------------ */

export function stationById(level, id) { return level?.stations.find(s => s.id === id) || null }

// Storage stays single-file. Once there are at least as many connected chefs as
// stations, every other station opens up so nobody is left without a spot.
export function stationCap(state, stationId) {
  const level = state?.level
  const st = typeof stationId === 'object' ? stationId : stationById(level, stationId)
  if (!st) return 0
  if (st.id === 'storage') return 1
  const connected = (state.order || []).filter(id => state.players?.[id]?.connected).length
  const stationCount = level?.stations?.length || 0
  if (stationCount && connected >= stationCount) return Math.max(st.cap, connected)
  return st.cap
}
export function addDefById(level, id) { return byId(level.addDefs, id) }
export function finishDefById(level, id) { return byId(level.finishDefs, id) }
export function baseDefById(level, id) { return byId(level.baseDefs, id) }
function anyDef(level, id) { return addDefById(level, id) || finishDefById(level, id) }

export function findRecipe(level, build) {
  if (!level || !build) return null
  return level.recipes.find(r =>
    r.base === build.base &&
    (r.finish || null) === (build.finish || null) &&
    sameMultiset(r.adds, build.adds)
  ) || null
}

export function buildName(level, build) {
  if (!build) return ''
  const r = findRecipe(level, build)
  if (r) return r.name
  if (!build.finish) {
    const core = level.recipes.find(x => x.base === build.base && x.finish && sameMultiset(x.adds, build.adds))
    if (core) return core.name.split(' + ')[0]
  }
  const base = baseDefById(level, build.base)
  const parts = [cap(base?.name || 'Dish')]
  for (const id of build.adds) {
    const d = anyDef(level, id)
    if (d) parts.push(d.name)
  }
  if (build.finish) {
    const f = finishDefById(level, build.finish)
    if (f) parts.push(f.name)
  }
  return parts.join(' + ')
}

export function buildIcons(level, build) {
  if (!build) return []
  const r = findRecipe(level, build)
  if (r) return r.icons
  const icons = []
  const base = baseDefById(level, build.base)
  if (base) icons.push(base.icon)
  for (const id of build.adds) {
    const d = anyDef(level, id)
    if (d) icons.push(d.icon)
  }
  if (build.finish) {
    const f = finishDefById(level, build.finish)
    if (f) icons.push(f.icon)
  }
  return icons
}

export function heldMatchesRecipe(held, recipe) {
  if (!held || !recipe) return false
  if (!recipe.noCook && !held.cooked) return false
  if (held.base !== recipe.base) return false
  if ((held.finish || null) !== (recipe.finish || null)) return false
  return sameMultiset(held.adds, recipe.adds)
}

export function missingGroups(level, build) {
  const missing = []
  for (const [group, min] of Object.entries(level.groupMin || {})) {
    const count = build.adds.filter(id => {
      const d = addDefById(level, id)
      return d && d.group === group
    }).length
    if (count < min) {
      const label = (level.groupLabels[group] || cap(group)).replace(/\s*\(.*\)\s*$/, '')
      const word = label.toLowerCase().replace(/s$/, '')
      const need = min - count
      missing.push(`${need} more ${word}${need > 1 ? 's' : ''}`)
    }
  }
  return missing
}

function stationLabel(level, id) {
  const s = stationById(level, id)
  return s ? s.name : id
}

/* ------------------------------------------------------------------ */
/* state                                                               */
/* ------------------------------------------------------------------ */

export function newState(hostId, code = '') {
  return {
    code, hostId, hostName: 'Host', hostPlays: true,
    phase: 'lobby',
    levelIndex: 0, selectedLevel: 0, level: null,
    players: {}, order: [],
    totalScore: 0, levelScore: 0,
    cash: 0, levelCash: 0, levelTips: 0, owned: [],
    timeLeft: 0, orders: [], queue: [],
    ordersSpawned: 0, served: 0, walkouts: 0, wasted: 0,
    streak: 0, bestStreak: 0,
    nextSpawnIn: 0, nextOrderId: 1,
    slots: [],
    tools: { prep: { clean: 0, dirty: 0 }, service: { clean: 0, dirty: 0 } },
    results: null, history: [],
    passes: [], nextPassId: 1,
    eventSeq: 0, lastEvent: null,
    startedAt: 0, endedReason: ''
  }
}

export function addPlayer(state, id, name, isHost = false) {
  const cleanName = String(name || 'Chef').trim().slice(0, 18) || 'Chef'
  const existing = state.players[id]
  if (existing) {
    existing.name = cleanName
    existing.connected = true
    existing.lastSeen = Date.now()
    if (isHost) existing.isHost = true
    return { ok: true, player: existing, returning: true }
  }
  if (state.order.length >= MAX_PLAYERS) return { ok: false, full: true }
  const used = new Set(state.order.map(pid => state.players[pid]?.color))
  const color = COLORS.find(c => !used.has(c)) || COLORS[state.order.length % COLORS.length]
  const p = {
    id, name: cleanName, color, isHost: !!isHost,
    station: null, held: null, busy: null,
    connected: true, lastSeen: Date.now(), joinedAt: Date.now()
  }
  state.players[id] = p
  state.order.push(id)
  if (state.phase === 'playing') p.station = findFreeStation(state)
  return { ok: true, player: p }
}

export function removePlayer(state, id) {
  if (!state.players[id]) return
  delete state.players[id]
  state.order = state.order.filter(x => x !== id)
  if (Array.isArray(state.passes)) state.passes = state.passes.filter(x => x.from !== id)
}

export function touchPlayer(state, id, now = Date.now()) {
  const p = state.players[id]
  if (p) p.lastSeen = now
}

export function prunePresence(state, now = Date.now()) {
  const removed = []
  for (const id of [...state.order]) {
    const p = state.players[id]
    if (!p || p.isHost || id === state.hostId) continue
    if (p.connected && now - p.lastSeen > DISCONNECT_MS) {
      p.connected = false
      p.station = null
      p.held = null
      p.busy = null
      if (Array.isArray(state.passes)) state.passes = state.passes.filter(x => x.from !== id)
    } else if (!p.connected && now - p.lastSeen > STALE_MS) {
      removePlayer(state, id)
      removed.push(id)
    }
  }
  return removed
}

export function setHostPlays(state, on) {
  if (state.phase !== 'lobby') return
  state.hostPlays = !!on
  if (on) {
    if (!state.players[state.hostId]) addPlayer(state, state.hostId, state.hostName, true)
    else { state.players[state.hostId].isHost = true; state.players[state.hostId].connected = true }
  } else if (state.players[state.hostId]) {
    removePlayer(state, state.hostId)
  }
}

function findFreeStation(state) {
  if (!state.level) return null
  for (const id of state.level.assignOrder) {
    const st = stationById(state.level, id)
    if (!st) continue
    const count = state.order.filter(pid => state.players[pid]?.station === id).length
    if (count < stationCap(state, st)) return id
  }
  return null
}

function occupied(state, stationId) {
  let n = 0
  for (const id of state.order) if (state.players[id]?.station === stationId) n++
  return n
}

function emit(state, type, extra = {}) {
  state.eventSeq += 1
  state.lastEvent = { type, seq: state.eventSeq, ...extra }
}

function generateQueue(state, level, quota) {
  const out = []
  const usedWarmup = new Set()
  if (level.warmup && level.warmup.length) {
    const pool = [...level.warmup]
    while (out.length < 2 && pool.length) {
      const pick = pool.splice(Math.floor(Math.random() * pool.length), 1)[0]
      if (!usedWarmup.has(pick)) { out.push(pick); usedWarmup.add(pick) }
    }
  }
  let last = ''
  let guard = 0
  while (out.length < quota && guard++ < 500) {
    const prev = out[out.length - 1] || ''
    // avoid three in a row
    const prev2 = out[out.length - 2] || ''
    const options = level.recipes.filter(r => !(r.id === prev && r.id === prev2))
    const pick = options[Math.floor(Math.random() * options.length)]
    if (!pick) break
    out.push(pick.id)
    last = pick.id
  }
  return out
}

export function startLevel(state, index) {
  const idx = Math.max(0, Math.min(LEVELS.length - 1, Number(index) || 0))
  const level = LEVELS[idx]
  const chefs = state.order.filter(id => state.players[id]?.connected)
  if (!chefs.length) return { ok: false, error: 'Add at least one chef first — turn on "Play on this device" or let a phone join.' }
  state.levelIndex = idx
  state.selectedLevel = idx
  state.level = level
  state.phase = 'playing'
  state.timeLeft = level.timeSec * 1000
  state.levelScore = 0
  state.levelCash = 0
  state.levelTips = 0
  state.served = 0
  state.walkouts = 0
  state.wasted = 0
  state.streak = 0
  state.bestStreak = 0
  state.orders = []
  state.ordersSpawned = 0
  state.nextOrderId = 1
  state.nextSpawnIn = 0
  state.startedAt = Date.now()
  state.results = null
  state.endedReason = ''
  state.passes = []
  state.nextPassId = 1
  state.queue = level.fixedQueue.length
    ? level.fixedQueue.slice(0, level.quota)
    : generateQueue(state, level, level.quota)
  state.slots = Array.from({ length: level.cookSlots }, () => null)
  state.tools = {
    prep: { clean: level.tools.prep, dirty: 0 },
    service: { clean: level.tools.service, dirty: 0 }
  }
  // seat chefs around the kitchen (spread one per station once capacity opens)
  const left = {}
  for (const s of level.stations) left[s.id] = stationCap(state, s)
  const connectedCount = state.order.filter(id => state.players[id]?.connected).length
  const spreadSeats = connectedCount >= level.stations.length
  let cursor = 0
  for (const id of state.order) {
    const p = state.players[id]
    p.held = null
    p.busy = null
    if (!p.connected) { p.station = null; continue }
    let chosen = null
    if (spreadSeats) {
      for (let k = 0; k < level.assignOrder.length; k++) {
        const sid = level.assignOrder[(cursor + k) % level.assignOrder.length]
        if (left[sid] > 0) { chosen = sid; cursor = (cursor + k + 1) % level.assignOrder.length; break }
      }
    } else {
      for (const sid of level.assignOrder) {
        if (left[sid] > 0) { chosen = sid; break }
      }
    }
    p.station = chosen
    if (chosen) left[chosen] -= 1
  }
  emit(state, 'levelStart', { levelIndex: idx, name: level.name })
  return { ok: true }
}

export function nextLevel(state) {
  if (state.phase !== 'levelComplete') return { ok: false, error: 'No level to advance.' }
  if (state.levelIndex + 1 < LEVELS.length) return startLevel(state, state.levelIndex + 1)
  state.phase = 'finished'
  emit(state, 'finished')
  return { ok: true }
}

export function retryLevel(state) {
  if (state.phase !== 'failed' && state.phase !== 'levelComplete') return { ok: false, error: 'Nothing to retry.' }
  if (state.phase === 'levelComplete') {
    const last = state.history[state.history.length - 1]
    if (last && last.levelIndex === state.levelIndex) {
      state.history.pop()
      state.totalScore = Math.max(0, state.totalScore - (last.score || 0))
    }
  }
  return startLevel(state, state.levelIndex)
}

export function playAgain(state) {
  state.totalScore = 0
  state.history = []
  state.selectedLevel = 0
  return startLevel(state, 0)
}

export function backToLobby(state) {
  state.phase = 'lobby'
  state.level = null
  state.selectedLevel = state.levelIndex
  state.orders = []
  state.queue = []
  state.slots = []
  state.results = null
  state.endedReason = ''
  state.passes = []
  for (const id of state.order) {
    const p = state.players[id]
    p.station = null
    p.held = null
    p.busy = null
  }
  emit(state, 'lobby')
  return { ok: true }
}

export function selectLevel(state, index) {
  if (state.phase !== 'lobby') return { ok: false }
  const idx = Math.max(0, Math.min(LEVELS.length - 1, Number(index) || 0))
  state.selectedLevel = idx
  return { ok: true }
}

/* ------------------------------------------------------------------ */
/* intents                                                             */
/* ------------------------------------------------------------------ */

function fail(state, error) { return { ok: false, error } }

export function buyItem(state, itemId, by = '') {
  if (state.phase === 'playing') return fail(state, 'Finish the shift before shopping.')
  const item = SHOP_ITEMS.find(i => i.id === itemId)
  if (!item) return fail(state, 'That item is not in the shop.')
  if (state.owned.includes(item.id)) return fail(state, 'Already on your kitchen shelf!')
  if (state.cash < item.price) return fail(state, `Not enough cash for ${item.name} yet.`)
  state.cash -= item.price
  state.owned.push(item.id)
  emit(state, 'bought', { by, itemId: item.id, name: item.name, icon: item.icon })
  return { ok: true, item }
}

export function applyIntent(state, playerId, msg, now = Date.now()) {
  if (!msg || typeof msg !== 'object') return fail(state, 'Unknown action.')
  const p = state.players[playerId]
  if (msg.type === 'join') return addPlayer(state, playerId, msg.name)
  if (msg.type === 'ping') { if (p) p.lastSeen = now; return { ok: true } }
  if (!p) return fail(state, 'You are not seated yet. Rejoining…')
  p.lastSeen = now
  if (msg.type === 'leave') { removePlayer(state, playerId); return { ok: true } }
  if (msg.type === 'buy') return buyItem(state, msg.itemId, playerId)
  if (msg.type === 'drop') {
    if (p.busy) return fail(state, 'Finish what you are doing first.')
    const waiting = (state.passes || []).find(x => x.from === playerId)
    if (waiting) return fail(state, 'Waiting for your pass to be accepted. Cancel it first.')
    p.held = null
    return { ok: true }
  }
  if (state.phase !== 'playing' || !state.level) return fail(state, 'The kitchen is not running right now.')
  const level = state.level
  const pendingOut = (state.passes || []).find(x => x.from === playerId)
  if (pendingOut && !['passCancel', 'passAccept', 'passDecline'].includes(msg.type)) {
    return fail(state, `Waiting for ${stationLabel(level, pendingOut.to)} to accept your pass. Cancel it first.`)
  }

  switch (msg.type) {
    case 'move': {
      if (msg.station === 'hallway' || msg.station === 'bench') {
        if (p.busy) return fail(state, 'Finish washing first.')
        p.station = null
        return { ok: true }
      }
      const st = stationById(level, msg.station)
      if (!st) return fail(state, 'Unknown station.')
      if (p.busy) return fail(state, 'Finish washing first.')
      if (p.station === st.id) return { ok: true }
      const cap = stationCap(state, st)
      if (occupied(state, st.id) >= cap) {
        return fail(state, `${st.name} is full (${cap}/${cap}). Try another station.`)
      }
      p.station = st.id
      return { ok: true }
    }
    case 'takeBase': {
      if (p.station !== 'storage') return fail(state, 'Go to Storage to collect a base.')
      if (p.busy) return fail(state, 'Finish what you are doing first.')
      const base = baseDefById(level, msg.baseId)
      if (!base) return fail(state, 'That is not on the shelf.')
      p.held = { base: base.id, adds: [], finish: null, cooked: false }
      return { ok: true }
    }
    case 'add': {
      if (p.station !== 'prep') return fail(state, 'Go to Prep to add ingredients.')
      if (p.busy) return fail(state, 'Finish what you are doing first.')
      if (!p.held) return fail(state, 'Pick up a base at Storage first.')
      if (p.held.cooked) return fail(state, 'That is already cooked. Take it to Service.')
      if (p.held.finish) return fail(state, 'That dish is already finished. Take it to Service.')
      const def = addDefById(level, msg.addId)
      if (!def) return fail(state, 'That ingredient is not at Prep.')
      if (p.held.adds.includes(def.id)) return fail(state, `Already has ${def.name.toLowerCase()}.`)
      const count = p.held.adds.filter(id => addDefById(level, id)?.group === def.group).length
      const max = level.groupMax[def.group] ?? 99
      if (count >= max) {
        const label = level.groupLabels[def.group] || cap(def.group)
        return fail(state, `No room for more: ${label}.`)
      }
      const tools = state.tools.prep
      if (tools.clean <= 0) return fail(state, 'No clean prep tools! Someone must wash them at Cleaning.')
      tools.clean -= 1
      tools.dirty += 1
      p.held.adds.push(def.id)
      return { ok: true }
    }
    case 'finish': {
      if (!level.finishDefs.length) return fail(state, 'There is nothing to finish on this menu.')
      if (p.station !== 'finish') return fail(state, `Go to ${level.finishName} for the finishing touch.`)
      if (p.busy) return fail(state, 'Finish what you are doing first.')
      if (!p.held) return fail(state, 'Bring a cooked dish from the ' + level.cookName + ' first.')
      if (!p.held.cooked) return fail(state, `${level.cookVerb} it in the ${level.cookName} first.`)
      if (p.held.finish) return fail(state, 'It already has a finishing touch.')
      const def = finishDefById(level, msg.addId)
      if (!def) return fail(state, 'That is not a finishing touch.')
      p.held.finish = def.id
      return { ok: true }
    }
    case 'place': {
      if (level.noCook || !stationById(level, 'cook')) return fail(state, 'There is no cooking station on this menu.')
      if (p.station !== 'cook') return fail(state, `Go to ${level.cookName} to ${level.cookVerb.toLowerCase()} it.`)
      if (p.busy) return fail(state, 'Finish what you are doing first.')
      if (!p.held) return fail(state, 'You are not holding anything.')
      if (p.held.cooked) return fail(state, `That is already ${level.cookedWord.toLowerCase()}.`)
      const missing = missingGroups(level, p.held)
      if (missing.length) return fail(state, `Not ready yet — add ${missing.join(' and ')} at Prep.`)
      const idx = state.slots.findIndex(s => !s)
      if (idx < 0) return fail(state, `${level.cookName} is full. Wait for a slot or clear a burnt one.`)
      state.slots[idx] = {
        item: { base: p.held.base, adds: [...p.held.adds], finish: p.held.finish || null, cooked: false },
        state: 'cooking', cookLeft: level.cookTimeMs, burnLeft: 0
      }
      p.held = null
      emit(state, 'placed', { slot: idx, by: p.id })
      return { ok: true }
    }
    case 'take': {
      if (level.noCook || !stationById(level, 'cook')) return fail(state, 'There is no cooking station on this menu.')
      if (p.station !== 'cook') return fail(state, `Go to ${level.cookName} to collect cooked food.`)
      if (p.busy) return fail(state, 'Finish what you are doing first.')
      const slot = state.slots[msg.slot]
      if (!slot) return fail(state, 'That slot is empty.')
      if (slot.state === 'cooking') return fail(state, `Still working in the ${level.cookName} — wait a moment.`)
      if (slot.state === 'burnt') return fail(state, 'That one is burnt. Scrape it out.')
      if (p.held) return fail(state, 'Hands full — drop what you have first.')
      p.held = { ...slot.item, adds: [...slot.item.adds], cooked: true }
      state.slots[msg.slot] = null
      emit(state, 'taken', { slot: msg.slot, by: p.id })
      return { ok: true }
    }
    case 'clearSlot': {
      if (level.noCook || !stationById(level, 'cook')) return fail(state, 'There is no cooking station on this menu.')
      if (p.station !== 'cook') return fail(state, `Go to ${level.cookName} to clear the slot.`)
      if (p.busy) return fail(state, 'Finish what you are doing first.')
      const slot = state.slots[msg.slot]
      if (!slot || slot.state !== 'burnt') return fail(state, 'Nothing burnt in that slot.')
      state.slots[msg.slot] = null
      state.wasted += 1
      emit(state, 'trashed', { by: p.id })
      return { ok: true }
    }
    case 'pass': {
      if (p.busy) return fail(state, 'Finish what you are doing first.')
      if (!p.held) return fail(state, 'You are not holding anything to pass.')
      const to = String(msg.to || msg.station || '')
      const st = stationById(level, to)
      if (!st) return fail(state, 'Pick a station to pass to.')
      if (to === p.station) return fail(state, 'Pick a different station — you are already here.')
      if (pendingOut) return fail(state, 'You already have a pass waiting to be accepted.')
      const receivers = state.order.filter(pid => pid !== playerId && state.players[pid]?.connected && state.players[pid].station === to)
      if (!receivers.length) return fail(state, `${st.name} has no chef there to accept it right now.`)
      const item = cloneBuild(p.held)
      const pass = { id: state.nextPassId++, from: playerId, to, item, left: PASS_TTL_MS, total: PASS_TTL_MS }
      state.passes.push(pass)
      emit(state, 'passSent', { by: playerId, to, itemName: buildName(level, item) })
      return { ok: true }
    }
    case 'passAccept': {
      const pass = (state.passes || []).find(x => x.id === Number(msg.passId))
      if (!pass) return fail(state, 'That pass is no longer waiting.')
      if (pass.to !== p.station) return fail(state, 'Go to the station the pass was sent to.')
      if (pass.from === playerId) return fail(state, 'You cannot accept your own pass.')
      if (p.busy) return fail(state, 'Finish washing first.')
      if (p.held) return fail(state, 'Hands full — drop or pass your item first.')
      const sender = state.players[pass.from]
      if (!sender || !sender.connected || !sender.held) {
        state.passes = state.passes.filter(x => x.id !== pass.id)
        return fail(state, 'The sender is no longer holding that item.')
      }
      p.held = cloneBuild(pass.item)
      sender.held = null
      state.passes = state.passes.filter(x => x.id !== pass.id)
      emit(state, 'passAccepted', { by: playerId, from: sender.id, to: pass.to, itemName: buildName(level, pass.item) })
      return { ok: true }
    }
    case 'passDecline': {
      const pass = (state.passes || []).find(x => x.id === Number(msg.passId))
      if (!pass) return fail(state, 'That pass is no longer waiting.')
      if (pass.to !== p.station) return fail(state, 'Only a chef at the destination station can decline this pass.')
      if (pass.from === playerId) return fail(state, 'You cannot decline your own pass.')
      state.passes = state.passes.filter(x => x.id !== pass.id)
      emit(state, 'passDeclined', { by: playerId, from: pass.from, to: pass.to, itemName: buildName(level, pass.item) })
      return { ok: true }
    }
    case 'passCancel': {
      const pass = (state.passes || []).find(x => x.id === Number(msg.passId) && x.from === playerId) ||
        (state.passes || []).find(x => x.from === playerId)
      if (!pass) return fail(state, 'No pass is waiting.')
      if (pass.from !== playerId) return fail(state, 'Only the sender can cancel this pass.')
      state.passes = state.passes.filter(x => x.id !== pass.id)
      emit(state, 'passCancelled', { by: playerId, to: pass.to, itemName: buildName(level, pass.item) })
      return { ok: true }
    }
    case 'wash': {
      if (p.station !== 'cleaning') return fail(state, 'Go to Cleaning to wash up.')
      if (p.busy) return fail(state, 'Already washing.')
      const target = msg.target
      if (target !== 'prep' && target !== 'service') return fail(state, 'Unknown thing to wash.')
      if (state.tools[target].dirty <= 0) return fail(state, 'Nothing to wash there right now.')
      const label = target === 'prep' ? 'prep tools' : 'dishes'
      p.busy = { kind: 'wash', target, left: level.washMs, total: level.washMs, label: 'Washing ' + label }
      emit(state, 'washStart', { by: p.id, target })
      return { ok: true }
    }
    case 'serve': {
      if (p.station !== 'service') return fail(state, 'Go to Service to hand over food.')
      if (p.busy) return fail(state, 'Finish what you are doing first.')
      if (!p.held) return fail(state, 'You have nothing to serve.')
      const oi = state.orders.findIndex(o => o.id === Number(msg.orderId))
      if (oi < 0) return fail(state, 'That customer is no longer waiting.')
      const order = state.orders[oi]
      const recipe = level.recipes.find(r => r.id === order.recipeId)
      if (!heldMatchesRecipe(p.held, recipe)) {
        if (!level.noCook && !p.held.cooked) return fail(state, `That is not ${level.cookedWord.toLowerCase()} yet.`)
        return fail(state, `That does not match ${order.customer}'s order: ${recipe.name}.`)
      }
      const tools = state.tools.service
      if (tools.clean <= 0) return fail(state, 'No clean plates or spoons! Someone must wash dishes at Cleaning.')
      tools.clean -= 1
      tools.dirty += 1
      state.orders.splice(oi, 1)
      state.served += 1
      state.streak += 1
      if (state.streak > state.bestStreak) state.bestStreak = state.streak
      const frac = Math.max(0, Math.min(1, order.patienceLeft / order.patienceTotal))
      const tip = Math.floor(10 * frac)
      const cashTip = tipFor(frac)
      const cashPay = (level.cashBase || CASH_BASE) + cashTip
      state.cash += cashPay
      state.levelCash += cashPay
      state.levelTips += cashTip
      const streakBonus = Math.min(state.streak - 1, 5) * 2
      const points = 10 + tip + streakBonus
      state.levelScore += points
      p.held = null
      emit(state, 'served', { by: p.id, orderId: order.id, points, tip, cashTip, cashPay, streakBonus, recipeId: recipe.id, customer: order.customer })
      if (state.queue.length === 0 && state.orders.length === 0) completeLevel(state)
      return { ok: true }
    }
    default:
      return fail(state, 'Unknown action.')
  }
}

/* ------------------------------------------------------------------ */
/* simulation                                                          */
/* ------------------------------------------------------------------ */

function finishBusy(state, p) {
  const busy = p.busy
  p.busy = null
  if (!busy || busy.kind !== 'wash') return
  const t = state.tools[busy.target]
  if (!t) return
  t.clean += t.dirty
  t.dirty = 0
  emit(state, 'washed', { by: p.id, target: busy.target })
}

function spawnOrder(state) {
  const level = state.level
  const recipeId = state.queue.shift()
  const recipe = level.recipes.find(r => r.id === recipeId)
  if (!recipe) return
  const id = state.nextOrderId++
  state.orders.push({
    id, recipeId, recipe,
    customer: CUSTOMERS[(id - 1) % CUSTOMERS.length],
    patienceTotal: level.patienceSec * 1000,
    patienceLeft: level.patienceSec * 1000,
    spawnedAt: Date.now()
  })
  state.ordersSpawned += 1
  state.nextSpawnIn = level.spawnGapMs
  emit(state, 'newOrder', { orderId: id, recipeId })
}

function levelStars(walkouts) {
  if (walkouts === 0) return 3
  if (walkouts === 1) return 2
  return 1
}

function levelSummary(state) {
  const level = state.level
  return {
    ok: true, levelIndex: state.levelIndex, levelName: level.name,
    servePoints: state.levelScore, served: state.served, walkouts: state.walkouts,
    cashEarned: state.levelCash, tipsEarned: state.levelTips, cash: state.cash,
    wasted: state.wasted, quota: level.quota, bestStreak: state.bestStreak,
    timeLeftMs: Math.max(0, Math.round(state.timeLeft)),
    stars: levelStars(state.walkouts)
  }
}

function completeLevel(state) {
  const level = state.level
  if (state.served <= 0) { failLevel(state, 'nobody'); return }
  const timeBonus = Math.floor(state.timeLeft / 1000)
  const summary = { ...levelSummary(state), ok: true, timeBonus, totalScore: state.levelScore + timeBonus }
  state.totalScore += summary.totalScore
  state.history.push({
    levelIndex: state.levelIndex, name: level.name, icon: level.icon,
    score: summary.totalScore, servePoints: state.levelScore, timeBonus,
    cashEarned: summary.cashEarned, tipsEarned: summary.tipsEarned,
    stars: summary.stars, served: summary.served, walkouts: summary.walkouts,
    quota: summary.quota
  })
  state.phase = 'levelComplete'
  state.results = summary
  emit(state, 'levelComplete', { levelIndex: state.levelIndex, stars: summary.stars })
}

export const FAIL_TEXT = {
  time: 'Time ran out with customers still waiting.',
  walkouts: 'Too many customers walked out angry.',
  nobody: 'The shift ended without a single order served.'
}

function failLevel(state, reason) {
  const summary = { ...levelSummary(state), ok: false, reason, text: FAIL_TEXT[reason] || 'The kitchen did not make it.' }
  state.phase = 'failed'
  state.endedReason = reason
  state.results = summary
  emit(state, 'failed', { reason })
}

export function tick(state, dtMs) {
  if (state.phase !== 'playing' || !state.level) return
  const level = state.level
  const dt = Math.max(0, Math.min(Number(dtMs) || 0, 1100))
  if (!dt) return
  state.timeLeft -= dt
  if (state.timeLeft <= 0) {
    state.timeLeft = 0
    failLevel(state, 'time')
    return
  }
  // timed player jobs
  for (const id of state.order) {
    const p = state.players[id]
    if (!p || !p.busy) continue
    p.busy.left -= dt
    if (p.busy.left <= 0) finishBusy(state, p)
  }
  // pass offers expire if nobody accepts
  if (Array.isArray(state.passes) && state.passes.length) {
    for (const pass of [...state.passes]) {
      pass.left -= dt
      if (pass.left <= 0) {
        state.passes = state.passes.filter(x => x.id !== pass.id)
        emit(state, 'passExpired', { from: pass.from, to: pass.to, itemName: buildName(level, pass.item) })
      }
    }
  }
  // customers losing patience
  for (const o of [...state.orders]) {
    o.patienceLeft -= dt
    if (o.patienceLeft <= 0) {
      const idx = state.orders.indexOf(o)
      if (idx >= 0) state.orders.splice(idx, 1)
      state.walkouts += 1
      state.streak = 0
      emit(state, 'walkout', { orderId: o.id, customer: o.customer, recipeId: o.recipeId })
      if (state.walkouts >= level.maxWalkouts) { failLevel(state, 'walkouts'); return }
    }
  }
  // new customers
  state.nextSpawnIn -= dt
  if (state.queue.length && state.orders.length < level.maxActive && state.nextSpawnIn <= 0) {
    spawnOrder(state)
  }
  // cooking slots
  for (let i = 0; i < state.slots.length; i++) {
    const slot = state.slots[i]
    if (!slot) continue
    if (slot.state === 'cooking') {
      slot.cookLeft -= dt
      if (slot.cookLeft <= 0) {
        slot.cookLeft = 0
        slot.state = 'ready'
        slot.burnLeft = level.holdTimeMs
        emit(state, 'ready', { slot: i, itemName: buildName(level, slot.item), burnMs: level.holdTimeMs })
      }
    } else if (slot.state === 'ready') {
      slot.burnLeft -= dt
      if (slot.burnLeft <= 0) {
        slot.burnLeft = 0
        slot.state = 'burnt'
        emit(state, 'burn', { slot: i })
      }
    }
  }
  // shift complete when every customer has been handled
  if (state.queue.length === 0 && state.orders.length === 0) {
    completeLevel(state)
  }
}

/* ------------------------------------------------------------------ */
/* snapshots                                                           */
/* ------------------------------------------------------------------ */

function publicLevel(level) {
  if (!level) return null
  return {
    id: level.id, name: level.name, icon: level.icon, tagline: level.tagline,
    stations: level.stations.map(s => ({ ...s })),
    baseDefs: level.baseDefs, addDefs: level.addDefs, finishDefs: level.finishDefs,
    groupMax: level.groupMax, groupMin: level.groupMin, groupLabels: level.groupLabels,
    cookName: level.cookName, cookIcon: level.cookIcon, cookVerb: level.cookVerb,
    noCook: !!level.noCook,
    cookProgress: level.cookProgress, cookedWord: level.cookedWord, finishName: level.finishName, finishIcon: level.finishIcon,
    cookTimeMs: level.cookTimeMs, holdTimeMs: level.holdTimeMs, washMs: level.washMs,
    quota: level.quota, timeSec: level.timeSec, cashBase: level.cashBase || CASH_BASE, maxWalkouts: level.maxWalkouts,
    patienceSec: level.patienceSec, cookSlots: level.cookSlots,
    tips: level.tips
  }
}

function snapBuild(level, b) {
  if (!b) return null
  return {
    base: b.base, adds: [...b.adds], finish: b.finish || null, cooked: !!b.cooked,
    name: buildName(level, b), icons: buildIcons(level, b)
  }
}

export function makeSnapshot(state) {
  const level = state.level
  const players = {}
  for (const id of state.order) {
    const p = state.players[id]
    if (!p) continue
    players[id] = {
      id: p.id, name: p.name, color: p.color, isHost: !!p.isHost, connected: !!p.connected,
      station: p.station, held: snapBuild(level, p.held),
      busy: p.busy ? { kind: p.busy.kind, target: p.busy.target, left: Math.max(0, Math.round(p.busy.left)), total: p.busy.total, label: p.busy.label } : null
    }
  }
  const passes = (state.passes || []).map(x => ({
    id: x.id, from: x.from, to: x.to, left: Math.max(0, Math.round(x.left)), total: x.total,
    item: level ? snapBuild(level, x.item) : null
  }))
  const orders = state.orders.map(o => ({
    id: o.id, customer: o.customer, recipeId: o.recipeId,
    patienceTotal: o.patienceTotal, patienceLeft: Math.max(0, Math.round(o.patienceLeft)),
    recipe: {
      id: o.recipe.id, base: o.recipe.base, adds: [...o.recipe.adds], finish: o.recipe.finish || null,
      noCook: !!o.recipe.noCook, name: o.recipe.name, icons: o.recipe.icons
    }
  }))
  return {
    v: 1,
    code: state.code, phase: state.phase, hostId: state.hostId, hostPlays: !!state.hostPlays,
    levelIndex: state.levelIndex, selectedLevel: state.selectedLevel,
    levelCount: LEVELS.length,
    level: publicLevel(level),
    players, order: [...state.order],
    totalScore: state.totalScore, levelScore: state.levelScore,
    cash: state.cash, levelCash: state.levelCash, levelTips: state.levelTips,
    owned: [...(state.owned || [])], shopItems: SHOP_ITEMS,
    timeLeft: Math.max(0, Math.round(state.timeLeft)),
    orders, passes, queueLen: state.queue.length, ordersSpawned: state.ordersSpawned,
    served: state.served, walkouts: state.walkouts, wasted: state.wasted,
    streak: state.streak, bestStreak: state.bestStreak,
    slots: state.slots.map(s => s ? {
      state: s.state, cookLeft: Math.max(0, Math.round(s.cookLeft)), burnLeft: Math.max(0, Math.round(s.burnLeft)),
      item: snapBuild(level, s.item)
    } : null),
    tools: { prep: { ...state.tools.prep }, service: { ...state.tools.service } },
    results: state.results,
    history: state.history.map(h => ({ ...h })),
    eventSeq: state.eventSeq, lastEvent: state.lastEvent ? { ...state.lastEvent } : null,
    tips: level ? level.tips : LEVELS[state.selectedLevel].tips
  }
}
