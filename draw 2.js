// WHAT DRAWS THEM: the globe is traced for every pixel of the screen (GlobeShader.metal), and each lit peer is one pixel over it. In light as it
// adds up, then put to the screen: with WebGPU as bright as the display goes, past white; with WebGL 2, where there is no WebGPU, up to white.
// `frame`: { width, height, x, y, radius (the disc, in pixels), right, up, aim, ink, land, ocean, ground (r, g, b of the page, as the screen is told),
// dots (Float32Array: x, y, r, g, b, a), count }.

const tan = 1 / Math.sqrt(35), relief = 0.006

const WGSL = `
struct Globe { right: vec4f, up: vec4f, aim: vec4f, disc: vec4f, ink: vec4f, ground: vec4f }
@group(0) @binding(0) var<uniform> u: Globe;
@group(0) @binding(1) var coast: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;

@vertex fn whole(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1), 0.0, 1.0);
}
// Texels to the nearest coast, less than nothing on land.
fn far(g: vec3f) -> f32 {
  let uv = vec2f(0.5 + atan2(g.x, g.z) / 6.283185307179586, 0.5 - asin(clamp(g.y, -1.0, 1.0)) / 3.141592653589793);
  return (textureSampleLevel(coast, smp, uv, 0.0).r * 255.0 - 128.0) / 16.0;
}
fn geo(p: vec3f) -> vec3f { return normalize(u.right.xyz * p.x + u.up.xyz * p.y + u.aim.xyz * p.z); }
fn linear(c: vec3f) -> vec3f { return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045)); }
fn wide(c: vec3f) -> vec3f {
  return vec3f(dot(c, vec3f(0.8224621, 0.1775380, 0.0)), dot(c, vec3f(0.0331942, 0.9668058, 0.0)), dot(c, vec3f(0.0170826, 0.0723974, 0.9105199)));
}
fn painted(alpha: f32) -> vec4f { return vec4f(wide(linear(u.ink.rgb * alpha + u.ground.rgb * (1.0 - alpha))), 1.0); }

@fragment fn globe(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let eps = ${relief};
  let q = vec2f(at.x - u.disc.x, u.disc.y - at.y) / u.disc.z * ${tan};
  let ro = vec3f(0.0, 0.0, 6.0);
  let rd = normalize(vec3f(q, -1.0));
  let b = dot(ro, rd);
  let outer = b * b - (36.0 - (1.0 + eps) * (1.0 + eps));
  if (outer < 0.0) { return painted(0.0); }
  var t = -b - sqrt(outer);
  let leaves = -b + sqrt(outer);
  var p = ro;
  var hit = false;
  for (var i = 0; i < 40; i++) {
    p = ro + rd * t;
    let f = length(p) - (1.0 + eps * (1.0 - smoothstep(-6.0, 0.0, far(geo(p)))));
    if (f < 0.0007) { hit = true; break; }
    t += f * 0.85;
    if (t > leaves) { break; }
  }
  if (!hit) { return painted(0.0); }
  if (far(geo(p)) < 0.0) { return painted(u.ink.w); }
  // Glass: the far side's land, a whisper of it.
  var alpha = u.ground.w;
  let inner = b * b - 35.0;
  if (inner > 0.0 && far(geo(ro + rd * (-b + sqrt(inner)))) < 0.0) { alpha += 0.0125; }
  return painted(alpha);
}

struct Dot { @builtin(position) place: vec4f, @location(0) light: vec4f }
@vertex fn dot_(@location(0) at: vec2f, @location(1) light: vec4f) -> Dot {
  return Dot(vec4f((at.x + 0.5) / u.right.w * 2.0 - 1.0, 1.0 - (at.y + 0.5) / u.up.w * 2.0, 0.0, 1.0), light);
}
@fragment fn lit(in: Dot) -> @location(0) vec4f { return in.light; }

@group(0) @binding(3) var drawn: texture_2d<f32>;
@fragment fn shown(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let c = max(textureLoad(drawn, vec2i(at.xy), 0).rgb, vec3f(0.0));
  return vec4f(select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308)), 1.0);
}`

const numbers = f => new Float32Array([...f.right, f.width, ...f.up, f.height, ...f.aim, 0, f.x, f.y, f.radius, 0, ...f.ink, f.land, ...f.ground, f.ocean])
/** What of the screen the globe is in. */
const boxOf = f => {
  const reach = Math.ceil(f.radius * (1 + 2 * relief)) + 2, x = Math.max(0, Math.floor(f.x - reach)), y = Math.max(0, Math.floor(f.y - reach))
  return { x, y, width: Math.max(0, Math.min(f.width, Math.ceil(f.x + reach)) - x), height: Math.max(0, Math.min(f.height, Math.ceil(f.y + reach)) - y) }
}
const linear = c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4

