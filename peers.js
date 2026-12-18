// WHERE THE PEERS ARE AND WHEN THEY LIGHT: the app's canned swarms (CannedSwarmModel), and the first word of the name made of them (LogotypeWord,
// LogotypeWorld, LogotypePeers). Every lit peer is one pixel; peers that share a pixel take turns in it (PeerDot.h), each in its own colour.

const clamp = (x, low, high) => Math.min(Math.max(x, low), high)

/** The palette's twelve: the colour cube's edges, walked in halves. */
export const wheel = (() => {
  const primaries = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], ring = []
  primaries.forEach((a, i) => {
    const b = primaries[(i + 1) % 3], mix = (p, q) => a.map((v, k) => v * p + b[k] * q)
    ring.push(mix(1, 0), mix(1, 0.5), mix(1, 1), mix(0.5, 1))
  })
  return ring
})()

// The flash (FlashLifecycle.h): up in three frames, down at its own pace, a beat of white just past its height.
const peak = 0.16, shownFor = 2
const clockOf = (age, frame) => { const attack = Math.min(3 * frame, peak); return age < attack ? age * (peak / attack) : age - attack + peak }
const springOf = t => t <= 0 ? 0 : t / peak * Math.exp(1 - t / peak)
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
const whitenessOf = (t, frame) => { const white = peak * 1.01 + frame; return smooth(white - 0.01 * peak, white, t) * (1 - smooth(white, white + 0.2 * peak, t)) }

const normal = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random())
/** How long a peer stays: lognormal, five minutes on the whole. Met at a random moment, it is a longer one. */
const stayMu = Math.log(300) - 1.21 * 1.21 / 2, stay = () => Math.exp(stayMu + 1.21 * normal()), metStay = () => Math.exp(stayMu + 1.21 * 1.21 + 1.21 * normal())
/** The wait after a flash's height before the next: as measured (the median, 90th and 99th percentile between two of one peer's). */
const wait = (() => {
  const [median, p90, p99] = [0.192 - peak, 0.567 - peak, 1.192 - peak], z90 = 1.2815515655446005, z99 = 2.3263478740408408
  const ratio = (p99 - median) / (p90 - median)
  let low = 1.000001, high = 1000
  for (let i = 0; i < 200; i++) { const a = (low + high) / 2; if ((a ** (z99 / z90) - 1) / (a - 1) < ratio) low = a; else high = a }
  const a = (low + high) / 2, scale = (p90 - median) / (a - 1), mu = Math.log(scale), sigma = Math.log(a) / z90
  return () => Math.max(0, median - scale + Math.exp(mu + sigma * normal()))
})()

/** canned-peers.bin: countries, releases with their weights of every country, and each country's places. */
export class World {
  constructor(buffer) {
    const view = new DataView(buffer), countries = view.getUint32(0, true), releases = view.getUint32(4, true)
    let at = 8
    const counts = []
    for (let i = 0; i < countries; i++, at += 8) counts.push(view.getUint32(at + 4, true))
    this.countries = countries
    this.releases = []
    for (let r = 0; r < releases; r++) {
      at += 4
      const summed = new Float64Array(countries)
      let sum = 0
      for (let i = 0; i < countries; i++, at += 4) summed[i] = sum += view.getFloat32(at, true)
      for (let i = 0; i < countries; i++) summed[i] /= sum
      this.releases.push(summed)
    }
    this.places = counts.map(count => {
      const list = new Float32Array(count * 3)
      for (let i = 0; i < count; i++, at += 4) {
        const lat = view.getInt16(at, true) / 100 * Math.PI / 180, lon = view.getInt16(at + 2, true) / 100 * Math.PI / 180
        list.set([Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)], i * 3)
      }
      return list
    })
    this.cursors = counts.map(count => Math.floor(Math.random() * count))
    this.deal()
  }
  /** This evening's: each release's size, falling by rank as real swarms' do, and its colour, every colour at least once. */
  deal() {
    const count = this.releases.length, power = Math.log(8) / Math.log(count)
    const shuffled = list => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]] } return list }
    const weights = shuffled(this.releases.map((_, i) => (i + 1) ** -power)), whole = weights.reduce((a, b) => a + b)
    this.sizes = weights.map(w => w / whole)
    this.hues = new Uint8Array(count)
    shuffled(this.releases.map((_, i) => i)).forEach((release, rank) => { this.hues[release] = rank < 12 ? rank : Math.floor(Math.random() * 12) })
  }
  country(release) {
    const summed = this.releases[release], pick = Math.random()
    let low = 0, high = summed.length - 1
    while (low < high) { const middle = (low + high) >> 1; if (summed[middle] > pick) high = middle; else low = middle + 1 }
    return low
  }
  release() {
    let pick = Math.random(), release = 0
    while (release < this.sizes.length - 1 && pick >= this.sizes[release]) pick -= this.sizes[release++]
    return release
  }
}

