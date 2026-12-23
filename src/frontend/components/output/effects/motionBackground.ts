import type { Effect, MotionItem } from "../../../../types/Effects"
import { hexToRgb } from "../../helpers/color"
import { encodeFilePath, getExtension, getMediaType, isLocalFile, locateMediaFile } from "../../helpers/media"

// R: resolution, T: time, S: seed, Z: size, C: colors (shadow, mid, main, highlight), P: photo, N: random values
const COMMON = `#version 300 es
precision highp float; precision highp int;
uniform vec2 R; uniform float T, S, Z; uniform vec3 C[4]; uniform sampler2D P; uniform highp sampler3D N;
const float LENS = 1.2;
const mat2 M = mat2(.8, .6, -.6, .8);
uint mixed(uint n) { n ^= n >> 15; n *= 2246822519u; n ^= n >> 13; n *= 3266489917u; return n ^ n >> 16; }
float h1(ivec3 p) { return float(mixed(uint(p.x) * 1597334673u ^ uint(p.y) * 3812015801u ^ uint(p.z) * 2798796415u)) / 4294967295.; }
vec2 h2(vec2 p) { return vec2(h1(ivec3(p, 1)), h1(ivec3(p, 2))); }
vec3 rnd(int i, int k) { ivec3 q = ivec3(i, k, int(S)); return vec3(h1(q), h1(q + 1000), h1(q + 2000)); }
mat2 spin(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
float noise(vec2 p) {
    vec2 i = floor(p), f = p - i, x = vec2(1, 0); vec4 a = vec4(h1(ivec3(i, 0)), h1(ivec3(i + x, 0)), h1(ivec3(i + x.yx, 0)), h1(ivec3(i + 1., 0))); f *= f * (3. - 2. * f);
    return mix(mix(a.x, a.y, f.x), mix(a.z, a.w, f.x), f.y);
}
float noise(vec3 p) { vec3 i = floor(p), f = p - i; return textureLod(N, (i + f * f * (3. - 2. * f) + .5) / 64., 0.).r; }
float fbm(vec2 p, int n) { float a = .5, s = 0.; for (int i = 0; i < n; i++) { s += a * noise(p); p = M * p * 2.03 + 17.1; a *= .5; } return s; }
float fbm(vec3 p, int n) { float a = .5, s = 0.; for (int i = 0; i < n; i++) { s += a * noise(p); p.xz = M * p.xz; p = p * 2.03 + 17.1; a *= .5; } return s; }
vec3 ramp(float t) { t = clamp(t, 0., 1.) * 3.; return t < 1. ? mix(C[0], C[1], t) : t < 2. ? mix(C[1], C[2], t - 1.) : mix(C[2], C[3], t - 2.); }
vec3 vivid(vec3 c) { return c / max(max(c.r, max(c.g, c.b)), .02); }
`

