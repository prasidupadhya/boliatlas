/** Draws the Annapurna range from real elevation data, lit by the real sun, moon and stars. No pictures, no library. */
import * as glsl from "./himalaya-shaders.js";
import { heavensAt, nepalMinutes, type Direction, type Heavens } from "./nepal-sky.js";

/** Must match the output of scripts/compile-terrain.py. */
const TERRAIN = { base: 192, low: -563, high: 535, ground: 1.733 } as const;
const EYE_ABOVE_GROUND = 0.9;

type Target = Readonly<{ width: number; height: number; textures: readonly WebGLTexture[]; buffer: WebGLFramebuffer }>;
type Uniforms = Readonly<Record<string, number | readonly number[] | Target | WebGLTexture | null>>;
type Program = Readonly<{ program: WebGLProgram; slots: ReadonlyMap<string, Readonly<{ slot: WebGLUniformLocation; type: number }>> }>;
/** A place in the scene, in kilometres. */
export type Place = readonly [x: number, y: number, z: number];

async function picture(url: string): Promise<ImageData> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/** Rebuilds the heights, split in two parts so that half-precision textures keep them exact. */
async function loadLand(): Promise<Readonly<{ width: number; height: number; heights: Float32Array }>> {
  const [base, detail] = await Promise.all([picture("/images/himalaya-base.png"), picture("/images/himalaya-detail.webp")]);
  const { width, height, data } = detail;
  const heights = new Float32Array(width * height * 2);
  const coarse = (col: number, row: number): number => {
    const index = (row * base.width + col) * 4;
    return base.data[index]! * 256 + base.data[index + 1]!;
  };
  for (let row = 0; row < height; row++) {
    const down = (row / (height - 1)) * (base.height - 1), top = Math.min(base.height - 2, Math.floor(down)), v = down - top;
    for (let col = 0; col < width; col++) {
      const over = (col / (width - 1)) * (base.width - 1), left = Math.min(base.width - 2, Math.floor(over)), u = over - left;
      const smooth = (coarse(left, top) * (1 - u) + coarse(left + 1, top) * u) * (1 - v)
        + (coarse(left, top + 1) * (1 - u) + coarse(left + 1, top + 1) * u) * v;
      const index = row * width + col;
      const metres = smooth + (data[index * 4]! / 255) * (TERRAIN.high - TERRAIN.low) + TERRAIN.low;
      const whole = Math.floor(metres / 64) * 0.064;
      heights[index * 2] = whole;
      heights[index * 2 + 1] = metres / 1000 - whole;
    }
  }
  return { width, height, heights };
}

const mix = (from: number, to: number, share: number): number => from + (to - from) * share;
const step = (from: number, to: number, value: number): number => {
  const share = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return share * share * (3 - 2 * share);
};
/** Reads a curve given as [position, value] pairs, in order. */
const curve = (points: readonly (readonly [number, number])[], at: number): number => {
  const next = points.findIndex(([position]) => position > at);
  if (next === 0) return points[0]![1];
  if (next === -1) return points[points.length - 1]![1];
  const [from, to] = [points[next - 1]!, points[next]!];
  return mix(from[1], to[1], (at - from[0]) / (to[0] - from[0]));
};