/** A frame's lit pixels: each one's place and light. Where peers share one, which of them this frame is. */
export class Dots {
  constructor() { this.data = new Float32Array(6 * 4096); this.count = 0; this.stamp = 0; this.room(1) }
  room(cells) {
    if (this.seen && this.seen.length >= cells) return
    this.seen = new Int32Array(cells); this.pulses = new Float32Array(cells); this.turns = new Float32Array(cells)
    this.held = new Float32Array(cells); this.ages = new Float32Array(cells); this.tints = new Uint8Array(cells); this.lit = new Int32Array(cells)
    this.stamp = 0
  }
  /** A box of pixels, its first at `x`, `y`, so wide; `turn`: this frame's, 0 to 1. */
  begin(x, y, width, height, turn, frame) {
    this.room(width * height)
    Object.assign(this, { x, y, width, turn, frame, found: 0 })
    this.stamp++
  }
  meet(cell, age, hue) {
    const t = clockOf(age, this.frame)
    if (t >= 2) return
    const spring = springOf(t)
    if (spring <= 0) return
    if (this.seen[cell] !== this.stamp) { this.seen[cell] = this.stamp; this.pulses[cell] = 0; this.turns[cell] = this.turn; this.lit[this.found++] = cell }
    const all = this.pulses[cell] += spring, share = spring / all
    if (this.turns[cell] < share) { this.turns[cell] /= share; this.held[cell] = spring; this.ages[cell] = t; this.tints[cell] = hue }
    else this.turns[cell] = (this.turns[cell] - share) / (1 - share)
  }
  end() {
    if ((this.count + this.found) * 6 > this.data.length) { const more = new Float32Array((this.count + this.found) * 12); more.set(this.data.subarray(0, this.count * 6)); this.data = more }
    const { data, width } = this
    for (let i = 0; i < this.found; i++) {
      const cell = this.lit[i], spring = this.held[cell], hue = wheel[this.tints[cell]], white = whitenessOf(this.ages[cell], this.frame) * 0.75
      const light = (1 + spring * 7) * spring, at = this.count++ * 6
      data[at] = this.x + cell % width; data[at + 1] = this.y + Math.floor(cell / width)
      for (let k = 0; k < 3; k++) data[at + 2 + k] = (hue[k] + (1 - hue[k]) * white) * light
      data[at + 5] = spring
    }
  }
}