// Glowing particles in 3D: each is a line from a to b, that gets out of focus like in a real camera
const POINTS: Record<string, { count: number; code: string }> = {
    dust: {
        count: 420,
        code: `void particle(int i) {
    vec3 r = rnd(i, 0), s = rnd(i, 1), box = vec3(5, 3.2, 3.6);
    a = b = mod(r * box + T * vec3(.02, .012, -.02) + .12 * sin(T * .13 + s * 40.), box) - vec3(2.5, 1.6, -.35);
    size = .0018 + .003 * s.x * s.x; focus = 1.8; lens = .03; c = mix(C[2], C[3], s.y) * (.4 + 1.6 * pow(.5 + .5 * sin(T * (.3 + s.z) + s.x * 60.), 3.)) * near(a.z, .35, 3.9) * 5.;
}`
    },
    embers: {
        count: 520,
        code: `vec3 path(vec3 r, vec3 s, float t) {
    float f = fract(r.x + t * (.035 + .05 * s.x)), y = -1.7 + 3.6 * f; vec2 w = vec2(noise(vec2(y * 1.1 + t * .12, s.y * 90.)), noise(vec2(y * 2.7 - t * .2, s.z * 90.))) - .5;
    return vec3((r.y - .5) * 5. + w.x * 1.4 + w.y * .5, y, .6 + r.z * 3.6 + w.y * .4);
}
void particle(int i) {
    vec3 r = rnd(i, 0), s = rnd(i, 1); a = path(r, s, T); b = path(r, s, T - .05); if (b.y > a.y) b = a; float f = (a.y + 1.7) / 3.6;
    size = .002 + .0035 * s.y * s.y; focus = 1.9; lens = .022; tail = 1.; c = mix(C[2], C[3], .5 * s.z) * 14. * pow(1. - f, 1.6) * smoothstep(0., .08, f) * (.5 + .5 * sin(T * (3. + 4. * s.x) + s.y * 60.)) * near(a.z, .7, 4.2);
}`
    },
    snow: {
        count: 700,
        code: `void particle(int i) {
    vec3 r = rnd(i, 0), s = rnd(i, 1), box = vec3(6, 4, 4.4);
    a = b = mod(r * box + vec3(.05 * T + .16 * sin(T * .35 + s.x * 40.), -T * (.12 + .1 * s.y), 0), box) - vec3(3, 2, -.4);
    size = .004 + .006 * s.z; focus = 2.; lens = .035; c = mix(vec3(1), C[3], .4) * 1.5 * near(a.z, .4, 4.8);
}`
    },
    bokeh: {
        count: 46,
        code: `void particle(int i) {
    vec3 r = rnd(i, 0), s = rnd(i, 1), box = vec3(4.6, 3, 2.4);
    a = b = mod(r * box + T * vec3(.02, .015, 0) + .1 * sin(T * .11 + s * 40.), box) - vec3(2.3, 1.5, -.9);
    size = .02; focus = .55; lens = .05 + .05 * s.x; c = mix(C[2], C[3], s.y) * (.5 + .5 * sin(T * (.2 + .3 * s.z) + s.x * 60.)) * 1.6 * near(a.z, .9, 3.3);
}`
    },
    confetti: {
        count: 620,
        code: `void particle(int i) {
    vec3 r = rnd(i, 0), s = rnd(i, 1), box = vec3(7, 5, 5.2), p = mod(r * box + vec3(.25 * sin(T * .25 + s.x * 40.), -T * (.1 + .12 * s.y), -T * .04), box) - vec3(3.5, 2.5, -.45);
    float t = T * (.5 + s.x) + s.y * 40., u = s.z * 6.3 + T * (s.x - .5) * .5; vec3 d = vec3(cos(u) * cos(t), sin(u), cos(u) * sin(t)) * .042; a = p + d; b = p - d;
    size = .0105; focus = 2.7; lens = .055; c = vivid(C[1 + int(s.z * 2.99)]) * (.5 + 4. * pow(abs(sin(t * 1.3)), 5.)) * 1.5 * near(p.z, .9, 5.6);
}`
    },
    rain: {
        count: 2600,
        code: `void particle(int i) {
    vec3 r = rnd(i, 0), s = rnd(i, 1), box = vec3(12, 9, 6), d = normalize(vec3(.42, -1, 0));
    a = mod(r * box + d * T * (.5 + .7 * s.x), box) - vec3(6, 4.5, -.7); b = a - d * (.1 + .5 * s.y * s.y);
    size = .0035 + .003 * s.z; focus = 3.2; lens = .035; tail = 1.6; c = mix(C[2], C[3], s.x * s.x) * (.25 + 5. * pow(s.z, 5.)) * 1.6 * near(a.z, 1.5, 6.7);
}`
    },
    journey: {
        count: 1500,
        code: `void particle(int i) {
    vec3 r = rnd(i, 0), s = rnd(i, 1); float z = mod(r.z * 14. - T * (.8 + .3 * s.x), 14.), w = r.x * 6.2832 + z * .06, q = .22 + 3.2 * sqrt(r.y);
    a = vec3(q * cos(w), q * sin(w), z + .3); b = a + vec3(0, 0, .15 + .9 * s.y * s.y);
    size = .004 + .005 * s.z; focus = 4.; lens = .02; tail = 1.; c = mix(vivid(C[1 + i % 2]), C[3], s.x * .7) * (.4 + 5. * pow(s.z, 4.)) * near(z, .9, 14.);
}`
    },
    glitter: {
        count: 24000,
        code: `void particle(int i) {
    vec3 r = rnd(i, 0), s = rnd(i, 1), box = vec3(6.4, 4, 4.4), p = mod(r * box + T * vec3(.035, .05 + .04 * s.x, -.02), box) - vec3(3.2, 2., -.45);
    p.xy += .5 * (vec2(noise(vec3(p.xy * .8, T * .05 + S)), noise(vec3(p.yx * .8, T * .05 - S))) - .5); float n = smoothstep(.42, .75, fbm(vec3(p.xy * mat2(.8, .5, -.9, 1.4), p.z * .6) + vec3(S, -T * .06, 0), 3) * 1.12), k = pow(s.y, 14.);
    a = b = p; size = .0012 + .004 * k; focus = 2.1; lens = .02; c = mix(C[2], C[3], .3 + .7 * s.z) * (.03 + 1.6 * n * n) * (3. + 34. * k) * (.25 + 2.2 * pow(.5 + .5 * sin(T * (.5 + s.x) + s.z * 90.), 6.)) * 3.4 * smoothstep(2.1, -1.2, p.y) * near(p.z, .7, 4.8);
}`
    },
    trails: {
        count: 150 * 64,
        code: `vec3 strand(vec3 r, vec3 s, float t) {
    float w = -1.3 + 3.7 * t + .1 * sin(T * .1 + S), q = 2.1 + (r.x - .5) * 1.5 + .16 * sin(w * 2.3 + r.y * 3. + T * .17); vec3 p = vec3(q * cos(w) * 1.25 - 1.5, q * sin(w) * .8 - 1.25, 3.1 + (r.y - .5) * 2.2 + .8 * sin(w * 1.3 + r.x * 1.6 + T * .08));
    p.xy = spin(.35 * sin(S * 1.7)) * p.xy; return p + .07 * sin(vec3(5, 4, 3) * w + s * 40. + T * .2);
}
void particle(int i) {
    int n = i / 64, k = i % 64; vec3 r = rnd(n, 0), s = rnd(n, 1); float t = float(k) / 63., run = fract(t * .8 - T * (.03 + .05 * s.x) + s.y); r.x = mix(r.x, floor(r.x * 4.) / 4. + .12, .72);
    a = strand(r, s, t); b = strand(r, s, t - 1. / 63.); size = .0016 + .0016 * s.z * s.z; focus = 2.9; lens = .014; flat_ = true;
    c = mix(mix(C[1], C[2], s.x), C[3], pow(run, 6.)) * (.03 + 2.6 * pow(run, 6.) * smoothstep(1., .94, run)) * (.15 + 1.6 * s.z * s.z) * smoothstep(0., .15, t) * smoothstep(1., .8, t) * 1.8 * near(a.z, .5, 6.5);
}`
    },
    fibers: {
        count: 170 * 26,
        code: `vec3 strand(vec3 r, vec3 s, float t) {
    float w = (r.x - .5) * 2.5, l = 1.5 + 1.3 * s.x, y = 1.; vec3 d = vec3(sin(w), cos(w) * .95, (r.y - .5) * .7);
    vec3 q = vec3(0, -1.35, 2.5) + d * l * t; q.y -= .7 * t * t * l * (.35 + abs(d.x)); q.x += .16 * t * t * sin(T * .35 + s.y * 9. + t * 1.5) + .1 * t * (noise(vec2(T * .15, s.z * 50.)) - .5); return q;
}
void particle(int i) {
    int n = i / 26, k = i % 26; vec3 r = rnd(n, 0), s = rnd(n, 1); float t = float(k) / 25., run = fract(T * .09 + s.y * 7.);
    a = strand(r, s, t); b = strand(r, s, t - .04); if (k == 25) b = a; focus = 2.3; lens = k == 25 ? .035 : .01; size = k == 25 ? .0085 : .0015; flat_ = k < 25;
    c = k == 25 ? mix(C[2], C[3], .6) * (3.5 + 3. * sin(T * (.5 + s.x) + s.z * 40.)) : mix(C[1], C[2], t) * (.04 + 1.3 * t * t * t + 3. * exp(-pow((t - run) * 14., 2.)));
}`
    },
    wave: {
        count: 300 * 110,
        code: `void particle(int i) {
    vec3 r = rnd(i, 0); float x = (float(i % 300) + r.x) / 300. * 11. - 5.5, z = .7 + (float(i / 300) + r.y) / 110. * 6.5;
    float h = .42 * sin(x * .75 + z * .9 + T * .22 + S) + .2 * sin(x * 1.9 - z * .6 - T * .27) + .55 * (noise(vec2(x * .8 + S, z * .9 - T * .12)) - .5);
    a = b = vec3(x, -.62 + h + (r.z - .5) * .03, z); size = .0034 + .003 * r.z; focus = 2.3; lens = .05; float up = smoothstep(-.6, .7, h), spark = pow(.5 + .5 * sin(T * (.6 + r.x) + r.y * 90.), 14.);
    c = mix(mix(C[1], C[2], up), C[3], up * up * .5) * (.12 + 1.6 * up * up + 9. * spark * up) * near(z, .7, 7.2);
}`
    },
    halo: {
        count: 15000,
        code: `void particle(int i) {
    vec3 r = rnd(i, 0), s = rnd(i, 1); float w = r.x * 6.2832 + T * .05 * (.5 + s.x), g = pow(s.y, 5.), k = noise(vec3(cos(w) * 1.7, sin(w) * 1.7, T * .12 + S)) - .5, m = noise(vec3(cos(w) * 5., sin(w) * 5., T * .2 + s.y * 1.5)) - .5;
    vec2 off = vec2(cos(s.z * 6.2832 + T * .2), sin(s.z * 6.2832 + T * .2)) * (.01 + .3 * g) + k * vec2(.16, .5) + m * vec2(.12, .2); vec3 p = vec3((1.02 + off.x) * cos(w), (1.02 + off.x) * sin(w), off.y); p.yz = spin(.5) * p.yz; p.xz = spin(.25 * sin(T * .07 + S)) * p.xz;
    a = b = p + vec3(0, 0, 2.7); size = .0032 + .003 * r.y; focus = 2.2; lens = .06; float lit = .5 + .5 * sin(w * 2. - T * .15 + S);
    c = mix(mix(C[1], C[2], r.z), C[3], lit * .5) * (.1 + .6 * lit * lit + 4. * pow(.5 + .5 * sin(T * (.7 + r.y) + r.z * 90.), 16.));
}`
    },
    heavens: {
        count: 1700,
        code: `void particle(int i) {
    vec3 r = rnd(i, 0), s = rnd(i, 1); a = b = vec3((r.xy - .5) * vec2(9, 5.4), 3. + 3. * r.z); a.xy = b.xy = spin(T * .004) * a.xy; float k = pow(s.x, 12.);
    size = .003 + .006 * k; focus = 4.; lens = .0; c = mix(vec3(1), mix(C[2], C[3], s.y), .6) * (.25 + 9. * k) * (.65 + .35 * sin(T * (.4 + s.z) + s.y * 60.));
}`
    },
    lights: {
        count: 170,
        code: `void particle(int i) {
    vec3 r = rnd(i, 0), s = rnd(i, 1); float z = 2. + 7. * r.z; a = b = vec3((mod(r.x + T * .0015 * (1. + s.x), 1.) - .5) * z * 1.7, (-.36 + .3 * pow(r.y, 1.6) * (i % 6 == 0 ? 2.4 : 1.)) * z, z);
    size = .035; focus = 1.; lens = .07 + .04 * s.x; c = mix(vivid(C[2]), i % 4 == 0 ? vivid(C[1]) : C[3], s.y) * (.4 + 2.4 * s.z * s.z) * (.75 + .25 * sin(T * (.5 + s.y) + s.x * 60.)) * z * .55;
}`
    }
}

