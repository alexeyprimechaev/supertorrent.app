// HOW THE GLOBE AND THE NAME MOVE: the app's own curves (GlobeArrival, GlobeCameraEngine's drift, LogotypeArrival), number for number.
// All times are in seconds, all sizes in the globe's resting size.

const clamp = (x, low, high) => Math.min(Math.max(x, low), high)

/** A motion goes its own way at first and passes into a spring's, a little past its place and back. */
const bounce = (damping, stiffness) => {
  const swing = stiffness * Math.sqrt(1 - damping * damping), farthest = Math.PI / swing
  return {
    left(after, own) {
      if (!(after > 0)) return own
      const spring = Math.exp(-damping * stiffness * after) * (Math.cos(swing * after) + damping * stiffness / swing * Math.sin(swing * after))
      const gone = Math.min(after / farthest, 1), share = gone * gone * (3 - 2 * gone)
      return own * (1 - share) + spring * share
    },
    most: after => after < farthest ? 1 : Math.exp(-damping * stiffness * after) * stiffness / swing,
  }
}

/** What is left after `phase` of so many equal lags one behind another. */
const remaining = (phase, order) => {
  let term = 1, sum = 1
  for (let lag = 1; lag < order; lag++) { term *= phase / lag; sum += term }
  return sum * Math.exp(-phase)
}

const driftLap = 60, driftRate = 2 * Math.PI / driftLap
const topScale = 2, mark = { scale: 1.8, time: 0.4 }, order = 8
const rising = phase => remaining(phase, order) * (1 - remaining(phase, 2))
let crest = 0
for (let phase = 0; phase <= order; phase += 0.001) if (rising(phase) > rising(crest)) crest = phase
const turning = phase => rising(phase) / rising(crest)
const phaseWhenLeft = left => {
  let low = crest, high = 2 * crest
  while (turning(high) > left) high *= 2
  for (let i = 0; i < 52; i++) { const middle = (low + high) / 2; if (turning(middle) > left) low = middle; else high = middle }
  return low
}
const rate = phaseWhenLeft((mark.scale - 1) / (topScale - 1)) / mark.time
const spread = { times: 4 / 1.5, over: 0.25 }, spreadRate = order / spread.over
const timeAt = own => {
  const phase = spreadRate * own
  return own + (spread.times - 1) * (own * remaining(phase, order) + spread.over * (1 - remaining(phase, order + 1)))
}
const ownAt = time => {
  if (!(time > 0)) return 0
  let own = Math.max(time / spread.times, time - (spread.times - 1) * spread.over)
  for (let i = 0; i < 32; i++) {
    const step = (time - timeAt(own)) / (1 + (spread.times - 1) * remaining(spreadRate * own, order))
    own += step
    if (step < 1e-9) break
  }
  return own
}
const timeWhenLeft = left => timeAt(phaseWhenLeft(left) / rate)
const top = timeAt(crest / rate)
const spinAfter = time => time > 0 ? turning(rate * ownAt(time)) : 0

/** The spin summed from the beginning, at sixty moments a second, and by the cubic between two of them. */
const sums = (() => {
  const step = 1 / 60, spent = [0], spins = [spinAfter(0)]
  while (spent.length < 60 || spins[spins.length - 1] > 1e-7) {
    const at = (spins.length - 1) * step, next = spinAfter(at + step)
    spent.push(spent[spent.length - 1] + step / 6 * (spins[spins.length - 1] + 4 * spinAfter(at + step / 2) + next))
    spins.push(next)
  }
  return { step, spent, spins, all: spent[spent.length - 1] }
})()
const spentTo = time => {
  const place = time / sums.step
  if (place >= sums.spent.length - 1) return sums.all
  const at = Math.floor(place), share = place - at, rest = 1 - share
  return sums.spent[at] * (1 + 2 * share) * rest * rest + sums.spent[at + 1] * share * share * (3 - 2 * share)
    + sums.step * (sums.spins[at] * share * rest * rest - sums.spins[at + 1] * share * share * rest)
}
const bounces = { from: 0.8, after: timeWhenLeft(0.8 / (topScale - 1)) }, globeBounce = bounce(0.65, 5)

