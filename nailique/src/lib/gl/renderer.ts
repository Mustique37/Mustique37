import { HAND_FRAG, NAIL_FRAG, NAIL_VERT, POOL_FRAG, POOL_VERT, SPRITE_FRAG, SPRITE_VERT } from './shaders'

export type RGB = [number, number, number]

/** Vormparameters: taperlengte, eindbreedte, exponent, afronding, a, b. */
export const SHAPES = {
  ovaal: [0.6, 1, 1, 1.35, 2, 2],
  amandel: [3.1, 0.6, 1.75, 1.15, 1.9, 1.75],
  squoval: [0.8, 0.985, 1, 0.52, 2.5, 2.5],
  vierkant: [1, 0.97, 1, 0.2, 2.3, 2.3],
  ballerina: [3.2, 0.52, 1.3, 0.17, 2.2, 2.2],
  stiletto: [4.4, 0.16, 1.2, 0.34, 1.9, 1.8],
} as const
export type Shape = keyof typeof SHAPES
export const SHAPE_KEYS = Object.keys(SHAPES) as Shape[]

export const FINISHES = ['glans', 'mat', 'chroom', 'kattenoog', 'glitter', 'parelmoer', 'jelly'] as const
export type Finish = (typeof FINISHES)[number]

export const ARTS = [
  'effen', 'french', 'microfrench', 'trapgevel', 'aura', 'golven', 'marmer', 'chroomlijn',
  'druppels', 'bladgoud', 'azalea', 'steentjes', 'schildpad', 'ombre', 'torens', 'stippen',
] as const
export type Art = (typeof ARTS)[number]

export interface NailSpec {
  shape: Shape | readonly number[]
  /** Lengte in halve nagelbreedtes. */
  len: number
  a: RGB
  b: RGB
  finish: Finish
  art: Art
  seed: number
}

export interface NailPose {
  x: number
  y: number
  z?: number
  /** Halve breedte in css px. */
  w: number
  rx?: number
  ry?: number
  rz?: number
  /** Draaipunt langs de lengteas, 0 = nagelriem, 1 = tip. */
  pivot?: number
  /** Nagelriem afgerond (0.9) of recht afgesneden voor een nagel die uit de lak oprijst (0). */
  cuticle?: number
  arch?: number
  alpha?: number
  ghost?: number
  lift?: number
  clipY?: number
  tilt?: [number, number]
  /** Kwastveeg van nagelriem naar tip; 1 of leeg = volledig gelakt. */
  veeg?: number
  /** Teken enkel de schaduw van de nagel. */
  schim?: boolean
  /** Teken enkel de nail art, zonder ondergrond. */
  enkelArt?: boolean
}

