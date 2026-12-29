/**
 * De nagel-shaders.
 *
 * Eén mesh, één programma. De vorm van de nagel komt volledig uit uniforms, zodat
 * amandel zonder naad kan overgaan in stiletto. Het studiolicht wordt niet uit een
 * HDRI gelezen maar in de shader uitgerekend: scherpe reflecties op elk formaat,
 * nul bytes aan texturen.
 */

/** Gedeeld door vertex- en fragmentshader: de omtrek van de nagel. */
const PROFILE = /* glsl */ `
uniform vec4 uShapeA; // d, e, c, r   (lengte taper, eindbreedte, exponent, lengte afronding)
uniform vec4 uShapeB; // a, b, cuticula, boog
uniform float uLen;   // lengte in halve nagelbreedtes

float profile(float y){
  float d = min(uShapeA.x, uLen * .85);
  float t = clamp((y - (uLen - d)) / d, 0., 1.);
  float T = 1. - (1. - uShapeA.y) * pow(t, uShapeA.z);
  float r = min(uShapeA.w, uLen * .6);
  float s = clamp((y - (uLen - r)) / r, 0., 1.);
  float R = pow(max(1. - pow(s, uShapeB.x), 0.), 1. / uShapeB.y);
  float q = clamp((uShapeB.z - y) / max(uShapeB.z, .0001), 0., 1.);
  float C = uShapeB.z > .001 ? pow(max(1. - pow(q, 2.3), 0.), 1. / 2.3) : 1.;
  float B = uShapeB.z > .001 ? mix(.94, 1., smoothstep(0., uLen * .6, y)) : 1.;
  return max(T * R * C * B, 0.);
}
float archSlope(float y){
  float y0 = uLen * .4;
  float k = uShapeB.w / ((uLen - y0) * (uLen - y0));
  return 2. * k * (y - y0);
}
float archZ(float y){
  float y0 = uLen * .4;
  float k = uShapeB.w / ((uLen - y0) * (uLen - y0));
  return -k * (y - y0) * (y - y0);
}
const float RAD = 1.13; // straal van de C-curve, 1/sin(62deg)
`

export const NAIL_VERT = /* glsl */ `#version 300 es
precision highp float;
layout(location=0) in vec2 aUV;
uniform mat4 uModel;
uniform vec4 uCam;   // cx, cy, afstand, spiegelvlak (y) of 1e9
uniform vec2 uView;  // breedte, hoogte in css px
uniform float uLift; // laag-offset langs de normaal
${PROFILE}
out vec2 vP;
out vec3 vW;
void main(){
  float y = uLen * (.5 - .5 * cos(3.14159265 * aUV.y));
  float h = profile(y);
  float x = h * sin(aUV.x * 1.2) / sin(1.2);
  float z = sqrt(max(RAD * RAD - x * x, 0.)) - RAD + archZ(y) + uLift;
  vP = vec2(x, y);
  vec4 w = uModel * vec4(x, y, z, 1.);
  vW = w.xyz;
  float P = uCam.z;
  float ww = P - w.z;
  float n = P * .1, f = P * 3.;
  gl_Position = vec4((w.x - uCam.x) * 2. * P / uView.x,
                     (w.y - uCam.y) * 2. * P / uView.y,
                     ((ww - n) / (f - n) * 2. - 1.) * ww, ww);
}`

export const NAIL_FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec2 vP;
in vec3 vW;
out vec4 outColor;
uniform mat4 uModel;
uniform vec4 uCam;
uniform float uTime;
uniform vec3 uColA;
uniform vec3 uColB;
uniform vec3 uSky;     // kleur van de studio boven de horizon
uniform vec3 uFloor;   // kleur onder de horizon
uniform int uFinish;
uniform int uArt;
uniform float uSeed;
uniform vec2 uTilt;    // beweging van bezoeker of toestel, -1..1
uniform float uLamp;   // 0 = daglicht, 1 = onder de lamp
uniform float uGhost;  // 0 = dekkend, >0 = heldere laag met die basisdekking
uniform float uAlpha;
uniform float uClipY;  // alles onder deze y (css px) valt weg
uniform float uVeeg;   // kwastveeg van riem naar tip, 1 = klaar; negatief = uitgroei vanaf de riem
uniform float uSchim;  // 1 = teken enkel een zachte schaduw
uniform float uEnkelArt; // 1 = enkel de tekening, zonder ondergrond
uniform float uPx;     // halve nagelbreedte in device px
${PROFILE}