async function webgpu(canvas, coast) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
  const device = await adapter?.requestDevice()
  const context = device && canvas.getContext('webgpu')
  if (!context) return null
  const format = 'rgba16float'
  const set = { device, format, colorSpace: 'display-p3', alphaMode: 'opaque' }
  try { context.configure({ ...set, toneMapping: { mode: 'extended' } }) } catch { context.configure(set) }
  const module = device.createShaderModule({ code: WGSL })
  const texture = device.createTexture({ size: [coast.width, coast.height], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST })
  device.queue.writeTexture({ texture }, coast.texels, { bytesPerRow: coast.width }, [coast.width, coast.height])
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'clamp-to-edge' })
  const uniforms = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  const over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }
  const line = (vertex, fragment, rest = {}) => device.createRenderPipelineAsync({ layout: 'auto', vertex: { module, entryPoint: vertex, ...rest.vertex }, fragment: { module, entryPoint: fragment, targets: [{ format, ...rest.target }] }, primitive: { topology: rest.topology ?? 'triangle-list' } })
  const [globe, dots, shown] = await Promise.all([
    line('whole', 'globe'),
    line('dot_', 'lit', { topology: 'point-list', target: { blend: { color: over, alpha: over } }, vertex: { buffers: [{ arrayStride: 24, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }, { shaderLocation: 1, offset: 8, format: 'float32x4' }] }] } }),
    line('whole', 'shown'),
  ])
  const globeBind = device.createBindGroup({ layout: globe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uniforms } }, { binding: 1, resource: texture.createView() }, { binding: 2, resource: sampler }] })
  const dotsBind = device.createBindGroup({ layout: dots.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uniforms } }] })
  let target, targetView, shownBind, vertices
  return {
    kind: 'webgpu',
    lost: device.lost,
    draw(f) {
      if (target?.width !== f.width || target?.height !== f.height) {
        target?.destroy()
        target = device.createTexture({ size: [f.width, f.height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING })
        targetView = target.createView()
        shownBind = device.createBindGroup({ layout: shown.getBindGroupLayout(0), entries: [{ binding: 3, resource: targetView }] })
      }
      const bytes = f.count * 24
      if (!vertices || vertices.size < bytes) { vertices?.destroy(); vertices = device.createBuffer({ size: Math.max(bytes * 2, 65536), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST }) }
      device.queue.writeBuffer(uniforms, 0, numbers(f))
      if (bytes) device.queue.writeBuffer(vertices, 0, f.dots, 0, f.count * 6)
      const encoder = device.createCommandEncoder(), [r, g, b] = f.ground.map(linear), box = boxOf(f)
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view: targetView, loadOp: 'clear', storeOp: 'store', clearValue: { r, g, b, a: 1 } }] })
      if (box.width && box.height) {
        pass.setPipeline(globe); pass.setBindGroup(0, globeBind); pass.setScissorRect(box.x, box.y, box.width, box.height); pass.draw(3)
        pass.setScissorRect(0, 0, f.width, f.height)
      }
      if (f.count) { pass.setPipeline(dots); pass.setBindGroup(0, dotsBind); pass.setVertexBuffer(0, vertices); pass.draw(f.count) }
      pass.end()
      const last = encoder.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }] })
      last.setPipeline(shown); last.setBindGroup(0, shownBind); last.draw(3); last.end()
      device.queue.submit([encoder.finish()])
    },
  }
}

