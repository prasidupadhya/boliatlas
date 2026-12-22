/** Shaders of the closing scene. Lengths are kilometres; x is right, y is up, z is ahead of the camera. */

const HEAD = `#version 300 es
precision highp float;
precision highp sampler3D;
`;

/** The wedge of land that is loaded. Must match scripts/compile-terrain.py. */
const LAND = `
uniform sampler2D land;
vec2 landUv(vec2 xz){ return vec2(xz.x / (1.6 + .66 * xz.y) * .5 + .5, xz.y / 41.); }
vec2 landXz(vec2 uv){ float z = uv.y * 41.; return vec2((uv.x * 2. - 1.) * (1.6 + .66 * z), z); }
float ground(vec2 xz){ vec2 h = texture(land, landUv(xz)).rg; return h.r + h.g; }
`;

const NOISE = `
float hash(vec2 p){ vec3 s = fract(p.xyx * .1031); s += dot(s, s.yzx + 33.33); return fract((s.x + s.y) * s.z); }
/** Value noise and its slope: x value, yz derivative. */
vec3 noised(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f*f*f*(f*(f*6.-15.)+10.), du = 30.*f*f*(f*(f-2.)+1.);
  float a = hash(i), b = hash(i+vec2(1,0)), c = hash(i+vec2(0,1)), d = hash(i+1.);
  return vec3(a+(b-a)*u.x+(c-a)*u.y+(a-b-c+d)*u.x*u.y, du*(vec2(b-a,c-a)+(a-b-c+d)*u.yx));
}
float noise(vec2 p){ return noised(p).x; }
`;

/** Clear air: molecules, dust and ozone. */
const AIR = `
const vec3 RAYLEIGH = vec3(5.802, 13.558, 33.1) * 1e-3;
const float MIE = 4.4e-3;
const vec3 OZONE = vec3(.65, 1.881, .085) * 1e-3;
const float EARTH = 6371.;
vec3 thinning(float h){
  h = max(h, 0.);
  return RAYLEIGH * exp(-h / 8.) + MIE * 1.1 * exp(-h / 1.2) + OZONE * max(0., 1. - abs(h - 25.) / 15.);
}
float shell(vec3 p, vec3 d, float r){ float b = dot(p, d), c = dot(p, p) - r * r; float q = b*b - c; return q < 0. ? -1. : -b + sqrt(q); }
/** Light left after crossing the air from height h towards d. Fades out behind the edge of the Earth. */
vec3 crossing(float h, vec3 d){
  vec3 p = vec3(0., EARTH + h, 0.);
  float dip = -sqrt(max(0., 2. * h / EARTH));
  float open = smoothstep(dip - .012, dip + .004, d.y);
  if (open <= 0.) return vec3(0.);
  float end = shell(p, d, EARTH + 80.), t = 0.; vec3 sum = vec3(0.);
  for (int i = 0; i < 14; i++) {
    float next = end * pow(float(i + 1) / 14., 2.2), step = next - t;
    sum += thinning(length(p + d * (t + step * .5)) - EARTH) * step; t = next;
  }
  return exp(-sum) * open;
}
`;

export const SCREEN = `${HEAD}
out vec2 at;
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); at = p; gl_Position = vec4(p * 2. - 1., 0., 1.); }`;

/** Slope of the land, and how much of the sky each place can see. */
export const SLOPES = `${HEAD}${LAND}
in vec2 at; out vec4 color;
void main(){
  vec2 p = landXz(at); float e = max(.03, .0009 * p.y);
  float h = ground(p);
  vec2 slope = vec2(ground(p + vec2(e,0)) - ground(p - vec2(e,0)), ground(p + vec2(0,e)) - ground(p - vec2(0,e))) / (2. * e);
  float seen = 0.;
  for (int a = 0; a < 12; a++) {
    float turn = float(a) * .5236; vec2 d = vec2(cos(turn), sin(turn)); float top = 0.;
    for (int i = 1; i <= 9; i++) { float r = .06 * pow(1.75, float(i)); top = max(top, (ground(p + d * r) - h) / r); }
    seen += 1. - top / sqrt(1. + top * top);
  }
  float wide = (ground(p + vec2(.25,0)) + ground(p - vec2(.25,0)) + ground(p + vec2(0,.25)) + ground(p - vec2(0,.25))) * .25;
  color = vec4(slope, seen / 12., (h - wide) * 8.);
}`;