/** The share of the globe's peers that are there so long after its arrival began. */
export const peersAfter = time => !(time > 0) ? 0 : time >= top ? 1 : spinAfter(time) ** 3

/** The globe winds up to twice its size and speed, and comes to rest in one motion. */
export class GlobeArrival {
  constructor(began, turns = 1.5) {
    this.began = began
    this.topPace = 1 + turns * driftLap / sums.all
  }
  /** The turns from `longitude` that land it at `landing` (degrees), the nearest to a turn and a half. */
  static turns(longitude, landing) {
    const gone = turns => {
      const lands = timeWhenLeft(Math.min(sums.all / (turns * driftLap), 1))
      return lands / driftLap + turns * spentTo(lands) / sums.all
    }
    const way = (longitude - landing) / 360, part = way - Math.floor(way)
    const ways = [0, 1, 2, 3].map(whole => {
      let few = 0.1, many = 4
      for (let i = 0; i < 40; i++) { const middle = (few + many) / 2; if (gone(middle) < part + whole) few = middle; else many = middle }
      return many
    })
    return ways.reduce((best, one) => Math.abs(one - 1.5) < Math.abs(best - 1.5) ? one : best)
  }
  scale(now) {
    const after = now - this.began, plain = (topScale - 1) * spinAfter(after)
    if (!(after > bounces.after)) return 1 + plain
    return 1 + bounces.from * globeBounce.left(after - bounces.after, plain / bounces.from)
  }
  /** How far it turns between two moments besides its drift, in seconds of that drift. */
  lead(start, end) {
    const sum = time => time > this.began ? spentTo(time - this.began) : 0
    return (this.topPace - 1) * (sum(end) - sum(start))
  }
  isOver(now, radius) {
    if (!(now > this.began)) return false
    const owed = (this.topPace - 1) * (sums.all - spentTo(now - this.began)) * driftRate
    return bounces.from * globeBounce.most(now - this.began - bounces.after) * radius < 0.5 && owed * radius < 0.5
  }
}

/** THE IDLE CAMERA: one lap a minute about the planet's own axis, over the equator, and what an arrival turns it besides. */
export class Camera {
  constructor(aim) { this.aim = [...aim]; this.velocity = [0, 0, 0]; this.last = null }
  step(now, arrival) {
    const dt = clamp(this.last === null ? 1 / 120 : now - this.last, 0, 0.25)
    this.last = now
    let [x, y, z] = this.aim, [vx, vy, vz] = this.velocity
    let dx = -z * driftRate, dy = 0, dz = x * driftRate
    const nx = -y * x, ny = 1 - y * y, nz = -y * z, long = Math.hypot(nx, ny, nz), down = Math.asin(clamp(y, -1, 1)) * driftRate
    if (long > 1e-4) { dx -= nx / long * down; dy -= ny / long * down; dz -= nz / long * down }
    const taken = 1 - Math.exp(-dt / 0.6)
    vx += (dx - vx) * taken; vy += (dy - vy) * taken; vz += (dz - vz) * taken
    const off = vx * x + vy * y + vz * z
    vx -= off * x; vy -= off * y; vz -= off * z
    const speed = Math.hypot(vx, vy, vz)
    if (speed > 1e-7) {
      const c = Math.cos(speed * dt), s = Math.sin(speed * dt) / speed
      x = c * x + s * vx; y = c * y + s * vy; z = c * z + s * vz
    }
    if (arrival) {
      const angle = -driftRate * arrival.lead(now - dt, now), c = Math.cos(angle), s = Math.sin(angle)
      ;[x, z] = [x * c + z * s, z * c - x * s]
      ;[vx, vz] = [vx * c + vz * s, vz * c - vx * s]
    }
    const size = Math.hypot(x, y, z)
    this.aim = [x / size, y / size, z / size]
    this.velocity = [vx, vy, vz]
    return this.aim
  }
}