/** THE GLOBE'S PEERS. Each stays, then leaves, and another of its release takes its number somewhere else, dark until it first lights. */
export class Swarms {
  constructor(world, count) {
    this.world = world
    this.clock = 0
    this.last = null
    this.count = count
    for (const key of ['wake', 'litAt', 'leavesAt', 'nextLight']) this[key] = new Float64Array(count)
    this.dir = new Float32Array(count * 3)
    this.of = new Uint8Array(count)
    let index = 0
    world.sizes.forEach((size, release) => {
      const end = release === world.sizes.length - 1 ? count : Math.min(count, index + Math.round(size * count))
      for (; index < end; index++) {
        this.of[index] = release
        this.put(index)
        const whole = metStay(), left = Math.random() * whole, between = peak + wait(), next = Math.random() * between
        this.litAt[index] = next - between >= left - whole ? next - between : -Infinity
        this.leavesAt[index] = left
        this.nextLight[index] = next
        this.wake[index] = Math.min(left, next)
      }
    })
  }
  put(index) {
    const country = this.world.country(this.of[index]), list = this.world.places[country], at = this.world.cursors[country]
    this.world.cursors[country] = (at + 1) % (list.length / 3)
    for (let k = 0; k < 3; k++) this.dir[index * 3 + k] = list[at * 3 + k]
  }
  rest() { this.last = null }
  /** `share` of them may be seen, the same ones for the same share. `sight`: the eye's three directions, the disc's middle and radius in pixels. */
  frame(now, share, sight, dots) {
    if (this.last !== null && now > this.last) this.clock += now - this.last
    this.last = now
    const { clock, dir, wake, litAt, leavesAt, nextLight } = this, { right, up, aim, x: cx, y: cy, radius, horizon, box } = sight
    const within = share >= 1 ? 4294967295 : Math.floor(share * 4294967295), out = radius / horizon, hues = this.world.hues
    for (let i = 0; i < this.count; i++) {
      if (wake[i] <= clock) {
        while (leavesAt[i] <= clock) { this.put(i); litAt[i] = -Infinity; nextLight[i] = leavesAt[i] + wait(); leavesAt[i] += stay() }
        if (nextLight[i] <= clock) { litAt[i] = clock; nextLight[i] = clock + peak + wait() }
        wake[i] = Math.min(leavesAt[i], nextLight[i])
      }
      const age = clock - litAt[i]
      if (age >= shownFor || within === 0 || (Math.imul(i, 2654435769) >>> 0) > within) continue
      const a = dir[i * 3], b = dir[i * 3 + 1], c = dir[i * 3 + 2], z = aim[0] * a + aim[1] * b + aim[2] * c
      if (z <= 1 / 6 + 0.001) continue
      const scale = out / (6 - z)
      const px = Math.floor(cx + (right[0] * a + right[1] * b + right[2] * c) * scale) - box.x
      const py = Math.floor(cy - (up[0] * a + up[1] * b + up[2] * c) * scale) - box.y
      if (px >= 0 && py >= 0 && px < box.width && py < box.height) dots.meet(py * box.width + px, age, hues[this.of[i]])
    }
  }
}

// THE LETTERS. -------------------------------------------------------------------------------------------------------------------------------

/** An outline (`path`, in points, up from the baseline) as lines, in pixels. */
export const outline = (path, scale, x = 0) => {
  const loops = []
  let loop, px = 0, py = 0
  for (const [, kind, numbers] of path.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    const n = numbers.trim() ? numbers.trim().split(/\s+/).map(Number) : []
    const p = i => [n[i] * scale + x, n[i + 1] * scale]
    const to = (q, r) => { loop.push(q, r); px = q; py = r }
    const bend = (f, steps = 16) => { for (let i = 1; i <= steps; i++) loop.push(...f(i / steps)); px = loop[loop.length - 2]; py = loop[loop.length - 1] }
    if (kind === 'M') { loops.push(loop = []); to(...p(0)) }
    else if (kind === 'L') to(...p(0))
    else if (kind === 'Q') { const [[a, b], [c, d]] = [p(0), p(2)], [e, f] = [px, py]; bend(t => { const u = 1 - t; return [u * u * e + 2 * u * t * a + t * t * c, u * u * f + 2 * u * t * b + t * t * d] }) }
    else if (kind === 'C') { const [[a, b], [c, d], [g, h]] = [p(0), p(2), p(4)], [e, f] = [px, py]; bend(t => { const u = 1 - t; return [u * u * u * e + 3 * u * u * t * a + 3 * u * t * t * c + t * t * t * g, u * u * u * f + 3 * u * u * t * b + 3 * u * t * t * d + t * t * t * h] }) }
  }
  return loops
}
/** Where a line at `y` is inside it: from, to, from, to. (Overlapping parts are one.) */
const inside = (loops, y) => {
  const met = []
  for (const loop of loops) for (let i = 0; i < loop.length; i += 2) {
    const j = (i + 2) % loop.length, ay = loop[i + 1], by = loop[j + 1]
    if ((ay <= y) === (by <= y)) continue
    met.push([loop[i] + (loop[j] - loop[i]) * (y - ay) / (by - ay), ay <= y ? 1 : -1])
  }
  met.sort((a, b) => a[0] - b[0])
  const spans = []
  let wound = 0
  for (const [x, way] of met) { if (wound === 0) spans.push(x); wound += way; if (wound === 0) spans.push(x) }
  return spans
}
const bounds = loops => {
  let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity
  for (const loop of loops) for (let i = 0; i < loop.length; i += 2) { left = Math.min(left, loop[i]); right = Math.max(right, loop[i]); low = Math.min(low, loop[i + 1]); high = Math.max(high, loop[i + 1]) }
  return { left, right, low, high }
}
const fine = 8

