/** The closing scene: a photograph of the Himalaya before sunrise, with one light on the hills per language. */

export type Lamp = Readonly<{ id: string; share: number }>;

export type SceneParts = Readonly<{
  section: HTMLElement;
  photo: HTMLImageElement;
  sky: HTMLCanvasElement;
  lights: HTMLCanvasElement;
}>;

/** Where the sun sits behind Machapuchare in each crop, in fractions of the picture. */
const SUN = { wide: [0.789, 0.37], tall: [1.05, 0.34] } as const;

/** Slight overscan, so the depth shift never runs past the edge of the picture. Matches .homeland-photo. */
const ZOOM = 1.03;
const SHIFT = 0.016;
/** Depth-map values between the snow peaks and the nearest trees, where people live. */
const HILLS = { far: 25, near: 54 } as const;

const VERTEX = `#version 300 es
in vec2 corner; out vec2 at;
void main(){ at = vec2(corner.x, -corner.y) * .5 + .5; gl_Position = vec4(corner, 0., 1.); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D photo, depth;
uniform vec2 offset, span, pointer, sun;
uniform float seconds, dawn, aspect;
in vec2 at; out vec4 color;
float hash(vec2 p){ vec3 s = fract(p.xyx * .1031); s += dot(s, s.yzx + 33.33); return fract((s.x + s.y) * s.z); }
float noise(vec2 p){
  vec2 c = floor(p), w = smoothstep(0., 1., fract(p));
  return mix(mix(hash(c), hash(c + vec2(1, 0)), w.x), mix(hash(c + vec2(0, 1)), hash(c + 1.), w.x), w.y);
}
float cloud(vec2 p){ return .52 * noise(p) + .27 * noise(p * 2.1 + 7.) + .14 * noise(p * 4.3 + 3.) + .07 * noise(p * 8.7); }
void main(){
  vec2 uv = offset + at * span;
  float near = sqrt(texture(depth, uv).r);
  near = sqrt(texture(depth, uv + pointer * near).r);
  uv += pointer * near;
  float far = texture(depth, uv).r;
  vec3 view = texture(photo, uv).rgb;

  // Sun rays behind the peak turn slowly through the open sky.
  vec2 ray = (uv - sun) * vec2(aspect, 1.);
  float open = (1. - smoothstep(.004, .02, far)) * smoothstep(.02, -.12, ray.y);
  float beam = noise(vec2(atan(ray.x, -ray.y) * 4. + seconds * .04, seconds * .06)) - .5;
  view *= 1. + open * beam * .15 * exp(-length(ray) * 1.2);

  // Mist fills the valley between the far slopes and the near forest.
  float between = smoothstep(.07, .12, far) * (1. - smoothstep(.2, .4, far));
  vec2 drift = vec2(uv.x * aspect * 3.2 - seconds * .016, uv.y * 13.);
  float bank = cloud(drift + 1.4 * cloud(drift * .6 + seconds * .012));
  float low = smoothstep(.6, .84, uv.y) * smoothstep(.42, .8, bank) * .5;
  float high = smoothstep(.4, .56, uv.y) * (1. - smoothstep(.56, .74, uv.y)) * smoothstep(.55, .9, bank) * .2;
  view = mix(view, vec3(.44, .57, .7), between * (low + high));

  view = mix(view * vec3(.26, .32, .5), view, dawn);
  color = vec4(view + (hash(gl_FragCoord.xy) - .5) / 255., 1.);
}`;

function randomSource(seed: number): () => number {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

/** Draws the photograph with depth, mist and changing light. Returns null when WebGL 2 is missing. */
function paintSky(canvas: HTMLCanvasElement, photo: TexImageSource, depth: TexImageSource) {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: true });
  if (gl === null) return null;
  const program = gl.createProgram();
  for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "corner");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  const at = (name: string) => gl.getUniformLocation(program, name);
  const slots = {
    offset: at("offset"), span: at("span"), pointer: at("pointer"), sun: at("sun"),
    seconds: at("seconds"), dawn: at("dawn"), aspect: at("aspect"),
  };
  gl.uniform1i(at("depth"), 1);
  for (const [unit, image] of [photo, depth].entries()) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  }
  return { gl, slots };
}