export async function createHimalaya(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
  if (context === null || context.getExtension("EXT_color_buffer_float") === null) return null;
  const gl = context;
  context.getExtension("OES_texture_float_linear");
  const [land, starBytes] = await Promise.all([loadLand(), fetch("/images/stars.bin").then((reply) => reply.arrayBuffer())]);

  function build(vertex: string, fragment: string): Program {
    const program = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const logs = (gl.getAttachedShaders(program) ?? []).map((shader) => gl.getShaderInfoLog(shader)).join("\n");
      throw new Error(`Scene shader: ${gl.getProgramInfoLog(program)}\n${logs}`);
    }
    const slots = new Map<string, Readonly<{ slot: WebGLUniformLocation; type: number }>>();
    for (let index = 0; index < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); index++) {
      const info = gl.getActiveUniform(program, index)!;
      slots.set(info.name, { slot: gl.getUniformLocation(program, info.name)!, type: info.type });
    }
    return { program, slots };
  }

  function texture(kind: number, wrap: number, filter: number, smaller: number = filter): WebGLTexture {
    const made = gl.createTexture();
    gl.bindTexture(kind, made);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(kind, side, wrap);
    gl.texParameteri(kind, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(kind, gl.TEXTURE_MIN_FILTER, smaller);
    return made;
  }

  function target(width: number, height: number, formats: readonly number[], levels = 1, solid = false): Target {
    const filter = solid ? gl.NEAREST : gl.LINEAR;
    const buffer = gl.createFramebuffer();
    const textures = formats.map((format, index) => {
      const made = texture(gl.TEXTURE_2D, gl.CLAMP_TO_EDGE, filter, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : filter);
      gl.texStorage2D(gl.TEXTURE_2D, levels, format, width, height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + index, gl.TEXTURE_2D, made, 0);
      return made;
    });
    if (solid) {
      const depth = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    }
    gl.drawBuffers(formats.map((_, index) => gl.COLOR_ATTACHMENT0 + index));
    return { width, height, textures, buffer };
  }
  function drop(old: Target | undefined): void {
    old?.textures.forEach((made) => gl.deleteTexture(made));
    if (old !== undefined) gl.deleteFramebuffer(old.buffer);
  }

  function use({ program, slots }: Program, values: Uniforms, into: Target | null): void {
    gl.useProgram(program);
    let unit = 0;
    for (const [name, { slot, type }] of slots) {
      const value = values[name];
      if (value === undefined || value === null) throw new Error(`Scene value missing: ${name}`);
      if (type === gl.SAMPLER_2D || type === gl.SAMPLER_3D) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(type === gl.SAMPLER_3D ? gl.TEXTURE_3D : gl.TEXTURE_2D, value as WebGLTexture);
        gl.uniform1i(slot, unit++);
      } else if (type === gl.FLOAT) gl.uniform1f(slot, value as number);
      else if (type === gl.FLOAT_VEC2) gl.uniform2fv(slot, value as number[]);
      else if (type === gl.FLOAT_VEC3) gl.uniform3fv(slot, value as number[]);
      else if (type === gl.FLOAT_MAT3) gl.uniformMatrix3fv(slot, false, value as number[]);
      else if (type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(slot, false, value as number[]);
      else if (type === gl.INT_VEC2) gl.uniform2iv(slot, value as number[]);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, into?.buffer ?? null);
    gl.viewport(0, 0, into?.width ?? canvas.width, into?.height ?? canvas.height);
  }
  const screen = (): void => gl.drawArrays(gl.TRIANGLES, 0, 3);

  const programs = {
    slopes: build(glsl.SCREEN, glsl.SLOPES),
    shadows: build(glsl.SCREEN, glsl.SHADOWS),
    dome: build(glsl.SCREEN, glsl.DOME),
    beams: build(glsl.SCREEN, glsl.BEAMS),
    land: build(glsl.LAND_VERTEX, glsl.LAND_FRAGMENT),
    clouds: build(glsl.SCREEN, glsl.CLOUDS),
    picture: build(glsl.SCREEN, glsl.PICTURE),
    finish: build(glsl.SCREEN, glsl.FINISH),
    stars: build(glsl.STAR_VERTEX, glsl.STAR_FRAGMENT),
  };

  const landTexture = texture(gl.TEXTURE_2D, gl.CLAMP_TO_EDGE, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, land.width, land.height, 0, gl.RG, gl.FLOAT, land.heights);

  // Smooth random values that repeat, the raw material of the clouds.
  const PUFF = 32;
  const grains = new Uint8Array(PUFF ** 3);
  for (let index = 0, seed = 9; index < grains.length; index++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    grains[index] = seed >>> 24;
  }
  const puff = texture(gl.TEXTURE_3D, gl.REPEAT, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, PUFF, PUFF, PUFF, 0, gl.RED, gl.UNSIGNED_BYTE, grains);

  const slopes = target(1024, 1024, [gl.RGBA16F], 8);
  use(programs.slopes, { land: landTexture }, slopes);
  screen();
  gl.bindTexture(gl.TEXTURE_2D, slopes.textures[0]!);
  gl.generateMipmap(gl.TEXTURE_2D);
  const shadows = target(768, 768, [gl.RGBA8]);
  const dome = target(256, 128, [gl.RGBA16F], 8);
  const beams = target(64, 2, [gl.RGBA16F]);

  const starView = new DataView(starBytes);
  const starCount = Math.floor(starBytes.byteLength / 6);
  const starValues = new Float32Array(starCount * 4);
  for (let index = 0; index < starCount; index++) {
    starValues[index * 4] = starView.getUint16(index * 6, true) / 65535;
    starValues[index * 4 + 1] = starView.getUint16(index * 6 + 2, true) / 65535;
    starValues[index * 4 + 2] = starView.getUint8(index * 6 + 4) / 255;
    starValues[index * 4 + 3] = starView.getUint8(index * 6 + 5) / 255;
  }
  const starArray = gl.createVertexArray();
  gl.bindVertexArray(starArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, starValues, gl.STATIC_DRAW);
  for (const [name, start] of [["spot", 0], ["light", 8]] as const) {
    const slot = gl.getAttribLocation(programs.stars.program, name);
    gl.enableVertexAttribArray(slot);
    gl.vertexAttribPointer(slot, 2, gl.FLOAT, false, 16, start);
  }
  gl.bindVertexArray(null);

  let scene: Target | undefined;
  let print: Target | undefined;
  let clouds: [Target, Target] | undefined;
  let lens: [number, number] = [0.42, 0.21];
  let grid: [number, number] = [2, 1];
  let yaw = 0, pitch = 0.08, frames = 0, settled = 0;
  let eye: Place = [0, TERRAIN.ground + EYE_ABOVE_GROUND, 0];
  let heavens: Heavens = heavensAt(new Date());
  let minutes = 0, exposure = 1, drawnExposure = 1, moonPower = 0, lit = "", litSun: Direction = [0, 0, 0];

  /** Camera axes as columns: right, up, ahead. */
  function aim(): number[] {
    const [sy, cy, sp, cp] = [Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch)];
    return [cy, 0, -sy, -sy * sp, cp, -cy * sp, sy * cp, sp, cy * cp];
  }
  function view(): number[] {
    const a = aim(), near = 0.2, far = 80;
    const row = (index: number): number[] => [a[index * 3]!, a[index * 3 + 1]!, a[index * 3 + 2]!];
    const dot = (axis: number[]): number => -(axis[0]! * eye[0] + axis[1]! * eye[1] + axis[2]! * eye[2]);
    const [right, up, ahead] = [row(0), row(1), row(2)];
    const k = (far + near) / (far - near), l = (-2 * far * near) / (far - near);
    const out: number[] = [];
    for (let col = 0; col < 3; col++) out.push(right[col]! / lens[0], up[col]! / lens[1], k * ahead[col]!, ahead[col]!);
    out.push(dot(right) / lens[0], dot(up) / lens[1], k * dot(ahead) + l, dot(ahead));
    return out;
  }

  function drawLand(): void {
    if (scene === undefined) return;
    use(programs.land, { land: landTexture, slopes: slopes.textures[0]!, view: view(), grid, lens: [Math.tan(Math.atan(lens[0]) + Math.abs(yaw)) + 0.04, lens[1]], eye }, scene);
    gl.enable(gl.DEPTH_TEST);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, grid[0] * 2, grid[1]);
    gl.disable(gl.DEPTH_TEST);
    settled = 0;
  }

  /** A fixed direction among the stars, in the camera's frame. */
  function turned(x: number, y: number, z: number): number[] {
    return [0, 1, 2].map((axis) => heavens.stars[axis]! * x + heavens.stars[axis + 3]! * y + heavens.stars[axis + 6]! * z);
  }

  function weather(): Readonly<{ fogginess: number; cloudiness: number; haze: number }> {
    // The usual day here: fog in the valley at sunrise, clouds that grow on the slopes after noon, a clear night.
    return {
      fogginess: curve([[0, 0.55], [300, 0.85], [480, 0.9], [600, 0.45], [690, 0.1], [1020, 0.12], [1200, 0.4], [1440, 0.55]], minutes),
      cloudiness: curve([[0, 0.02], [360, 0.08], [540, 0.16], [780, 0.3], [930, 0.34], [1020, 0.24], [1140, 0.12], [1440, 0.02]], minutes),
      haze: curve([[0, 0.02], [420, 0.035], [660, 0.026], [960, 0.032], [1080, 0.045], [1260, 0.025], [1440, 0.02]], minutes),
    };
  }

  return {
    /** Sets the size in device pixels, and how much detail the device can take. */
    resize(width: number, height: number, detail: number): void {
      canvas.width = width;
      canvas.height = height;
      const shape = width / height;
      // Wide screens see more to the sides; tall ones look more closely at Machapuchare.
      const across = Math.min(0.62, Math.max(0.2, 0.235 * shape));
      lens = [across, across / shape];
      yaw = mix(0.13, 0.0, step(0.6, 1.7, shape));
      pitch = mix(0.0, 0.085, step(0.6, 1.7, shape));
      drop(scene);
      drop(print);
      clouds?.forEach(drop);
      const size = [Math.round(width * detail), Math.round(height * detail)] as const;
      scene = target(...size, [gl.RGBA8, gl.RGBA16F], 1, true);
      print = target(...size, [gl.RGBA8]);
      const small = Math.min(1, Math.sqrt(150000 / (width * height)));
      const cloud = (): Target => target(Math.round(width * small), Math.round(height * small), [gl.RGBA16F]);
      clouds = [cloud(), cloud()];
      grid = [Math.min(1100, Math.round(width * 0.6)), Math.min(1200, Math.round(height * 1.3))];
      drawLand();
    },
    /** Shifts the camera a little sideways and up, for real depth. */
    look(across: number, up: number): void {
      const next: Place = [across * 0.35, TERRAIN.ground + EYE_ABOVE_GROUND + up * 0.12, 0];
      if (Math.hypot(next[0] - eye[0], next[1] - eye[1]) < 0.0004) return;
      eye = next;
      drawLand();
    },
    setTime(moment: Date): void {
      heavens = heavensAt(moment);
      minutes = nepalMinutes(moment);
      const height = (Math.asin(heavens.sun[1]) * 180) / Math.PI;
      moonPower = 5e-4 * heavens.moonlit ** 1.6;
      const now = [...heavens.sun, ...heavens.moon].map((part) => part.toFixed(4)).join();
      if (now === lit) return;
      // After a jump in time, forget most of the old clouds, which were lit differently.
      const jump = Math.hypot(...heavens.sun.map((part, axis) => part - litSun[axis]!));
      if (jump > 0.004) settled = Math.min(settled, jump > 0.1 ? 0 : 3);
      lit = now;
      litSun = heavens.sun;
      const lights = { sun: heavens.sun, moon: heavens.moon, moonPower };
      use(programs.dome, lights, dome);
      screen();
      gl.bindTexture(gl.TEXTURE_2D, dome.textures[0]!);
      gl.generateMipmap(gl.TEXTURE_2D);
      use(programs.beams, lights, beams);
      screen();
      // Meter the light like a camera: the sky, plus what the sun and moon put on a slope.
      const seen = new Float32Array(4 * 64);
      const brightness = (at: number): number => seen[at]! * 0.25 + seen[at + 1]! * 0.6 + seen[at + 2]! * 0.15;
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.readPixels(0, 0, 64, 1, gl.RGBA, gl.FLOAT, seen);
      const direct = brightness(4 * 34) * (0.3 + 0.7 * Math.max(0, heavens.sun[1]));
      gl.readPixels(0, 1, 64, 1, gl.RGBA, gl.FLOAT, seen);
      const lunar = brightness(4 * 34) * step(0, 0.3, heavens.moon[1]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, dome.buffer);
      let sky = 0;
      for (const row of [60, 80, 100]) for (const col of [32, 96, 160, 224]) {
        gl.readPixels(col, row, 1, 1, gl.RGBA, gl.FLOAT, seen);
        sky += brightness(0) / 12;
      }
      const key = curve([[-18, 0.028], [-12, 0.036], [-8, 0.075], [-5, 0.125], [-2, 0.24], [2, 0.35], [8, 0.42], [20, 0.44]], height);
      exposure = key / (sky * 0.9 + (direct + lunar) * 0.075);
      use(programs.shadows, { ...lights, land: landTexture }, shadows);
      screen();
    },
    /** How dark it is, from 0 by day to 1 at night. */
    get darkness(): number {
      return 1 - step(-0.12, 0.1, heavens.sun[1]);
    },
    draw(seconds: number, passes = 1): void {
      if (scene === undefined || print === undefined || clouds === undefined) return;
      const shared = {
        land: landTexture, puff, dome: dome.textures[0]!, beams: beams.textures[0]!, shape: scene.textures[1]!,
        eye, sun: heavens.sun, moon: heavens.moon, aim: aim(), lens, seconds, ...weather(),
      };
      for (let pass = 0; pass < passes; pass++) {
        frames++;
        settled++;
        const from: Target = clouds[0], to: Target = clouds[1];
        use(programs.clouds, { ...shared, before: from.textures[0]!, turn: frames % 64, fresh: Math.max(0.07, 1 / settled), carry: drawnExposure / exposure }, to);
        drawnExposure = exposure;
        screen();
        clouds = [to, from];
      }
      const night = 1 - step(-0.21, -0.03, heavens.sun[1]);
      use(programs.picture, {
        ...shared, cover: scene.textures[0]!, shadows: shadows.textures[0]!, clouds: clouds[0].textures[0]!,
        pole: turned(-0.8676661, -0.1980764, 0.4559838), core: turned(-0.0548756, -0.8734371, -0.4838350), exposure, moonlit: heavens.moonlit, night,
      }, print);
      screen();
      // Drawn larger and scaled down, so ridges have smooth edges.
      use(programs.finish, { print: print.textures[0]! }, null);
      screen();
      const strength = 1 - step(-0.2, -0.09, heavens.sun[1]);
      if (strength > 0) {
        const a = aim();
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.bindVertexArray(starArray);
        use(programs.stars, {
          turnSky: heavens.stars, unaim: [a[0]!, a[3]!, a[6]!, a[1]!, a[4]!, a[7]!, a[2]!, a[5]!, a[8]!], lens,
          strength: strength * mix(1, 0.6, heavens.moonlit * step(0, 0.3, heavens.moon[1])), dot3: canvas.width / Math.max(1, canvas.clientWidth), seconds, shape: scene.textures[1]!,
        }, null);
        gl.drawArrays(gl.POINTS, 0, starCount);
        gl.bindVertexArray(null);
        gl.disable(gl.BLEND);
      }
    },
    /** Reads which places are in view on a coarse grid: null where there is sky. */
    survey(columns: number, rows: number): readonly (Place | null)[] {
      if (scene === undefined) return [];
      const row = new Float32Array(scene.width * 4), a = aim(), found: (Place | null)[] = [];
      gl.bindFramebuffer(gl.FRAMEBUFFER, scene.buffer);
      gl.readBuffer(gl.COLOR_ATTACHMENT1);
      for (let down = 0; down < rows; down++) {
        const v = (down + 0.5) / rows;
        gl.readPixels(0, Math.floor((1 - v) * scene.height), scene.width, 1, gl.RGBA, gl.FLOAT, row);
        for (let over = 0; over < columns; over++) {
          const u = (over + 0.5) / columns, away = row[Math.floor(u * scene.width) * 4 + 2]!;
          if (away <= 0) {
            found.push(null);
            continue;
          }
          const [px, py] = [(u * 2 - 1) * lens[0], (1 - v * 2) * lens[1]];
          const ray = [0, 1, 2].map((axis) => a[axis]! * px + a[axis + 3]! * py + a[axis + 6]!);
          const size = away / Math.hypot(ray[0]!, ray[1]!, ray[2]!);
          found.push([eye[0] + ray[0]! * size, eye[1] + ray[1]! * size, eye[2] + ray[2]! * size]);
        }
      }
      return found;
    },
    /** Where a place appears, as fractions of the picture from its top left. */
    project([x, y, z]: Place): readonly [number, number] {
      const a = aim(), from = [x - eye[0], y - eye[1], z - eye[2]];
      const along = (column: number): number => a[column * 3]! * from[0]! + a[column * 3 + 1]! * from[1]! + a[column * 3 + 2]! * from[2]!;
      const depth = along(2);
      return [(along(0) / depth / lens[0]) * 0.5 + 0.5, 0.5 - (along(1) / depth / lens[1]) * 0.5];
    },
    dispose(): void {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

export type Himalaya = NonNullable<Awaited<ReturnType<typeof createHimalaya>>>;