/** THE FIRST WORD AS A SHAPE THAT REACHES UP TO THE GLOBE: each column stretched by itself, from the baseline up, until its top lies on one circle
 *  about the globe's middle (`centre`, in the word's pixels, up from the baseline). Kept finer than the screen upwards, so it is stretched first and
 *  made hard pixels after. */
export class Word {
  constructor(outlines, centre) {
    this.centre = centre
    const boxes = outlines.map(bounds), end = boxes[boxes.length - 1]
    const radius = Math.hypot(Math.floor(end.right) + 0.5 - centre.x, centre.y - end.high)
    const first = Math.floor(Math.min(...boxes.map(b => b.left))), length = Math.max(Math.ceil(end.right) - first, 1)
    this.letters = outlines.map((loops, index) => {
      const own = boxes[index], left = Math.floor(own.left), columns = Math.ceil(own.right) - left
      const below = Math.max(0, Math.ceil(-own.low)) * fine, rows = below + Math.ceil(own.high) * fine
      const held = new Uint8Array(columns * rows), places = [], above = new Float32Array(columns), under = new Float32Array(columns)
      for (let row = 0; row < rows; row++) {
        const spans = inside(loops, (row + 0.5 - below) / fine)
        for (let s = 0; s < spans.length; s += 2) {
          for (let column = Math.max(0, Math.ceil(spans[s] - left - 0.5)); column < columns && left + column + 0.5 < spans[s + 1]; column++) {
            held[row * columns + column] = 1
            places.push(row * columns + column)
            if (row >= below) above[column] += 1 / fine; else under[column] += 1 / fine
          }
        }
      }
      const stretch = new Float32Array(columns), share = new Float32Array(columns)
      for (let column = 0; column < columns; column++) {
        const away = left + column + 0.5 - centre.x
        stretch[column] = (centre.y - Math.sqrt(Math.max(radius * radius - away * away, 0))) / own.high
        share[column] = clamp(1 - (left + column + 0.5 - first) / length, 0, 1)
      }
      return { left, columns, below, rows, held, places: Int32Array.from(places), above, under, stretch, share }
    })
  }
  height(letter, column, stance) { return 1 + (letter.stretch[column] - 1) * (stance.reach + letter.share[column] * stance.exaggeration) }
  area(letter, stance) {
    let area = 0
    for (let column = 0; column < letter.columns; column++) area += letter.above[column] * this.height(letter, column, stance) + letter.under[column]
    return area * stance.scale * stance.scale
  }
  box(stance) {
    let left = Infinity, right = -Infinity, top = -Infinity, bottom = Infinity
    const { x: cx, y: cy } = this.centre, scale = stance.scale
    for (const letter of this.letters) {
      let tallest = 0
      for (let column = 0; column < letter.columns; column++) tallest = Math.max(tallest, this.height(letter, column, stance))
      left = Math.min(left, cx + (letter.left - cx) * scale)
      right = Math.max(right, cx + (letter.left + letter.columns - cx) * scale)
      top = Math.max(top, cy + (tallest * (letter.rows - letter.below) / fine - cy) * scale)
      bottom = Math.min(bottom, cy + (-letter.below / fine - cy) * scale)
    }
    const first = Math.floor(left), highest = Math.ceil(top)
    return { left: first, width: Math.ceil(right) - first, top: highest - 1, height: highest - Math.floor(bottom) }
  }
}

/** THE WORD IS A MAP OF WHAT THE GLOBE SHOWS: the side that is seen is laid over the letters, left to left and top to top, and a peer is of a colour by
 *  how many of its place's country's peers are that colour. So the colours go along the word as the globe turns. */