const POINTS_VERTEX = `
out vec2 q; flat out vec3 v; flat out vec4 k;
vec3 a, b, c; float size, focus, lens, tail; bool flat_;
float near(float z, float from, float to) { return smoothstep(from, from + .5, z) * smoothstep(to, to - .8, z); }
`
const POINTS_VERTEX_END = `
void main() {
    particle(gl_InstanceID);
    vec2 from = b.xy * LENS / b.z, d = a.xy * LENS / a.z - from, corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.; float z = .5 * (a.z + b.z), l = length(d), r = size * LENS / z, coc = lens * abs(1. / z - 1. / focus), w = max(r * 1.6, 1.6 / R.y) + coc;
    vec2 n = l > 1e-5 ? d / l : vec2(1, 0); q = corner * vec2(l * .5 + (flat_ ? 0. : w), w);
    k = vec4(l * .5, w, smoothstep(.35, .75, coc / w), tail); v = c * r * (2. * l + 3.14 * r) / (w * (2. * l + 3.14 * w));
    gl_Position = b.z < .15 || a.z < .15 ? vec4(2, 2, 2, 1) : vec4((from + d * .5 + n * q.x + vec2(-n.y, n.x) * q.y) * Z * 2. * vec2(R.y / R.x, 1), 0, 1);
}`
const POINTS_FRAGMENT = `
in vec2 q; flat in vec3 v; flat in vec4 k; out vec4 o;
void main() {
    float d = length(vec2(max(abs(q.x) - k.x, 0.), q.y)) / k.y; if (d > 1.) discard;
    o = vec4(v * mix(2.6 * exp(-d * d * 5.), smoothstep(1., .9, d) * (.72 + .5 * d * d * d), k.z) * pow(clamp(.5 + .5 * q.x / (k.x + k.y), 0., 1.), k.w), 0);
}`

// The scene behind the particles: the light at a point (y: -0.5 to 0.5). Values above 1 glow.
const SCENE = `in vec2 uv; out vec4 o;
float wave(vec2 p) { return noise(p * 1.4) - .5; }
float haze(vec2 p, float n) { return fbm(vec3(p * n, T * .05 + S), 4); }
vec3 photo(vec2 p, float blur) {
    vec2 s = vec2(textureSize(P, 0)); p *= vec2(min(s.y / s.x, 9. / 16.), min(s.x / s.y * 9. / 16., 1.)); // cover the screen
    return pow(textureLod(P, p * min(Z, 1.) + .5, blur + max(0., log2(s.x / 1920.))).rgb, vec3(2.2));
}
`

