// THE APP'S COVER, LIVE (AboutPageScene, AboutPageLogotype): the globe, the name under it, its first word made of the globe's own peers, and the line
// under that. Every size is a whole number of the screen's pixels and every frame is drawn at its own size; nothing is scaled.
import { Camera, GlobeArrival, NameArrival, peersAfter } from './motion.js'
import { Dots, Swarms, Word, WordPeers, World, outline, topOf, tuck } from './peers.js'
import { drawing } from './draw.js'

// In the cover's points: its side, the globe at rest, the name's top under the globe, between its two words, and the line's capitals under its lowest ink
// and their height (the Mac's text sizes: 22, and 13 slanted).
const side = 420, discRadius = 64, textGap = 15.5, wordGap = 2.5, lineFoot = 12.84
const africa = [0.3090252, 0.12180339, 0.9432218], africaLongitude = 18.14, landing = -20
const stands = 0.25, peersAtOne = 10000
/** How many of the page's points a point of the cover is. On a phone it is as large as on the Mac, held next to it, as in the iPhone's build: an inch of a
 *  phone has 460 / 3 of its points where one of a MacBook has 254 / 2. Elsewhere it is one; less where the window does not hold the cover. */
const onPhone = (460 / 3) / (254 / 2)
const pointIn = box => Math.min(screen.width, screen.height) <= 500 ? onPhone : Math.min(Math.min(box.width, box.height) / side, 1)
const still = matchMedia('(prefers-reduced-motion: reduce)'), dark = matchMedia('(prefers-color-scheme: dark)')