/** Which places the sun (red) or the moon (green) reaches past the other mountains. */
export const SHADOWS = `${HEAD}${LAND}
uniform vec3 sun, moon; in vec2 at; out vec4 color;
float reach(vec3 p, vec3 to){
  if (to.y < -.05) return 0.;
  float open = 1., t = .05;
  vec2 way = to.xz; 
  for (int i = 0; i < 70; i++) {
    vec3 q = p + to * t; if (q.y > 8.4 || q.z < 0. || q.z > 41.) break;
    open = min(open, .5 + (q.y - ground(q.xz)) / (t * .022));
    if (open <= 0.) return 0.;
    t *= 1.085;
  }
  // The hills outside the loaded land, roughly 3 km high and 14 km away.
  float rim = (3. - p.y) / 14.;
  open = min(open, smoothstep(rim - .02, rim + .05, to.y));
  return smoothstep(0., 1., open);
}
void main(){
  vec2 xz = landXz(at); vec3 p = vec3(xz.x, ground(xz) + .012, xz.y);
  color = vec4(reach(p, sun), reach(p, moon), 0., 1.);
}`;

/** The whole sky as a small picture: across is the compass, up is the height above the horizon. */
export const DOME = `${HEAD}${AIR}
uniform vec3 sun, moon; uniform float moonPower; in vec2 at; out vec4 color;
vec3 scattered(vec3 d, vec3 light, float power){
  vec3 p = vec3(0., EARTH + 2.6, 0.), sum = vec3(0.), through = vec3(1.);
  float end = shell(p, d, EARTH + 80.), floorHit = -1.;
  if (d.y < 0.) { float b = dot(p, d), c = dot(p, p) - EARTH * EARTH, q = b*b - c; if (q > 0.) floorHit = -b - sqrt(q); }
  if (floorHit > 0.) end = floorHit;
  float mu = dot(d, light), t = 0.;
  float ray = .0597 * (1. + mu * mu);
  float g = .8, dust = .1194 * (1. - g*g) * (1. + mu*mu) / ((2. + g*g) * pow(1. + g*g - 2.*g*mu, 1.5));
  for (int i = 0; i < 28; i++) {
    float next = end * pow(float(i + 1) / 28., 1.8), step = next - t;
    vec3 q = p + d * (t + step * .5); float h = length(q) - EARTH; t = next;
    vec3 up = normalize(q);
    vec3 local = vec3(sqrt(max(0., 1. - pow(dot(light, up), 2.))), dot(light, up), 0.);
    vec3 lit = crossing(h, local);
    float air = exp(-max(h,0.) / 8.), haze = exp(-max(h,0.) / 1.2);
    // Light that has bounced more than once: soft, blue, and still there just after sunset.
    vec3 again = crossing(h + 6., vec3(sqrt(1. - pow(max(local.y, .12), 2.)), max(local.y, .12), 0.)) * smoothstep(-.32, .2, local.y) * .032;
    vec3 gain = RAYLEIGH * air * (lit * ray + again) + MIE * haze * (lit * dust + again);
    vec3 loss = exp(-thinning(h) * step);
    sum += through * gain * step; through *= loss;
  }
  return sum * power;
}
void main(){
  float turn = (at.x * 2. - 1.) * 3.14159, high = (at.y * 1.12 - .12); high = sign(high) * high * high * 1.5708;
  vec3 d = vec3(sin(turn) * cos(high), sin(high), cos(turn) * cos(high));
  vec3 light = scattered(d, sun, 22.) + scattered(d, moon, moonPower);
  light += vec3(.5, .8, 1.3) * 1.1e-5 * (1. + 1.2 * exp(-max(d.y, 0.) * 6.));
  color = vec4(light, 1.);
}`;

/** Colour of sunlight and moonlight at each height, from the valley to the summits. */
export const BEAMS = `${HEAD}${AIR}
uniform vec3 sun, moon; uniform float moonPower; in vec2 at; out vec4 color;
void main(){ color = at.y < .5 ? vec4(crossing(at.x * 9., sun) * 22., 1.) : vec4(crossing(at.x * 9., moon) * moonPower, 1.); }`;