/** A soft point of light, drawn once and reused for every lamp. */
function glow(stops: readonly (readonly [number, string])[]): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 96;
  const context = canvas.getContext("2d")!;
  const fade = context.createRadialGradient(48, 48, 0, 48, 48, 48);
  for (const [stop, color] of stops) fade.addColorStop(stop, color);
  context.fillStyle = fade;
  context.fillRect(0, 0, 96, 96);
  return canvas;
}

export async function mountHomeland(
  { section, photo, sky, lights }: SceneParts,
  lamps: readonly Lamp[],
  voiced: ReadonlySet<string>,
  onHover: (index: number | null, x: number, y: number) => void,
) {
  await photo.decode();
  const crop = photo.currentSrc.includes("-tall.") ? "tall" : "wide";
  const depthImage = new Image();
  depthImage.src = `/images/poon-hill-${crop}-depth.webp`;
  await depthImage.decode();

  const sun = SUN[crop];
  const aspect = photo.naturalWidth / photo.naturalHeight;
  const probe = document.createElement("canvas");
  const columns = (probe.width = depthImage.naturalWidth);
  const rows = (probe.height = depthImage.naturalHeight);
  const reader = probe.getContext("2d", { willReadFrequently: true })!;
  reader.drawImage(depthImage, 0, 0);
  const pixels = reader.getImageData(0, 0, columns, rows).data;
  const depthAt = (u: number, v: number): number =>
    pixels[(Math.min(rows - 1, Math.floor(v * rows)) * columns + Math.min(columns - 1, Math.floor(u * columns))) * 4]!;

  const surface = paintSky(sky, photo, depthImage);
  const pen = lights.getContext("2d")!;
  const warm = [
    glow([[0, "#fffaf0"], [0.05, "#ffe2a8"], [0.1, "#ffae4a99"], [0.2, "#ff8a2a3a"], [0.45, "#ff8a2a12"], [1, "#ff7a1a00"]]),
    glow([[0, "#ffffff"], [0.05, "#fff0cf"], [0.1, "#ffc87899"], [0.2, "#ffa04a36"], [0.45, "#ffa04a10"], [1, "#ff8a2a00"]]),
  ];
  const cold = glow([[0, "#a9bfd6"], [0.1, "#8ba6c4bb"], [0.24, "#7f9cbd22"], [0.5, "#7f9cbd00"]]);

  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const level = new Float32Array(lamps.length);
  const spots = lamps.map(() => ({ x: 0, y: 0, near: 0, size: 1, phase: 0 }));
  let width = 0, height = 0, ratio = 1;
  let offset = [0, 0] as [number, number], span = [1, 1] as [number, number];
  let frame = 0, last = 0, seconds = 0, shown = 0;
  let visible = false, active: number | null = null;
  const pointer = { x: 0, y: 0 }, target = { x: 0, y: 0 };

  /** Gathers the lamps in villages along the slopes that are in view, clear of the text. */
  function settle(): void {
    const random = randomSource(41);
    const bell = (): number => random() + random() + random() - 1.5;
    const frame = section.getBoundingClientRect();
    const words = [...section.querySelectorAll("h2, a, p")].map((node) => {
      const box = node.getBoundingClientRect();
      return [box.left - frame.left - 14, box.top - frame.top - 12, box.right - frame.left + 14, box.bottom - frame.top + 12] as const;
    });
    const inhabited = (x: number, y: number): boolean => {
      if (x < 12 || x > width - 12 || y > height * 0.93) return false;
      if (words.some(([left, top, right, bottom]) => x > left && x < right && y > top && y < bottom)) return false;
      const depth = depthAt(offset[0] + (x / width) * span[0], offset[1] + (y / height) * span[1]);
      return depth >= HILLS.far && depth <= HILLS.near;
    };
    const reach = Math.sqrt(width * height) / 15;
    const villages: { x: number; y: number; slope: number; room: number }[] = [];
    for (let attempt = 0; attempt < 4000 && villages.length < 15; attempt++) {
      const x = random() * width, y = random() * height;
      // Fewer villages high on the slopes.
      if (!inhabited(x, y) || random() > (y / height) ** 2 * 1.5) continue;
      if (villages.some((other) => Math.hypot(other.x - x, (other.y - y) * 1.8) < reach * 1.7)) continue;
      villages.push({ x, y, slope: (random() - 0.5) * 0.6, room: 0.45 + random() * 0.75 });
    }
    const taken: { x: number; y: number }[] = [];
    for (let attempt = 0, gap = 12; taken.length < lamps.length; attempt++) {
      if (attempt % 3000 === 2999) gap *= 0.7;
      let x = random() * width, y = random() * height;
      if (villages.length > 0 && random() < 0.96) {
        const village = villages[Math.floor(random() ** 1.3 * villages.length)]!;
        const along = bell() * reach * village.room;
        x = village.x + along;
        y = village.y + along * village.slope + bell() * reach * 0.3 * village.room;
      }
      if (attempt < 60000 && (!inhabited(x, y) || taken.some((spot) => Math.hypot(spot.x - x, spot.y - y) < gap))) continue;
      taken.push({ x, y });
    }
    // Shuffle, so the most spoken languages are spread over the hills instead of settling first.
    for (let index = taken.length - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [taken[index], taken[other]] = [taken[other]!, taken[index]!];
    }
    taken.forEach(({ x, y }, index) => {
      spots[index] = {
        x,
        y,
        near: Math.sqrt(depthAt(offset[0] + (x / width) * span[0], offset[1] + (y / height) * span[1]) / 255),
        size: (0.6 + 0.6 * (y / height)) * (0.72 + 1.3 * lamps[index]!.share ** 0.3),
        phase: random() * 40,
      };
    });
  }

  const place = (index: number): [number, number] => {
    const spot = spots[index]!;
    return [
      spot.x - (pointer.x * SHIFT * spot.near * width) / span[0],
      spot.y - (pointer.y * SHIFT * spot.near * height) / span[1],
    ];
  };

  function draw(): void {
    const ease = reduced.matches ? 1 : 1 - (1 - Math.min(1, shown / 4.5)) ** 2;
    if (surface !== null) {
      const { gl, slots } = surface;
      gl.uniform2f(slots.pointer, pointer.x * SHIFT, pointer.y * SHIFT);
      gl.uniform1f(slots.seconds, seconds);
      gl.uniform1f(slots.dawn, ease);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, width, height);
    pen.globalCompositeOperation = "lighter";
    for (let index = 0; index < lamps.length; index++) {
      const [x, y] = place(index);
      const spot = spots[index]!;
      const lit = level[index]!;
      const focusScale = index === active ? 1.7 : 1;
      if (lit < 1) {
        const reach = 9 * spot.size * focusScale;
        pen.globalAlpha = (index === active ? 1 : 0.62) * (1 - lit);
        pen.drawImage(cold, x - reach, y - reach, reach * 2, reach * 2);
      }
      if (lit > 0) {
        const flicker = 0.9 + 0.1 * Math.sin(seconds * 1.7 + spot.phase) * Math.sin(seconds * 0.9 + spot.phase * 2);
        const reach = 21 * spot.size * focusScale * (0.6 + 0.4 * lit);
        pen.globalAlpha = lit * flicker;
        pen.drawImage(warm[index % 3 === 0 ? 1 : 0]!, x - reach, y - reach, reach * 2, reach * 2);
      }
    }
  }

  /** Lamps come on from the most to the least spoken language. */
  function light(elapsed: number): void {
    for (let index = 0; index < lamps.length; index++) {
      const goal = voiced.has(lamps[index]!.id) ? 1 : 0;
      if (reduced.matches) level[index] = goal;
      else if (goal === 0 || shown > 0.7 + (index / lamps.length) * 5) {
        level[index] = level[index]! + (goal - level[index]!) * (1 - Math.exp(-elapsed * 4));
      }
    }
  }

  function animate(now: number): void {
    const elapsed = Math.min((now - last) / 1000, 0.08);
    last = now;
    seconds += elapsed;
    if (visible) shown += elapsed;
    const follow = 1 - Math.exp(-elapsed * 3);
    pointer.x += (target.x - pointer.x) * follow;
    pointer.y += (target.y - pointer.y) * follow;
    light(elapsed);
    draw();
    frame = requestAnimationFrame(animate);
  }

  function still(): void {
    if (!reduced.matches || width === 0) return;
    pointer.x = pointer.y = 0;
    light(0);
    draw();
  }

  function sync(): void {
    cancelAnimationFrame(frame);
    if (reduced.matches) still();
    else if (visible && !document.hidden) frame = requestAnimationFrame(animate);
  }

  function resize(): void {
    width = section.clientWidth;
    height = section.clientHeight;
    if (width === 0 || height === 0) return;
    ratio = Math.min(devicePixelRatio, 2, Math.sqrt(3.6e6 / (width * height)));
    for (const canvas of [sky, lights]) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    const shape = width / height;
    const focus = getComputedStyle(photo).objectPosition.split(" ").map((part) => parseFloat(part) / 100);
    span = [Math.min(1, shape / aspect) / ZOOM, Math.min(1, aspect / shape) / ZOOM];
    offset = [0, 1].map((axis) => {
      const cover = span[axis]! * ZOOM;
      return (1 - cover) * focus[axis]! + (cover - span[axis]!) / 2;
    }) as [number, number];
    if (surface !== null) {
      const { gl, slots } = surface;
      gl.viewport(0, 0, sky.width, sky.height);
      gl.uniform2f(slots.offset, ...offset);
      gl.uniform2f(slots.span, ...span);
      gl.uniform2f(slots.sun, sun[0], sun[1]);
      gl.uniform1f(slots.aspect, aspect);
    }
    settle();
    active = null;
    onHover(null, 0, 0);
    draw();
    still();
  }

  function nearest(event: MouseEvent): number | null {
    if (event.target instanceof Element && event.target.closest("a, button, h2, p") !== null) return null;
    const box = section.getBoundingClientRect();
    const x = event.clientX - box.left, y = event.clientY - box.top;
    let best = 24, found: number | null = null;
    for (let index = 0; index < spots.length; index++) {
      const [left, top] = place(index);
      const distance = Math.hypot(left - x, top - y);
      if (distance < best) {
        best = distance;
        found = index;
      }
    }
    return found;
  }

  function point(index: number | null): void {
    if (index === active) return;
    active = index;
    const [x, y] = index === null ? [0, 0] : place(index);
    onHover(index, x, y);
    still();
  }

  function move(event: PointerEvent): void {
    if (event.pointerType !== "mouse") return;
    const box = section.getBoundingClientRect();
    target.x = (event.clientX - box.left) / box.width - 0.5;
    target.y = (event.clientY - box.top) / box.height - 0.5;
    point(nearest(event));
  }
  function leave(event: PointerEvent): void {
    if (event.pointerType !== "mouse") return;
    target.x = target.y = 0;
    point(null);
  }
  const lost = (): void => {
    sky.hidden = true;
  };

  const sizes = new ResizeObserver(resize);
  const watcher = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? false;
    last = performance.now();
    sync();
  }, { threshold: 0.2 });
  sizes.observe(section);
  watcher.observe(section);
  section.addEventListener("pointermove", move);
  section.addEventListener("pointerleave", leave);
  sky.addEventListener("webglcontextlost", lost);
  reduced.addEventListener("change", sync);
  document.addEventListener("visibilitychange", sync);
  sky.hidden = surface === null;
  resize();

  return {
    /** Selects the light under a click or tap. Returns its index, and whether it was already selected. */
    pick(event: MouseEvent): Readonly<{ index: number; again: boolean }> | null {
      const index = nearest(event);
      const again = index !== null && index === active;
      point(index);
      return index === null ? null : { index, again };
    },
    update(next: ReadonlySet<string>): void {
      voiced = next;
      still();
    },
    dispose(): void {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      watcher.disconnect();
      section.removeEventListener("pointermove", move);
      section.removeEventListener("pointerleave", leave);
      sky.removeEventListener("webglcontextlost", lost);
      reduced.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      surface?.gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
