import type { Effect, MotionItem } from "../../../../types/Effects"
import { encodeFilePath, getExtension, getMediaType, isLocalFile, locateMediaFile } from "../../helpers/media"

// Every look is a GLSL function returning light for a point (y: -0.5 to 0.5), using the palette C (shadow, mid, main, highlight).
// Values above 1 are intentional: they bloom before being tone mapped.

const COMMON = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform vec2 R; uniform float T, S, Z; uniform vec3 C[4]; uniform int A; uniform sampler2D P; uniform vec2 K;
float solid = 0.; // keeps glow away from silhouettes and black
float fall(float a, float b, float x) { return 1. - smoothstep(a, b, x); }
float h1(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 h2(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .103, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float corner(vec2 i, vec2 f) { return dot(h2(i) * 2. - 1., f); }
float noise(vec2 p) {
    vec2 i = floor(p), f = p - i, u = f * f * f * (f * (f * 6. - 15.) + 10.), x = vec2(1, 0);
    return mix(mix(corner(i, f), corner(i + x, f - x), u.x), mix(corner(i + x.yx, f - x.yx), corner(i + 1., f - 1.), u.x), u.y);
}
const mat2 M = mat2(.8, .6, -.6, .8);
float fbm(vec2 p, int n) { float a = .5, s = 0.; for (int i = 0; i < n; i++) { s += a * noise(p); p = M * p * 2.03 + 17.1; a *= .5; } return s; }
vec3 ramp(float t) { t = clamp(t, 0., 1.) * 3.; return t < 1. ? mix(C[0], C[1], t) : t < 2. ? mix(C[1], C[2], t - 1.) : mix(C[2], C[3], t - 2.); }
vec3 photo(vec2 p, float blur) { return pow(textureLod(P, p * min(Z, 1.) * K + .5, blur + max(0., log2(float(textureSize(P, 0).x) / 1920.))).rgb, vec3(2.2)); }
float streaks(vec2 dir, float n, float t) { return noise(dir * n + vec2(t, S * 3.7)); }
float stars(vec2 p, float z, float amount) {
    vec2 g = p * z + S, id = floor(g), d = fract(g) - .5 - (h2(id) - .5) * .7; float s = h1(id + 7.);
    return exp(-dot(d, d) * (90. + 260. * s)) * step(1. - amount, s) * (.55 + .45 * sin(T * (.6 + s) + s * 90.));
}
vec3 bokeh(vec2 p, float z, float amount, float k) {
    vec2 g = mat2(cos(k + .4), sin(k + .4), -sin(k + .4), cos(k + .4)) * p * z + vec2(.012, -.018) * T * z + k * 13.7 + S, id = floor(g); float s = h1(id + k * 3.), r = .09 + .19 * s * s, e = .015 + .02 * k;
    vec2 d = fract(g) - .5 - (h2(id + k * 7.) - .5) * (.8 - 2. * (r + e)) - .05 * vec2(sin(T * .4 + s * 40.), cos(T * .33 + s * 30.)); float l = length(d);
    return mix(C[2], C[3], s * s) * fall(r - e, r + e, l) * (.45 + .55 * smoothstep(r * .4, r, l)) * step(1. - amount, h1(id + 91. + k)) * (.7 + .3 * sin(T * (.4 + s) + s * 60.));
}
`

const LOOKS = {
    // folded cloth: a warped height field, lit from above
    silk: `
float fold(vec2 p) { for (float i = 1.; i < 6.; i++) { p.x += .5 / i * sin(i * 1.5 * p.y + T * .31 + i * 1.7 + S); p.y += .42 / i * cos(i * 1.25 * p.x - T * .23 + i * 2.3); } return sin(p.x * 1.15 + p.y * .85); }
vec3 look(vec2 p) {
    p = M * p * 2.3; float e = .012, h = fold(p); vec2 g = vec2(fold(p + vec2(e, 0)) - h, fold(p + vec2(0, e)) - h) / e;
    vec3 n = normalize(vec3(-g * .42, 1)), l = normalize(vec3(.45, .7, .62)); float d = max(dot(n, l), 0.), s = pow(max(dot(n, normalize(l + vec3(0, 0, 1))), 0.), 46.);
    return ramp(.08 + .28 * (h * .5 + .5) + .28 * d * d) * (.1 + 1.1 * d * d) + C[2] * pow(1. - n.z, 1.6) * .3 + mix(C[2], C[3], .6) * s * .6;
}`,
    // light marched through clouds, so they cast real shafts
    glory: `
float cloud(vec2 p, int n) { vec2 q = vec2(noise(p * 1.1 + T * .05), noise(p * 1.1 - T * .04 + 5.)); return smoothstep(-.16, .34, fbm(p * vec2(1.5, 2.1) + q * .9 + vec2(T * .05, S), n)); }
vec3 look(vec2 p) {
    vec2 L = vec2(.3 * sin(S) + .1 * sin(T * .07), .6), st = (L - p) / 16., q = p + st * h1(gl_FragCoord.xy); float d = cloud(p, 6), r = length(p - L), a = 0., w = .09;
    for (int i = 0; i < 16; i++) { a += (1. - smoothstep(.05, .7, cloud(q, 3))) * w; w *= .95; q += st; }
    float lit = max(d - cloud(p + normalize(L - p) * .07, 5), 0.);
    vec3 c = C[0] * (.28 + .3 * (1. - d)) + C[1] * .3 * exp(-r * 1.1) * (1. - .65 * d) + mix(C[2], C[3], .35 * exp(-r * 2.)) * pow(a, 2.4) * exp(-r * .75) * 1.25;
    c += mix(C[2], C[3], .5) * (lit * exp(-r * 1.2) * 2. + exp(-r * r * 14.) * .45 * (1. - .7 * d));
    return c * c * 1.5 / (c + .32);
}`,
    aurora: `
vec3 look(vec2 p) {
    vec3 c = C[0] * mix(.9, .25, smoothstep(-.5, .5, p.y)) + (stars(p, 26., .25) + stars(p, 48., .2)) * smoothstep(-.28, .05, p.y);
    for (int i = 0; i < 4; i++) {
        float k = float(i), x = p.x * (.75 + .22 * k) + k * 3.7 + S; x += .32 * noise(vec2(x * 1.1, T * .09 + k * 4.));
        float y = p.y + .3 - .13 * k - .27 * noise(vec2(x * .85, T * .07 + k * 9.)) - .07 * sin(x * 2.6 + T * .17);
        float ray = .45 + .75 * smoothstep(-.35, .6, noise(vec2(x * 16. + noise(vec2(x * 3., T * .2)) * 2., T * .16 + k))) + .25 * noise(vec2(x * 42., T * .25));
        float I = smoothstep(-.035, .03, y) * exp(-max(y, 0.) * (3.4 + k * .5)) * ray * smoothstep(-.5, .35, noise(vec2(x * .7 - T * .04, k * 2. + 3.)) + .12);
        c += mix(C[2], C[1], smoothstep(0., .55, y)) * I * (.9 - .12 * k) + C[3] * I * exp(-abs(y) * 30.) * .25;
    }
    return c;
}`,
    ribbons: `
vec3 look(vec2 p) {
    vec3 c = C[0] * (.35 + .5 * exp(-p.y * p.y * 9.));
    for (int i = 0; i < 26; i++) {
        float g = float(i / 13), u = float(i % 13) / 12., x = p.x * 1.05 + g * 2.3 + S;
        float y = (g - .5) * .34 + .15 * sin(x * 1.7 + T * .22 + u * (.8 + .5 * sin(T * .1 + g))) + .06 * sin(x * 3.7 - T * .17 + u * 2.4 + g) + (u - .5) * .42 * sin(x * .9 + T * .13 + g * 1.7);
        float d = abs(p.y - y), w = .0012 + .0022 * u * u, shine = .5 + .5 * sin(x * 1.4 - T * .45 + u * 2.6 + g * 2.);
        c += mix(g < .5 ? C[1] : C[2], g < .5 ? C[2] : C[3], u) * (pow(w / (d + w), 1.5) * (.12 + 1.9 * shine * shine * shine) + exp(-d * 18.) * .018);
    }
    return c;
}`,
    ink: `
vec3 look(vec2 p) {
    p *= .95; vec2 q = vec2(fbm(p + T * .045 + S, 4), fbm(p + vec2(5.2, 1.3) - T * .04, 4)), r = vec2(fbm(p + 2.6 * q + vec2(1.7, 9.2) + T * .05, 4), fbm(p + 2.6 * q + vec2(8.3, 2.8) - T * .045, 4));
    float f = fbm(p + 2.9 * r, 5), v = smoothstep(-.42, .48, f); vec3 c = ramp(v * .66) * (.35 + 1.1 * v);
    return mix(c, C[2] * 1.05, smoothstep(.18, .62, length(q)) * .45) + C[3] * pow(smoothstep(.12, .62, abs(r.x) + f * .35), 3.) * .8;
}`,
    radiance: `
vec3 look(vec2 p) {
    p += vec2(.25 * sin(S * 3.), .52); float r = length(p) * .8; vec2 d = p / max(r, .001);
    float ray = pow(clamp(.62 + 1.1 * streaks(d, 7., T * .09) + .8 * streaks(d, 19., -T * .12), 0., 1.5), 2.6);
    return mix(C[0] * .5, C[1], exp(-r * 2.4) * .8) + mix(C[1], C[2], exp(-r * 1.2)) * ray * exp(-r * 1.7) * .95 + C[3] * (exp(-r * r * 60.) * 1.5 + .3 * exp(-r * 5.5));
}`,
    eclipse: `
vec3 look(vec2 p) {
    p.y -= .02; float r = length(p), k = r - .21, out_ = smoothstep(-.003, .004, k); vec2 d = p / max(r, .001);
    float s = .5 + .9 * streaks(d, 2.4, T * .06) + .6 * streaks(d, 8., -T * .08) + .35 * streaks(d, 22., T * .1), g = max(k, 0.);
    vec3 c = C[0] * .3 + stars(p, 34., .15) * .6 + mix(C[2], C[1], smoothstep(0., .4, g)) * exp(-g * (6.5 - 3.6 * clamp(s, 0., 1.4))) * (.35 + .8 * s) + C[3] * exp(-g * 46.) * 1.1;
    solid = 1. - out_; vec2 b = p - .213 * vec2(cos(S - 1.2), sin(S - 1.2)); return (c + C[3] * (exp(-dot(b, b) * 1400.) * 5. + exp(-length(b) * 18.) * .5)) * out_;
}`,
    night: `
vec3 look(vec2 p) {
    vec2 q = M * p + vec2(T * .006, 0); float warp = fbm(q * 1.6 + S, 4), band = exp(-pow(q.y + .3 * warp, 2.) * 13.);
    float gas = smoothstep(-.25, .55, fbm(q * 2.3 + warp * 1.4 + S, 6)), dust = smoothstep(.02, .4, fbm(q * vec2(2.6, 4.) + warp * 2. + 9. + S, 5) + .1 * band);
    vec3 c = C[0] * .45 + band * (C[1] * (.35 + gas) * 1.3 + C[2] * gas * gas * 1.2 + C[3] * pow(gas, 5.) * .8) * (1. - .75 * dust);
    return c + mix(vec3(1), C[3], .4) * (stars(q, 9., .12) * 1.8 + stars(q, 21., .14) + stars(q, 48., .12 + .4 * band) * .6);
}`,
    horizon: `
vec3 look(vec2 p) {
    float x = p.x - .3 * sin(S), y = p.y + .27 + .13 * p.x * p.x, up = max(y, 0.), sun = exp(-x * x * 3.2), haze = .75 + .7 * fbm(vec2(p.x * 1.3 + T * .02, p.y * 9. + S), 4);
    vec3 sky = C[0] * .3 + C[1] * exp(-up * 3.4) * (.25 + .75 * sun) * haze + C[2] * exp(-up * 9.) * (.2 + sun) * haze + C[3] * (exp(-up * 46.) * (.12 + sun * sun) + exp(-(x * x + y * y) * 160.) * 2.);
    sky += C[3] * exp(-abs(y) * 150.) * exp(-abs(x) * 2.2) + (stars(p, 30., .2) + stars(p, 54., .25)) * smoothstep(.05, .5, y);
    solid = fall(-.1, .02, y); vec3 land = C[0] * .1 + mix(C[1], C[2], sun) * sun * exp(min(y, 0.) * 26.) * .5; return mix(land, sky, smoothstep(-.004, .003, y));
}`,
    hills: `
vec3 look(vec2 p) {
    vec2 s = p - vec2(.35 * sin(S), .31); vec3 sky = mix(C[1] * .55, C[2], exp(-dot(s, s) * 5.) * .8) + C[3] * (fall(.055, .062, length(s)) * 1.3 + .16 * exp(-dot(s, s) * 9.)), c = sky * mix(.5, 1., fall(-.1, .6, p.y));
    for (int i = 0; i < 6; i++) {
        float k = float(i), y = p.y - .06 + .095 * k - (.17 + .02 * k) * fbm(vec2(p.x * (.9 + .32 * k) + k * 7.3 + S + T * .006 * (k + 1.), k * 3.), 5);
        float mist = fall(-.2, -.02, y) * (.7 + .5 * noise(vec2(p.x * 2. - T * .07 + k, p.y * 5. + k)));
        solid = max(solid, fall(-.003, .003, y)); c = mix(c, mix(sky * .6, C[0] * .22, .35 + .13 * k) + mix(C[1], C[2], .4) * mist * (.5 - .06 * k), fall(-.003, .003, y));
    }
    return c;
}`,
    // seen from below the surface
    water: `
vec3 look(vec2 p) {
    float down = .5 - p.y, a = (p.x - .15 * sin(S)) / (down + .22), z = .42 / (p.y + .74); vec2 q = vec2(p.x * z * 5., z * 7. + T * .07) + S; q += .5 * vec2(noise(q + T * .13), noise(q + 7. - T * .11));
    float shaft = pow(clamp(.45 + .8 * noise(vec2(a * 3.4 + T * .06, T * .12 + S)) + .5 * noise(vec2(a * 9. - T * .07, T * .16)), 0., 1.3), 2.2) * exp(-down * 1.9 - a * a * .35);
    float web = pow(1. - abs(noise(q * 1.5)) * 1.35, 9.) + pow(1. - abs(noise(q * 2.7 + T * .1)) * 1.35, 9.) * .6;
    return mix(C[1] * .75, C[0] * .5, smoothstep(0., .95, down)) + mix(C[2], C[3], exp(-down * 5.) * .6) * (shaft * 1.05 + web * exp(-down * 6.) * .55) + C[2] * exp(-down * 7.) * .35;
}`,
    fire: `
vec3 look(vec2 p) {
    float h = p.y + .5; vec2 q = vec2(p.x * 2.5 + S, p.y * 1.35 - T * .42); q.x += .5 * noise(q * vec2(1., .8)) * h + .22 * noise(q * 2.6 + T * .1);
    float tongue = 1.25 * fbm(q, 5) + .35 * noise(vec2(p.x * 1.3 + S, T * .12)), f = smoothstep(0., .95, .72 + tongue * 1.3 - h * 1.15);
    return C[0] * .25 + C[1] * exp(-h * 2.6) * .55 + ramp(.25 + f * .85) * f * f * 1.6;
}`,
    beams: `
vec3 look(vec2 p) {
    vec3 c = C[0] * (.3 + .45 * fall(-.6, .6, p.y)); float haze = .55 + .75 * (fbm(p * 1.5 + vec2(T * .07, -T * .035) + S, 4) + .35);
    for (int i = 0; i < 7; i++) {
        float k = float(i) - 3., s = h1(vec2(k, S + 2.)), a = -.13 * k + .26 * sin(T * (.1 + .05 * s) + s * 6.28 + S), cs = cos(a), sn = sin(a);
        vec2 d = p - vec2(k * .34, .66), q = vec2(cs * d.x + sn * d.y, sn * d.x - cs * d.y); float w = .012 + max(q.y, 0.) * .06, x = q.x * q.x / (w * w);
        c += mix(C[1], mix(C[2], C[3], .3), s) * step(0., q.y) * (exp(-x) * exp(-q.y * 1.6) + .25 * exp(-x * .1) * exp(-q.y * 2.)) * haze * haze * (.75 + .3 * sin(T * .21 * (1. + s) + s * 20.)) * 1.4 + C[3] * exp(-dot(d, d) * 230.) * 1.6;
    }
    return c;
}`,
    lights: `
vec3 look(vec2 p) {
    vec3 c = mix(C[1] * .5, C[0] * .5, smoothstep(-.5, .4, p.y)) + C[1] * .5 * smoothstep(-.1, .6, fbm(p * 1.1 + T * .03 + S, 3));
    float low = .35 + .65 * fall(-.4, .35, p.y); return c + (bokeh(p, 2.1, .6, 1.) * .3 + bokeh(p, 3.3, .6, 2.) * .4 + bokeh(p, 5.2, .55, 3.) * .5 + bokeh(p, 8.5, .5, 0.) * .7) * low;
}`,
    // a silhouette, as that stays visible behind text
    cross: `
float box(vec2 p, vec2 b) { p = abs(p) - b; return length(max(p, 0.)) + min(max(p.x, p.y), 0.); }
vec3 look(vec2 p) {
    float x = .46 * sin(S * 1.9), hill = p.y + .3 + .5 * (p.x - x) * (p.x - x) - .02 * noise(vec2(p.x * 7., S)); vec2 q = p - vec2(x, .0), s = p - vec2(x, .06);
    float d = min(min(box(q, vec2(.0125, .33)), box(q - vec2(0, .16), vec2(.095, .0125))), hill), r = length(s); vec2 a = s / max(r, .001);
    float ray = pow(clamp(.6 + streaks(a, 6., T * .08) + .6 * streaks(a, 17., -T * .1), 0., 1.4), 2.4), fog = smoothstep(-.3, .5, fbm(p * vec2(1.4, 3.2) + vec2(T * .04, S), 5));
    solid = fall(-.0015, .0015, d); vec3 c = C[0] * .5 + C[1] * (exp(-r * 1.6) + fog * .35) + C[2] * (ray * exp(-r * 1.9) * .8 + fog * exp(-r * 3.) * .5) + C[3] * (exp(-r * r * 40.) * .5 + ray * exp(-r * 5.) * .25);
    return mix(c, C[0] * .12 + C[1] * .12 * exp(-r * 3.), solid);
}`,
    glass: `
vec3 look(vec2 p) {
    vec2 g = p * 4.6 + S, i = floor(g), at = vec2(0), v; float a = 9., b = 9.;
    for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { v = i + vec2(x, y); v += .5 + .42 * sin(h2(v) * 6.28 + T * .08); float d = distance(g, v); if (d < a) { b = a; a = d; at = v; } else b = min(b, d); }
    float s = h1(floor(at) + 3.), sun = smoothstep(-.35, .5, noise(at * .45 + vec2(T * .12, -T * .07))), lead = smoothstep(.03, .1, b - a);
    vec3 c = s < .3 ? C[1] : s < .72 ? C[2] : s < .88 ? C[3] * .8 : mix(C[1], C[3], .4); return c * lead * (.1 + 1.05 * sun * sun) * (1. + .5 * fbm(g * 3., 3)) * (1.1 - .35 * a) + C[2] * (1. - lead) * .03;
}`,
    wash: `
vec3 look(vec2 p) {
    p += .35 * vec2(noise(p * 1.2 + T * .05 + S), noise(p * 1.2 - T * .06 + 5.)); vec3 c = C[0];
    for (int i = 0; i < 6; i++) { float k = float(i); vec2 d = p - vec2(.7 * sin(T * .06 * (1. + .23 * k) + k * 2.1 + S), .4 * cos(T * .05 * (1. + .31 * k) + k * 1.3 + S)); c = mix(c, (i % 3 == 2 ? mix(C[2], C[3], .1) : C[i % 3 * 2]) * (.5 + .1 * k), exp(-dot(d, d) * (5. + float(i % 3) * 4.)) * .85); }
    return c;
}`,
    sea: `
vec3 look(vec2 p) {
    float up = max(p.y - .1, 0.); vec3 c = C[0] * .4 + C[1] * exp(-abs(p.y - .1) * 9.) * .5 + stars(p, 30., .2) * smoothstep(.1, .5, p.y);
    for (int i = 0; i < 40; i++) {
        float z = 1. + float(i) * .16 + float(i * i) * .006, x = (floor(p.x * z / .085 + S) + .5 - S) * .085;
        float w = sin(x * 1.5 + T * .45 + z * .9) * .55 + sin(x * 2.9 - T * .33 + z * 1.9 + S) * .3 + noise(vec2(x, z - T * .2)) * .6, s = .0021 + .0028 / z;
        vec2 d = p - vec2(x / z, .1 - (.62 - w * .1) / z); c += mix(C[1], mix(C[2], C[3], smoothstep(.2, .9, w)), smoothstep(-.8, .4, w)) * exp(-dot(d, d) / (s * s)) * (.25 + 1.2 * smoothstep(-.6, 1., w));
    }
    return c;
}`,
    // the ones below are shapes on pure black
    // follows the screen, so size is the width of the glow
    edge: `
vec3 look(vec2 p) {
    p *= Z; solid = .8; vec2 b = vec2(R.x / R.y, 1) * .5 - .1, q = abs(p) - b; float d = abs(length(max(q, 0.)) + min(max(q.x, q.y), 0.) - .07), a = atan(p.y, p.x * .6); vec3 c = vec3(0);
    q = p / (b + .07); q *= q; q *= q; float soft = exp(-max(1. - pow(dot(q, q), .125), 0.) * 8. / Z);
    for (int i = 0; i < 6; i++) {
        float k = float(i), way = i % 2 == 0 ? 1. : -1., m = pow(.5 + .5 * sin(a + way * T * (.16 + .03 * k) + k * 2.2 + S), 4.), mist = .6 + 1.1 * noise(p * 2.6 + vec2(T * .12 * way, k * 5. + S));
        c += C[1 + i % 3] * m * (exp(-d * 130. / Z) * 2. + soft * soft * .5 * mist);
    }
    return c;
}`,
    halo: `
vec3 look(vec2 p) {
    solid = .75; float r = length(p), a = atan(p.y, p.x); vec2 d = p / max(r, .001); vec3 c = vec3(0);
    for (int i = 0; i < 9; i++) {
        float k = float(i), way = i % 2 == 0 ? 1. : -1., e = abs(r - .33 - .15 * streaks(d, .8 + .16 * k, way * T * .09 + k * 3.1)), lit = .5 + .5 * sin(a * way + T * .2 + k * 1.3 + S);
        vec3 hue = mix(C[1], C[2], .5 + .5 * sin(a + T * .11 + k * .5)); c += mix(hue, C[3], lit * lit * .5) * (pow(.0016 / (e + .0016), 1.3) * (.1 + 1.5 * lit * lit) + exp(-e * 34.) * .05 * lit);
    }
    return c;
}`,
    // sheets of glass turning around the center
    panels: `
vec3 look(vec2 p) {
    solid = .8; vec3 c = vec3(0);
    for (int i = 0; i < 9; i++) {
        float k = float(i), t = T * .07 + k * .698 + S, z = cos(t), x = p.x + p.y * .3 - .78 * sin(t), w = .36 * z, u = clamp(x / (abs(w) + .001) * sign(w) + .5, 0., 1.);
        float in_ = smoothstep(0., .004, .5 * abs(w) - abs(x)), tall = fall(.3 + .1 * z, .52 + .1 * z, abs(p.y));
        c += mix(C[1 + i % 3], C[1 + (i + 1) % 3], u) * in_ * tall * (.04 + .6 * u * u * u + exp(-(1. - u) * abs(w) * 200.) * .5) * (.55 + .45 * z);
    }
    return c;
}`,
    // drops that melt together, only lit along their rim
    drops: `
vec3 look(vec2 p) {
    float f = 0., sum = 0.; vec2 slope = vec2(0); vec3 hue = vec3(0);
    for (int i = 0; i < 10; i++) {
        float k = float(i), s = h1(vec2(k, S)); vec2 d = p - vec2(.8 * sin(T * (.07 + .05 * s) + k * 2.4 + S), .4 * cos(T * (.06 + .06 * s) + k * 1.7)); float size = .004 + .014 * s, m = size / (dot(d, d) + .0004);
        f += m; sum += m * m; slope += m * m * d / sqrt(size); hue += C[1 + i % 3] * m * m;
    }
    solid = .7; hue /= max(max(hue.r, max(hue.g, hue.b)), .001); float in_ = smoothstep(1., 1.03, f), side = clamp(.42 + .55 * dot(slope / sum, vec2(-.5, .866)), 0., 1.), rim = 1. / max(f, 1.);
    return hue * in_ * (side * side * .8 + pow(rim, 9.) * (.15 + side));
}`,
    threads: `
vec3 look(vec2 p) {
    solid = .75; vec2 q = M * p * vec2(1, 1.25) + S; q = vec2(q.x * .55, q.y * 1.9) + .55 * vec2(0, noise(q * 1.1 + T * .05)); vec3 c = vec3(0); float open = smoothstep(-.05, .45, noise(p * 1.2 + vec2(T * .05, S * 2.)) + .12);
    for (int i = 0; i < 5; i++) {
        float k = float(i), n = abs(noise(q * (1. + .12 * k) + vec2(T * .05 + k * .16, k * .11 - T * .03)));
        c += mix(C[1 + i % 2], C[3], open * .5) * (pow(.0028 / (n + .0028), 1.25) * 1.3 + exp(-n * 24.) * .03) * (.05 + open);
    }
    return c;
}`,
    dots: `
vec3 look(vec2 p) {
    solid = .7; vec2 g = p * 27., at = (floor(g) + .5) / 27.; float n = noise(at * 1.5 + vec2(T * .09, S)) + .55 * noise(at * 2.6 - vec2(T * .07, S)) + .1, size = .04 + .4 * smoothstep(-.05, .6, n), hue = .5 + 1.3 * noise(at * .9 + vec2(S, T * .06));
    return mix(mix(C[1], C[2], smoothstep(.2, .6, hue)), C[3], smoothstep(.6, 1.05, hue)) * fall(size - .05, size + .02, length(fract(g) - .5)) * (.05 + 1.1 * smoothstep(-.05, .55, n));
}`
}

// these use an image or video chosen by the user
const PHOTO_LOOKS = {
    natural: `
vec3 look(vec2 p) {
    float a = T * .11 + S; vec2 q = p / (1.17 + .06 * sin(a * .7)) + vec2(.035 * sin(a), .02 * cos(a * .8)) + .014 * vec2(noise(p * 1.6 + T * .08), noise(p * 1.6 - T * .07 + 9.));
    vec3 c = photo(q, 0.) * .6; float ray = pow(clamp(.5 + noise(vec2((p.x + p.y * .5) * 1.3 - T * .06, S)) + .3 * noise(vec2((p.x + p.y * .4) * 5. + T * .05, S)), 0., 1.), 3.);
    return c + mix(C[2], C[3], .4) * ray * (.06 + c) * .7;
}`,
    liquid: `
vec3 look(vec2 p) {
    vec2 q = p / 1.3; for (float i = 1.; i < 5.; i++) q += .07 / i * sin(i * 3.2 * q.yx + vec2(T * .31, -T * .26) + i * 2.1 + S);
    vec2 bend = q - p / 1.3; float shine = pow(clamp(.5 + .8 * (dFdx(bend.x) + dFdy(bend.y)) * R.y, 0., 1.), 4.);
    return photo(q, 0.) * (.5 + .45 * shine) + mix(C[2], C[3], .5) * shine * .07;
}`,
    // the colors of the picture, without details
    soft: `
vec3 look(vec2 p) {
    vec2 q = p / 1.3 + .16 * vec2(noise(p * 1.1 + T * .07 + S), noise(p * 1.1 - T * .06 + 5.)); vec3 c = vec3(0);
    for (float i = 0.; i < 12.; i++) c += photo(q + .03 * sqrt(i + .5) * vec2(cos(i * 2.4), sin(i * 2.4)), 5.); c /= 12.;
    return max(mix(vec3(dot(c, vec3(.3, .6, .1))), c, 1.35), 0.) * (.62 + .35 * noise(p * .9 - T * .06 + S));
}`,
    duotone: `
vec3 look(vec2 p) {
    float a = T * .09 + S; vec2 q = p / 1.14 + vec2(.035 * sin(a), .02 * cos(a * .8)); float l = pow(dot(photo(q, 0.), vec3(.21, .72, .07)), .5), wave = noise(p * .9 + vec2(T * .1, -T * .06) + S);
    return ramp(l * 1.05 + wave * .22 - .02) * (.16 + l * .95) * (1. + .5 * wave);
}`,
    mosaic: `
vec3 look(vec2 p) {
    vec2 g = p * 11. + S, i = floor(g), at = vec2(0), v; float a = 9., b = 9.;
    for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { v = i + vec2(x, y); v += .5 + .4 * sin(h2(v) * 6.28 + T * .1); float d = distance(g, v); if (d < a) { b = a; a = d; at = v; } else b = min(b, d); }
    return photo((at - S) / 12., 4.) * smoothstep(.02, .1, b - a) * (.7 + .8 * noise(at * .3 + vec2(T * .14, -T * .08))) * (1.1 - .3 * a);
}`
}

const SCENE_END = `
vec3 air(vec2 p) {
    vec3 c = vec3(0);
    if (A == 0) return c;
    if (A == 4) return (bokeh(p, 2.2, .4, 1.) + bokeh(p, 3.4, .4, 2.) + bokeh(p, 5., .4, 0.)) * .2;
    for (int i = 0; i < 5; i++) {
        float k = float(i), z = A == 2 ? 4. + k * 2.2 : 5. + k * 3.; vec2 v = A == 2 ? vec2(.03 * sin(T * .3 + k), -.08 - .012 * k) : A == 3 ? vec2(.03 * sin(T * .2 + k * 2.), .06 + .01 * k) : vec2(.01, -.007);
        vec2 g = p * z + v * T * z + k * 13.7 + S, id = floor(g); float s = h1(id * 1.7 + k * 3. + S), t = .5 + .5 * sin(T * (.5 + s) + s * 60.);
        vec2 d = fract(g) - .5 - (h2(id + k * 7.) - .5) * .5 - .08 * vec2(sin(T * .4 + s * 40.), cos(T * .33 + s * 30.)); float r = A == 2 ? .007 + .015 * s * s : A == 3 ? .025 + .045 * s * s : .009 + .016 * s * s, b = exp(-dot(d, d) / (r * r)) * step(A == 3 ? .55 : A == 2 ? .72 : .6, s);
        c += A == 2 ? mix(C[3], C[2], .5) * b * 3.2 * t : A == 3 ? mix(vec3(1), C[3], .35) * b * .7 : C[3] * b * 2. * t * t * t;
    }
    return c;
}
void main() { vec2 p = (uv - .5) * vec2(R.x / R.y, 1); vec3 c = max(look(p / Z), 0.); o = vec4(c + air(p), solid); }`

const BLUR_DOWN = `
uniform sampler2D X; uniform bool F;
vec3 t(float x, float y) { return texture(X, uv + vec2(x, y) / R).rgb; }
void main() {
    vec3 c = t(0., 0.) * .25 + (t(-1., -1.) + t(1., -1.) + t(-1., 1.) + t(1., 1.)) * .125 + (t(-2., 0.) + t(2., 0.) + t(0., 2.) + t(0., -2.)) * .0625;
    if (F) c = min(c * smoothstep(.12, 1.1, max(c.r, max(c.g, c.b))), 9.); // only bright parts glow
    o = vec4(c, 1);
}`

const BLUR_UP = `
uniform sampler2D X;
void main() { vec3 c = vec3(0); for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) c += texture(X, uv + vec2(x, y) / R).rgb * float((2 - abs(x)) * (2 - abs(y))); o = vec4(c / 16., 1); }`

const GRADE = `
uniform sampler2D X, B; uniform float glow, light, safe, tint;
void main() {
    vec2 v = uv - .5; vec4 x = texture(X, uv); vec3 b = texture(B, uv).rgb, c = (x.rgb + b * glow * (1. - .85 * x.a)) * light * (1. - .55 * smoothstep(.2, .9, dot(v, v) * 2.4));
    c /= 1. + safe * light * dot(b, vec3(.3)) * (1. - smoothstep(.3, .9, length(v * vec2(1.1, 1.6)))); c = clamp(c * (2.51 * c + .09) / (c * (2.43 * c + .59) + .14), 0., 1.);
    // readable text: brightness in the middle can approach but never pass a 4.5:1 contrast with white, and moves towards the main color instead of gray
    vec2 z = v / vec2(.45, .25); z *= z; float cap = mix(.175, .36, smoothstep(1., 1.95, pow(dot(z, z), .25))); const vec3 Y = vec3(.2126, .7152, .0722); float l = dot(c, Y);
    vec3 held = mix(c / max(l, 1e-4), C[2] / max(dot(C[2], Y), 1e-3), tint * smoothstep(.04, .9, l)) * cap * (1. - exp(-2.2 * pow(l, .8))) * 1.12;
    held = mix(vec3(dot(held, Y)), held, 1.08); c = clamp(mix(c, held, safe), 0., 1.);
    c = mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1. / 2.4)) - .055, step(.0031308, c)); o = vec4(c + (h1(gl_FragCoord.xy + fract(T) * 91.) - .5) * .007 * min(1., 40. * dot(c, vec3(1))), 1); // grain hides banding, but black stays black
}`

const VERTEX = `#version 300 es
out vec2 uv; void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); uv = p; gl_Position = vec4(p * 2. - 1., 0, 1); }`

export const motionLooks = Object.keys(LOOKS)
export const photoLooks = Object.keys(PHOTO_LOOKS)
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

export function createMotionItem(look = "glory", palette = "gold", air = "none", values: Partial<MotionItem> = {}): MotionItem {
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

export const isMotion = (effect: Effect) => !!effect?.items?.some((a) => a.type === "motion")
export const isBackground = (effect: Effect) => !!effect?.placeUnderSlide || isMotion(effect)

const WIDTH = 1920
const HEIGHT = 1080
type Pass = {
    program: WebGLProgram
    uniform: (name: string) => WebGLUniformLocation | null
}
type Target = {
    texture: WebGLTexture
    frame: WebGLFramebuffer
    width: number
    height: number
}
type Engine = {
    gl: WebGL2RenderingContext
    passes: Record<string, Pass>
    targets: Target[]
}

// browsers limit the amount of WebGL contexts, so one is shared by all backgrounds and copied from
let engine: Engine | null | undefined
function createEngine(): Engine | null {
    const canvas = document.createElement("canvas")
    canvas.width = WIDTH
    canvas.height = HEIGHT
    const gl = canvas.getContext("webgl2", {
        antialias: false,
        powerPreference: "high-performance"
    })
    if (!gl) return null
    canvas.addEventListener("webglcontextlost", () => {
        engine = undefined
        Object.keys(photos).forEach(removePhoto)
    })

    const hdr = !!gl.getExtension("EXT_color_buffer_float")
    // full resolution for photos, otherwise half, and then smaller and smaller for the glow
    const targets = [1, 2, 4, 8, 16, 32, 64, 128].map((scale) => {
        const [width, height] = [Math.round(WIDTH / scale), Math.round(HEIGHT / scale)]
        const texture = gl.createTexture()!
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.texStorage2D(gl.TEXTURE_2D, 1, hdr ? gl.RGBA16F : gl.RGBA8, width, height)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        const frame = gl.createFramebuffer()!
        gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
        return { texture, frame, width, height }
    })

    return { gl, passes: {}, targets }
}

function usePass({ gl, passes }: Engine, id: string, source: string) {
    if (!passes[id]) {
        const program = gl.createProgram()!
        ;[VERTEX, COMMON + source].forEach((code, i) => {
            const shader = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER)!
            gl.shaderSource(shader, code)
            gl.compileShader(shader)
            gl.attachShader(program, shader)
        })
        gl.linkProgram(program)
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) console.error("Motion background:", id, gl.getProgramInfoLog(program))
        const locations: Record<string, WebGLUniformLocation | null> = {}
        passes[id] = {
            program,
            uniform: (name) => (locations[name] ??= gl.getUniformLocation(program, name))
        }
    }
    gl.useProgram(passes[id].program)
    return passes[id].uniform
}

type Photo = { source?: HTMLCanvasElement | HTMLVideoElement; aspect: number; texture?: WebGLTexture; drawn?: number; failed?: boolean; timeout?: NodeJS.Timeout }
const photos: Record<string, Photo> = {}
// still previews must be drawn again when the photo has loaded
const waiting = new Map<CanvasRenderingContext2D, { path: string; draw: () => void }>()

async function loadPhoto(path: string) {
    const photo: Photo = (photos[path] = { aspect: 1 })
    const done = (values: Partial<Photo>) => {
        if (photos[path] !== photo) return (values.source as HTMLVideoElement | undefined)?.pause?.()
        Object.assign(photo, values)
        waiting.forEach((a) => a.path === path && a.draw())
    }

    const located = await locateMediaFile(path)
    if (!located || photos[path] !== photo) return done({ failed: true })

    const isVideo = getMediaType(getExtension(located.path)) === "video"
    const elem = isVideo ? document.createElement("video") : new Image()
    if (!isLocalFile(located.path)) elem.crossOrigin = "anonymous"
    elem.onerror = () => done({ failed: true })

    if (elem instanceof HTMLVideoElement) {
        elem.muted = elem.loop = true
        elem.autoplay = true
        elem.requestVideoFrameCallback(() => done({ source: elem, aspect: elem.videoWidth / elem.videoHeight }))
    } else {
        elem.onload = () => {
            // no need for more pixels than the output
            const scale = Math.min(1, Math.max(WIDTH / elem.width, HEIGHT / elem.height))
            const source = document.createElement("canvas")
            source.width = Math.round(elem.width * scale)
            source.height = Math.round(elem.height * scale)
            source.getContext("2d")!.drawImage(elem, 0, 0, source.width, source.height)
            done({ source, aspect: source.width / source.height })
        }
    }
    elem.src = encodeFilePath(located.path)
}

function removePhoto(path: string) {
    const { source, texture, timeout } = photos[path]
    clearTimeout(timeout)
    if (source instanceof HTMLVideoElement) {
        source.pause()
        source.removeAttribute("src")
        source.load()
    }
    if (texture) engine?.gl.deleteTexture(texture)
    delete photos[path]
}

function usePhoto(gl: WebGL2RenderingContext, path: string, speed: number) {
    if (!photos[path]) loadPhoto(path)
    const photo = photos[path]

    // stop when it's no longer shown
    clearTimeout(photo.timeout)
    photo.timeout = setTimeout(() => removePhoto(path), 10000)
    if (!photo.source) return photo

    const time = photo.source instanceof HTMLVideoElement ? photo.source.currentTime : 0
    if (photo.source instanceof HTMLVideoElement) photo.source.playbackRate = Math.max(0.1, speed)

    const isNew = !photo.texture
    if (isNew) photo.texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, photo.texture!)
    if (isNew || photo.drawn !== time) {
        photo.drawn = time
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, photo.source)
        gl.generateMipmap(gl.TEXTURE_2D)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT)
    }
    return photo
}

const toLinear = (hex: string) => [1, 3, 5].map((i) => Math.pow(parseInt(hex.slice(i, i + 2), 16) / 255, 2.2))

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
    let look: string = LOOKS[item.look] || PHOTO_LOOKS[item.look] ? item.look : "glory"
    waiting.delete(ctx)
    const photo = PHOTO_LOOKS[look] && usePhoto(gl, item.media || "", item.speed)
    if (photo?.failed) look = "wash"
    else if (photo && !photo.source) {
        const draw = () => {
            ctx.globalCompositeOperation = "destination-over" // stay behind other effects
            drawMotionBackground(ctx, item, time)
            ctx.globalCompositeOperation = "source-over"
        }
        waiting.set(ctx, { path: item.media || "", draw })
        return
    }
    const isPhoto = !!PHOTO_LOOKS[look]
    const targets = engine.targets.slice(isPhoto && look !== "soft" ? 0 : 1)
    const colors = item.colors.flatMap(toLinear)
    const draw = (target: Target | null) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, target?.frame || null)
        gl.viewport(0, 0, target?.width || WIDTH, target?.height || HEIGHT)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
    }

    gl.disable(gl.BLEND)
    let u = usePass(engine, look, (LOOKS[look] || PHOTO_LOOKS[look]) + SCENE_END)
    gl.uniform2f(u("R"), targets[0].width, targets[0].height)
    gl.uniform1f(u("T"), time)
    gl.uniform1f(u("S"), item.seed)
    gl.uniform1f(u("Z"), item.size)
    gl.uniform3fv(u("C"), colors)
    gl.uniform1i(u("A"), Math.max(0, motionAir.indexOf(item.air)))
    if (isPhoto) gl.uniform2fv(u("K"), photo.aspect > WIDTH / HEIGHT ? [1 / photo.aspect, 1] : [HEIGHT / WIDTH, (photo.aspect * HEIGHT) / WIDTH])
    draw(targets[0])

    u = usePass(engine, "down", BLUR_DOWN)
    for (let i = 1; i < targets.length; i++) {
        gl.bindTexture(gl.TEXTURE_2D, targets[i - 1].texture)
        gl.uniform2f(u("R"), targets[i - 1].width, targets[i - 1].height)
        gl.uniform1i(u("F"), i === 1 ? 1 : 0)
        draw(targets[i])
    }

    u = usePass(engine, "up", BLUR_UP)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    for (let i = targets.length - 1; i > 1; i--) {
        gl.bindTexture(gl.TEXTURE_2D, targets[i].texture)
        gl.uniform2f(u("R"), targets[i].width, targets[i].height)
        draw(targets[i - 1])
    }
    gl.disable(gl.BLEND)

    u = usePass(engine, "grade", GRADE)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, targets[1].texture)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, targets[0].texture)
    gl.uniform1i(u("B"), 1)
    gl.uniform1f(u("T"), time)
    gl.uniform3fv(u("C"), colors)
    gl.uniform1f(u("glow"), item.glow * 0.55)
    gl.uniform1f(u("light"), 0.3 + item.brightness * 1.5)
    gl.uniform1f(u("tint"), isPhoto && look !== "duotone" ? 0.25 : 0.6)
    gl.uniform1f(u("safe"), item.readable ? 1 : 0)
    draw(null)

    ctx.drawImage(gl.canvas, 0, 0, width, height)
}