/** The land itself, as rows of a grid that follow the view. */
export const LAND_VERTEX = `${HEAD}${LAND}
uniform mat4 view; uniform ivec2 grid; uniform vec2 lens;
out vec3 place;
void main(){
  int row = gl_InstanceID + (gl_VertexID & 1);
  float across = float(gl_VertexID >> 1) / float(grid.x - 1), away = float(row) / float(grid.y);
  float z = .9 + 40. * pow(away, 1.5);
  vec2 xz = vec2((across * 2. - 1.) * min(z * lens.x + .5, 1.6 + .66 * z), z);
  place = vec3(xz.x, ground(xz), xz.y);
  vec3 bent = place; bent.y -= dot(xz, xz) / (2. * 6371.) * .87;
  gl_Position = view * vec4(bent, 1.);
}`;

/** What the ground is made of: fields, forest, meadow, rock, ice and snow. */
export const LAND_FRAGMENT = `${HEAD}${LAND}${NOISE}
uniform sampler2D slopes; uniform vec3 eye;
in vec3 place;
layout(location = 0) out vec4 cover;
layout(location = 1) out vec4 shape;
void main(){
  vec2 p = place.xz; float h = place.y, away = distance(place, eye);
  vec4 s = texture(slopes, landUv(p));
  vec2 slope = s.xy; float hollow = s.w;
  float pixel = max(length(dFdx(p)), length(dFdy(p)));
  float steep = length(slope);

  // Large to small variation. Each layer fades out before it is finer than a pixel.
  float broad = noise(p * 1.7) * .6 + noise(p * 4.3 + 9.) * .4;
  vec2 bump = vec2(0.); float rough = 0., size = .5, scale = 3.2;
  mat2 spin = mat2(.8, -.6, .6, .8), back = mat2(1.); vec2 q = p;
  for (int i = 0; i < 9; i++) {
    float keep = 1. - smoothstep(.25, .6, pixel * scale);
    if (keep <= 0.) break;
    vec3 n = noised(q * scale); vec2 d = n.yz * back;
    rough += (n.x - .5) * size * keep; bump += d * size * keep * scale;
    q = spin * q; back = spin * back; size *= .5; scale *= 2.03;
  }

  // Rock: ribs that run down the slope, and tilted beds across it.
  vec2 down = steep > .001 ? slope / steep : vec2(0., 1.);
  float along = dot(p, vec2(-down.y, down.x));
  float beds = noise(vec2(h * 16. + p.x * 2.2 + rough * 3., p.y * .8)) - .5;
  vec3 rock = mix(vec3(.19, .165, .145), vec3(.33, .30, .27), clamp(.5 + rough * .9 + beds * .7, 0., 1.));
  rock = mix(rock, vec3(.24, .17, .12), smoothstep(.55, .8, broad) * .5);

  // Forest: crowns are cells about 14 m across.
  // Measured along the ground, not from above, so steep woods are not drawn out into streaks.
  vec2 w = vec2(p.x + .35 * p.y, p.y - .35 * p.x) + vec2(0., h * 1.7);
  vec2 cell = w * 78.; float crownKeep = 1. - smoothstep(.35, 1.1, pixel * 78.);
  vec3 crown = noised(cell); vec3 crown2 = noised(cell * 2.3 + 5.);
  float kind = noise(w * 5. + 3.) * .5 + noise(w * 19.) * .3 + noise(w * 47.) * .2;
  vec3 forest = mix(vec3(.014, .028, .013), vec3(.040, .055, .021), kind);
  forest = mix(forest, vec3(.075, .058, .026), smoothstep(.62, .9, kind) * .5);
  forest *= mix(1., .45 + 1.1 * crown.x, crownKeep * .8);
  float forestLine = 3.75 + (broad - .5) * .5 + rough * .25;
  float wooded = 1. - smoothstep(forestLine - .12, forestLine + .1, h);

  // Terraced fields on the gentler lower slopes, with ripe and fallow plots.
  float farmed = (1. - smoothstep(1.95, 2.35, h + (broad - .5) * .7)) * (1. - smoothstep(.62, .95, steep + rough * .3));
  farmed *= smoothstep(.40, .56, noise(p * 1.25 + 21.) * .55 + noise(p * 3.7) * .3 + noise(p * 11.) * .15 + hollow * -.12);
  float step = h * 1000. / 9. + rough * 1.5, edge = fract(step);
  float stepKeep = 1. - smoothstep(.2, .7, fwidth(step));
  float plot = hash(vec2(floor(step * .5), floor(along * 16.)));
  vec3 field = mix(vec3(.20, .165, .075), vec3(.115, .13, .042), plot);
  field = mix(field, vec3(.27, .20, .11), smoothstep(.7, 1., hash(vec2(plot * 91., 3.))) * .8);
  field *= mix(1., .7 + .4 * smoothstep(.0, .3, edge), stepKeep);

  vec3 meadow = mix(vec3(.17, .13, .065), vec3(.115, .10, .045), clamp(broad + rough, 0., 1.));
  vec3 land = mix(meadow, forest, wooded);
  float isForest = wooded;
  land = mix(land, field, farmed); isForest *= 1. - farmed;

  float bare = smoothstep(.95, 1.45, steep + rough * .8 + (h - 3.9) * .32) * smoothstep(2.9, 4.0, h);
  bare = max(bare, smoothstep(4.25, 4.75, h + rough * .5));
  land = mix(land, rock, bare); isForest *= 1. - bare;

  // Snow lies on ledges and faces, and slides off walls.
  float line = 4.75 + (broad - .5) * .45 - down.y * steep * .10;
  float hold = 1.22 + (h - 5.) * .30 - rough * 2.3 - beds * 1.1 - abs(noise(vec2(along * 9., h * 1.4)) - .5) * 1.1 + hollow * -.25;
  float snow = smoothstep(line - .18, line + .35, h + rough * .5) * smoothstep(-.12, .22, hold - steep);
  snow = max(snow, smoothstep(-.1, .1, h - line - .35) * .20);
  land = mix(land, vec3(.74, .77, .81), snow);

  float relief = mix(.055, .030, isForest) * (1. - farmed * .8);
  relief = mix(relief, .20, bare * (1. - snow * .72));
  vec2 tilt = slope + bump * relief + (isForest * crownKeep) * (crown.yz * .42 + crown2.yz * .28);
  tilt += vec2(-down.y, down.x) * (noised(vec2(along * 9., h * 1.4)).y) * .22 * bare * (1. - smoothstep(.3, .8, pixel * 9.));
  float dark = 1. - isForest * crownKeep * (1. - crown.x) * .5;
  cover = vec4(sqrt(land), snow);
  shape = vec4(normalize(vec3(-tilt.x, 1., -tilt.y)).xz, away, clamp(s.z * dark * (1. + hollow * .25), .05, 1.) + (isForest > .5 ? 2. : 0.));
}`;

