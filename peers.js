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
    this.addresses = counts.reduce((a, b) => a + b)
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

/** Room for at least so many, what is there kept. */
const roomier = (list, count) => { if (list.length >= count) return list; const more = new list.constructor(Math.max(count, list.length * 2)); more.set(list); return more }

/** A frame's lit pixels: each one's place and light. Where peers share one, which of them this frame is. */
export class Dots {
  constructor() {
    this.data = new Float32Array(6 * 4096)
    this.count = 0
    // (A pixel's number is its place among those found, counted on from box to box, so that what an earlier box left is less than `base`.)
    this.number = new Int32Array(1)
    this.base = 1
    this.found = 0
    this.lit = new Int32Array(4096); this.pulses = new Float32Array(4096); this.turns = new Float32Array(4096)
    this.held = new Float32Array(4096); this.ages = new Float32Array(4096); this.tints = new Uint8Array(4096)
  }
  /** A box of pixels, its first at `x`, `y`, so wide; `turn`: this frame's, 0 to 1. */
  begin(x, y, width, height, turn, frame) {
    const cells = width * height
    this.base += this.found
    if (this.number.length < cells) { this.number = new Int32Array(cells); this.base = 1 }
    if (this.base > 2 ** 31 - 1 - cells) { this.number.fill(0); this.base = 1 }
    Object.assign(this, { x, y, width, turn, frame, found: 0 })
  }
  meet(cell, age, hue) {
    const t = clockOf(age, this.frame)
    if (t >= 2) return
    const spring = springOf(t)
    if (spring <= 0) return
    let at = this.number[cell] - this.base
    if (at < 0) {
      at = this.found++
      if (at === this.lit.length) for (const key of ['lit', 'pulses', 'turns', 'held', 'ages', 'tints']) this[key] = roomier(this[key], at + 1)
      this.number[cell] = this.base + at
      this.lit[at] = cell; this.pulses[at] = 0; this.turns[at] = this.turn
    }
    const all = this.pulses[at] += spring, share = spring / all
    if (this.turns[at] < share) { this.turns[at] /= share; this.held[at] = spring; this.ages[at] = t; this.tints[at] = hue }
    else this.turns[at] = (this.turns[at] - share) / (1 - share)
  }
  end() {
    this.data = roomier(this.data, (this.count + this.found) * 6)
    const { data, width } = this
    for (let i = 0; i < this.found; i++) {
      const cell = this.lit[i], spring = this.held[i], hue = wheel[this.tints[i]], white = whitenessOf(this.ages[i], this.frame) * 0.75
      const light = (1 + spring * 7) * spring, at = this.count++ * 6
      data[at] = this.x + cell % width; data[at + 1] = this.y + Math.floor(cell / width)
      for (let k = 0; k < 3; k++) data[at + 2 + k] = (hue[k] + (1 - hue[k]) * white) * light
      data[at + 5] = spring
    }
  }
}

/** THE GLOBE'S PEERS. Each stays, then leaves, and another of its release takes its number somewhere else, dark until it first lights. There are as
 *  many as the globe's size asks for: on a larger one more join them, met in the middle of what they do, and those there were go on. */