const LOOKS: Record<string, string> = {
    // particles in front of a soft light
    glitter: `
vec3 look(vec2 p) {
    float y = p.y + .5, ray = pow(haze(vec2(p.x * 2.6, p.y * .22 + 3.), 2.), 2.) * 2.6, fog = haze(p, 2.2);
    return C[0] * .25 + C[1] * exp(-y * 2.6) * (.25 + .55 * ray) * (.4 + fog) + C[2] * exp(-y * 6.) * (.15 + .35 * ray) * fog;
}`,
    trails: `vec3 look(vec2 p) { vec2 d = p - vec2(.45, -.3); return C[0] * .2 + C[1] * exp(-dot(d, d) * 5.) * haze(p, 2.) * .55; }`,
    fibers: `vec3 look(vec2 p) { vec2 d = p - vec2(0, -.55); return C[0] * .15 + C[1] * exp(-dot(d, d) * 5.) * .5 * haze(p, 3.); }`,
    wave: `vec3 look(vec2 p) { return C[0] * .35 + C[1] * (exp(-abs(p.y - .12) * 5.) * .35 * (.4 + haze(p * vec2(1, 2.5), 2.))); }`,
    halo: `vec3 look(vec2 p) { float r = length(p * vec2(.85, 1)); return C[0] * .1 + C[1] * exp(-pow((r - .42) * 5., 2.)) * .1 * haze(p, 3.) * 2.; }`,
    journey: `
vec3 look(vec2 p) {
    float r = length(p); vec2 d = p / max(r, .001); float ray = pow(noise(vec3(d * 6., T * .15 + S)) * .6 + noise(vec3(d * 17., T * .2)) * .5, 3.);
    return C[0] * .15 + C[1] * exp(-r * 3.) * .5 + mix(C[2], C[3], exp(-r * 7.)) * (ray * exp(-r * 3.4) * .7 + exp(-r * 13.) * .8);
}`,
    confetti: `vec3 look(vec2 p) { vec2 d = p - vec2(0, .7); return C[0] * .2 + mix(C[0], C[1], .7) * exp(-dot(d, d) * 2.6) * .3 * (.6 + .8 * haze(p, 1.6)); }`,
    rain: `vec3 look(vec2 p) { return C[0] * .3 + C[1] * smoothstep(-.3, 1.1, p.y + p.x * .3) * .2 * (.3 + haze(p, 2.)); }`,
    lights: `vec3 look(vec2 p) { float h = p.y + .1; return C[0] * .3 + C[1] * exp(-h * h * 16.) * (.04 + .2 * haze(p * vec2(1, 2), 3.)) + C[2] * exp(-abs(h) * 14.) * .04; }`,

    // light
    glow: `
vec3 look(vec2 p) {
    p = spin(-.5 + .5 * sin(S * 1.3)) * p; vec3 c = C[0] * .15;
    for (int i = 0; i < 3; i++) {
        float k = float(i), e = p.y - .3 * sin(p.x * 1.25 + T * .1 + k * 2.2 + S) - .1 * sin(p.x * 2.7 - T * .08 + k * 1.3) - (k - 1.) * .36, lit = smoothstep(.25, .85, noise(vec2(p.x * 1.1 - T * .08 + k * 9., k * 4. + S + T * .05)) + .22), soft = .004 + .16 * noise(vec2(p.x * 1.7 + k * 5., S - T * .04));
        float t = smoothstep(-soft, soft, e) * exp(-max(e, 0.) * (3.4 + 3. * (1. - lit))) * lit; c += ramp(t * 1.15) * t * (.25 + 1.1 * t);
    }
    return c;
}`,
    silk: `
float height(vec2 p) { p = spin(.6 + .3 * sin(S)) * p; p.y += .34 * sin(p.x * 1.1 + T * .11 + S) + .5 * noise(p * vec2(.5, .9) + T * .035 + S); float w = p.y * 5.2 + 1.7 * noise(p * vec2(.45, 1.6) + 7.); return .12 * sin(w) + .05 * sin(w * 2.3 + p.x * 1.2 + 1.) + .1 * noise(p * vec2(.7, 2.6) - T * .03) + .012 * sin(w * 5.3 + 4. * noise(p * 1.7)) + .02 * noise(p * vec2(1.6, 11.) + w * .5); }
vec3 look(vec2 p) {
    p *= 1.25; float e = .004, h = height(p); vec3 n = normalize(vec3(h - height(p + vec2(e, 0)), h - height(p + vec2(0, e)), e * .62)), l = normalize(vec3(-.6, .7, .42)); float shade = 1.;
    for (int i = 1; i < 9; i++) { float t = float(i) * .035; shade = min(shade, 1. - smoothstep(0., .05, height(p + l.xy * t) - h - l.z * t * .75)); }
    float d = max(dot(n, l), 0.) * (.25 + .75 * shade), v = 1. - n.z, s = pow(max(dot(n, normalize(l + vec3(0, 0, 1))), 0.), 22.) * shade;
    return C[0] * .25 + mix(C[1], C[2], d) * (.03 + 1.9 * d * d) + C[2] * pow(v, 4.) * .2 + mix(C[2], C[3], .7) * s * s * 1.5;
}`,
    chrome: `
float height(vec2 p) { p += .5 * S; for (float i = 1.; i < 5.; i++) p += .62 / i * sin(i * 1.15 * p.yx + vec2(T * .16, -T * .13) + i * vec2(1.9, 3.1)); return .5 * sin(p.x + .6 * p.y) + .2 * cos(p.y * 1.7 - p.x * .4); }
vec3 look(vec2 p) {
    p *= 1.9; float e = .01, h = height(p); vec3 n = normalize(vec3(h - height(p + vec2(e, 0)), h - height(p + vec2(0, e)), e * .75)), r = reflect(normalize(vec3(p * .3, -1)), n);
    float up = r.y * .5 + .5, strip = smoothstep(.6, .84, up) * smoothstep(.87, .84, up), side = pow(smoothstep(.1, 1., r.x), 4.) + .7 * pow(smoothstep(.2, 1., -r.x), 4.), edge = pow(1. - max(n.z, 0.), 2.);
    return C[0] * .3 + mix(C[1], C[2], up) * (.01 + .16 * pow(up, 5.)) + C[3] * strip * strip * 1.3 * (.3 + .7 * edge) + mix(C[2], C[1], step(r.x, 0.)) * side * .55;
}`,
    fluted: `
vec3 blobs(vec2 p) {
    vec3 c = vec3(0); for (int i = 0; i < 5; i++) { float k = float(i); vec2 d = (p - vec2(.75 * sin(T * (.07 + .015 * k) + k * 2.4 + S), .34 * cos(T * (.09 - .01 * k) + k * 1.7 + S))) * vec2(1, .8); c += C[1 + i % 3] * exp(-dot(d, d) * (7. + 5. * float(i % 3))) * (i % 3 == 2 ? .8 : 1.1); }
    return c;
}
vec3 look(vec2 p) {
    float n = 15., x = p.x * n, u = fract(x) - .5, bend = u * abs(u) * 4.; vec3 c = vec3(0); for (int i = -2; i < 3; i++) c += blobs(vec2(p.x + bend * .27 + float(i) * .018, p.y)) * .2;
    return C[0] * .2 + c * (.12 + .6 * smoothstep(.5, -.4, u)) + c * smoothstep(.05, 0., abs(u + .44)) * .6;
}`,
    shadows: `
float leaves(vec2 p, float n, float soft) { p += .03 * sin(T * vec2(.5, .37) + p.yx * 3.); float d = 1.; vec2 i = floor(p * n); for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { vec2 j = i + vec2(x, y), r = h2(j + S); vec2 q = spin(.9 + (r.x - .5) * 1.7 + .2 * sin(T * .6 + r.y * 6.)) * (p * n - j - .5 - (r - .5) * .7); float w = .24 * (1. - pow(min(abs(q.x) / .5, 1.), 2.)) * smoothstep(.62, .3, q.x) - .02; d = min(d, abs(q.y) - w); } return smoothstep(-soft, soft, d); }
vec3 look(vec2 p) {
    float wall = fbm(p * 7., 5), grain = fbm(p * 60., 3); vec2 q = mat2(1, .32, -.42, 1) * (p - vec2(.08 * sin(S), .02 * sin(T * .1))), g = q * vec2(2.3, 1.75); float soft = .05 + .07 * smoothstep(.4, -.5, p.y);
    vec2 pane = smoothstep(.5, .5 - soft * 2., abs(fract(g + .5) - .5) + .045); float in_ = pane.x * pane.y * smoothstep(1.03, .95, abs(g.x)) * smoothstep(1.03, .95, abs(g.y));
    float tree = mix(1., leaves(p + vec2(.1, 0), 5.5, .13), smoothstep(-.35, .25, p.x + p.y * .7 + .15 * sin(S * 2.))) * mix(1., leaves(p * 1.1 + 4., 8., .2), .6 * smoothstep(.1, .8, p.x + p.y));
    float lit = in_ * tree * (.75 + .5 * wall) * smoothstep(1.3, .1, length(p - vec2(.1, .1))); return (C[1] * (.16 + .18 * smoothstep(-.6, .6, p.y + p.x * .4)) + mix(C[2], C[3], .25 + .3 * lit) * lit * .5) * (.82 + .36 * grain) * (.8 + .4 * wall);
}`,
    rays: `
vec3 look(vec2 p) {
    vec2 d = p - vec2(.5 * sin(S * 1.7), .74); float r = length(d), a = atan(d.x, -d.y), shaft = 0.;
    for (int i = 0; i < 3; i++) { float k = float(i); shaft += pow(smoothstep(.3, .8, noise(vec2(a * (3.5 + 5. * k) + S * 3. + k * 7. + T * .03 * (k - 1.), T * .09 + k * 4.))), 1.6) * (1. - .25 * k); }
    float fog = .35 + 1.3 * pow(fbm(vec3(p * vec2(1.6, 2.4) - vec2(0, T * .02), T * .06 + S), 5), 1.5); return C[0] * .25 + C[1] * exp(-r * 1.3) * .5 * fog + mix(C[2], C[3], exp(-r * 2.6)) * shaft * exp(-r * 2.) * fog * 1.25 + C[3] * exp(-r * r * 14.) * .9;
}`,

    // solid shapes
    orbs: `
vec3 look(vec2 p) {
    vec3 c = C[0] * .2 + C[1] * .2 * haze(p, 1.5) * smoothstep(-.7, .7, p.x + p.y);
    for (int i = 0; i < 26; i++) {
        vec3 r = rnd(i, 3), s = rnd(i, 4); float z = 6.6 - float(i) * .222, size = .2 + .34 * r.z; vec2 at = (mod(r.xy + vec2(.0025, .004 * (s.x + .4)) * T, 1.) - .5) * vec2(2.7, 1.8) * (z * .55 + .5) + .06 * sin(T * .2 + s.xy * 40.), d = p - at * LENS / z; float w = size * LENS / z, coc = .13 * abs(1. / z - 1. / 2.9), k = length(d) / w; if (k > 1. + coc / w) continue;
        vec3 n = vec3(d / w, 0); n.z = sqrt(max(1. - dot(n.xy, n.xy), 0.)); n = normalize(n + vec3(0, 0, .02)); float key = max(dot(n, normalize(vec3(.65, .6, .35))), 0.), back = max(dot(n, normalize(vec3(-.8, -.35, .1))), 0.), rim = pow(1. - n.z, 3.);
        vec3 b = C[0] * .15 + mix(C[1], C[2], s.y) * (key * key * .75 + .02) + C[1 + i % 2] * back * back * .5 + C[3] * (pow(max(dot(n, normalize(vec3(.4, .5, .8))), 0.), 40.) * .5 + rim * key * .5); c = mix(c, b * smoothstep(7., 3., z), smoothstep(1. + coc / w, 1. - coc / w, k));
    }
    return c;
}`,
    blocks: `
float top(vec2 i) { return .3 + .34 * sin(i.x * .55 + T * .23 + S) * cos(i.y * .62 - T * .19) + .24 * h1(ivec3(i, int(S))); }
vec3 look(vec2 p) {
    vec3 ro = vec3(T * .05, -2.2, 4.6), rd = normalize(vec3(p.x, p.y + .62, -LENS)); rd.xy = spin(.35 * sin(S * 1.3) + .3) * rd.xy; float t = (ro.z - .95) / -rd.z, d = 0., h = 0.; vec2 i, q; vec3 x = ro;
    for (int k = 0; k < 64; k++) { x = ro + rd * t; i = floor(x.xy); q = abs(x.xy - i - .5); h = top(i); vec3 b = vec3(q - .4, x.z - h + .05); d = length(max(b, 0.)) + min(max(b.x, max(b.y, b.z)), 0.) - .05; if (d < .004 || x.z < 0.) break; vec2 g = (step(0., rd.xy) + i - x.xy) / rd.xy; t += min(d, min(g.x, g.y) + .01); }
    float flow = pow(noise(vec3(x.xy * .32 + vec2(T * .1, S), T * .1)), 2.) * 2.6 + .15; vec3 lamp = mix(C[2], C[3], .3 * flow) * flow; if (x.z < .02) return lamp * .9;
    float face = smoothstep(-.05, -.005, x.z - h), edge = max(q.x, q.y); vec3 c = lamp * exp(-x.z * 4.2) * (1. - face) * 1.3 + C[1] * face * (.1 + .32 * top(i) * noise(vec2(i * .2 - T * .05))) + lamp * smoothstep(.4, .45, edge) * face * .1;
    return (c + C[0] * .05) * smoothstep(11., 4., t);
}`,
    frames: `
float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
vec3 look(vec2 p) {
    p.y += .03; vec3 c = C[0] * .06 + C[1] * exp(-length(p * vec2(.8, 1.6)) * 7.) * .12;
    for (int i = 0; i < 9; i++) {
        float z = mod(float(i) * 1.1 - T * .16, 9.9) + 1.35, fade = smoothstep(11.2, 6., z) * smoothstep(1.35, 2.1, z), n = floor((float(i) * 1.1 - T * .16) / 9.9) * 9. + float(i); vec2 q = p * z / LENS, b = vec2(1.62, .86); float s = h1(ivec3(n, 5, S)), px = z / LENS / R.y; vec3 hue = mix(C[1 + int(s * 1.99)], C[2], .4);
        for (int m = 0; m < 2; m++) {
            vec2 g = m == 0 ? q : vec2(q.x + .02 * (noise(vec2(q.x * 3., q.y * 9. + z)) - .5), -1.84 - q.y); if (m == 1 && q.y > -.92) break; float d = abs(box(g, b, .07)), a = atan(g.y, g.x), lit = .12 + 1.4 * pow(.5 + .5 * sin(a * (s < .5 ? 1. : 2.) + T * .35 * (s - .5) + s * 40.), 3.), soft = m == 0 ? 0. : .012 + .06 * abs(q.y + .92);
            c += (mix(hue, C[3], .75) * smoothstep(.016 + px + soft, .008, d) * 2.4 + hue * (.008 / (d + .02 + soft) * exp(-d * 3.)) * 1.1) * lit * fade * (m == 0 ? 1. : .4);
        }
    }
    return c;
}`,
    shards: `
vec4 cell(vec2 g, float spread) {
    vec2 i = floor(g), r, v, at; float a = 9., e = 9.;
    for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { v = i + vec2(x, y); v += .5 + spread * (h2(v) - .5) - g; if (dot(v, v) < a) { a = dot(v, v); r = v; } } at = floor(g + r);
    for (int y = -2; y < 3; y++) for (int x = -2; x < 3; x++) { v = at + vec2(x, y); v += .5 + spread * (h2(v) - .5) - g; if (dot(v - r, v - r) > 1e-4) e = min(e, dot(.5 * (r + v), normalize(v - r))); }
    return vec4(at, e, dot(r, vec2(.6, .8)));
}
vec3 look(vec2 p) {
    vec2 L = vec2(.45 * sin(S), .12), w = p - L; float len = length(w); vec2 g = spin(.5) * p * vec2(3., 4.6) + S; vec4 k = cell(g, .95), f = cell(g * 2.7 + 5. * h2(k.xy), .95); vec2 h = h2(k.xy + 9.), j = h2(f.xy + 3.);
    float sun = exp(-len * 2.1), flick = pow(.5 + .5 * sin(T * (.35 + .5 * j.x) + j.y * 40.), 3.), tone = pow(j.x, 2.2) * .9 + .12 + .5 * f.w * (j.y - .3), wave = smoothstep(.3, .7, noise(vec3((k.xy) * .4 - T * .08, T * .1 + S)));
    vec3 hue = h.x < .4 ? C[1] * 1.5 : h.x < .8 ? C[2] : mix(C[2], C[3], .35), c = hue * max(tone, .03) * (.12 + 1.9 * sun + .7 * wave) + mix(hue, C[3], .5) * step(.8, j.y) * flick * (.25 + 1.8 * sun);
    c += mix(hue, C[3], .4) * smoothstep(.035, .0, f.z) * (.06 + .4 * sun); float lead = smoothstep(.025, .045, k.z); c *= lead; c += hue * smoothstep(.11, .045, k.z) * lead * (.1 + .5 * sun);
    vec2 q = p, st = (L - p) / 12.; float a = 0.; for (int i = 0; i < 12; i++) { q += st; a += noise(q * 9. + S); } return c + C[0] * .08 + mix(C[2], C[3], .3) * pow(a / 12., 3.) * exp(-len * 2.8) * 1.3;
}`,
    cross: `
float gap(vec2 p) { p.y -= .05; vec2 a = abs(p), b = abs(p - vec2(0, .1)); return min(max(a.x - .018, a.y - .33), max(b.x - .2, b.y - .018)); }
vec3 look(vec2 p) {
    p.x -= .47 * sin(S * .785); float floor_ = step(p.y, -.36), k = floor_ > 0. ? .36 / -p.y : 1.; vec2 w = floor_ > 0. ? vec2(p.x * k, -.72 - p.y) : p, m = floor_ > 0. ? vec2(p.x * k * 2.5, k * 6.) : p * 3.; float tex = fbm(m * 1.6 + S, 6), fine = fbm(m * 13., 3), d = gap(w), breathe = .9 + .1 * sin(T * .3);
    vec2 seam = abs(fract((p - vec2(0, .08)) * vec2(2.1, 2.7) + .5) - .5); float line = floor_ > 0. ? 1. : smoothstep(.002, .012, min(seam.x / 2.1, seam.y / 2.7)); vec3 wall = (C[1] * .35 + C[2] * .3) * (.45 + .75 * tex) * (.8 + .4 * fine) * mix(.35, 1., line);
    float near_ = .012 / (max(d, 0.) + .035), spill = exp(-length(w - vec2(0, .1)) * 2.7), rough = floor_ > 0. ? .03 + .12 * (-.36 - p.y) : .0018; vec3 c = C[0] * .06 + wall * (near_ * .8 + spill * .5) * (floor_ > 0. ? .6 : 1.);
    c += C[3] * smoothstep(rough, -rough, d) * (floor_ > 0. ? .5 * smoothstep(.3, .6, tex) + .2 : 9.) * breathe; vec2 q = p, st = (vec2(0, .14) - p) / 26.; q += st * h1(ivec3(gl_FragCoord.xy, 1)); float a = 0., f = 1.;
    for (int i = 0; i < 26; i++) { a += smoothstep(.006, -.006, gap(q)) * f; f *= .965; q += st; } float dust = .4 + 1.1 * haze(p + vec2(T * .012, 0), 3.5); return c + mix(C[2], C[3], .3) * a * .03 * dust * breathe * exp(-length(p) * .9);
}`,

    // nature
    heavens: `
vec3 look(vec2 p) {
    vec3 rd = normalize(vec3(p, LENS)), c = vec3(0); rd.xy = spin(.6 + .3 * sin(S) + T * .003) * rd.xy; float left = 1., t = .5 + .09 * h1(ivec3(gl_FragCoord.xy, 5));
    for (int i = 0; i < 24; i++) {
        vec3 q = rd * t * 1.5 + vec3(T * .01, S, T * .015), w = q + 1.1 * (vec3(noise(q * 1.1), noise(q.yzx * 1.1 + 5.), noise(q.zxy * 1.3)) - .5); float mid = rd.y * 3.2 + 1.2 * (noise(q * .7) - .5), band = exp(-mid * mid), f = fbm(w * 1.9, 6), g = smoothstep(.46, .82, f + .1 * band) * band, dark = smoothstep(.5, .66, fbm(w.zxy * 2.6 + 9., 5)) * band;
        c += left * g * (mix(C[1], C[2], smoothstep(.1, .5, g)) * .05 + C[3] * g * g * g * .05); left *= 1. - dark * .3; t += .09;
    }
    return C[0] * .15 + C[1] * .02 + c;
}`,
    clouds: `
float dens(vec3 q, int n) { float top = -.42 + .5 * noise(vec3(q.x * .5 + S, 0, q.z * .5 + T * .02)); return q.y > top + .45 ? 0. : clamp((fbm(q * 1.35 + vec3(S, -T * .02, T * .03), n) - .3 + (top - q.y) * 1.1) * 5., 0., 1.); }
vec3 look(vec2 p) {
    vec3 rd = normalize(vec3(p.x, p.y + .04, LENS)), sun = normalize(vec3(step(.5, fract(S * .5)) - .5, .17, 1)), ro = vec3(T * .02, .42, T * .07); float m = max(dot(rd, sun), 0.), left = 1., t = max(.6, rd.y > 0. ? .6 : .25 / (.02 - rd.y)) + .1 * h1(ivec3(gl_FragCoord.xy, 3));
    float wisp = smoothstep(.45, .9, fbm(vec3(rd.x * 2.2 / (abs(rd.y) + .3), .9 / (abs(rd.y) + .16), S), 6)); vec3 far = mix(C[1] * .55 + C[2] * .12, C[0] * .8, smoothstep(0., .42, rd.y)) + C[2] * (exp(-abs(rd.y - .02) * 9.) * .25 + pow(m, 10.) * .4) + C[2] * wisp * (.05 + .4 * pow(m, 5.)) + C[3] * (pow(m, 60.) * .3 + pow(m, 900.) * 1.2), c = vec3(0);
    for (int i = 0; i < 52 && left > .03 && t < 14.; i++) {
        vec3 q = ro + rd * t; float d = dens(q, 5); if (d > .01) { float sh = dens(q + sun * .1, 4) + dens(q + sun * .3, 3) + dens(q + vec3(0, .3, .25), 2) * .8, lit = exp(-sh * 1.1), a = 1. - exp(-d * (.6 + t * .12)); vec3 s = C[0] * .35 + C[1] * .16 * smoothstep(-1., .2, q.y) + mix(C[2], C[3], lit * .8) * lit * (.35 + 1.6 * pow(m, 6.)); c += left * a * mix(s, far * .8, 1. - exp(-t * .11)); left *= 1. - a; } t += .05 + t * .035;
    }
    return c + far * left;
}`,
    ocean: `
float sea(vec2 p, int n) { float h = 0., a = .5, w = 1.; vec2 d = vec2(.8, .6); for (int i = 0; i < n; i++) { float x = dot(p, d) * w + T * .55 * sqrt(w) + float(i) * 1.7 + noise(p * w * .35 + S) * 3.; h += a * exp(sin(x) - 1.); a *= .62; w *= 1.62; d = spin(1.9) * d; } return h * .3; }
vec3 sky(vec3 r) { vec3 s = normalize(vec3(.3 * sin(S), .13, 1)); float m = max(dot(r, s), 0.), y = max(r.y, 0.), cl = smoothstep(.4, .8, fbm(vec3(r.x * 3. / (y + .25), 1. / (y + .16) * 1.6, S + T * .015), 5)); vec3 c = mix(C[1] * .75, C[0] * .6, smoothstep(0., .45, y)) + C[2] * (exp(-y * 9.) * .35 * (.3 + pow(m, 5.)) + pow(m, 26.) * .22); return mix(c, C[0] * .5 + C[2] * pow(m, 7.) * .7, cl * .75) + C[3] * (smoothstep(.99955, .99972, m) * 2. + pow(m, 260.) * .16) * (1. - .6 * cl); }
vec3 look(vec2 p) {
    vec3 rd = normalize(vec3(p.x, p.y - .06, LENS)), ro = vec3(0, 1.05, T * .12); if (rd.y > -.004) return sky(rd); float t = (ro.y - .3) / -rd.y, d;
    for (int i = 0; i < 14; i++) { vec3 q = ro + rd * t; d = q.y - sea(q.xz, 5); t += d * .8 / max(-rd.y, .12) * .55; } vec3 q = ro + rd * t; float e = .002 + .0016 * t, h = sea(q.xz, 9), flat_ = exp(-t * .035);
    vec3 n = normalize(vec3((h - sea(q.xz + vec2(e, 0), 9)) * flat_, e, (h - sea(q.xz + vec2(0, e), 9)) * flat_)), r = reflect(rd, n); r.y = abs(r.y); float f = .03 + .97 * pow(1. - max(dot(n, -rd), 0.), 5.);
    return mix(mix(C[0] * .25 + C[1] * .22 * smoothstep(.0, .35, h), sky(r), f), sky(normalize(vec3(rd.x, .01, rd.z))), 1. - exp(-t * .018));
}`,

    // from an image or video
    natural: `
vec3 look(vec2 p) {
    float a = T * .11 + S; vec2 q = p / (1.17 + .06 * sin(a * .7)) + vec2(.035 * sin(a), .02 * cos(a * .8)) + .014 * vec2(wave(p * 1.6 + T * .08), wave(p * 1.6 - T * .07 + 9.));
    vec3 c = photo(q, 0.) * .6; float ray = pow(clamp(.5 + wave(vec2((p.x + p.y * .5) * 1.3 - T * .06, S)) + .3 * wave(vec2((p.x + p.y * .4) * 5. + T * .05, S)), 0., 1.), 3.);
    return c + mix(C[2], C[3], .4) * ray * (.06 + c) * .7;
}`,
    liquid: `
vec3 look(vec2 p) {
    vec2 q = p / 1.3; for (float i = 1.; i < 5.; i++) q += .07 / i * sin(i * 3.2 * q.yx + vec2(T * .31, -T * .26) + i * 2.1 + S);
    vec2 bend = q - p / 1.3; float shine = pow(clamp(.5 + .8 * (dFdx(bend.x) + dFdy(bend.y)) * R.y, 0., 1.), 4.);
    return photo(q, 0.) * (.5 + .45 * shine) + mix(C[2], C[3], .5) * shine * .07;
}`,
    soft: `
vec3 look(vec2 p) {
    vec2 q = p / 1.3 + .16 * vec2(wave(p * 1.1 + T * .07 + S), wave(p * 1.1 - T * .06 + 5.)); vec3 c = vec3(0);
    for (float i = 0.; i < 12.; i++) c += photo(q + .03 * sqrt(i + .5) * vec2(cos(i * 2.4), sin(i * 2.4)), 5.); c /= 12.;
    return max(mix(vec3(dot(c, vec3(.3, .6, .1))), c, 1.35), 0.) * (.62 + .35 * wave(p * .9 - T * .06 + S));
}`,
    duotone: `
vec3 look(vec2 p) {
    float a = T * .09 + S; vec2 q = p / 1.14 + vec2(.035 * sin(a), .02 * cos(a * .8)); float l = pow(dot(photo(q, 0.), vec3(.21, .72, .07)), .5), v = wave(p * .9 + vec2(T * .1, -T * .06) + S);
    return ramp(l * 1.05 + v * .22 - .02) * (.16 + l * .95) * (1. + .5 * v);
}`,
    mosaic: `
// the center of the closest cell, and the distance to the two closest
vec4 cells(vec2 g, float move, float t) {
    vec2 i = floor(g), at = vec2(0), v; float a = 9., b = 9.;
    for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { v = i + vec2(x, y); v += .5 + move * sin(h2(v) * 6.28 + t); float d = distance(g, v); if (d < a) { b = a; a = d; at = v; } else b = min(b, d); }
    return vec4(at, a, b);
}
vec3 look(vec2 p) {
    vec4 k = cells(p * 11. + S, .4, T * .1);
    return photo((k.xy - S) / 12., 4.) * smoothstep(.02, .1, k.w - k.z) * (.7 + .8 * wave(k.xy * .3 + vec2(T * .14, -T * .08))) * (1.1 - .3 * k.z);
}`
}