/** Clouds and valley fog, measured along each line of sight at low resolution and refined over time. */
const CLOUD_SHAPE = `
uniform sampler3D puff; uniform float seconds, fogginess, cloudiness;
float layered(vec3 p){
  return texture(puff, p).r * .5 + texture(puff, p * 2.03 + .3).r * .27 + texture(puff, p * 4.1 + .7).r * .15 + texture(puff, p * 8.3).r * .08;
}
float thickness(vec3 p, float land){
  vec3 wind = vec3(seconds * .0034, 0., seconds * .0012);
  float sum = 0.;
  if (p.y < 2.1) {
    float top = 1.42 + .28 * texture(puff, vec3(p.xz * .021, .2) + wind * .3).r;
    float bank = smoothstep(.0, .22, top - p.y) * smoothstep(.36, .6, layered(vec3(p.x, p.y * 2.6, p.z) * .06 + wind * 1.4) + fogginess * .30 - .10);
    sum += bank * fogginess * 3.2;
  }
  if (p.y > 2.8 && p.y < 5.6 && p.z > 4.) {
    // Each bank has its own floor and height, so they never line up.
    float where = texture(puff, vec3(p.xz * .013, .6) + wind * .5).r;
    float low = 2.85 + where * .9, body = smoothstep(low, low + .18, p.y) * (1. - smoothstep(low + .35, low + 1.15, p.y)) * smoothstep(4., 11., p.z);
    if (body > 0.) {
      vec3 q = vec3(p.x, p.y * 1.4, p.z) * .036 + wind;
      float n = layered(q) - (.775 - cloudiness * .24 - smoothstep(.45, .8, where) * .10);
      // Fine curls eat into the edges.
      n -= (texture(puff, q * 17. + wind * 3.).r * .6 + texture(puff, q * 37.).r * .4) * .075;
      sum += smoothstep(.01, .13, n + .03 * body) * body * 6.;
    }
  }
  return sum;
}
`;