class Map {
  constructor(word, world) {
    const colours = Array.from({ length: world.countries }, () => new Float32Array(12)), whole = new Float32Array(12)
    world.releases.forEach((summed, release) => {
      for (let country = 0; country < world.countries; country++) {
        const share = world.sizes[release] * (summed[country] - (country ? summed[country - 1] : 0))
        colours[country][world.hues[release]] += share
        whole[world.hues[release]] += share
      }
    })
    const summed = shares => { const all = shares.reduce((a, b) => a + b) || 1; let sum = 0; return shares.map(s => (sum += s / all)) }
    this.colours = colours.map(summed)
    this.whole = summed(whole)
    const pixels = []
    word.letters.forEach((letter, index) => {
      for (let row = 0; row < letter.rows / fine; row++) for (let column = 0; column < letter.columns; column++) {
        let holds = false
        for (let k = 0; k < fine && !holds; k++) holds = letter.held[(row * fine + k) * letter.columns + column] === 1
        if (holds) pixels.push({ index, at: row * letter.columns + column, x: letter.left + column, y: row - letter.below / fine })
      }
    })
    pixels.sort((a, b) => a.x - b.x || a.y - b.y)
    this.places = word.letters.map(letter => new Float32Array(letter.columns * letter.rows / fine))
    this.ends = []
    pixels.forEach((pixel, i) => {
      this.places[pixel.index][pixel.at] = (i + 0.5) / pixels.length
      if (i === pixels.length - 1 || pixels[i + 1].x !== pixel.x) this.ends.push((i + 1) / pixels.length)
    })
    const count = this.count = 2 * pixels.length
    this.dir = new Float32Array(count * 3)
    this.country = new Int16Array(count)
    for (let i = 0; i < count; i++) {
      const country = world.country(world.release()), list = world.places[country], at = Math.floor(Math.random() * list.length / 3)
      this.country[i] = country
      for (let k = 0; k < 3; k++) this.dir[i * 3 + k] = list[at * 3 + k]
    }
    this.bin = new Int32Array(count)
    this.high = new Float32Array(count)
    this.starts = new Int32Array(count + 2)
    this.order = new Int16Array(count)
    this.heights = new Float32Array(count)
    this.seen = 0
    this.last = null
  }
  look(sight) {
    const { aim, right, up, edges } = sight, last = this.last
    if (last) {
      const turned = Math.hypot(aim[0] - last.aim[0], aim[1] - last.aim[1], aim[2] - last.aim[2])
      if (Math.max(turned, ...edges.map((e, i) => Math.abs(e - last.edges[i]))) <= 2 / this.ends.length) return
    }
    this.last = { aim: [...aim], edges: [...edges] }
    // (Sorted across by bins, one for each peer, then each column's dozen by height.)
    const horizon = Math.sqrt(35), [left, far, bottom, top] = [Math.max(edges[0], -1), Math.min(edges[1], 1), edges[2], edges[3]]
    const { count: most, dir, bin, high, starts, order, heights } = this, bins = most / Math.max(far - left, 1e-9)
    starts.fill(0)
    let count = 0
    for (let i = 0; i < most; i++) {
      const x = dir[i * 3], y = dir[i * 3 + 1], z = dir[i * 3 + 2], near = aim[0] * x + aim[1] * y + aim[2] * z
      bin[i] = -1
      if (near <= 1 / 6) continue
      const scale = horizon / (6 - near), across = (right[0] * x + right[1] * y + right[2] * z) * scale
      high[i] = (up[0] * x + up[1] * y + up[2] * z) * scale
      if (across < left || across > far || high[i] < bottom || high[i] > top) continue
      bin[i] = Math.min(Math.floor((across - left) * bins), most - 1)
      starts[bin[i] + 2]++
      count++
    }
    for (let i = 2; i < most + 2; i++) starts[i] += starts[i - 1]
    for (let i = 0; i < most; i++) if (bin[i] >= 0) { const at = starts[bin[i] + 1]++; order[at] = this.country[i]; heights[at] = high[i] }
    let first = 0
    for (const end of this.ends) {
      const next = Math.min(Math.round(end * count), count)
      for (let i = first + 1; i < next; i++) {
        const country = order[i], height = heights[i]
        let at = i
        while (at > first && heights[at - 1] > height) { order[at] = order[at - 1]; heights[at] = heights[at - 1]; at-- }
        order[at] = country
        heights[at] = height
      }
      first = Math.max(first, next)
    }
    this.seen = count
  }
  colour(index, place, letter, pick) {
    const row = Math.floor(Math.floor(place / letter.columns) / fine), column = place % letter.columns, { seen } = this
    const shares = seen ? this.colours[this.order[Math.min(Math.floor(this.places[index][row * letter.columns + column] * seen), seen - 1)]] : this.whole
    for (let hue = 0; hue < 12; hue++) if (pick < shares[hue]) return hue
    return 11
  }
}