// THE NAME. Its first word is carried by the globe, held to it by a spring; its letters come one after another, over their brightness at rest to a height
// and down again; then its other word, the pause, and the line under it.
const disc = 128
const begins = 1.8, restCrowd = 1.25, heightCrowd = 4, settling = 0.2, settlingStep = settling / 2
const measure = timeWhenLeft(0.5 / disc) - timeWhenLeft(0.2 / (topScale - 1))
const lasts = 1.5 * measure, climb = lasts * 4 / 5, first = climb * restCrowd / heightCrowd, beginOver = climb / 3, bright = beginOver + first
const pause = 1.5, quicker = 1.33, later = -0.1, faster = 1.65 * 1.5
const joins = timeWhenLeft((begins - 1) / (topScale - 1))
const brightest = Math.cbrt((1 - Math.exp(-heightCrowd)) / (1 - Math.exp(-restCrowd)))
const crowdSeen = lightness => -Math.log(1 - Math.min((1 - Math.exp(-restCrowd)) * lightness ** 3, 1 - Math.exp(-heightCrowd)))

/** The word's size, so many a second from the globe's beginning. */
const course = (() => {
  const arrival = new GlobeArrival(0), step = 1 / 480, swing = 12, damping = 0.45, pace = 1.5, sizes = []
  let beyond = 0, speed = 0, time = 0, moment = 0, last = arrival.scale(0), globe = last
  for (;;) {
    sizes.push(globe + beyond)
    if ((Math.abs(beyond) + Math.abs(speed) / swing) * disc < 0.5 && arrival.isOver(time, disc)) return { step, sizes }
    time += step
    const come = moment > top ? 1 - clamp((globe - 1) / (begins - 1), 0, 1) : 0
    moment += step * (1 + (pace - 1) * come)
    const next = arrival.scale(moment), push = (next - 2 * globe + last) / (step * step)
    speed -= step * (push + 2 * damping * swing * speed + swing * swing * beyond)
    beyond += step * speed
    last = globe
    globe = next
  }
})()
const sizeAfter = time => {
  const place = Math.max(time, 0) / course.step
  if (place >= course.sizes.length - 1) return 1
  const at = Math.floor(place)
  return course.sizes[at] + (course.sizes[at + 1] - course.sizes[at]) * (place - at)
}
export const stanceOf = size => {
  const way = Math.min((size - 1) / (begins - 1), 1), left = way * (1 + Math.max(way, 0)) / 2
  return { reach: left, exaggeration: 1.3 + (4 - 1.3) * left, scale: size }
}

export class NameArrival {
  /** Null: it has not begun. Before all time: all of it is there. */
  constructor(arrives) { this.began = arrives ? null : -Infinity }
  start(globe, now) {
    if (this.began !== null) return
    if (!globe) { this.began = -Infinity; return }
    if (now >= globe.began + joins) this.began = globe.began + joins
  }
  /** How much of the other word (`text`), of the line under the name, or of what stands where the app has its buttons (`buttons`, a frame of 60 after the line), is there. */
  comes(part, letters, globe, now) {
    this.start(globe, now)
    if (this.began === null) return 0
    const takes = (climb + settlingStep * (letters - 1) - bright) / faster / (part === 'text' ? 1 : quicker)
    const way = clamp((now - this.began - bright - later - (part === 'text' ? 0 : pause) - (part === 'buttons' ? 1 / 60 : 0)) / takes, 0, 1)
    return way * way * (3 - 2 * way)
  }
  stance(globe, now) {
    this.start(globe, now)
    return stanceOf(this.began === null ? begins : sizeAfter(now - this.began + joins))
  }
  /** Each letter's peers to a pixel. */
  crowds(letters, globe, now) {
    this.start(globe, now)
    const out = new Array(letters).fill(0)
    if (this.began === null) return out
    return out.map((_, letter) => {
      const since = now - this.began - (letters > 1 ? beginOver * letter / (letters - 1) : 0)
      if (since < climb) return crowdSeen(since < first ? Math.max(since, 0) / first : 1 + (brightest - 1) * (since - first) / (climb - first))
      const left = clamp(1 - (now - this.began - climb - settlingStep * letter) / settling, 0, 1)
      return crowdSeen(1 + (brightest - 1) * left * left)
    })
  }
  /** All it will be asked for, sixty times a second. */
  static moments(letters) {
    const name = new NameArrival(true), globe = new GlobeArrival(0), all = []
    for (let time = 0; time <= lasts + settlingStep * letters + settling; time += 1 / 60) {
      const now = joins + time
      all.push({ stance: name.stance(globe, now), perPixel: name.crowds(letters, globe, now) })
    }
    return all
  }
}