const LIGHT = `
uniform sampler2D dome, beams;
vec3 skyward(vec3 d){
  float high = asin(clamp(d.y, -1., 1.)) / 1.5708; high = sign(high) * sqrt(abs(high));
  return textureLod(dome, vec2(atan(d.x, d.z) / 6.28318 + .5, (high + .12) / 1.12), 0.).rgb;
}
vec3 glowAll(){ return textureLod(dome, vec2(.25, .72), 6.).rgb * .5 + textureLod(dome, vec2(.75, .72), 6.).rgb * .5; }
vec3 beam(float h, float which){ return textureLod(beams, vec2(h / 9., .25 + which * .5), 0.).rgb; }
uniform float haze;
/** Mean density of a layer of air between two heights. */
float between(float a, float b, float fall){ float d = b - a; return abs(d) < .01 ? exp(-a / fall) : fall * (exp(-a / fall) - exp(-b / fall)) / d; }
vec3 clarity(float from, float to, float away){
  return exp(-away * (vec3(5.0, 10.8, 24.5) * 1e-3 * between(from, to, 8.) + haze * between(from, to, 1.05)));
}
`;

export const CLOUDS = `${HEAD}${LAND}${NOISE}${CLOUD_SHAPE}${LIGHT}
uniform sampler2D shape, before; uniform vec3 eye, sun, moon; uniform mat3 aim; uniform vec2 lens; uniform float turn, fresh, carry;
in vec2 at; out vec4 color;
float phase(float mu, float g){ return .0796 * (1. - g*g) / pow(1. + g*g - 2.*g*mu, 1.5); }
void main(){
  vec3 d = normalize(aim * vec3((at * 2. - 1.) * lens, 1.));
  float solid = texture(shape, at).z; float end = solid > 0. ? solid : 46.;
  vec4 old = texture(before, at) * vec4(vec3(carry), 1.); // carry: the light has changed since the last frame
  float t = 1.2, mist = fract(hash(gl_FragCoord.xy) + turn * .618034);
  vec3 sum = vec3(0.); float left = 1.;
  vec3 ambient = glowAll();
  float muSun = dot(d, sun), muMoon = dot(d, moon);
  float glowSun = phase(muSun, .62) * .6 + phase(muSun, -.18) * .5, glowMoon = phase(muMoon, .62) * .6 + phase(muMoon, -.18) * .5;
  for (int i = 0; i < 46; i++) {
    float step = .16 + t * .033; vec3 p = eye + d * (t + step * mist);
    p.y += dot(p.xz, p.xz) / (2. * 6371.) * .87;
    if (t + step * mist > end || left < .02) break;
    t += step;
    if (p.y > 5.6 && d.y > 0.) break;
    float land = ground(p.xz), dense = thickness(p, land);
    if (dense <= .003) continue;
    float shadeSun = 0., shadeMoon = 0.;
    for (int j = 1; j <= 3; j++) {
      float r = .14 * float(j * j);
      if (sun.y > -.06) shadeSun += thickness(p + sun * r, land) * r * .9; else shadeMoon += thickness(p + moon * r, land) * r * .9;
    }
    vec3 light = beam(p.y, 0.) * glowSun * (exp(-shadeSun) + .32 * exp(-shadeSun * .22)) * 2.6
      + beam(p.y, 1.) * glowMoon * (exp(-shadeMoon) + .32 * exp(-shadeMoon * .22)) * 2.6
      + ambient * (.55 + .45 * smoothstep(1.2, 4.8, p.y)) * 1.15;
    vec3 clear = clarity(eye.y, p.y, t);
    vec3 far = normalize(vec3(d.x, max(d.y, .03), d.z));
    light = light * clear + skyward(far) * (1. - clear);
    float stop = exp(-dense * step * 1.25);
    sum += light * left * (1. - stop); left *= stop;
  }
  color = mix(old, vec4(sum, 1. - left), fresh);
}`;