export class Swarms {
  constructor(world) {
    this.world = world
    this.clock = 0
    this.last = null
    this.count = 0
    for (const key of ['wake', 'litAt', 'leavesAt', 'nextLight']) this[key] = new Float64Array(1)
    this.dir = new Float32Array(3)
    this.of = new Uint8Array(1)
  }
  number(count) {
    for (const key of ['wake', 'litAt', 'leavesAt', 'nextLight', 'of']) this[key] = roomier(this[key], count)
    this.dir = roomier(this.dir, count * 3)
    for (let index = this.count; index < count; index++) {
      this.of[index] = this.world.release()
      this.put(index)
      this.meet(index)
    }
    this.count = count
  }
  /** In the middle of what it does. */
  meet(index) {
    const whole = metStay(), left = Math.random() * whole, between = peak + wait(), next = Math.random() * between
    this.litAt[index] = next - between >= left - whole ? this.clock + next - between : -Infinity
    this.leavesAt[index] = this.clock + left
    this.nextLight[index] = this.clock + next
    this.wake[index] = this.clock + Math.min(left, next)
  }
  put(index) {
    const country = this.world.country(this.of[index]), list = this.world.places[country], at = this.world.cursors[country]
    this.world.cursors[country] = (at + 1) % (list.length / 3)
    for (let k = 0; k < 3; k++) this.dir[index * 3 + k] = list[at * 3 + k]
  }
  rest() { this.last = null }
  /** `share` of them may be seen, the same ones for the same share; nothing is done for one that is not in the window, and it
   *  is met anew when it comes. `sight`: the eye's three directions, the disc's middle and radius in pixels. */
  frame(now, share, sight, dots) {
    const before = this.last === null ? -Infinity : this.clock
    if (this.last !== null && now > this.last) this.clock += now - this.last
    this.last = now
    const { clock, dir, wake, litAt, leavesAt, nextLight } = this, { right, up, aim, x: cx, y: cy, radius, horizon, box } = sight
    const within = share >= 1 ? 4294967295 : Math.floor(share * 4294967295), out = radius / horizon, hues = this.world.hues
    if (within === 0 || !box.width || !box.height) return
    for (let i = 0; i < this.count; i++) {
      if (share < 1 && (Math.imul(i, 2654435769) >>> 0) > within) continue
      const a = dir[i * 3], b = dir[i * 3 + 1], c = dir[i * 3 + 2], z = aim[0] * a + aim[1] * b + aim[2] * c
      if (z <= 1 / 6 + 0.001) continue
      const scale = out / (6 - z)
      const px = Math.floor(cx + (right[0] * a + right[1] * b + right[2] * c) * scale) - box.x
      const py = Math.floor(cy - (up[0] * a + up[1] * b + up[2] * c) * scale) - box.y
      if (px < 0 || py < 0 || px >= box.width || py >= box.height) continue
      if (wake[i] <= before) this.meet(i)
      else if (wake[i] <= clock) {
        // (Another, somewhere else: seen there from the next frame on.)
        if (leavesAt[i] <= clock) { this.put(i); this.meet(i); litAt[i] = -Infinity; continue }
        litAt[i] = clock
        nextLight[i] = clock + peak + wait()
        wake[i] = Math.min(leavesAt[i], nextLight[i])
      }
      const age = clock - litAt[i]
      if (age < shownFor) dots.meet(py * box.width + px, age, hues[this.of[i]])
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
      const held = new Uint8Array(columns * rows), above = new Float32Array(columns), under = new Float32Array(columns)
      const runs = []
      let count = 0
      for (let row = 0; row < rows; row++) {
        const spans = inside(loops, (row + 0.5 - below) / fine)
        for (let s = 0; s < spans.length; s += 2) {
          const from = Math.max(0, Math.ceil(spans[s] - left - 0.5)), to = Math.min(columns, Math.ceil(spans[s + 1] - left - 0.5))
          if (to > from) { runs.push(row, from, to); count += to - from }
        }
      }
      const places = new Int32Array(count)
      for (let run = 0, at = 0; run < runs.length; run += 3) {
        const row = runs[run], part = row >= below ? above : under
        for (let column = runs[run + 1], end = runs[run + 2]; column < end; column++) {
          const place = row * columns + column
          held[place] = 1
          places[at++] = place
          part[column] += 1 / fine
        }
      }
      const stretch = new Float32Array(columns), share = new Float32Array(columns)
      for (let column = 0; column < columns; column++) {
        const away = left + column + 0.5 - centre.x
        stretch[column] = (centre.y - Math.sqrt(Math.max(radius * radius - away * away, 0))) / own.high
        share[column] = clamp(1 - (left + column + 0.5 - first) / length, 0, 1)
      }
      return { left, columns, below, rows, held, places, above, under, stretch, share }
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
 *  how many of its place's country's peers are that colour. So the colours go along the word as the globe turns. (`scale`: its pixels to a point. It is
 *  asked by points, so a zoomed word has the same colours.) */
class Map {
  constructor(word, world, scale) {
    this.word = word
    this.scale = scale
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
    // (A pixel the letter does not hold is as the one under it: a zoomed letter's edge can be in it.)
    this.places.forEach((places, index) => {
      const { columns } = word.letters[index]
      for (let column = 0; column < columns; column++) {
        let value = 0
        for (let at = column; at < places.length && !value; at += columns) value = places[at]
        for (let at = column; at < places.length; at += columns) value = places[at] ||= value
      }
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
  colour(index, x, y, pick) {
    const { seen, scale } = this, { columns, left, below, rows } = this.word.letters[index]
    const column = clamp(Math.floor(x * scale) - left, 0, columns - 1), row = clamp(Math.floor(y * scale) + below / fine, 0, rows / fine - 1)
    const shares = seen ? this.colours[this.order[Math.min(Math.floor(this.places[index][row * columns + column] * seen), seen - 1)]] : this.whole
    for (let hue = 0; hue < 12; hue++) if (pick < shares[hue]) return hue
    return 11
  }
}

// (Where a peer is, if that is not known yet; or if its pixel is not the letter's.)
const unplaced = -(2 ** 31), outside = 2 ** 31 - 1

/** The word's peers: each at a place of its letter's shape, moving with it, in a colour of that place's taken anew as it lights. What a peer does is
 *  no matter of the word's size: the word may be taken at another one, and they go on. */
export class WordPeers {
  constructor(world) {
    this.world = world
    this.clock = 0
    this.last = null
    this.crowds = []
  }
  /** The word at a size, `scale` pixels to a point of the cover; `plain`: it and its scale as when nothing is zoomed. */
  take(word, scale, plain) {
    if (this.map?.word !== plain.word) this.map = new Map(plain.word, this.world, plain.scale)
    word.letters.forEach((letter, index) => {
      const crowd = this.crowds[index]
      if (!crowd) this.crowds[index] = { count: 0, wake: new Float64Array(1), litAt: new Float64Array(1), leavesAt: new Float64Array(1), nextLight: new Float64Array(1), spot: new Float64Array(1), across: new Int32Array(1), up: new Int32Array(1), into: new Float32Array(1), pick: new Float32Array(1), tint: new Uint8Array(1) }
      else this.number(crowd, Math.round(crowd.count * letter.places.length / this.word.letters[index].places.length), true, index, word, scale)
    })
    this.word = word
    this.scale = scale
    this.stance = null
  }
  /** So many in a letter. Those who join it are met in the middle of what they do where the letter is larger, and light at once where its crowd grows. */
  number(crowd, count, met, index, word, scale) {
    for (const key in crowd) if (key !== 'count') crowd[key] = roomier(crowd[key], count)
    for (let i = crowd.count; i < count; i++) {
      this.put(crowd, i)
      crowd.into[i] = Math.random()
      if (met) this.meet(crowd, i, index, word.letters[index], scale)
      else { crowd.litAt[i] = -Infinity; crowd.wake[i] = crowd.nextLight[i] = this.clock; crowd.leavesAt[i] = this.clock + Math.random() * metStay() }
    }
    crowd.count = count
  }
  /** In the middle of what it does. */
  meet(crowd, i, index, letter, scale) {
    const between = peak + wait(), next = Math.random() * between
    crowd.litAt[i] = this.clock + next - between
    crowd.nextLight[i] = this.clock + next
    crowd.leavesAt[i] = this.clock + Math.random() * metStay()
    crowd.wake[i] = Math.min(crowd.nextLight[i], crowd.leavesAt[i])
    crowd.tint[i] = this.tintOf(crowd, i, index, letter, scale)
  }
  put(crowd, i) { crowd.spot[i] = Math.random(); crowd.pick[i] = Math.random(); crowd.across[i] = unplaced }
  tintOf(crowd, i, index, letter, scale) {
    const place = letter.places[Math.floor(crowd.spot[i] * letter.places.length)], column = place % letter.columns
    return this.map.colour(index, (letter.left + column + 0.5) / scale, (Math.floor(place / letter.columns) + 0.5 - letter.below) / fine / scale, crowd.pick[i])
  }
  rest() { this.last = null }
  frame(now, sight, stance, box, perPixel, dots) {
    const before = this.last === null ? -Infinity : this.clock
    if (this.last !== null && now > this.last) this.clock += now - this.last
    this.last = now
    this.map.look(sight)
    const { clock, word } = this, { x: cx, y: cy } = word.centre, scale = stance.scale
    // (A peer's pixel is found anew as the word moves; while it stands, only once.)
    const moves = this.stance?.scale !== scale || this.stance.reach !== stance.reach, right = box.left + box.width, bottom = box.top - box.height
    this.stance = stance
    word.letters.forEach((letter, index) => {
      const { columns, below, rows, left, held, places } = letter, stretch = new Float32Array(columns)
      for (let column = 0; column < columns; column++) stretch[column] = word.height(letter, column, stance)
      const crowd = this.crowds[index], end = Math.floor(word.area(letter, stance) * perPixel[index])
      if (end > crowd.count) this.number(crowd, end, false)
      else crowd.count = end
      const { wake, litAt, leavesAt, nextLight, spot, into, tint, across, up } = crowd
      // Where it is now: its height stretched, then out from the globe's middle; and the pixel there, if its middle, brought back the same way,
      // is the letter's.
      const find = i => {
        const place = places[Math.floor(spot[i] * places.length)], column = place % columns, high = (Math.floor(place / columns) + 0.5 - below) / fine
        const x = Math.floor(cx + (left + column + into[i] - cx) * scale), y = Math.floor(cy + ((high > 0 ? high * stretch[column] : high) - cy) * scale)
        const from = Math.floor(cx + (x + 0.5 - cx) / scale - left), height = cy + (y + 0.5 - cy) / scale
        const back = Math.floor((height > 0 ? height / stretch[from] : height) * fine + below)
        up[i] = y
        across[i] = from >= 0 && from < columns && back >= 0 && back < rows && held[back * columns + from] === 1 ? x : outside
      }
      for (let i = 0; i < end; i++) {
        if (moves || across[i] === unplaced) find(i)
        // (Nothing is done for one that is not in the window; it is met anew when it comes.)
        if (across[i] !== outside && (across[i] < box.left || across[i] >= right || up[i] > box.top || up[i] <= bottom)) continue
        if (wake[i] <= before) this.meet(crowd, i, index, letter, this.scale)
        else if (wake[i] <= clock) {
          while (leavesAt[i] <= clock) { this.put(crowd, i); litAt[i] = -Infinity; nextLight[i] = leavesAt[i] + wait(); leavesAt[i] += stay() }
          if (nextLight[i] <= clock) { litAt[i] = clock; tint[i] = this.tintOf(crowd, i, index, letter, this.scale); nextLight[i] = clock + peak + wait() }
          wake[i] = Math.min(leavesAt[i], nextLight[i])
          if (across[i] === unplaced) continue
        }
        if (across[i] !== outside) dots.meet((box.top - up[i]) * box.width + across[i] - box.left, clock - litAt[i], tint[i])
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