const float PI = 3.14159265;
float h11(float p){ p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h21(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 h22(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float vn(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p){
  float a = .5, s = 0.;
  for (int i = 0; i < 4; i++){ s += a * vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= .5; }
  return s;
}

/* ---------- Studiolicht ---------- */

// De drie torens van Gent als hoogtelijn, x in radialen rond het midden van het raam.
float torens(float x){
  float h = .03 + .02 * step(.5, fract(x * 7.)) ;
  float a = abs(x + .34); // Sint-Niklaaskerk
  h = max(h, a < .075 ? .22 : 0.);
  h = max(h, a < .075 ? .22 + .13 * (1. - a / .075) : 0.);
  float b = abs(x);       // Belfort
  h = max(h, b < .06 ? .30 : 0.);
  h = max(h, b < .045 ? .30 + .24 * pow(1. - b / .045, 1.4) : 0.);
  float c = abs(x - .33); // Sint-Baafskathedraal
  h = max(h, c < .08 ? .29 : 0.);
  h = max(h, abs(c - .068) < .012 ? .34 : 0.);
  return h;
}

float bx(float v, float half_, float b){ return smoothstep(half_ + b, half_ - b, abs(v)); }

vec3 daylight(vec3 r, float ro){
  float b = .012 + ro * .6;
  float az = atan(r.x, r.z);
  float el = asin(clamp(r.y, -1., 1.));
  vec3 c = mix(uFloor, uSky, smoothstep(-.18 - b, .22 + b, el));
  c *= mix(.55, 1.15, smoothstep(PI, .2, abs(az)));
  c += uSky * .5 * smoothstep(.2, 1.3, el);
  // hoog raam links van de kijker, met spijl en onderaan de skyline
  float ax = az + .78;
  float ey = el - .16;
  float groot = smoothstep(150., 330., uPx) * smoothstep(.25, .02, ro);
  float voet = mix(.10, torens(ax * 1.32) * .40 + .02, groot);
  float bs = mix(b + .16, b, groot);
  float win = bx(ax, mix(.30, .42, groot), b) * smoothstep(.98 + b, .98 - b, ey) * smoothstep(-.52 + voet - bs, -.52 + voet + bs, ey);
  float bars = 1. - (.9 * bx(ax - .06, .014, .010 + b) + .9 * bx(ey - .42, .014, .010 + b)) * smoothstep(.2, .02, ro);
  float val = mix(.62, 1.05, smoothstep(-.5, .75, ey));
  c += vec3(1., .985, .97) * 19. * win * bars * val / (1. + ro * 7.);
  // striplicht rechts en randlicht achteraan
  c += vec3(1., .97, .98) * 11. * bx(az - 1.22, .075, b) * bx(el - .1, .95, .12 + b) / (1. + ro * 3.);
  c += vec3(1.) * 5. * bx(abs(az) - 2.15, .13, b) * bx(el, 1.1, .2 + b) / (1. + ro * 2.);
  // bovenlicht voor de tip
  c += vec3(1.) * 7. * smoothstep(1.02 - b, 1.02 + b, el) * smoothstep(1.4, .6, abs(az)) / (1. + ro * 3.);
  return c;
}

vec3 lampLight(vec3 r, float ro){
  float b = .02 + ro * .6;
  float az = atan(r.x, r.z);
  float el = asin(clamp(r.y, -1., 1.));
  vec3 violet = vec3(.17, .07, 1.);
  vec3 c = violet * mix(.012, .07, smoothstep(-.4, .9, el));
  // de boog met leds van een nagellamp
  for (int k = 0; k < 2; k++){
    float row = float(k) * .34;
    vec2 g = vec2(az * 3.1, (el - .34 - row) * 4.);
    vec2 id = floor(g + .5);
    if (abs(id.y) < 1.5 && abs(id.x) < 5.5){
      float d = length(g - id);
      c += violet * 26. * smoothstep(.2 + b, .2 - b * .6, d) / (1. + ro * 12.);
      c += violet * 1.3 * exp(-d * d * 7.);
    }
  }
  return c;
}

vec3 env(vec3 r, float ro){
  vec3 c = vec3(0.);
  if (uLamp < .999) c += daylight(r, ro) * (1. - uLamp);
  if (uLamp > .001) c += lampLight(r, ro) * uLamp;
  return c;
}

// Chroom leeft van contrast: donkere vlaggen naast het licht en een scherpe horizon.
vec3 metalEnv(vec3 r, float ro){
  float b = .03 + ro * .5;
  float az = atan(r.x, r.z);
  float el = asin(clamp(r.y * 1.9, -1., 1.));
  vec3 hemel = mix(uSky * 1.6 + .30, vec3(1.35, 1.32, 1.34), smoothstep(-.05, .9, el));
  vec3 grond = mix(uSky * .9 + .10, uFloor * .6 + .012, smoothstep(-.02, -.55, el));
  // onder de lamp spiegelt chroom een paarse hemel met een roze gloed op de horizon
  if (uLamp > .001){
    hemel = mix(hemel, mix(vec3(.30, .13, 1.2), vec3(.95, .72, 1.5), smoothstep(.05, 1., el)), uLamp);
    grond = mix(grond, mix(vec3(1.25, .20, .62), vec3(.05, .02, .16), smoothstep(-.02, -.6, el)), uLamp);
  }
  vec3 c = mix(grond, hemel, smoothstep(-.03 - b, .03 + b, el + .10 * sin(az * 1.6)));
  float vlag = bx(az + .16, .22, .16 + b) * .82 + bx(az - .86, .20, .10 + b) * .74;
  c *= 1. - clamp(vlag, 0., .92);
  c += vec3(1.) * .55 * bx(az - .38, .17, .15 + b);
  vec3 l = uLamp > .001 ? mix(daylight(r, ro), lampLight(r, ro) * 1.6 + vec3(.02, .01, .09), uLamp) : daylight(r, ro);
  return c * (1. - .3 * uLamp) + l * .42;
}

vec3 spectral(float t){ return .5 + .5 * cos(6.28318 * (t + vec3(0., .33, .67))); }

/* ---------- Nail art ---------- */

struct Mat { vec3 alb; float metal; float rough; float coat; vec2 bump; vec3 glow; float flake; vec3 flakeCol; };

float sdSeg(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0., 1.)); }
float aa(float w){ return clamp(1.6 / uPx, .004, .08) * w; }

float bloem(vec2 p, float r, float rot, out float hart){
  float a = atan(p.y, p.x) + rot;
  float k = 5.;
  float m = cos(k * .5 * (mod(a, 2. * PI / k) - PI / k) * 1.);
  float rr = r * (.52 + .48 * pow(abs(m), .55));
  hart = length(p) - r * .19;
  return length(p) - rr;
}

void art(inout Mat m, vec2 p, float edge){
  float yt = uLen - p.y;             // afstand tot de tip
  float body = uShapeB.z > .001 ? 0. : .0;
  vec2 c = vec2(p.x, p.y - uLen * .5);
  float s = uSeed;
  float e = aa(1.);

  if (uArt == 1){                     // French
    float td = min(.62, uLen * .22) + .34 * p.x * p.x;
    float k = smoothstep(td + e, td - e, yt);
    m.alb = mix(m.alb, uColB, k); m.metal = mix(m.metal, 0., k); m.flake *= 1. - k;
  } else if (uArt == 2){              // micro French
    float k = smoothstep(.115 + e, .115 - e, edge) * smoothstep(uLen * .5, uLen * .72, p.y);
    m.alb = mix(m.alb, uColB, k); m.metal *= 1. - k; m.flake *= 1. - k;
  } else if (uArt == 3){              // trapgevel French
    float st = .19, hh = .27, t0 = min(.5, uLen * .13);
    float n = floor(abs(p.x) / st + .5);
    float td = t0 + n * hh;
    float k = smoothstep(td + e, td - e, yt);
    vec2 a1 = vec2(p.x, yt - (t0 + .34));
    float win = max(abs(a1.x) - .062, abs(a1.y) - .10);
    vec2 a2 = vec2(abs(p.x) - .19, yt - (t0 + .82));
    win = min(win, max(abs(a2.x) - .062, abs(a2.y) - .13));
    k = max(k, smoothstep(e, -e, win));
    m.alb = mix(m.alb, uColB, k); m.metal *= 1. - k; m.flake *= 1. - k;
  } else if (uArt == 4){              // aura
    vec2 q = c * vec2(1.02, .80); q.y /= max(1., uLen * .26);
    float g = exp(-dot(q, q) * 1.9);
    m.alb = mix(m.alb, uColB, smoothstep(.10, .92, g));
  } else if (uArt == 5){              // golven
    float f = p.x * 1.5 + .62 * sin(p.y * 1.25 + s * 6.) + .22 * sin(p.y * 2.7 + s * 11.) + p.y * .22;
    float w = fract(f * .95 + s);
    float k = smoothstep(0., e * 1.4, w) * smoothstep(.36 + e * 1.4, .36, w);
    float k2 = smoothstep(.5, .5 + e * 1.4, w) * smoothstep(.6 + e * 1.4, .6, w);
    m.alb = mix(m.alb, uColB, max(k, k2));
    m.metal *= 1. - max(k, k2); m.flake *= 1. - max(k, k2);
  } else if (uArt == 6){              // marmer
    vec2 q = p * vec2(.95, .62) + s * 13.;
    vec2 w = vec2(fbm(q * 1.3 + 3.), fbm(q * 1.3 + 9.));
    float n = fbm(q * 1.1 + 2.1 * w);
    float v = abs(n - .5), v2 = abs(fbm(q * 2.1 + 1.4 * w + 5.) - .5);
    float vein = smoothstep(.030, .0, v), soft = smoothstep(.16, 0., v), fijn = smoothstep(.014, 0., v2);
    m.alb = mix(m.alb, uColB, clamp(soft * .32 + vein * .62 + fijn * .4, 0., .92));
  } else if (uArt == 7){              // vloeibaar chroom
    float d = 9.;
    vec2 dir = vec2(0.);
    for (int i = 0; i < 3; i++){
      float fi = float(i);
      float ph = s * 9. + fi * 2.4;
      float xx = .62 * sin(p.y * (.78 + .18 * fi) + ph) + .16 * sin(p.y * 2.1 + ph * 2.);
      float dx = .62 * (.78 + .18 * fi) * cos(p.y * (.78 + .18 * fi) + ph) + .16 * 2.1 * cos(p.y * 2.1 + ph * 2.);
      float w = .095 + .05 * sin(p.y * 1.7 + ph);
      float dd = (p.x - xx) / sqrt(1. + dx * dx);
      if (abs(dd) - w < d){ d = abs(dd) - w; dir = normalize(vec2(1., -dx)) * dd / w; }
    }
    float k = smoothstep(e, -e, d);
    m.alb = mix(m.alb, uColB, k); m.metal = mix(m.metal, 1., k); m.rough = mix(m.rough, .05, k);
    m.coat = mix(m.coat, 0., k); m.bump += dir * k * 1.25; m.flake *= 1. - k;
    m.alb *= 1. - .35 * (1. - k) * smoothstep(.13, 0., d);
  } else if (uArt == 8){              // druppels
    vec2 g = p * 2.15 + vec2(s * 5., 0.);
    g.x += mod(floor(g.y), 2.) * .5;
    vec2 id = floor(g), f = fract(g) - .5;
    vec2 j = (h22(id + 3.) - .5) * .42;
    float r = .16 + .23 * h21(id + 11.);
    vec2 dv = f - j; float dd = length(dv);
    float er = step(.24, h21(id + 23.)); // niet elk vak krijgt een druppel, en zonder druppel ook geen schaduw
    float k = smoothstep(r, r - .05, dd) * er;
    m.bump += k * dv / r * 1.5 * smoothstep(0., .5, dd / r);
    m.alb *= 1. + k * .16;
    m.alb *= 1. - .22 * smoothstep(r + .1, r, dd) * (1. - k) * er;
  } else if (uArt == 9){              // bladgoud
    vec2 q = p * 1.15 + s * 17.;
    float n = fbm(q) + .28 * fbm(q * 3.7);
    float k = smoothstep(.62, .62 + e * 2.5, n);
    m.alb = mix(m.alb, uColB, k); m.metal = mix(m.metal, 1., k); m.rough = mix(m.rough, .2, k);
    m.bump += k * (vec2(vn(q * 7.), vn(q * 7. + 5.)) - .5) * .75; m.flake *= 1. - k;
  } else if (uArt == 10){             // azalea
    for (int i = 0; i < 3; i++){
      float fi = float(i);
      vec2 o = vec2((h11(s * 91. + fi * 7.1) - .5) * 1.05, uLen * (.2 + .29 * fi) + (h11(s * 57. + fi * 3.7) - .5) * .5);
      float r = .5 + .22 * h11(s * 33. + fi * 5.3);
      float hart;
      float d = bloem(p - o, r, h11(s * 71. + fi) * 6.28, hart);
      float k = smoothstep(e, -e, d);
      vec3 blad = mix(uColB, uColB * .82, smoothstep(.45 * r, .1 * r, length(p - o)));
      m.alb = mix(m.alb * (1. - .2 * smoothstep(.07, 0., d) * (1. - k)), blad, k);
      m.metal *= 1. - k; m.flake *= 1. - k;
      m.bump += k * normalize(p - o + 1e-4) * smoothstep(.0, .12, .12 + d) * .55 * smoothstep(-.12, 0., d);
      m.alb = mix(m.alb, vec3(.95, .68, .1), smoothstep(e, -e, hart));
    }
  } else if (uArt == 11){             // steentjes
    float best = 9.; vec2 dv; float rr = .1; float idk = 0.;
    for (int i = 0; i < 9; i++){
      float fi = float(i);
      float t = fi / 8.;
      vec2 o = vec2(.60 * sin((t - .5) * 2.5), .42 + .62 * (1. - cos((t - .5) * 2.5)) + .0);
      if (uShapeB.z < .001) o = vec2(.42 * sin(fi * 2.4 + s * 6.), uLen * (.3 + .075 * fi));
      float r = .085 + .06 * h11(fi + s * 7.);
      if (i == 4) r = .165;
      float d = length(p - o) - r;
      if (d < best){ best = d; dv = (p - o) / r; rr = r; idk = fi; }
    }
    float k = smoothstep(e, -e, best);
    float an = atan(dv.y, dv.x), rad = length(dv);
    float facet = floor(an / (PI / 4.) + .5) * PI / 4.;
    vec2 fn = rad < .45 ? vec2(0.) : vec2(cos(facet), sin(facet)) * .75;
    float glim = pow(.5 + .5 * sin(facet * 3. + uTilt.x * 5. + idk * 2.1), 3.);
    vec3 steen = mix(vec3(.62, .66, .74), spectral(rad * .5 + facet * .16 + idk * .1), .22) + glim * (rad < .45 ? .55 : 1.1);
    m.alb = mix(m.alb * (1. - .45 * smoothstep(.07, 0., best) * (1. - k)), steen, k);
    m.metal *= 1. - k; m.bump += k * fn; m.flake *= 1. - k;
  } else if (uArt == 12){             // schildpad
    vec2 q = p * 1.05 + s * 9.;
    float n = fbm(q * 1.15 + .8 * fbm(q * 1.7));
    float d1 = smoothstep(.44, .60, n), d2 = smoothstep(.56, .66, n);
    m.alb = mix(m.alb, uColB, d1 * .72);
    m.alb = mix(m.alb, uColB * .22, d2 * .9);
  } else if (uArt == 13){             // ombre
    float k = smoothstep(uLen * .32, uLen * .95, p.y + (vn(p * 40.) - .5) * .06);
    m.alb = mix(m.alb, uColB, k);
  } else if (uArt == 14){             // drie torens
    float base = min(1.55, uLen * .42);
    float x = p.x * .56;
    float td = base - torens(x) * 2.6;
    // de stad draagt de gekozen kleur, de lucht erboven de tweede
    float k = smoothstep(td + e, td - e, yt);
    m.alb = mix(m.alb, uColB, k); m.metal *= 1. - k; m.flake *= 1. - k;
  } else if (uArt == 15){             // stippen
    vec2 g = p * 1.9 + vec2(0., s); g.x += mod(floor(g.y), 2.) * .5;
    vec2 f = fract(g) - .5;
    float k = smoothstep(.24 + e * 2., .24 - e * 2., length(f));
    m.alb = mix(m.alb, uColB, k); m.metal *= 1. - k; m.flake *= 1. - k;
  }
}

/* ---------- Glitter ---------- */
vec3 glitter(vec2 p, vec3 H, float amt, vec3 tint){
  vec3 g = vec3(0.);
  float top_ = 0.;
  for (int l = 0; l < 2; l++){
    float fl = float(l), an = .5 + fl * 1.1;
    vec2 q = mat2(cos(an), sin(an), -sin(an), cos(an)) * p * (8.5 + fl * 8.) + fl * 13.7;
    vec2 id = floor(q), f = fract(q);
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++){
      vec2 o = vec2(i, j), cid = id + o;
      vec2 r = h22(cid + fl * 31.);
      vec2 r2 = h22(cid + 77. + fl * 9.);
      vec2 dv = f - o - (.12 + .76 * r);
      float rad = .20 + .34 * r2.x * r2.x;
      float a = atan(dv.y, dv.x) + r.x * 6.;
      float hex = length(dv) * (.92 + .08 * cos(6. * a));
      float k = smoothstep(rad, rad - .09, hex);
      float pri = r2.y;
      if (k > .02 && pri > top_ * .999){
        vec3 n = normalize(vec3((r2 - .5) * 1.5, 1.));
        float sp = pow(max(dot(n, H), 0.), 70.);
        vec3 col = mix(tint, spectral(r.y + .1), .13) * (.22 + .75 * r.y);
        g = mix(g, col + (tint * .5 + .55) * sp * 5., k);
        top_ = max(top_, pri * k);
      }
    }
  }
  return g;
}