/** The word's peers: each at a place of its letter's shape, moving with it, in a colour of that place's taken anew as it lights. */
export class WordPeers {
  constructor(word, world, moments) {
    this.word = word
    this.map = new Map(word, world)
    this.clock = 0
    this.last = null
    this.crowds = []
    let total = 0
    word.letters.forEach((letter, index) => {
      const most = Math.ceil(moments.reduce((most, m) => Math.max(most, word.area(letter, m.stance) * m.perPixel[index]), 0))
      this.crowds.push([total, total += most])
    })
    for (const key of ['wake', 'leavesAt', 'nextLight']) this[key] = new Float64Array(total)
    this.litAt = new Float64Array(total).fill(-Infinity)
    this.place = new Int32Array(total)
    this.into = new Float32Array(total)
    this.pick = new Float32Array(total)
    this.tint = new Uint8Array(total)
    word.letters.forEach((letter, index) => {
      for (let i = this.crowds[index][0]; i < this.crowds[index][1]; i++) {
        this.leavesAt[i] = Math.random() * metStay()
        this.put(i, letter)
        this.into[i] = Math.random()
      }
    })
  }
  put(i, letter) { this.place[i] = letter.places[Math.floor(Math.random() * letter.places.length)]; this.pick[i] = Math.random() }
  rest() { this.last = null }
  frame(now, sight, stance, box, perPixel, dots) {
    if (this.last !== null && now > this.last) this.clock += now - this.last
    this.last = now
    this.map.look(sight)
    const { clock, word } = this, { x: cx, y: cy } = word.centre, scale = stance.scale
    word.letters.forEach((letter, index) => {
      const { columns, below, rows, left, held } = letter, stretch = new Float32Array(columns)
      for (let column = 0; column < columns; column++) stretch[column] = word.height(letter, column, stance)
      const [first, all] = this.crowds[index], end = Math.min(first + Math.floor(word.area(letter, stance) * perPixel[index]), all)
      for (let i = first; i < end; i++) {
        if (this.wake[i] <= clock) {
          while (this.leavesAt[i] <= clock) { this.put(i, letter); this.litAt[i] = -Infinity; this.nextLight[i] = this.leavesAt[i] + wait(); this.leavesAt[i] += stay() }
          if (this.nextLight[i] <= clock) { this.litAt[i] = clock; this.tint[i] = this.map.colour(index, this.place[i], letter, this.pick[i]); this.nextLight[i] = clock + peak + wait() }
          this.wake[i] = Math.min(this.leavesAt[i], this.nextLight[i])
        }
        // Where it is now: its height stretched, then out from the globe's middle; and the pixel there, if its middle, brought back the same way,
        // is the letter's.
        const place = this.place[i], column = place % columns, high = (Math.floor(place / columns) + 0.5 - below) / fine
        const x = Math.floor(cx + (left + column + this.into[i] - cx) * scale), y = Math.floor(cy + ((high > 0 ? high * stretch[column] : high) - cy) * scale)
        const from = Math.floor(cx + (x + 0.5 - cx) / scale - left), height = cy + (y + 0.5 - cy) / scale
        if (from < 0 || from >= columns) continue
        const back = Math.floor((height > 0 ? height / stretch[from] : height) * fine + below), across = x - box.left, down = box.top - y
        if (back >= 0 && back < rows && across >= 0 && across < box.width && down >= 0 && down < box.height && held[back * columns + from] === 1) {
          dots.meet(down * box.width + across, clock - this.litAt[i], this.tint[i])
        }
      }
    })
  }
}

/** The column the second word's stem begins at, so many empty pixels after the first word's tip, in that tip's row; and that tip. */
export const tuck = (word, next, gap) => {
  const last = word.letters[word.letters.length - 1]
  let tip = { x: -Infinity, up: 0 }
  for (const place of last.places) {
    const x = last.left + place % last.columns, up = Math.floor((Math.floor(place / last.columns) + 0.5 - last.below) / fine)
    if (x > tip.x) tip = { x, up }
  }
  const spans = inside(next, tip.up + 0.5), edge = spans.length ? Math.ceil(spans[0] - 0.5) : 0
  return { tip: tip.x + 1, at: tip.x + 1 + gap - edge }
}
export const topOf = outlines => Math.max(...outlines.map(loops => Math.ceil(bounds(loops).high - 0.5)))