const SCENE_END = `
void main() { o = vec4(max(look((uv - .5) * vec2(R.x / R.y, 1) / Z), 0.), 1); }`

const BLUR_DOWN = `in vec2 uv; out vec4 o;
uniform sampler2D X; uniform bool F;
vec3 t(float x, float y) { return texture(X, uv + vec2(x, y) / R).rgb; }
void main() {
    vec3 c = t(0., 0.) * .25 + (t(-1., -1.) + t(1., -1.) + t(-1., 1.) + t(1., 1.)) * .125 + (t(-2., 0.) + t(2., 0.) + t(0., 2.) + t(0., -2.)) * .0625;
    if (F) c = min(c * smoothstep(.12, 1.1, max(c.r, max(c.g, c.b))), 9.);
    o = vec4(c, 1);
}`

const BLUR_UP = `in vec2 uv; out vec4 o;
uniform sampler2D X;
void main() { vec3 c = vec3(0); for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) c += texture(X, uv + vec2(x, y) / R).rgb * float((2 - abs(x)) * (2 - abs(y))); o = vec4(c / 16., 1); }`

const GRADE = `in vec2 uv; out vec4 o;
uniform sampler2D X, B; uniform float glow, light, safe;
vec3 film(vec3 c) { return clamp(c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14), 0., 1.); }
void main() {
    vec2 v = uv - .5, s = v * dot(v, v) * .008; vec3 b = texture(B, uv).rgb, c = vec3(texture(X, uv + s).r, texture(X, uv).g, texture(X, uv - s).b);
    c = (c + b * glow) * light * (1. - .55 * smoothstep(.15, .95, dot(v, v) * 2.2));
    // readable text: hold back large bright areas in the middle (in the background color, so they don't turn gray), but keep small highlights
    const vec3 Y = vec3(.21, .72, .07); float around = light * dot(b, vec3(.3)); c = film(c / (1. + safe * around * .3)); float l = dot(c, Y), hold = safe * smoothstep(.05, .35, around) * (1. - smoothstep(.17, .5, length(v * vec2(1.1, 1.2))));
    c = mix(c, c * mix(vec3(1), C[2] / max(dot(C[2], Y), .01), .4 * l * min(c.r, min(c.g, c.b)) / max(max(c.r, max(c.g, c.b)), .01)) * (1. - exp(-l * 2.6)) * .38 / max(l, .001), hold * smoothstep(.1, .35, l));
    c = mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1. / 2.4)) - .055, step(.0031308, c)); o = vec4(c + (h1(ivec3(gl_FragCoord.xy, int(T * 30.))) - .5) * (.008 + .03 * sqrt(c)), 1); // film grain
}`

