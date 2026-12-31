// Hand als signed distance field, rug van de rechterhand, vingers omhoog.
const q = new URLSearchParams(location.search)
const W = innerWidth, H = innerHeight
const c = document.createElement('canvas'); c.width = W * devicePixelRatio; c.height = H * devicePixelRatio
c.style.cssText = `width:${W}px;height:${H}px;display:block`; document.body.style.cssText = `margin:0;background:${q.get('raw') ? 'transparent' : '#6A0F33'}`; document.body.append(c)
const gl = c.getContext('webgl2', { preserveDrawingBuffer: true, premultipliedAlpha: true })!
const fs = `#version 300 es
precision highp float; out vec4 o; uniform vec2 uR; uniform float uRaw;
const int NF = 5;
// gewrichten per vinger: knokkel, pip, dip, tip (xyz) + straal
uniform vec4 J[20];
float smin(float a, float b, float k){ float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }
float rc(vec3 p, vec3 a, vec3 b, float r1, float r2){ // round cone
  vec3 ba = b - a; float l2 = dot(ba, ba), rr = r1 - r2, a2 = l2 - rr * rr, il2 = 1. / l2;
  vec3 pa = p - a; float y = dot(pa, ba), z = y - l2; vec3 xx = pa * l2 - ba * y; float x2 = dot(xx, xx), y2 = y * y * l2, z2 = z * z * l2;
  float k = sign(rr) * rr * rr * x2;
  if (sign(z) * a2 * z2 > k) return sqrt(x2 + z2) * il2 - r2;
  if (sign(y) * a2 * y2 < k) return sqrt(x2 + y2) * il2 - r1;
  return (sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}
float vinger(vec3 p, int f){
  vec4 a = J[f*4], b = J[f*4+1], c_ = J[f*4+2], d = J[f*4+3];
  float r = rc(p, a.xyz, b.xyz, f == 4 ? a.w : a.w - .05, b.w);
  r = smin(r, rc(p, b.xyz, c_.xyz, b.w, c_.w), .05);
  r = smin(r, rc(p, c_.xyz, d.xyz, c_.w, d.w), .04);
  // het vlees tussen de gewrichten is een tikje voller
  vec3 m1 = p - mix(a.xyz, b.xyz, .56), m2 = p - mix(b.xyz, c_.xyz, .5);
  r -= .020 * exp(-dot(m1, m1) * 1.5) + .012 * exp(-dot(m2, m2) * 2.6);
  // huidplooien boven de gewrichten
  for (int j = 1; j < 3; j++){
    vec4 g = J[f*4+j]; vec3 dir = normalize(J[f*4+j+1].xyz - J[f*4+j-1].xyz);
    float t = dot(p - g.xyz, dir); vec3 side = p - g.xyz - dir * t;
    float front = smoothstep(.0, g.w, side.z);
    float w = .125 * (j == 1 ? 1. : .75);
    float x = length(side.xy);
    float bend = t + .55 * x * x * (j == 1 ? .5 : .6);
    float gr = 0.;
    for (int k = -1; k <= 1; k++) gr += exp(-pow((bend - float(k) * w - .02 * sin(side.x * 9. + float(k))) / .024, 2.)) * (k == 0 ? 1. : .55);
    float mid = smoothstep(g.w * .98, g.w * .35, abs(side.x));
    float duim = f == 4 ? (j == 1 ? 0. : .8) : 1.;
    r += gr * .0125 * front * mid * duim;
    r -= exp(-t * t * 5.) * .010 * front;
  }
  // nagelbed: een ondiepe uitholling met een wal eromheen
  vec3 nd = normalize(d.xyz - c_.xyz);
  float L = length(d.xyz - c_.xyz) + d.w;
  vec3 q0 = p - c_.xyz; float ty = dot(q0, nd); vec3 s2 = q0 - nd * ty;
  float nx = s2.x / (d.w * .86), ny = (ty - L * .70) / (L * .36);
  float bed = pow(abs(nx), 2.6) + pow(abs(ny), 2.6);
  float inb = smoothstep(1.18, .86, bed) * smoothstep(0., d.w * .5, s2.z);
  r += inb * .055;
  return r;
}
float map(vec3 p){
  float d = 1e5;
  float f[5];
  for (int i = 0; i < NF; i++) f[i] = vinger(p, i);
  // handrug: platte romp van pols naar knokkels
  vec3 q = p; q.z *= 1.42;
  vec3 pols = vec3(.16, -5.7, -.15);
  float palm = 1e5;
  for (int i = 0; i < 4; i++){
    vec4 m = J[i*4]; vec3 mm = m.xyz; mm.z *= 1.42;
    palm = smin(palm, rc(q, vec3(mix(pols.x, mm.x, .50), -4.3, -.1), mm + vec3(0., -.38, -.1), .90, m.w * 1.13), .7);
  }
  palm = smin(palm, rc(q, pols + vec3(-.05, -5., 0.), pols, 1.14, .96), 1.25);
  palm = smin(palm, rc(q, vec3(-.45, -4.1, -.1), vec3(-1.18, -2.5, -.05), .92, .70), .85);
  palm /= 1.12;
  d = palm;
  for (int i = 0; i < 4; i++) d = smin(d, f[i], .34);
  // vingers onderling niet versmelten boven de knokkels
  d = smin(d, f[4], .62);
  // pezen en knokkels
  for (int i = 0; i < 4; i++){
    vec4 m = J[i*4];
    vec3 dk = p - (m.xyz + vec3(0., -.02, m.w * .75));
    d -= .040 * exp(-dot(dk * vec3(1., .8, .8), dk) * 4.);
    vec2 a = vec2(mix(.1, m.x, .35), -4.4), b = m.xy; vec2 pa = p.xy - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.);
    float dl = length(pa - ba * h);
    d -= .022 * exp(-dl * dl * 46.) * smoothstep(0., .5, p.z) * smoothstep(0., .35, h) ;
  }
  return d;
}
vec3 nrm(vec3 p){ vec2 e = vec2(.006, -.006); return normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx)); }
float ao(vec3 p, vec3 n){ float s = 0., w = 1.; for (int i = 1; i <= 6; i++){ float h = .09 * float(i) * float(i) * .55; s += (h - map(p + n * h)) * w; w *= .62; } return clamp(1. - .95 * s, 0., 1.); }
float shadow(vec3 p, vec3 l){ float r = 1., t = .06; for (int i = 0; i < 40; i++){ float h = map(p + l * t); r = min(r, 9. * h / t); t += clamp(h, .04, .4); if (r < .01 || t > 8.) break; } r = clamp(r, 0., 1.); return r * r * (3. - 2. * r); }
void main(){
  vec4 acc = vec4(0.);
  const int A = ${+(q.get('aa') ?? 1)};
  for (int ay = 0; ay < A; ay++) for (int ax = 0; ax < A; ax++){
    vec2 uv = (gl_FragCoord.xy + (vec2(ax, ay) + .5) / float(A) - .5) / uR.y; // 0..1 hoogte
    vec3 ro = vec3(0., -.35, 30.);
    vec2 s = vec2(uv.x - .5 * uR.x / uR.y, uv.y - .5) * 13.2;
    vec3 rd = normalize(vec3(s.x - .35, s.y + .55, 0.) - vec3(0., 0., 30.) );
    ro.y = 0.;
    float t = 26., hit = 0.;
    for (int i = 0; i < 110; i++){ float h = map(ro + rd * t); if (h < .0016){ hit = 1.; break; } t += h * .86; if (t > 36.) break; }
    if (hit > 0.){
      vec3 p = ro + rd * t, n = nrm(p);
      vec3 L = normalize(vec3(-.55, .62, .74));
      float dif = clamp(dot(n, L), 0., 1.) * shadow(p + n * .02, L);
      float a = ao(p, n);
      float nv = clamp(dot(n, -rd), 0., 1.);
      vec3 hv = normalize(L - rd);
      float sp = pow(clamp(dot(n, hv), 0., 1.), 26.) * dif;
      float rim = pow(1. - nv, 2.4) * (.5 + .5 * n.y) ;
      if (uRaw > .5) acc += vec4(dif, a, clamp(sp * .55 + rim * .6, 0., 1.), 1.);
      else {
        vec3 tint = vec3(.86, .52, .40);
        vec3 col = tint * (dif * 1.0 + a * vec3(.42, .30, .34)) + vec3(1., .5, .4) * .10 * pow(1. - dif, 3.) * a + sp * .10 + rim * .20 * vec3(1., .75, .8);
        acc += vec4(pow(clamp(col, 0., 1.), vec3(1. / 2.2)), 1.);
      }
    }
  }
  o = acc / float(A * A);
}`
const mk = (t: number, s: string) => { const x = gl.createShader(t)!; gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) console.log(gl.getShaderInfoLog(x)); return x }
const p = gl.createProgram()!; gl.attachShader(p, mk(gl.VERTEX_SHADER, `#version 300 es
in vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }`)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.log(gl.getProgramInfoLog(p)); gl.useProgram(p)
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,3,-1,-1,3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0)
export const VINGERS = (() => {
  const rad = Math.PI / 180
  const f = (x: number, y: number, z: number, l: number[], ang: number, buig: number, r: number[], krul = 0) => {
    const out: number[][] = [[x, y, z, r[0]]]
    let a = ang * rad, px = x, py = y, pz = z
    l.forEach((len, i) => { const b = buig * (i + .4) * rad; px += Math.sin(a) * len * Math.cos(b); py += Math.cos(a) * len * Math.cos(b); pz -= Math.sin(b) * len; a += krul * rad; out.push([px, py, pz, r[i + 1]]) })
    return out
  }
  return [
    f(-1.32, -.14, .10, [2.30, 1.46, .98], -6, 5, [.50, .432, .378, .312], 1.6),
    f(-.38, .14, .20, [2.60, 1.68, 1.04], -1.2, 4, [.52, .446, .392, .322], .6),
    f(.56, .0, .14, [2.38, 1.56, 1.02], 3.6, 5, [.48, .420, .368, .302], -.8),
    f(1.38, -.46, -.02, [1.82, 1.12, .90], 10.5, 7, [.415, .360, .318, .262], -2.4),
    [[-1.0, -3.85, .05, .74], [-2.10, -2.35, .30, .53], [-2.84, -.98, .36, .45], [-3.22, .10, .28, .352]],
  ]
})()
gl.uniform4fv(gl.getUniformLocation(p, 'J'), new Float32Array(VINGERS.flat(2)))
gl.uniform2f(gl.getUniformLocation(p, 'uR'), c.width, c.height); gl.uniform1f(gl.getUniformLocation(p, 'uRaw'), q.get('raw') ? 1 : 0)
gl.viewport(0, 0, c.width, c.height); gl.enable(gl.SCISSOR_TEST)
// in stroken, zodat geen enkele tekenopdracht te lang duurt voor een trage GPU
for (let y = 0; y < c.height; y += 60) { gl.scissor(0, y, c.width, 60); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.finish() }
const asp = c.width / c.height
const px = (x: number, y: number, z: number) => { const k = 30 / (30 - z); const sx = x * k + .35, sy = y * k - .55; return [(sx / 13.2 / asp + .5), .5 - sy / 13.2, k / 13.2] }
const ankers = VINGERS.map((v) => {
  const [a, b] = [v[2], v[3]], r = b[3]
  const d = [b[0]-a[0], b[1]-a[1], b[2]-a[2]], l = Math.hypot(...d), n = d.map(t => t / l), L = l + r
  const basis = [0,1,2].map(i => a[i] + n[i] * L * .335), top = [0,1,2].map(i => a[i] + n[i] * L * 1.0)
  const p0 = px(basis[0], basis[1], basis[2] + r * .9), p1 = px(top[0], top[1], top[2] + r * .6)
  const dx = (p1[0]-p0[0]) * asp, dy = p0[1]-p1[1]
  return { x: +p0[0].toFixed(4), y: +p0[1].toFixed(4), hoek: +Math.atan2(dx, dy).toFixed(4), half: +(r * .90 * p0[2]).toFixed(5), bed: +Math.hypot(dx, dy).toFixed(4), kantel: +Math.asin(-n[2]).toFixed(3) }
})
;(window as any).ankers = ankers
if (q.get('raw')) {
  const buf = new Uint8Array(c.width * c.height * 4); gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, buf)
  const o = document.createElement('canvas'); o.width = c.width * 4; o.height = c.height
  const x = o.getContext('2d')!, im = x.createImageData(o.width, o.height)
  for (let y = 0; y < c.height; y++) for (let i = 0; i < c.width; i++) {
    const s = ((c.height - 1 - y) * c.width + i) * 4, al = buf[s+3] / 255
    for (let t = 0; t < 4; t++) { const d = (y * o.width + i + t * c.width) * 4, v = t === 3 ? buf[s+3] : al > 0 ? Math.min(255, buf[s+t] / al) : 0; im.data[d] = im.data[d+1] = im.data[d+2] = v; im.data[d+3] = 255 }
  }
  x.putImageData(im, 0, 0); (window as any).uit = o.toDataURL('image/png')
}
document.title = 'klaar'
