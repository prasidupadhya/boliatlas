import * as THREE from "three";

export function randomSource(seed: number) {
  return () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
}

export function surface(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext("2d")!;
}

const random = randomSource(724);
const samples = Float32Array.from({ length: 65536 }, random);
const sample = (col: number, row: number) => samples[(col & 255) + ((row & 255) << 8)]!;
const mix = (start: number, end: number, amount: number) => start + (end - start) * amount;
const clamp = (value: number) => Math.min(1, Math.max(0, value));

function noise(horizontal: number, vertical: number) {
  const col = Math.floor(horizontal), row = Math.floor(vertical);
  const across = horizontal - col, down = vertical - row;
  return mix(mix(sample(col, row), sample(col + 1, row), across),
    mix(sample(col, row + 1), sample(col + 1, row + 1), across), down);
}

function folds(horizontal: number, vertical: number) {
  let value = 0;
  for (let octave = 1; octave <= 64; octave *= 2) {
    value += Math.abs(noise(horizontal * octave, vertical * octave) - 0.5) / octave;
  }
  return value;
}

const FULLSCREEN_VERT = `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const NOISE_GLSL = `
uniform sampler2D uSamples;
float sampleCell(int c, int r) {
  return texelFetch(uSamples, ivec2(c & 255, r & 255), 0).r;
}
float noise2(float h, float v) {
  float fc = floor(h);
  float fr = floor(v);
  int c = int(fc);
  int r = int(fr);
  float across = h - fc;
  float down = v - fr;
  float a = mix(sampleCell(c, r), sampleCell(c + 1, r), across);
  float b = mix(sampleCell(c, r + 1), sampleCell(c + 1, r + 1), across);
  return mix(a, b, down);
}
float folds2(float h, float v) {
  float val = 0.0;
  val += abs(noise2(h, v) - 0.5);
  val += abs(noise2(h * 2.0, v * 2.0) - 0.5) * 0.5;
  val += abs(noise2(h * 4.0, v * 4.0) - 0.5) * 0.25;
  val += abs(noise2(h * 8.0, v * 8.0) - 0.5) * 0.125;
  val += abs(noise2(h * 16.0, v * 16.0) - 0.5) * 0.0625;
  val += abs(noise2(h * 32.0, v * 32.0) - 0.5) * 0.03125;
  val += abs(noise2(h * 64.0, v * 64.0) - 0.5) * 0.015625;
  return val;
}`;

const MASSIF_RELIEF_FRAG = `
precision highp float;
precision highp int;
${NOISE_GLSL}
out vec4 outData;
const vec3 PEAKS[15] = vec3[15](
  vec3(0.0, 340.0, 0.46), vec3(310.0, 184.0, 0.72), vec3(550.0, 274.0, 0.8),
  vec3(790.0, 158.0, 0.78), vec3(926.0, 220.0, 0.92), vec3(1218.0, 63.0, 1.24),
  vec3(1301.0, 41.0, 1.35), vec3(1510.0, 209.0, 0.92), vec3(1740.0, 126.0, 0.82),
  vec3(1860.0, 163.0, 0.93), vec3(2050.0, 233.0, 0.76), vec3(2212.0, 153.0, 0.86),
  vec3(2310.0, 97.0, 1.08), vec3(2405.0, 147.0, 0.8), vec3(2530.0, 192.0, 0.93)
);
void main() {
  float col = floor(gl_FragCoord.x);
  float row = 799.0 - floor(gl_FragCoord.y);
  float warp = (noise2(col / 152.0, row / 181.0) - 0.5) * 69.0 + noise2(col / 37.0, row / 50.0) * 11.0;
  float crest = 800.0;
  float axis = 0.0;
  for (int i = 0; i < 15; i++) {
    vec3 pk = PEAKS[i];
    float dist = col + warp - pk.x;
    float ridge = pk.y + abs(dist) * pk.z;
    if (ridge < crest) {
      crest = ridge;
      axis = dist;
    }
  }
  if (row < crest - 75.0) {
    outData = vec4(0.0);
    return;
  }
  float radial = axis / (1.0 + max(0.0, row - crest) / 280.0);
  float grain = folds2((radial + warp * 0.48 + row * 0.24) / 102.0, (row - col * 0.23) / 180.0);
  float strata = row + col * 0.29 + warp * 0.8;
  float detail = folds2((col + row * 0.64) / 31.0, (row - col * 0.46) / 56.0) + 0.13 * noise2(col / 24.0, strata / 4.0);
  float depth = (row - crest) * 0.74 + (grain - 0.48) * 84.0 + (detail - 0.46) * 17.0;
  if (depth < 0.0) {
    outData = vec4(0.0);
    return;
  }
  outData = vec4(depth, grain, 1.0, 1.0);
}`;

const MASSIF_SHADE_FRAG = `
precision highp float;
precision highp int;
uniform sampler2D uRelief;
out vec4 outColor;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 cur = texelFetch(uRelief, p, 0);
  if (cur.b < 0.5) {
    outColor = vec4(0.0);
    return;
  }
  float row = 799.0 - float(p.y);
  float depth = cur.r;
  float grain = cur.g;
  float prevX = (p.x > 0)
    ? texelFetch(uRelief, p + ivec2(-1, 0), 0).r
    : ((p.y < 799) ? texelFetch(uRelief, ivec2(2559, p.y + 1), 0).r : 0.0);
  float prevY = (p.y < 799) ? texelFetch(uRelief, p + ivec2(0, 1), 0).r : 0.0;
  float aspect = depth - (prevX != 0.0 ? prevX : depth);
  float slope = depth - (prevY != 0.0 ? prevY : depth);
  float light = clamp(0.22 + aspect * 0.32 + slope * 0.22, 0.0, 1.0);
  float snow = clamp((362.0 - row) / 118.0 + grain - abs(aspect) * 0.58 + slope * 0.68 - 0.65, 0.0, 1.0);
  float haze = pow(clamp((row - 195.0) / 470.0, 0.0, 1.0), 1.45);
  float r = mix(mix(55.0 + 135.0 * light, 114.0 + 167.0 * light, snow), 255.0, haze);
  float g = mix(mix(70.0 + 80.0 * light, 143.0 + 99.0 * light, snow), 218.0, haze);
  float b = mix(mix(91.0 + 33.0 * light, 176.0 + 35.0 * light, snow), 176.0, haze);
  outColor = vec4(clamp(r, 0.0, 255.0) / 255.0, clamp(g, 0.0, 255.0) / 255.0, clamp(b, 0.0, 255.0) / 255.0, 1.0);
}`;

const HILLS_GPU_FRAG = `
precision highp float;
precision highp int;
${NOISE_GLSL}
out vec4 outColor;
float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  float col = floor(gl_FragCoord.x);
  float row = 899.0 - floor(gl_FragCoord.y);
  vec4 color = vec4(0.0);
  for (int layer = 0; layer < 4; layer++) {
    float fl = float(layer);
    float crest = 505.0 + fl * 54.0 - abs(col - 1200.0) * (0.138 + fl * 0.018)
      + 39.0 * sin(col / 238.0 + fl * 2.0) - 94.0 * folds2(col / 310.0, fl + 4.0);
    float tipRand = hash21(vec2(col, fl * 17.3 + 3.1));
    float tip = floor(crest - tipRand * tipRand * (3.0 + fl * 5.0));
    if (row < tip) continue;
    float depth = row - crest;
    float ridge = noise2((col + depth * 0.81) / 89.0, row / 125.0) * 55.0 + noise2(col / 16.0, row / 38.0) * 9.0;
    float prevCol = max(0.0, col - 1.0);
    float prevCrest = 505.0 + fl * 54.0 - abs(prevCol - 1200.0) * (0.138 + fl * 0.018)
      + 39.0 * sin(prevCol / 238.0 + fl * 2.0) - 94.0 * folds2(prevCol / 310.0, fl + 4.0);
    float prevDepth = row - prevCrest;
    float prevRidge = (col > 0.0)
      ? (noise2((prevCol + prevDepth * 0.81) / 89.0, row / 125.0) * 55.0 + noise2(prevCol / 16.0, row / 38.0) * 9.0)
      : ridge;
    float grain = hash21(vec2(col, row + fl * 913.0));
    float light = clamp(0.38 + (ridge - prevRidge) * 0.64 + grain * 0.28, 0.0, 1.0);
    float fog = clamp(0.47 - fl * 0.135 + max(0.0, depth) / 248.0 + 0.12 * noise2(col / 143.0, row / 20.0), 0.0, 1.0);
    float r = mix(19.0 + light * 50.0, 247.0, fog);
    float g = mix(45.0 + light * 45.0, 205.0, fog);
    float b = mix(53.0 + light * 17.0 + (3.0 - fl) * 17.0, 169.0, fog);
    color = vec4(r / 255.0, g / 255.0, b / 255.0, 1.0);
  }
  outColor = color;
}`;

interface GpuRig {
  camera: THREE.OrthographicCamera;
  quad: THREE.BufferGeometry;
  samplesTex: THREE.DataTexture;
  reliefMat: THREE.ShaderMaterial;
  shadeMat: THREE.ShaderMaterial;
  hillsMat: THREE.ShaderMaterial;
  scene: THREE.Scene;
  mesh: THREE.Mesh;
}

const gpuRigs = new WeakMap<THREE.WebGLRenderer, GpuRig>();

function getGpuRig(renderer: THREE.WebGLRenderer): GpuRig {
  const existing = gpuRigs.get(renderer);
  if (existing !== undefined) return existing;
  const samplesTex = new THREE.DataTexture(samples, 256, 256, THREE.RedFormat, THREE.FloatType);
  samplesTex.minFilter = THREE.NearestFilter;
  samplesTex.magFilter = THREE.NearestFilter;
  samplesTex.generateMipmaps = false;
  samplesTex.needsUpdate = true;
  const quad = new THREE.PlaneGeometry(2, 2);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const reliefMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uSamples: { value: samplesTex } },
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: MASSIF_RELIEF_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const shadeMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uRelief: { value: null } },
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: MASSIF_SHADE_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const hillsMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uSamples: { value: samplesTex } },
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: HILLS_GPU_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(quad, reliefMat);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  const rig: GpuRig = { camera, quad, samplesTex, reliefMat, shadeMat, hillsMat, scene, mesh };
  gpuRigs.set(renderer, rig);
  return rig;
}

export function canUseGpuMassif(renderer: THREE.WebGLRenderer): boolean {
  return renderer.capabilities.isWebGL2 && renderer.extensions.has("EXT_color_buffer_float");
}

export function massifGpu(renderer: THREE.WebGLRenderer) {
  const width = 2560, height = 800;
  const rig = getGpuRig(renderer);
  const reliefTarget = new THREE.WebGLRenderTarget(width, height, {
    format: THREE.RGBAFormat,
    type: THREE.FloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  });
  const colorTarget = new THREE.WebGLRenderTarget(width, height, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  });

  const prevTarget = renderer.getRenderTarget();
  const prevAutoClear = renderer.autoClear;
  const prevToneMapping = renderer.toneMapping;
  renderer.autoClear = false;
  renderer.toneMapping = THREE.NoToneMapping;

  // Pass 1: exact 2560x800 relief depth & grain on GPU
  rig.mesh.material = rig.reliefMat;
  renderer.setRenderTarget(reliefTarget);
  renderer.render(rig.scene, rig.camera);

  // Pass 2: exact 2560x800 aspect/slope shading on GPU
  rig.shadeMat.uniforms.uRelief!.value = reliefTarget.texture;
  rig.mesh.material = rig.shadeMat;
  renderer.setRenderTarget(colorTarget);
  renderer.render(rig.scene, rig.camera);

  renderer.setRenderTarget(prevTarget);
  renderer.autoClear = prevAutoClear;
  renderer.toneMapping = prevToneMapping;

  return {
    reliefTarget,
    colorTarget,
    dispose() {
      reliefTarget.dispose();
      colorTarget.dispose();
    },
  };
}

export function hillsGpu(renderer: THREE.WebGLRenderer) {
  const width = 2400, height = 900;
  const rig = getGpuRig(renderer);
  const colorTarget = new THREE.WebGLRenderTarget(width, height, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  });

  const prevTarget = renderer.getRenderTarget();
  const prevAutoClear = renderer.autoClear;
  const prevToneMapping = renderer.toneMapping;
  renderer.autoClear = false;
  renderer.toneMapping = THREE.NoToneMapping;

  rig.mesh.material = rig.hillsMat;
  renderer.setRenderTarget(colorTarget);
  renderer.render(rig.scene, rig.camera);

  renderer.setRenderTarget(prevTarget);
  renderer.autoClear = prevAutoClear;
  renderer.toneMapping = prevToneMapping;

  return {
    colorTarget,
    dispose() {
      colorTarget.dispose();
    },
  };
}

export function massif() {
  const width = 2560, height = 800;
  const context = surface(width, height);
  const image = context.createImageData(width, height);
  const relief = new Float32Array(width * height);
  const peaks = [[0, 340, .46], [310, 184, .72], [550, 274, .8], [790, 158, .78],
    [926, 220, .92], [1218, 63, 1.24], [1301, 41, 1.35], [1510, 209, .92],
    [1740, 126, .82], [1860, 163, .93], [2050, 233, .76], [2212, 153, .86],
    [2310, 97, 1.08], [2405, 147, .8], [2530, 192, .93]] as const;
  for (let row = 0; row < height; row++) {
    const rowBase = row * width;
    for (let col = 0; col < width; col++) {
      const index = rowBase + col;
      const warp = (noise(col / 152, row / 181) - .5) * 69 + noise(col / 37, row / 50) * 11;
      let crest = height, axis = 0;
      for (const [center, top, slope] of peaks) {
        const distance = col + warp - center;
        const ridge = top + Math.abs(distance) * slope;
        if (ridge < crest) { crest = ridge; axis = distance; }
      }
      if (row < crest - 75) continue;
      const radial = axis / (1 + Math.max(0, row - crest) / 280);
      const grain = folds((radial + warp * .48 + row * .24) / 102, (row - col * .23) / 180);
      const strata = row + col * .29 + warp * .8;
      const detail = folds((col + row * .64) / 31, (row - col * .46) / 56) + .13 * noise(col / 24, strata / 4);
      const depth = (row - crest) * .74 + (grain - .48) * 84 + (detail - .46) * 17;
      if (depth < 0) continue;
      relief[index] = depth;
      const aspect = depth - (relief[index - 1] || depth);
      const slope = depth - (relief[index - width] || depth);
      const light = clamp(.22 + aspect * .32 + slope * .22);
      const snow = clamp((362 - row) / 118 + grain - Math.abs(aspect) * .58 + slope * .68 - .65);
      const haze = clamp((row - 195) / 470) ** 1.45;
      const offset = index * 4;
      image.data[offset] = mix(mix(55 + 135 * light, 114 + 167 * light, snow), 255, haze);
      image.data[offset + 1] = mix(mix(70 + 80 * light, 143 + 99 * light, snow), 218, haze);
      image.data[offset + 2] = mix(mix(91 + 33 * light, 176 + 35 * light, snow), 176, haze);
      image.data[offset + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return { canvas: context.canvas, relief };
}

export function hills() {
  const context = surface(2400, 900);
  const rand = randomSource(86);
  const image = context.createImageData(2400, 900);
  for (let layer = 0; layer < 4; layer++) {
    const previous = new Float32Array(900);
    for (let col = 0; col < 2400; col++) {
      const crest = 505 + layer * 54 - Math.abs(col - 1200) * (.138 + layer * .018)
        + 39 * Math.sin(col / 238 + layer * 2) - 94 * folds(col / 310, layer + 4);
      const tip = Math.floor(crest - rand() ** 2 * (3 + layer * 5));
      for (let row = tip; row < 900; row++) {
        const depth = row - crest;
        const ridge = noise((col + depth * .81) / 89, row / 125) * 55 + noise(col / 16, row / 38) * 9;
        const light = clamp(.38 + (ridge - (previous[row] || ridge)) * .64 + rand() * .28);
        previous[row] = ridge;
        const fog = clamp(.47 - layer * .135 + Math.max(0, depth) / 248 + .12 * noise(col / 143, row / 20));
        const offset = (row * 2400 + col) * 4;
        image.data[offset] = mix(19 + light * 50, 247, fog);
        image.data[offset + 1] = mix(45 + light * 45, 205, fog);
        image.data[offset + 2] = mix(53 + light * 17 + (3 - layer) * 17, 169, fog);
        image.data[offset + 3] = 255;
      }
    }
  }
  context.putImageData(image, 0, 0);
  return context.canvas;
}

export function pineBough() {
  const context = surface(384, 192), rand = randomSource(62);
  context.lineCap = "round";
  function stroke(left: number, top: number, end: number, down: number, width: number, color: string) {
    context.strokeStyle = color; context.lineWidth = width;
    context.beginPath(); context.moveTo(left, top); context.lineTo(end, down); context.stroke();
  }
  for (let index = 0; index < 85; index++) {
    const fraction = index / 85, left = 5 + fraction * 344;
    const top = 48 + 48 * Math.sin(fraction * 2.45);
    stroke(left - 5, top - 1, left + 6, top + 1, 7 - fraction * 5, "#423524");
    const reach = 25 + rand() * 48 * (1 - fraction * .7), fall = (rand() - .38) * 114;
    for (let needle = 0; needle < 36; needle++) {
      const along = needle / 36, across = left + reach * along, up = top + fall * along + 17 * along ** 2;
      stroke(across, up, across + rand() * 22, up + (rand() - .46) * 32, 2 + rand() * 3,
        fall < 0 ? (rand() < .6 ? "#587347" : "#8d994d") : (rand() < .6 ? "#183a31" : "#31533a"));
    }
  }
  return context.canvas;
}

export function paintFallback(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d")!;
  const mountains = massif().canvas, ridges = hills();
  const bough = pineBough();
  function draw() {
    const ratio = Math.min(devicePixelRatio, 2);
    canvas.width = canvas.clientWidth * ratio;
    canvas.height = canvas.clientHeight * ratio;
    const rand = randomSource(188);
    context.setTransform(canvas.width / 1440, 0, 0, canvas.height / 620, 0, 0);
    const sky = context.createLinearGradient(0, 0, 0, 300);
    sky.addColorStop(0, "#7596ab"); sky.addColorStop(1, "#ffddac");
    context.fillStyle = sky; context.fillRect(0, 0, 1440, 620);
    const halo = context.createRadialGradient(236, 110, 12, 236, 110, 246);
    halo.addColorStop(0, "#fff8d8"); halo.addColorStop(1, "#ffc57600");
    context.fillStyle = halo; context.fillRect(0, 0, 1440, 620);
    context.drawImage(mountains, 0, 0, 1440, 460);
    context.drawImage(ridges, 0, 0, 1440, 620);
    for (const side of [1, -1]) {
      context.save();
      if (side < 0) { context.translate(1440, 0); context.scale(-1, 1); }
      for (let tree = 0; tree < 42; tree++) {
        const left = rand() * 527, base = 302 + left * .15, height = 50 + rand() * 132;
        context.fillStyle = rand() < .5 ? "#334735" : "#465437";
        context.fillRect(left - 2, base - height, 4, height);
        for (let tier = 0; tier < 34; tier++) {
          const top = base - height + tier * height * .023, radius = height * (.035 + tier * .005) * (.7 + rand() * .6);
          context.save(); context.translate(left, top); context.scale(tier % 2 ? 1 : -1, 1);
          context.drawImage(bough, -2, -height * .035, radius, height * .135); context.restore();
        }
      }
      for (let step = 0; step < 15; step++) {
        const base = 247 + step * 30 + side * 22;
        context.fillStyle = ["#a39943", "#cf9b43", "#788143", "#aca351"][step % 4]!;
        context.beginPath(); context.moveTo(0, base);
        const valley = 405 + step * 30 + 9 * Math.sin(step);
        context.bezierCurveTo(240, base + 95, 490, valley, 721, valley);
        context.strokeStyle = "#59492e"; context.lineWidth = 14; context.stroke();
        context.lineTo(721, 850); context.lineTo(0, 850); context.fill();
        for (let count = 0; count < 950; count++) {
          const left = rand() * 740;
          context.fillStyle = rand() > .5 ? "#ffe58766" : "#42321155";
          context.fillRect(left, base + left * .21 + rand() * 50, 2, 4);
        }
        if (![1, 4, 8].includes(step)) continue;
        context.save(); context.translate(step === 4 ? 350 : 143, base + 47); context.scale(.65 + step / 15, .65 + step / 15);
        context.fillStyle = "#a84b28"; context.fillRect(-75, -80, 150, 80);
        context.fillStyle = "#ffdfaa"; context.fillRect(-75, -87, 150, 48);
        context.fillStyle = "#302e2e"; context.beginPath(); context.moveTo(-100, -87); context.lineTo(-56, -125);
        context.lineTo(53, -125); context.lineTo(100, -87); context.fill();
        context.fillStyle = "#565255";
        for (let row = 0; row < 6; row++) context.fillRect(-53 - row * 7, -124 + row * 6, 105 + row * 14, 2);
        context.fillStyle = "#39251e";
        for (const post of [-73, -25, 25, 73]) context.fillRect(post, -88, 5, 88);
        context.fillRect(-82, -41, 164, 6); context.fillRect(-82, -55, 164, 3);
        for (let post = -80; post < 82; post += 8) context.fillRect(post, -54, 2, 14);
        for (const left of [-58, -10, 38]) {
          context.fillRect(left, -76, 22, 30); context.fillRect(left, -30, 21, 30);
          context.fillStyle = "#ffb347"; context.fillRect(left + 4, -71, 13, 19); context.fillStyle = "#302e2e";
        }
        context.restore();
      }
      const colors = ["#1b4b92", "#fffbe6", "#c8102e", "#246640", "#efb12c"];
      for (let index = 0; index < 21; index++) {
        context.save(); context.translate(18 + index * 23, 386 + 88 * Math.sin(index / 10) + side * 19);
        context.rotate(.38 * Math.cos(index / 10));
        context.fillStyle = "#362e23"; context.fillRect(-2, 0, 27, 2);
        context.fillStyle = colors[index % 5]!; context.fillRect(0, 2, 19, 23 + rand() * 6); context.restore();
      }
      context.restore();
    }
    canvas.dataset.villageRenderer = "2d";
    canvas.dataset.villageReady = "true";
  }
  const resize = new ResizeObserver(draw);
  resize.observe(canvas);
  return () => resize.disconnect();
}