vec3 tone(vec3 c){
  vec3 hi = .72 + .28 * (1. - exp(-(c - .72) / .28));
  return mix(c, hi, step(.72, c));
}
vec3 toSRGB(vec3 c){ return mix(12.92 * c, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c)); }

void main(){
  if (vW.y < uClipY) discard;
  vec2 p = vP;
  float nat = 0.;
  if (uVeeg < 1.){
    // verse lak achter de kwast: een onregelmatige, dikke rand
    float g = uVeeg * (uLen + 1.1) - .55 + .15 * sin(p.x * 5. + uSeed * 20.) + .07 * sin(p.x * 13. + uSeed * 47.) - .3 * p.x * p.x;
    if (uVeeg < 0.) g = -uVeeg * uLen + .42 * p.x * p.x + .05 * sin(p.x * 7. + uSeed * 11.) - .18;
    float over = uVeeg < 0. ? p.y - g : g - p.y;
    if (over < 0.) discard;
    nat = smoothstep(.34, 0., over) * (uVeeg < 0. ? -.8 : 1.);
  }
  float h = profile(p.y);
  float hd = (profile(p.y + .012) - profile(p.y - .012)) / .024;
  float side = (h - abs(p.x)) / sqrt(1. + hd * hd);
  float tip = uLen - p.y;
  float edge = min(side, tip);
  if (uSchim > 0.){
    float dwars = 1. - pow(abs(p.x) / max(h, .001), 2.);
    float sch = uAlpha * smoothstep(0., .72, dwars * h) * smoothstep(.0, 1.5, tip) * smoothstep(-.1, 1.1, p.y);
    outColor = vec4(toSRGB(uFloor) * sch, sch);
    return;
  }

  Mat m;
  m.alb = uColA; m.metal = 0.; m.rough = .5; m.coat = 1.; m.bump = vec2(0.); m.glow = vec3(0.); m.flake = 0.; m.flakeCol = uColA;
  if (uFinish == 1){ m.coat = 0.; m.rough = .62; }
  if (uFinish == 2){ m.metal = 1.; m.rough = .045; m.coat = 0.; m.alb = mix(vec3(.93), uColA, .82); }
  if (uFinish == 4){ m.flake = 1.; m.alb = uColA * .62; }

  float kaal = 1.;
  if (uGhost <= 0.){
    Mat m0 = m;
    art(m, p, edge);
    if (uEnkelArt > .5) kaal = smoothstep(.015, .10, distance(m.alb, m0.alb) + abs(m.metal - m0.metal));
  }
  if (kaal < .01) discard;

  // normaal: C-curve, lengteboog, afgeronde lakrand en reliëf
  float nx = p.x / sqrt(max(RAD * RAD - p.x * p.x, .02));
  vec3 N = normalize(vec3(nx, archSlope(p.y), 1.));
  float bw = .17;
  float b1 = 1. - smoothstep(0., bw, side), b2 = 1. - smoothstep(0., bw, tip);
  vec2 g1 = normalize(vec2(p.x < 0. ? -1. : 1., -hd));
  vec3 Nc = normalize(N + vec3(g1 * b1 * b1 * 1.25, 0.) + vec3(0., b2 * b2 * .9, 0.));
  // minuscule golving: met de hand gelakt, niet gegoten
  vec2 wob = vec2(vn(p * .8 + uSeed * 9.) - .5, vn(p * .7 + 4. + uSeed * 5.) - .5) * (uFinish == 2 ? .07 : .034);
  vec3 Nr = normalize(Nc + vec3(m.bump + wob + vec2(0., nat * abs(nat) * 1.5), 0.));
  mat3 M = mat3(normalize(uModel[0].xyz), normalize(uModel[1].xyz), normalize(uModel[2].xyz));
  vec3 Nw = normalize(M * Nr);
  vec3 V = normalize(vec3(uCam.xy, uCam.z) - vW);
  if (dot(Nw, V) < 0.) Nw = reflect(Nw, V);
  float nv = clamp(dot(Nw, V), 0., 1.);
  vec3 R = reflect(-V, Nw);
  float zacht = clamp(length(fwidth(R)) * .55, 0., .35);
  // de bezoeker beweegt de lamp een beetje
  float ca = cos(uTilt.x * .42), sa = sin(uTilt.x * .42);
  R = vec3(ca * R.x + sa * R.z, R.y + uTilt.y * .16, -sa * R.x + ca * R.z);

  vec3 L = normalize(vec3(-.55 + uTilt.x * .3, .62 + uTilt.y * .2, .74));
  float dif = max(dot(Nw, L), 0.) * .78 + .42 + .12 * Nw.y;
  vec3 col;

  // jelly: licht door het midden, verzadigd aan de rand
  if (uFinish == 6){
    float path = 1. + 1.25 * pow(1. - nv, 1.5);
    m.alb = mix(pow(max(m.alb, vec3(.001)), vec3(path)), vec3(1.), .10 * nv);
  }
  vec3 amb = mix(vec3(1.), normalize(uSky + .08) * 1.35, .22);
  col = m.alb * dif * amb * (1. - m.metal);

  // kattenoog: magnetische band die met de blik meeloopt
  if (uFinish == 3){
    vec2 ax = normalize(vec2(.86, .5));
    float w = dot(vec2(p.x, p.y - uLen * .5), ax);
    float sh = uTilt.x * .75 + uTilt.y * .3 + dot(Nw.xy, vec2(.35, .2)) + (uSeed - .5) * .5;
    float str = vn(vec2(dot(p, ax) * 5., dot(p, vec2(-ax.y, ax.x)) * 60.)) * .5 + .5 * vn(p * 90.);
    float band = exp(-pow((w - sh) / .34, 2.)), halo = exp(-pow((w - sh) / .95, 2.));
    vec3 lichtte = mix(uColA, vec3(1.), .5);
    float artMask = step(length(m.alb - uColA), .02);
    col = mix(col, uColA * uColA * .55 + uColA * .10 + uColA * halo * .75 * (.55 + .6 * str) + lichtte * band * (.5 + .85 * str), artMask);
  }
  if (m.metal > .01){
    vec3 e_ = metalEnv(R, max(m.rough, zacht));
    vec3 F0 = m.alb;
    vec3 F = F0 + (1. - F0) * pow(1. - nv, 5.);
    vec3 met = e_ * F;
    met += F0 * .05 * dif;
    col = mix(col, met, m.metal);
  }
  if (m.flake > .01){
    vec3 H = normalize(vec3(-.32 + uTilt.x * .55, .3 + uTilt.y * .5, 1.) + vec3(-Nr.xy * .9, 0.));
    col = mix(col, col * .5 + glitter(p, H, .92, mix(m.flakeCol, vec3(1.), .16)) * mix(1., .4, uLamp), m.flake);
  }
  // parelmoer: een dun laagje spiegel met interferentie
  if (uFinish == 5){
    vec3 e_ = min(env(R, .14), vec3(3.));
    vec3 film = spectral(.92 * nv + .1 * p.y + .1);
    col = mix(col, col * .72 + e_ * .34 * mix(vec3(1.), film, .42) + film * .07 + .10, .78);
  }

  // onder de lamp: weinig licht, maar het pigment gloeit
  if (uLamp > .001){
    vec3 sat = pow(max(m.alb, vec3(0.)), vec3(.8));
    vec3 fl = sat * vec3(1.25, .95, 1.15) * (1. - m.metal) * .82;
    vec3 dark = col * mix(vec3(.10, .05, .34), vec3(.92), m.metal);
    col = mix(col, dark + fl * (.42 + .5 * dif), uLamp);
  }

  // topcoat
  if (m.coat > .01){
    float F = .042 + .958 * pow(1. - nv, 5.);
    vec3 e_ = env(R, zacht);
    col = col * (1. - F * m.coat) + e_ * F * m.coat;
  } else if (m.metal < .5){
    float F = .03 + .3 * pow(1. - nv, 4.);
    col += env(R, .55) * F;
  }
  // contactschaduw naar de rand toe
  col *= mix(1., .80 + .20 * smoothstep(0., .22, edge), 1. - m.metal);

  float alpha = uAlpha * kaal;
  if (uGhost > 0.){
    float F = .05 + .95 * pow(1. - nv, 3.);
    vec3 e_ = env(R, .0);
    float rim = 1. - smoothstep(0., .075, edge);
    float a = clamp(uGhost + F * .55 + rim * .42 + dot(e_, vec3(.015)), 0., 1.);
    col = mix(uColA, vec3(1.), rim * .55) * (.62 + .4 * dif) + e_ * .05;
    alpha *= a;
  }
  col = toSRGB(tone(col));
  col += (h21(gl_FragCoord.xy) - .5) / 255.;
  outColor = vec4(col * alpha, alpha);
}`

/* ---------- Wateroppervlak van lak ---------- */

export const POOL_VERT = /* glsl */ `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
out vec2 vUv;
void main(){ vUv = aPos * .5 + .5; gl_Position = vec4(aPos, 0., 1.); }`

export const POOL_FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTex;
uniform vec2 uView;    // css px
uniform float uWater;  // waterlijn in css px van onder
uniform float uTime;
uniform vec3 uDeep;    // sRGB
uniform vec3 uTop;     // sRGB
uniform vec3 uGlint;   // sRGB
uniform vec4 uDrops[6]; // x, y, starttijd, kracht
uniform float uCalm;
void main(){
  vec2 px = vUv * uView;
  if (px.y > uWater) discard;
  float depth = (uWater - px.y);
  float persp = 1. / (.16 + depth / (uWater * .62 + 1.));
  float t = uTime;
  vec2 q = vec2((px.x - uView.x * .5) * .010, depth * .05) * vec2(persp * .55 + .45, persp);
  float w = 0.;
  w += sin(q.y * 1.7 + t * .9 + sin(q.x * .8 + t * .35) * 1.6) * .5;
  w += sin(q.y * 3.1 - t * 1.2 + q.x * 1.3) * .28;
  w += sin(q.y * 5.9 + t * 1.7 - q.x * 2.1 + sin(q.x * 2.3)) * .14;
  float amp = (1.2 + depth * .040) * uCalm;
  vec2 off = vec2(w * amp, w * amp * .42);
  float ringLight = 0.;
  for (int i = 0; i < 6; i++){
    vec4 d = uDrops[i];
    float age = t - d.z;
    if (d.w > 0. && age > 0. && age < 4.){
      vec2 v = (px - d.xy) * vec2(1., 2.9);
      float r = length(v);
      float front = age * 190.;
      float env_ = exp(-pow((r - front) / 44., 2.)) * exp(-age * 1.15) * d.w;
      float wave = sin((r - front) * .16);
      off += normalize(v + .001) * wave * env_ * 13.;
      ringLight += max(wave, 0.) * env_;
    }
  }
  vec2 src = vec2(px.x + off.x, uWater + depth * 1.06 + off.y);
  vec2 uv = src / uView;
  vec4 r = texture(uTex, uv);
  // verticale uitvloei zoals op stroop
  float bl = 1.5 + depth * .030;
  r += texture(uTex, (src + vec2(0., bl)) / uView);
  r += texture(uTex, (src + vec2(0., -bl)) / uView);
  r += texture(uTex, (src + vec2(bl * .45, bl * 2.)) / uView);
  r += texture(uTex, (src + vec2(-bl * .45, bl * 3.)) / uView);
  r /= 5.;
  float fade = exp(-depth / (uWater * .80));
  float k = clamp(.80 * fade + .05, 0., 1.);
  vec3 base = mix(uTop, uDeep, smoothstep(0., uWater * .75, depth));
  vec3 col = base * (1. - r.a * k) + r.rgb * k * mix(.9, .7, depth / uWater);
  // glans op de rimpels en een dunne meniscus aan de waterlijn
  float gl = smoothstep(.62, .95, w) * exp(-depth / (uWater * .5));
  col += uGlint * (gl * .05 + ringLight * .16);
  col += uGlint * .22 * smoothstep(1.6, .0, depth);
  outColor = vec4(col, 1.);
}`