/** Puts it together: sky, land in its light, air, clouds, and the eye's adjustment to the dark. */
export const PICTURE = `${HEAD}${LAND}${NOISE}${CLOUD_SHAPE}${LIGHT}
uniform sampler2D cover, shape, shadows, clouds; uniform vec3 eye, sun, moon; uniform mat3 aim; uniform vec2 lens; uniform float exposure, moonlit, night; uniform vec3 pole, core;
in vec2 at; out vec4 color;
vec3 film(vec3 x){ return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }
vec4 cloudAt(float solid){
  // Take the low-resolution cloud from neighbours at the same distance, so ridges keep a clean edge.
  vec2 size = vec2(textureSize(clouds, 0)), p = at * size - .5, base = floor(p), f = p - base; vec4 sum = vec4(0.); float all = 0.;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(i & 1, i >> 1), uv = (base + o + .5) / size; float there = texture(shape, uv).z;
    float a = solid > 0. ? solid : 60., b = there > 0. ? there : 60.;
    float w = mix(1. - f.x, f.x, o.x) * mix(1. - f.y, f.y, o.y) * exp(-abs(a - b) / (.06 * a)) + 1e-5;
    sum += textureLod(clouds, uv, 0.) * w; all += w;
  }
  return sum / all;
}
void main(){
  vec3 d = normalize(aim * vec3((at * 2. - 1.) * lens, 1.));
  vec4 s = texture(shape, at); vec3 light;
  if (s.z <= 0.) {
    light = skyward(d);
    // Thin ice cloud far above the peaks, the first to catch the light and the last to lose it.
    if (d.y > .02) {
      vec2 q = d.xz / (d.y + .10) * 1.5 + vec2(seconds * .0022, 0.);
      q = mat2(.88, .47, -.47, .88) * q; q += (vec2(noise(q * .7), noise(q * .7 + 31.)) - .5) * .35;
      float comb = noise(q * vec2(.5, .9) + 4.) * .36 + noise(q * vec2(1.1, 2.9)) * .25 + noise(q * vec2(2.1, 8.) + 8.) * .21 + noise(q * vec2(4.4, 21.)) * .18;
      comb *= .66 + .5 * noise(q * .4 + 11.);
      float veil = smoothstep(.56, 1.02, comb) * smoothstep(.02, .24, d.y) * mix(.62, .05, night);
      vec3 shine = (beam(9., 0.) * (.12 + .12 * pow(max(dot(d, sun), 0.), 4.)) + beam(9., 1.) * .05) + glowAll() * .55;
      light = mix(light, shine, veil);
    }
    if (night > 0.) {
      // The Milky Way lies along its true plane, brighter towards its centre and split by dust.
      float off = dot(d, pole), near = dot(d, core) * .5 + .5;
      vec2 q = vec2(atan(dot(d, cross(pole, core)), dot(d, core)) * 5., off * 9.);
      float dust2 = noise(q * 1.3) * .5 + noise(q * 3.1) * .3 + noise(q * 7.3) * .2;
      float river = exp(-off * off * 38.) * (.35 + .9 * near) * smoothstep(.18, .75, dust2 + .1) * (1. - .5 * exp(-off * off * 900.) * smoothstep(.4, .6, dust2));
      light += vec3(.85, .92, 1.1) * river * night * (1. - .75 * moonlit * smoothstep(0., .4, moon.y)) * 9e-5 * smoothstep(.0, .2, d.y);
    }
    float face = dot(d, moon);
    if (face > .9999) light += vec3(1., .96, .88) * .02 * moonlit * smoothstep(.99995, .99999, face) * (.7 + .5 * noise(d.xy * 900.));
    light += vec3(1., .96, .88) * 2e-4 * moonlit * night * pow(max(face, 0.), 900.);
  } else {
    vec4 c = texture(cover, at); vec3 paint = c.rgb * c.rgb; float snow = c.a;
    bool tree = s.w > 1.5; float seen = tree ? s.w - 2. : s.w;
    vec3 n = vec3(s.x, sqrt(max(.0, 1. - dot(s.xy, s.xy))), s.y);
    vec3 p = eye + d * s.z; p.y += dot(p.xz, p.xz) / (2. * 6371.) * .87;
    vec2 open = texture(shadows, landUv(p.xz)).rg;
    float cover3 = 1.;
    if (cloudiness > 0. && sun.y > .02) { vec3 up = p + sun * max(0., (3.75 - p.y) / max(sun.y, .15)); cover3 = exp(-thickness(up, -9.) * .32); }
    float wrap = mix(tree ? .22 : .0, .12, snow);
    float toSun = max(0., (dot(n, sun) + wrap) / (1. + wrap)), toMoon = max(0., (dot(n, moon) + wrap) / (1. + wrap));
    vec3 day = beam(p.y, 0.) * open.r * cover3, dim = beam(p.y, 1.) * open.g;
    vec3 sky = glowAll() * 3.14159;
    // Sky light is stronger from the side of the glow; sunlit slopes also light the ones facing them.
    vec3 side = skyward(normalize(vec3(n.x, max(.25, n.y), n.z))) * 1.57;
    vec3 ambient = (sky * .5 + side * .7) * seen * (.55 + .45 * n.y);
    vec3 bounce = (beam(p.y, 0.) * max(sun.y, 0.) + beam(p.y, 1.) * max(moon.y, 0.)) * mix(vec3(.05, .055, .04), vec3(.16), smoothstep(4.2, 5.4, p.y)) * (1. - n.y * .5) * (1.2 - seen);
    light = paint / 3.14159 * (day * toSun + dim * toMoon + ambient + bounce);
    // Leaves and ice crystals shine a little towards a low sun.
    vec3 half3 = normalize(sun - d);
    light += day * snow * pow(max(dot(n, half3), 0.), 24.) * .025;
    // Starlight and the faint glow of the air keep a moonless slope just readable.
    light *= 1. + 2.6 * night * (1. - .8 * moonlit * smoothstep(0., .3, moon.y));
    vec3 clear = clarity(eye.y, p.y, s.z);
    vec3 far = normalize(vec3(d.x, max(d.y, 0.) * .4 + .035, d.z));
    light = light * clear + skyward(far) * (1. - clear) * mix(.82, 1., clamp(s.z / 26., 0., 1.));
  }
  vec4 puffs = cloudAt(s.z);
  light = light * (1. - puffs.a) + puffs.rgb;
  light *= exposure;
  // At night the eye sees less colour, and what is left looks blue.
  float grey = dot(light, vec3(.15, .55, .3));
  light = mix(light, grey * vec3(.50, .82, 1.42), night * .75);
  color = vec4(pow(film(light), vec3(1. / 2.2)), 1. - puffs.a);
  color.rgb += (hash(gl_FragCoord.xy) - .5) / 255.;
}`;