export const hexToLinear = (hex: string): RGB => {
  const n = parseInt(hex.slice(1), 16)
  return [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as RGB
}
export const hexToRGB = (hex: string): RGB => {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

type Uniforms = Record<string, WebGLUniformLocation | null>
interface Programma { p: WebGLProgram; u: Uniforms; klaar: boolean }

const BRONNEN = {
  nagel: [NAIL_VERT, NAIL_FRAG],
  vijver: [POOL_VERT, POOL_FRAG],
  letter: [SPRITE_VERT, SPRITE_FRAG],
  hand: [SPRITE_VERT, HAND_FRAG],
} as const
export type ProgrammaNaam = keyof typeof BRONNEN

/** Start het compileren zonder op het resultaat te wachten. */
function begin(gl: WebGL2RenderingContext, naam: ProgrammaNaam): Programma {
  const p = gl.createProgram()!
  const [vs, fs] = BRONNEN[naam]
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    gl.attachShader(p, s)
  }
  gl.linkProgram(p)
  return { p, u: {}, klaar: false }
}

/** Leest het resultaat en verzamelt de uniforms. */
function rondAf(gl: WebGL2RenderingContext, d: Programma) {
  if (d.klaar) return d
  if (!gl.getProgramParameter(d.p, gl.LINK_STATUS)) {
    const logs = (gl.getAttachedShaders(d.p) ?? []).map((s) => gl.getShaderInfoLog(s)).join('\n')
    throw new Error(`Shader: ${gl.getProgramInfoLog(d.p)}\n${logs}`)
  }
  const n = gl.getProgramParameter(d.p, gl.ACTIVE_UNIFORMS)
  for (let i = 0; i < n; i++) {
    const name = gl.getActiveUniform(d.p, i)!.name.replace('[0]', '')
    d.u[name] = gl.getUniformLocation(d.p, name)
  }
  d.klaar = true
  return d
}

const NX = 28
const NY = 72

export class NailRenderer {
  readonly gl: WebGL2RenderingContext
  width = 0
  height = 0
  dpr = 1
  time = 0
  tilt: [number, number] = [0, 0]
  lamp = 0
  sky: RGB = [0.2, 0.02, 0.06]
  floor: RGB = [0.05, 0.004, 0.015]
  /** Camera-afstand in css px; groter is vlakker. */
  distance = 2200
  camera: [number, number] | null = null
  private programmas = new Map<ProgrammaNaam, Programma>()
  private mesh
  private quad
  private count
  private fbo: WebGLFramebuffer | null = null
  private fboTex: WebGLTexture | null = null
  private fboDepth: WebGLRenderbuffer | null = null
  private fboSize: [number, number] = [0, 0]
  private target: 'screen' | 'mirror' = 'screen'

  private static kan?: boolean
  static supported() {
    if (this.kan === undefined) {
      try {
        const gl = document.createElement('canvas').getContext('webgl2')
        this.kan = !!gl
        gl?.getExtension('WEBGL_lose_context')?.loseContext()
      } catch {
        this.kan = false
      }
    }
    return this.kan
  }

  constructor(readonly canvas: HTMLCanvasElement, opts: { preserve?: boolean } = {}) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: !!opts.preserve,
    })
    if (!gl) throw new Error('WebGL2 niet beschikbaar')
    this.gl = gl
    const verts = new Float32Array((NX + 1) * (NY + 1) * 2)
    let k = 0
    for (let j = 0; j <= NY; j++)
      for (let i = 0; i <= NX; i++) {
        verts[k++] = (i / NX) * 2 - 1
        verts[k++] = j / NY
      }
    const idx = new Uint16Array(NX * NY * 6)
    k = 0
    for (let j = 0; j < NY; j++)
      for (let i = 0; i < NX; i++) {
        const a = j * (NX + 1) + i
        const b = a + NX + 1
        idx.set([a, a + 1, b, a + 1, b + 1, b], k)
        k += 6
      }
    this.count = idx.length
    this.mesh = gl.createVertexArray()!
    gl.bindVertexArray(this.mesh)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW)

    this.quad = gl.createVertexArray()!
    gl.bindVertexArray(this.quad)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)

    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthFunc(gl.LEQUAL)
  }

  private programma(naam: ProgrammaNaam) {
    let d = this.programmas.get(naam)
    if (!d) this.programmas.set(naam, (d = begin(this.gl, naam)))
    return rondAf(this.gl, d)
  }

  /** Compileert op de achtergrond, zodat scrollen en typen vlot blijven. */
  async klaar(...namen: ProgrammaNaam[]) {
    const { gl } = this
    for (const n of namen) if (!this.programmas.has(n)) this.programmas.set(n, begin(gl, n))
    const ext = gl.getExtension('KHR_parallel_shader_compile')
    if (ext) {
      const wacht = () => namen.some((n) => !gl.getProgramParameter(this.programmas.get(n)!.p, ext.COMPLETION_STATUS_KHR))
      while (!gl.isContextLost() && wacht()) await new Promise((r) => setTimeout(r, 12))
    }
    for (const n of namen) rondAf(gl, this.programmas.get(n)!)
    return this
  }

  resize(width: number, height: number, dpr: number) {
    const W = Math.max(1, Math.round(width * dpr))
    const H = Math.max(1, Math.round(height * dpr))
    this.width = width
    this.height = height
    this.dpr = dpr
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W
      this.canvas.height = H
    }
  }

  begin(target: 'screen' | 'mirror' = 'screen') {
    const { gl } = this
    this.target = target
    if (target === 'mirror') {
      const s = Math.min(this.dpr, 1)
      const w = Math.max(1, Math.round(this.width * s))
      const h = Math.max(1, Math.round(this.height * s))
      if (!this.fbo || this.fboSize[0] !== w || this.fboSize[1] !== h) this.makeMirror(w, h)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
      gl.viewport(0, 0, w, h)
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    }
    gl.clearColor(0, 0, 0, 0)
    gl.depthMask(true)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
  }

  private makeMirror(w: number, h: number) {
    const { gl } = this
    if (this.fboTex) gl.deleteTexture(this.fboTex)
    if (this.fboDepth) gl.deleteRenderbuffer(this.fboDepth)
    this.fbo ??= gl.createFramebuffer()
    this.fboTex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.fboTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this.fboDepth = gl.createRenderbuffer()
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.fboDepth)
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTex, 0)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.fboDepth)
    this.fboSize = [w, h]
  }

  draw(spec: NailSpec, pose: NailPose) {
    const { gl } = this
    const { p, u } = this.programma('nagel')
    gl.useProgram(p)
    gl.bindVertexArray(this.mesh)
    const s = typeof spec.shape === 'string' ? SHAPES[spec.shape] : spec.shape
    const ghost = pose.ghost ?? 0
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(ghost <= 0 && !pose.schim)
    const cut = pose.cuticle ?? 0.9
    gl.uniform4f(u.uShapeA, s[0], s[1], s[2], s[3])
    gl.uniform4f(u.uShapeB, s[4], s[5], cut, pose.arch ?? 0.42)
    gl.uniform1f(u.uLen, spec.len)
    gl.uniformMatrix4fv(u.uModel, false, model(pose, spec.len))
    const cam = this.camera ?? [this.width / 2, this.height / 2]
    gl.uniform4f(u.uCam, cam[0], cam[1], this.distance, 0)
    gl.uniform2f(u.uView, this.width, this.height)
    gl.uniform1f(u.uLift, pose.lift ?? 0)
    gl.uniform1f(u.uTime, this.time)
    gl.uniform3fv(u.uColA, spec.a)
    gl.uniform3fv(u.uColB, spec.b)
    gl.uniform3fv(u.uSky, this.sky)
    gl.uniform3fv(u.uFloor, this.floor)
    gl.uniform1i(u.uFinish, FINISHES.indexOf(spec.finish))
    gl.uniform1i(u.uArt, ARTS.indexOf(spec.art))
    gl.uniform1f(u.uSeed, spec.seed)
    const t = pose.tilt ?? this.tilt
    gl.uniform2f(u.uTilt, t[0], t[1])
    gl.uniform1f(u.uLamp, this.lamp)
    gl.uniform1f(u.uGhost, ghost)
    gl.uniform1f(u.uAlpha, pose.alpha ?? 1)
    gl.uniform1f(u.uClipY, pose.clipY ?? -1e6)
    gl.uniform1f(u.uVeeg, pose.veeg ?? 1)
    gl.uniform1f(u.uSchim, pose.schim ? 1 : 0)
    gl.uniform1f(u.uEnkelArt, pose.enkelArt ? 1 : 0)
    gl.uniform1f(u.uPx, pose.w * (this.target === 'mirror' ? Math.min(this.dpr, 1) : this.dpr))
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0)
  }

  texture(source: TexImageSource) {
    const { gl } = this
    const t = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return t
  }

  drawSprite(tex: WebGLTexture, rect: [number, number, number, number], tint: RGB, alpha: number, clipY: number, onder = 0) {
    if (alpha <= 0) return
    const { gl } = this
    const { p, u } = this.programma('letter')
    gl.useProgram(p)
    gl.bindVertexArray(this.quad)
    gl.disable(gl.DEPTH_TEST)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.uniform1i(u.uTex, 0)
    // de driehoek bedekt 2x de rechthoek, dus knippen met scissor
    const s = this.target === 'mirror' ? Math.min(this.dpr, 1) : this.dpr
    gl.enable(gl.SCISSOR_TEST)
    gl.scissor(Math.floor(rect[0] * s), Math.floor(rect[1] * s), Math.ceil(rect[2] * s) + 1, Math.ceil(rect[3] * s) + 1)
    gl.uniform4f(u.uRect, rect[0], rect[1], rect[2], rect[3])
    gl.uniform2f(u.uView, this.width, this.height)
    gl.uniform3fv(u.uTint, tint)
    gl.uniform1f(u.uAlpha, alpha)
    gl.uniform1f(u.uClipY, clipY)
    gl.uniform1f(u.uOnder, onder)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.disable(gl.SCISSOR_TEST)
  }

  /** Grijswaardenbeeld als textuur: één byte per punt, met mipmaps voor kleine weergave. */
  kaart(source: TexImageSource) {
    const { gl } = this
    const t = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, source)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return t
  }

  /** De hand: rect = [links, onder, breedte, hoogte] in css px. */
  drawHand(tex: WebGLTexture, rect: [number, number, number, number], huid: RGB, o: { clipY?: number; alpha?: number; nagels: Float32Array; lengtes: Float32Array }) {
    const { gl } = this
    const { p, u } = this.programma('hand')
    gl.useProgram(p)
    gl.bindVertexArray(this.quad)
    gl.disable(gl.DEPTH_TEST)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.uniform1i(u.uTex, 0)
    const s = this.target === 'mirror' ? Math.min(this.dpr, 1) : this.dpr
    gl.enable(gl.SCISSOR_TEST)
    gl.scissor(Math.floor(rect[0] * s), Math.floor(rect[1] * s), Math.ceil(rect[2] * s) + 1, Math.ceil(rect[3] * s) + 1)
    gl.uniform4f(u.uRect, ...rect)
    gl.uniform2f(u.uView, this.width, this.height)
    gl.uniform3fv(u.uTint, huid)
    gl.uniform3fv(u.uSky, this.sky)
    gl.uniform3fv(u.uFloor, this.floor)
    gl.uniform2f(u.uTilt, this.tilt[0], this.tilt[1])
    gl.uniform1f(u.uAlpha, o.alpha ?? 1)
    gl.uniform1f(u.uClipY, o.clipY ?? -1e6)
    gl.uniform1f(u.uLamp, this.lamp)
    gl.uniform4fv(u.uNagel, o.nagels)
    gl.uniform1fv(u.uNagelLen, o.lengtes)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.disable(gl.SCISSOR_TEST)
  }

  drawPool(o: { water: number; deep: RGB; top: RGB; glint: RGB; drops: Float32Array; calm: number }) {
    const { gl } = this
    const { p, u } = this.programma('vijver')
    gl.useProgram(p)
    gl.bindVertexArray(this.quad)
    gl.disable(gl.DEPTH_TEST)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.fboTex)
    gl.uniform1i(u.uTex, 0)
    gl.uniform2f(u.uView, this.width, this.height)
    gl.uniform1f(u.uWater, o.water)
    gl.uniform1f(u.uTime, this.time)
    gl.uniform3fv(u.uDeep, o.deep)
    gl.uniform3fv(u.uTop, o.top)
    gl.uniform3fv(u.uGlint, o.glint)
    gl.uniform4fv(u.uDrops, o.drops)
    gl.uniform1f(u.uCalm, o.calm)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  dispose() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}

function model(o: NailPose, len: number) {
  const { x, y, z = 0, w, rx = 0, ry = 0, rz = 0, pivot = 0 } = o
  const [sx, cx] = [Math.sin(rx), Math.cos(rx)]
  const [sy, cy] = [Math.sin(ry), Math.cos(ry)]
  const [sz, cz] = [Math.sin(rz), Math.cos(rz)]
  // R = Rz * Ry * Rx, kolomvolgorde
  const r = [
    cz * cy, sz * cy, -sy,
    cz * sy * sx - sz * cx, sz * sy * sx + cz * cx, cy * sx,
    cz * sy * cx + sz * sx, sz * sy * cx - cz * sx, cy * cx,
  ]
  const p = -pivot * len * w
  return new Float32Array([
    r[0] * w, r[1] * w, r[2] * w, 0,
    r[3] * w, r[4] * w, r[5] * w, 0,
    r[6] * w, r[7] * w, r[8] * w, 0,
    x + r[3] * p, y + r[4] * p, z + r[5] * p, 1,
  ])
}