const unpacked = async url => {
  const answer = await fetch(url)
  if (!answer.ok) throw new Error(`${url}: ${answer.status}`)
  return new Response(answer.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}
const coastOf = buffer => {
  const view = new DataView(buffer), width = view.getUint32(0, true), height = view.getUint32(4, true), texels = new Uint8Array(buffer, 8)
  for (let row = 0; row < height; row++) for (let i = row * width + 1, end = (row + 1) * width; i < end; i++) texels[i] += texels[i - 1]
  return { width, height, texels }
}

export async function cover(canvas, svg, soon) {
  const [coast, peers, letters] = await Promise.all([unpacked('land.gz').then(coastOf), unpacked('peers.gz'), fetch('letters.json').then(a => a.json())])
  const draws = await drawing(canvas, coast)
  if (!draws) throw new Error('nothing here to draw with')
  const world = new World(peers), dots = new Dots(), torrent = svg.querySelector('path'), line = svg.querySelector('text')
  let place, swarms, word, camera = new Camera(africa), arrival = null, name = new NameArrival(false), begins = -Infinity
  let frame = 1 / 60, last = null, running = 0

  /** Everything where it stands, for the window as it is. */
  const lay = () => {
    const ratio = devicePixelRatio, box = canvas.getBoundingClientRect()
    const width = Math.max(1, Math.round(box.width * ratio)), height = Math.max(1, Math.round(box.height * ratio))
    if (place?.width === width && place.height === height && place.ratio === ratio) return
    // (The globe is a whole number of pixels from its middle to its edge.)
    const radius = Math.round(discRadius * pointIn(box) * ratio), scale = radius / discRadius
    canvas.width = width
    canvas.height = height
    const x = Math.floor(width / 2), y = Math.floor(height / 2)
    if (radius !== place?.radius) {
      const outlines = letters.super.map(letter => outline(letter.path, scale, Math.round(letter.begins * scale)))
      const next = letters.torrent.flatMap(path => outline(path, scale)), gap = Math.round(wordGap * scale) + 1
      const met = tuck(new Word(outlines, { x: 0, y: 1e6 }), next, gap), up = topOf([...outlines, next]) + Math.round(textGap * scale) + radius
      const middle = met.tip + gap / 2
      const made = new Word(outlines, { x: middle, y: up })
      word = { made, middle, up, torrent: met.at, low: Math.max(...made.letters.map(letter => letter.below)) / 8, peers: new WordPeers(made, world, NameArrival.moments(made.letters.length)) }
      swarms = new Swarms(world, Math.round(peersAtOne * (radius / 128) ** 2))
    }
    place = { width, height, ratio, radius, scale, x, y, left: Math.round(x - word.middle), foot: y + word.up }
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
    torrent.setAttribute('d', letters.torrent.join(''))
    torrent.setAttribute('transform', `matrix(${scale} 0 0 ${-scale} ${place.left + word.torrent} ${place.foot})`)
    line.setAttribute('x', x)
    line.setAttribute('y', Math.round(place.foot + word.low + lineFoot * scale))
    line.setAttribute('font-size', 13 * scale)
    // Where the app's cover has its buttons (AboutPageLayout.buttonsMiddle): half way from the name's lowest ink to the cover's foot. On whole pixels.
    const tall = Math.round(20 * scale), middle = (place.foot + word.low + y + side / 2 * scale) / 2
    soon.style.fontSize = `${13 * scale / ratio}px`
    soon.style.lineHeight = `${tall / ratio}px`
    soon.style.top = `${Math.round(middle - tall / 2) / ratio}px`
  }

  /** The arrival, over the place the globe shows now. */
  const arrive = after => {
    if (still.matches) return
    const now = performance.now() / 1000 + after, [x, , z] = camera.aim
    arrival = new GlobeArrival(now, GlobeArrival.turns(Math.atan2(x, z) * 180 / Math.PI, landing))
    name = new NameArrival(true)
  }

  const draw = time => {
    running = requestAnimationFrame(draw)
    const now = time / 1000, letters = word.made.letters.length
    // (The display's own frame: the shortest there has been of late.)
    if (last !== null && now > last) { const took = now - last; frame = took < frame ? Math.max(took, 1 / 240) : Math.min(frame * 1.01, took, 1 / 60) }
    last = now
    if (arrival?.isOver(now, place.radius)) arrival = null
    const aim = camera.step(now, arrival), flat = Math.hypot(aim[0], aim[2]), right = [aim[2] / flat, 0, -aim[0] / flat]
    const up = [aim[1] * right[2], aim[2] * right[0] - aim[0] * right[2], -aim[1] * right[0]]
    const grown = place.radius * (arrival ? arrival.scale(now) : 1), { x, y, width, height } = place
    const reach = Math.ceil(grown) + 2, box = { x: Math.max(0, x - reach), y: Math.max(0, y - reach) }
    box.width = Math.min(width, x + reach) - box.x
    box.height = Math.min(height, y + reach) - box.y
    const sight = { aim, right, up, x, y, radius: grown, horizon: 1 / Math.sqrt(35), box, edges: [-x / grown, (width - x) / grown, (y - height) / grown, y / grown] }
    const turn = now / 0.32 % 1
    dots.count = 0
    dots.begin(box.x, box.y, box.width, box.height, turn, frame)
    swarms.frame(now, peersAfter(now - begins), sight, dots)
    dots.end()
    const stance = name.stance(arrival, now), crowds = name.crowds(letters, arrival, now), wordBox = word.made.box(stance)
    dots.begin(place.left + wordBox.left, place.foot - 1 - wordBox.top, wordBox.width, wordBox.height, turn, frame)
    word.peers.frame(now, sight, stance, wordBox, crowds, dots)
    dots.end()
    torrent.style.opacity = name.comes('text', letters, arrival, now)
    line.style.opacity = name.comes('line', letters, arrival, now)
    soon.style.opacity = name.comes('buttons', letters, arrival, now) * 0.85
    const ground = dark.matches ? [0, 0, 0] : [1, 1, 1], ink = dark.matches ? [1, 1, 1] : [0.08, 0.08, 0.1]
    draws.draw({ width, height, x, y, radius: grown, right, up, aim, ink, land: 0.32, ocean: 0.1, ground, dots: dots.data, count: dots.count })
  }
  const rest = () => { cancelAnimationFrame(running); running = 0; last = null; swarms?.rest(); word?.peers.rest(); camera.last = null }
  const wake = () => { if (!running) running = requestAnimationFrame(draw) }

  lay()
  arrive(stands)
  begins = arrival ? arrival.began : -Infinity
  new ResizeObserver(lay).observe(canvas)
  addEventListener('resize', lay)
  document.addEventListener('visibilitychange', () => document.hidden ? rest() : wake())
  // A double click on the globe plays its arrival again, as in the app.
  canvas.addEventListener('dblclick', event => {
    const box = canvas.getBoundingClientRect(), far = Math.hypot((event.clientX - box.left) * place.ratio - place.x, (event.clientY - box.top) * place.ratio - place.y)
    if (far <= place.radius * (arrival ? arrival.scale(performance.now() / 1000) : 1)) arrive(0)
  })
  wake()
  draws.lost.then(() => rest())
  return { kind: draws.kind, get frame() { return frame }, get place() { return place }, arrive, get dots() { return dots.count } }
}