const GLSL = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform vec4 u[6];
`
const WHOLE = GLSL + `void main() { gl_Position = vec4(float(gl_VertexID & 1) * 4.0 - 1.0, float(gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0); }`
const GLOBE = GLSL + `uniform sampler2D coast;
out vec4 color;
float far(vec3 g) {
  vec2 uv = vec2(0.5 + atan(g.x, g.z) / 6.283185307179586, 0.5 - asin(clamp(g.y, -1.0, 1.0)) / 3.141592653589793);
  return (textureLod(coast, uv, 0.0).r * 255.0 - 128.0) / 16.0;
}
vec3 geo(vec3 p) { return normalize(u[0].xyz * p.x + u[1].xyz * p.y + u[2].xyz * p.z); }
vec3 linear(vec3 c) { return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThanEqual(c, vec3(0.04045))); }
vec3 wide(vec3 c) { return vec3(dot(c, vec3(0.8224621, 0.1775380, 0.0)), dot(c, vec3(0.0331942, 0.9668058, 0.0)), dot(c, vec3(0.0170826, 0.0723974, 0.9105199))); }
vec4 painted(float alpha) { return vec4(wide(linear(u[4].rgb * alpha + u[5].rgb * (1.0 - alpha))), 1.0); }
void main() {
  float eps = ${relief};
  vec2 at = vec2(gl_FragCoord.x, u[1].w - gl_FragCoord.y);
  vec2 q = vec2(at.x - u[3].x, u[3].y - at.y) / u[3].z * ${tan};
  vec3 ro = vec3(0.0, 0.0, 6.0), rd = normalize(vec3(q, -1.0));
  float b = dot(ro, rd), outer = b * b - (36.0 - (1.0 + eps) * (1.0 + eps));
  if (outer < 0.0) { color = painted(0.0); return; }
  float t = -b - sqrt(outer), leaves = -b + sqrt(outer);
  vec3 p = ro;
  bool hit = false;
  for (int i = 0; i < 40; i++) {
    p = ro + rd * t;
    float f = length(p) - (1.0 + eps * (1.0 - smoothstep(-6.0, 0.0, far(geo(p)))));
    if (f < 0.0007) { hit = true; break; }
    t += f * 0.85;
    if (t > leaves) break;
  }
  if (!hit) { color = painted(0.0); return; }
  if (far(geo(p)) < 0.0) { color = painted(u[4].w); return; }
  float alpha = u[5].w, inner = b * b - 35.0;
  if (inner > 0.0 && far(geo(ro + rd * (-b + sqrt(inner)))) < 0.0) alpha += 0.0125;
  color = painted(alpha);
}`
const DOT = GLSL + `layout(location = 0) in vec2 at;
layout(location = 1) in vec4 light;
out vec4 its;
void main() { its = light; gl_PointSize = 1.0; gl_Position = vec4((at.x + 0.5) / u[0].w * 2.0 - 1.0, 1.0 - (at.y + 0.5) / u[1].w * 2.0, 0.0, 1.0); }`
const LIT = GLSL + `in vec4 its; out vec4 color; void main() { color = its; }`
const SHOWN = (wide) => GLSL + `uniform sampler2D drawn;
out vec4 color;
void main() {
  vec3 c = texelFetch(drawn, ivec2(gl_FragCoord.xy), 0).rgb;
  ${wide ? '' : 'c = vec3(dot(c, vec3(1.2249402, -0.2249404, 0.0)), dot(c, vec3(-0.0420569, 1.0420571, 0.0)), dot(c, vec3(-0.0196376, -0.0786361, 1.0982735)));'}
  c = clamp(c, 0.0, 1.0);
  color = vec4(mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92, lessThanEqual(c, vec3(0.0031308))), 1.0);
}`

function webgl(canvas, coast) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' })
  if (!gl || !gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) return null
  gl.getExtension('EXT_float_blend')
  let wide = false
  if ('drawingBufferColorSpace' in gl) { gl.drawingBufferColorSpace = 'display-p3'; wide = gl.drawingBufferColorSpace === 'display-p3' }
  const program = (vertex, fragment) => {
    const made = gl.createProgram()
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) { const shader = gl.createShader(kind); gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(made, shader) }
    gl.linkProgram(made)
    if (!gl.getProgramParameter(made, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(made) || 'a shader does not compile')
    return { made, u: gl.getUniformLocation(made, 'u') }
  }
  const globe = program(WHOLE, GLOBE), dots = program(DOT, LIT), shown = program(WHOLE, SHOWN(wide))
  const textureOf = (filter, wrap) => {
    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return texture
  }
  const field = textureOf(gl.LINEAR, gl.REPEAT)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, coast.width, coast.height, 0, gl.RED, gl.UNSIGNED_BYTE, coast.texels)
  const target = textureOf(gl.NEAREST, gl.CLAMP_TO_EDGE), buffer = gl.createFramebuffer(), vertices = gl.createBuffer(), none = gl.createVertexArray(), array = gl.createVertexArray()
  gl.bindVertexArray(array)
  gl.bindBuffer(gl.ARRAY_BUFFER, vertices)
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0)
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8)
  let width, height
  return {
    kind: 'webgl2',
    lost: new Promise(done => canvas.addEventListener('webglcontextlost', done, { once: true })),
    draw(f) {
      if (width !== f.width || height !== f.height) {
        ;({ width, height } = f)
        gl.bindTexture(gl.TEXTURE_2D, target)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null)
        gl.bindFramebuffer(gl.FRAMEBUFFER, buffer)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0)
      }
      const all = numbers(f), box = boxOf(f), use = one => { gl.useProgram(one.made); gl.uniform4fv(one.u, all) }
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer)
      gl.viewport(0, 0, width, height)
      gl.clearColor(...f.ground.map(linear), 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.bindVertexArray(none)
      if (box.width && box.height) {
        use(globe)
        gl.bindTexture(gl.TEXTURE_2D, field)
        gl.enable(gl.SCISSOR_TEST); gl.scissor(box.x, height - box.y - box.height, box.width, box.height)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        gl.disable(gl.SCISSOR_TEST)
      }
      if (f.count) {
        use(dots)
        gl.bindVertexArray(array)
        gl.bindBuffer(gl.ARRAY_BUFFER, vertices)
        gl.bufferData(gl.ARRAY_BUFFER, f.dots, gl.STREAM_DRAW, 0, f.count * 6)
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        gl.drawArrays(gl.POINTS, 0, f.count)
        gl.disable(gl.BLEND)
        gl.bindVertexArray(none)
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      use(shown)
      gl.bindTexture(gl.TEXTURE_2D, target)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
  }
}

/** The best there is here; nothing where there is neither. `?webgl` in the address asks for the second. */
export async function drawing(canvas, coast) {
  if (!new URLSearchParams(location.search).has('webgl')) {
    try { const made = await webgpu(canvas, coast); if (made) return made } catch (error) { console.warn('WebGPU:', error) }
  }
  return webgl(canvas, coast)
}