const VERTEX = `
out vec2 uv; void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); uv = p; gl_Position = vec4(p * 2. - 1., 0, 1); }`

export const photoLooks = ["natural", "liquid", "soft", "duotone", "mosaic"]
export const motionLooks = Object.keys(LOOKS).filter((a) => !photoLooks.includes(a))
export const motionAir = ["none", "dust", "embers", "snow", "bokeh"]
export const motionPalettes: Record<string, string[]> = {
    gold: ["#160902", "#853a0a", "#f0902f", "#ffdcae"],
    ember: ["#180503", "#86210c", "#f05a2a", "#ffd08a"],
    rose: ["#19060f", "#7a1f45", "#e85f8d", "#ffd9dc"],
    royal: ["#0e0620", "#43208a", "#9a5cf0", "#ecd6ff"],
    midnight: ["#030818", "#123a80", "#3f8cf0", "#cfe6ff"],
    ocean: ["#02121a", "#0a5566", "#22b3b8", "#c9fff2"],
    forest: ["#04120a", "#155237", "#4fae74", "#e2f7cf"],
    candle: ["#120a06", "#5c3420", "#d39a6c", "#ffeedd"],
    dawn: ["#0d0a24", "#5a2a6e", "#f07a5a", "#ffe0a6"],
    harbor: ["#03101f", "#0f4a7a", "#3fa0d8", "#ffd08a"],
    advent: ["#10061f", "#4a1f7a", "#a85bd0", "#ffdf9a"],
    spring: ["#041016", "#0e4f6b", "#38c9a0", "#eaffc4"],
    // pure black
    white: ["#000000", "#4a4e57", "#a9aeb9", "#ffffff"],
    prism: ["#000000", "#1f7bff", "#b13cf2", "#ff6a4d"],
    sunset: ["#000000", "#7a34ff", "#ff4f7d", "#ffc06a"],
    ice: ["#000000", "#1c4dff", "#1fc2ff", "#e2faff"],
    lagoon: ["#000000", "#0a7cff", "#0fd3a6", "#eeffb0"],
    flame: ["#000000", "#d8246c", "#ff6d22", "#ffd76e"]
}