/** Letters van het woordmerk als vlak in dezelfde scène, zodat ze mee spiegelen. */
export const SPRITE_VERT = /* glsl */ `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
uniform vec4 uRect;  // x, y (onder-links), b, h in css px
uniform vec2 uView;
out vec2 vUv; out float vY;
void main(){
  vec2 u = aPos * .5 + .5;
  vec2 px = uRect.xy + u * uRect.zw;
  vUv = vec2(u.x, 1. - u.y); vY = px.y;
  gl_Position = vec4(px / uView * 2. - 1., .98, 1.);
}`

export const SPRITE_FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv; in float vY;
out vec4 outColor;
uniform sampler2D uTex;
uniform vec3 uTint;
uniform float uAlpha;
uniform float uClipY;
uniform float uOnder; // dekking onder de waterlijn
void main(){
  float a = texture(uTex, vUv).a * uAlpha * (vY < uClipY ? uOnder : 1.);
  outColor = vec4(uTint * a, a);
}`


/* ---------- De hand ---------- */

/**
 * De hand is vooraf gemodelleerd en opgeslagen als vier lichtkaarten in één beeld
 * (zie tools/hand.ts). Hier wordt ze met elke huidtint en elke lichtsfeer belicht.
 */
export const HAND_FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv; in float vY;
out vec4 outColor;
uniform sampler2D uTex;
uniform vec3 uTint;    // huid, lineair
uniform vec3 uSky;
uniform vec3 uFloor;
uniform vec2 uTilt;
uniform float uAlpha;
uniform float uClipY;
uniform float uLamp;
uniform vec4 uNagel[5]; // x, y (fractie), hoek, halve breedte (fractie van de hoogte)
uniform float uNagelLen[5];
float kaart(vec2 uv, vec2 t){ return texture(uTex, clamp(uv, .002, .998) * .5 + t * .5).r; }
vec3 toSRGB(vec3 c){ return mix(12.92 * c, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c)); }
float h21(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main(){
  if (vY < uClipY) discard;
  float m = kaart(vUv, vec2(1., 1.));
  m = smoothstep(.12, .88, m);
  if (m < .004) discard;
  float k = kaart(vUv, vec2(0.)), ao = kaart(vUv, vec2(1., 0.)), sp = kaart(vUv, vec2(0., 1.));
  k = pow(k, 1.12); ao = pow(ao, 1.25);
  // de vier knokkels zachter belichten, anders lijken ze geschaafd
  float kn = 0.;
  vec2 kp = vUv * vec2(.75, 1.);
  kn = max(kn, exp(-dot(kp - vec2(.313, .566), kp - vec2(.313, .566)) * 900.));
  kn = max(kn, exp(-dot(kp - vec2(.390, .552), kp - vec2(.390, .552)) * 900.));
  kn = max(kn, exp(-dot(kp - vec2(.471, .568), kp - vec2(.471, .568)) * 900.));
  kn = max(kn, exp(-dot(kp - vec2(.523, .600), kp - vec2(.523, .600)) * 900.));
  k = mix(k, max(k, .58), kn * .62); ao = mix(ao, max(ao, .9), kn * .7);
  // schaduw onder en naast de nagels, zodat ze op de vinger liggen en niet erboven zweven
  float cs = 0.;
  for (int i = 0; i < 5; i++){
    vec2 d = (vUv - uNagel[i].xy) * vec2(.75, 1.);
    float c = cos(uNagel[i].z), s = sin(uNagel[i].z);
    vec2 q = vec2(c * d.x + s * d.y, s * d.x - c * d.y) / uNagel[i].w;
    q.x -= .10; q.y += .06;
    float L = uNagelLen[i];
    float a = length(vec2(q.x, q.y - clamp(q.y, .9, max(L - .6, .9))));
    cs = max(cs, smoothstep(1.55, .86, a));
  }
  // huid laat licht door: de overgang naar schaduw kleurt rood in plaats van grijs
  vec3 huid = uTint;
  // een donkere huid kleurt daar veel minder rood dan een lichte
  float donker = smoothstep(.62, .10, huid.r);
  vec3 door = pow(huid, mix(vec3(.62, 1.05, 1.18), vec3(.90, 1.02, 1.05), donker));
  vec3 schaduwkleur = mix(door * vec3(1.05, .52, .44), huid * uSky * 1.8, .22);
  float half_ = smoothstep(.02, .62, k);
  vec3 licht = vec3(1.10, 1.045, 1.0);
  vec3 col = mix(schaduwkleur * .62, huid * licht * 1.04, half_) * mix(.42, 1., ao);
  col += door * vec3(.16, .035, .02) * mix(1., .4, donker) * smoothstep(.0, .35, k) * smoothstep(.75, .35, k);
  // blos op knokkels en vingertoppen
  col *= mix(vec3(1.), vec3(1.05, .93, .92), smoothstep(.55, .0, k) * .5);
  col += sp * (vec3(1., .985, .97) * .34 + uSky * .5) * (.55 + .45 * k);
  col *= 1. - cs * .42;
  // weerkaatsing van de lakvijver op de onderkant van de pols
  float laag = smoothstep(.62, 1., vUv.y);
  col = mix(col, col * (.35 + uSky * 2.2) + uFloor * .35, laag * .62);
  if (uLamp > .001){
    vec3 violet = vec3(.16, .07, .95);
    vec3 nacht = huid * vec3(.10, .05, .34) * (.35 + .9 * k) * ao + violet * (sp * .55 + .03 * k);
    nacht *= 1. - cs * .5;
    // gloed van de fluorescerende lak op de vingertop
    nacht += cs * vec3(.10, .02, .10);
    col = mix(col, nacht, uLamp);
  }
  col = toSRGB(col / (1. + max(max(col.r, col.g), col.b) * .10));
  col += (h21(gl_FragCoord.xy) - .5) / 255.;
  float a = m * uAlpha;
  outColor = vec4(col * a, a);
}`