export const FINISH = `${HEAD}
uniform sampler2D print; in vec2 at; out vec4 color;
void main(){ color = vec4(texture(print, at).rgb, 1.); }`;

/** Stars are points, hidden by land and dimmed by cloud and by a bright sky. */
export const STAR_VERTEX = `${HEAD}
in vec2 spot; in vec2 light; uniform mat3 turnSky, unaim; uniform vec2 lens; uniform float strength, dot3, seconds; uniform sampler2D shape, picture;
out vec4 tint;
void main(){
  float ra = spot.x * 6.28318, dec = (spot.y - .5) * 3.14159;
  vec3 d = turnSky * vec3(cos(dec) * cos(ra), cos(dec) * sin(ra), sin(dec)), v = unaim * d;
  vec2 ndc = v.xy / v.z / lens; float mag = light.x * 8.2 - 1.6;
  gl_Position = v.z > 0. && all(lessThan(abs(ndc), vec2(1.))) && texture(shape, ndc * .5 + .5).z <= 0. ? vec4(ndc, 0., 1.) : vec4(2., 2., 2., 1.);
  float power = pow(10., -.19 * (mag - 3.8)); 
  float twinkle = 1. + .22 * sin(seconds * (2. + 3. * fract(ra * 97.)) + ra * 311.) * (1. - d.y);
  gl_PointSize = dot3 * clamp(2.4 + 1.5 * power, 3., 9.);
  float bv = light.y * 2.4 - .4;
  vec3 hue = mix(mix(vec3(.66, .78, 1.), vec3(1., .97, .92), smoothstep(-.2, .6, bv)), vec3(1., .74, .5), smoothstep(.7, 1.7, bv));
  tint = vec4(hue * min(2.2, power * 1.7 + .25) * twinkle * strength * smoothstep(.0, .16, d.y), 1.);
}`;
export const STAR_FRAGMENT = `${HEAD}
in vec4 tint; out vec4 color;
void main(){ float r = length(gl_PointCoord - .5) * 2.; color = vec4(tint.rgb * exp(-r * r * 4.5) * step(r, 1.), 0.); }`;