export function createMotionItem(look = "glitter", palette = "gold", air = "none", values: Partial<MotionItem> = {}): MotionItem {
    return {
        type: "motion",
        look,
        colors: motionPalettes[palette],
        air,
        speed: 1,
        size: 1,
        glow: 0.5,
        brightness: 0.5,
        readable: true,
        seed: 2,
        ...values
    }
}

export const isMotion = (effect: Effect) => !!effect.items?.some((a) => a.type === "motion")
export const isBackground = (effect: Effect) => !!effect.placeUnderSlide || isMotion(effect)

const WIDTH = 1920
const HEIGHT = 1080

// browsers limit the amount of WebGL contexts, so all backgrounds share one
let engine: ReturnType<typeof createEngine> | undefined
function createEngine() {
    const canvas = document.createElement("canvas")
    canvas.width = WIDTH
    canvas.height = HEIGHT
    const gl = canvas.getContext("webgl2", { antialias: false, powerPreference: "high-performance" })
    if (!gl) return null
    canvas.addEventListener("webglcontextlost", () => {
        engine = undefined
        Object.keys(photos).forEach(removePhoto)
    })

    const format = gl.getExtension("EXT_color_buffer_float") ? gl.RGBA16F : gl.RGBA8
    // full resolution for photos, otherwise half, and then smaller and smaller for the glow
    const targets = [1, 2, 4, 8, 16, 32, 64, 128].map((scale) => {
        const [width, height] = [Math.round(WIDTH / scale), Math.round(HEIGHT / scale)]
        const texture = gl.createTexture()
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        const frame = gl.createFramebuffer()
        gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
        return { texture, frame, width, height }
    })

    // reading random values from a texture is a lot faster than calculating them
    const random = new Uint8Array(64 ** 3)
    random.forEach((_, i) => (random[i] = Math.abs(Math.sin(i * 12.9898 + 4.1) * 43758.5453 * 256) % 256))
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_3D, gl.createTexture())
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, 64, 64, 64, 0, gl.RED, gl.UNSIGNED_BYTE, random)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.activeTexture(gl.TEXTURE0)

    return { gl, targets, programs: {} as Record<string, WebGLProgram> }
}

function useProgram(id: string, fragment: string, vertex = VERTEX) {
    const { gl, programs } = engine!
    if (!programs[id]) {
        const program = (programs[id] = gl.createProgram()!)
        ;[vertex, fragment].forEach((code, i) => {
            const shader = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER)!
            gl.shaderSource(shader, COMMON + code)
            gl.compileShader(shader)
            gl.attachShader(program, shader)
        })
        gl.linkProgram(program)
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) console.error("Motion background:", id, gl.getProgramInfoLog(program))
    }
    gl.useProgram(programs[id])
    return (name: string) => gl.getUniformLocation(programs[id], name)
}

// no source while loading, and null if it failed
type Photo = { source?: HTMLCanvasElement | HTMLVideoElement | null; texture?: WebGLTexture; time?: number; timeout?: NodeJS.Timeout }
const photos: Record<string, Photo> = {}
// still previews must be drawn again when a photo has loaded
const waiting = new Map<CanvasRenderingContext2D, () => void>()

async function loadPhoto(path: string) {
    const photo: Photo = (photos[path] = {})
    const done = (source: Photo["source"]) => {
        if (photos[path] !== photo) return unloadVideo(source)
        photo.source = source
        ;[...waiting.values()].forEach((draw) => draw())
    }

    const located = await locateMediaFile(path)
    if (!located) return done(null)

    const isVideo = getMediaType(getExtension(located.path)) === "video"
    const elem = isVideo ? document.createElement("video") : new Image()
    if (!isLocalFile(located.path)) elem.crossOrigin = "anonymous"
    elem.onerror = () => done(null)

    if (elem instanceof HTMLVideoElement) {
        elem.muted = elem.loop = elem.autoplay = true
        // the first frame is not ready at "loadeddata"
        elem.requestVideoFrameCallback(() => done(elem))
    } else {
        elem.onload = () => {
            // no need for more pixels than the output
            const scale = Math.min(1, Math.max(WIDTH / elem.width, HEIGHT / elem.height))
            const source = document.createElement("canvas")
            source.width = Math.round(elem.width * scale)
            source.height = Math.round(elem.height * scale)
            source.getContext("2d")!.drawImage(elem, 0, 0, source.width, source.height)
            done(source)
        }
    }
    elem.src = encodeFilePath(located.path)
}

function unloadVideo(source: Photo["source"]) {
    if (source instanceof HTMLVideoElement) source.src = ""
}

function removePhoto(path: string) {
    const { source, texture, timeout } = photos[path]
    delete photos[path]
    clearTimeout(timeout)
    unloadVideo(source)
    if (texture) engine?.gl.deleteTexture(texture)
}

function usePhoto(gl: WebGL2RenderingContext, path: string, speed: number) {
    if (!photos[path]) loadPhoto(path)
    const photo = photos[path]

    // remove when it's no longer shown
    clearTimeout(photo.timeout)
    photo.timeout = setTimeout(() => removePhoto(path), 10000)

    const { source } = photo
    if (!source) return source

    let time = 0
    if (source instanceof HTMLVideoElement) {
        source.playbackRate = Math.max(0.1, speed)
        time = source.currentTime
    }

    photo.texture ??= gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, photo.texture)
    if (photo.time !== time) {
        photo.time = time
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
        gl.generateMipmap(gl.TEXTURE_2D)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT)
    }
    return source
}

export function drawMotionBackground(ctx: CanvasRenderingContext2D, item: MotionItem, time: number) {
    const { width, height } = ctx.canvas
    if (engine === undefined) engine = createEngine()
    if (!engine) {
        const gradient = ctx.createLinearGradient(0, 0, 0, height)
        item.colors.slice(0, 3).forEach((color, i) => gradient.addColorStop(i / 2, color))
        ctx.fillStyle = gradient
        ctx.fillRect(0, 0, width, height)
        return
    }

    const { gl } = engine
    let look = LOOKS[item.look] ? item.look : "glow"
    waiting.delete(ctx)
    if (photoLooks.includes(look)) {
        const source = usePhoto(gl, item.media || "", item.speed)
        if (source === undefined) {
            waiting.set(ctx, () => {
                ctx.globalCompositeOperation = "destination-over" // stay behind other effects
                drawMotionBackground(ctx, item, time)
                ctx.globalCompositeOperation = "source-over"
            })
            return
        }
        if (!source) look = "glow"
    }

    const particles = [look, item.air].filter((id) => POINTS[id])
    const isSharp = photoLooks.includes(look) && look !== "soft"
    const targets = engine.targets.slice(isSharp || particles.length ? 0 : 1)
    const colors = item.colors.flatMap((color) => Object.values(hexToRgb(color)).map((value) => Math.pow(value / 255, 2.2)))
    const bind = (target?: (typeof targets)[0]) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, target?.frame || null)
        gl.viewport(0, 0, target?.width || WIDTH, target?.height || HEIGHT)
    }
    const draw = (target?: (typeof targets)[0]) => {
        bind(target)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    const use = (id: string, target: (typeof targets)[0], fragment: string, vertex?: string) => {
        const uniform = useProgram(id, fragment, vertex)
        gl.uniform2f(uniform("R"), target.width, target.height)
        gl.uniform1f(uniform("T"), time)
        gl.uniform1f(uniform("S"), item.seed)
        gl.uniform1f(uniform("Z"), item.size)
        gl.uniform3fv(uniform("C"), colors)
        gl.uniform1i(uniform("N"), 2)
        return uniform
    }

    const scene = isSharp ? targets[0] : engine.targets[1]
    use(look, scene, SCENE + LOOKS[look] + SCENE_END)
    draw(scene)

    if (scene !== targets[0]) {
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targets[0].frame)
        gl.blitFramebuffer(0, 0, scene.width, scene.height, 0, 0, WIDTH, HEIGHT, gl.COLOR_BUFFER_BIT, gl.LINEAR)
    }

    gl.blendFunc(gl.ONE, gl.ONE)
    gl.enable(gl.BLEND)
    bind(targets[0])
    particles.forEach((id) => {
        use(id + "_points", targets[0], POINTS_FRAGMENT, POINTS_VERTEX + POINTS[id].code + POINTS_VERTEX_END)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, POINTS[id].count)
    })
    gl.disable(gl.BLEND)

    let u = useProgram("down", BLUR_DOWN)
    for (let i = 1; i < targets.length; i++) {
        gl.bindTexture(gl.TEXTURE_2D, targets[i - 1].texture)
        gl.uniform2f(u("R"), targets[i - 1].width, targets[i - 1].height)
        gl.uniform1i(u("F"), i === 1 ? 1 : 0)
        draw(targets[i])
    }

    u = useProgram("up", BLUR_UP)
    gl.enable(gl.BLEND)
    for (let i = targets.length - 1; i > 1; i--) {
        gl.bindTexture(gl.TEXTURE_2D, targets[i].texture)
        gl.uniform2f(u("R"), targets[i].width, targets[i].height)
        draw(targets[i - 1])
    }
    gl.disable(gl.BLEND)

    u = useProgram("grade", GRADE)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, targets[1].texture)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, targets[0].texture)
    gl.uniform1i(u("B"), 1)
    gl.uniform1f(u("T"), time)
    gl.uniform3fv(u("C"), colors)
    gl.uniform1f(u("glow"), item.glow * 0.2)
    gl.uniform1f(u("light"), 0.3 + item.brightness * 1.5)
    gl.uniform1f(u("safe"), item.readable ? 1 : 0)
    draw()

    ctx.drawImage(gl.canvas, 0, 0, width, height)
}
