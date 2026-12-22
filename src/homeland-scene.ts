/** The closing scene: the Annapurna range at this very minute in Nepal, with one light on the hills per language. */
import { createHimalaya, type Place } from "./himalaya.js";
import { atNepalMinutes, dayPart, heavensAt, nepalMinutes } from "./nepal-sky.js";

export type Lamp = Readonly<{ id: string; share: number }>;
/** The time the scene shows. It is live until someone picks another time. */
export type Clock = Readonly<{ minutes: number; label: string; part: string; live: boolean }>;

export type SceneParts = Readonly<{
  section: HTMLElement;
  sky: HTMLCanvasElement;
  lights: HTMLCanvasElement;
}>;
export type SceneEvents = Readonly<{
  onHover: (index: number | null, x: number, y: number) => void;
  onClock: (clock: Clock) => void;
  onLost: () => void;
}>;

/** Heights in kilometres between which the lights sit, where people farm and live. */
const HILLS = { low: 0.9, high: 2.7 } as const;
/** The scene opens this long before the current time and runs up to it. */
const LEAD_IN = 100 * 60000;
/** Pixels between the points at which the land is read to place the lights. */
const SURVEY = 4;

type Spot = Readonly<{ place: Place | null; x: number; y: number; size: number; phase: number }>;

function randomSource(seed: number): () => number {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

function clockLabel(minutes: number): string {
  const hour = Math.floor(minutes / 60);
  return `${hour % 12 || 12}:${String(Math.floor(minutes % 60)).padStart(2, "0")} ${hour < 12 ? "am" : "pm"}`;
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

/** Resolves to null when the browser cannot draw the scene. */
export async function mountHomeland(
  { section, sky, lights }: SceneParts,
  lamps: readonly Lamp[],
  voiced: ReadonlySet<string>,
  { onHover, onClock, onLost }: SceneEvents,
) {
  const himalaya = await createHimalaya(sky);
  if (himalaya === null) return null;

  const pen = lights.getContext("2d")!;
  const warm = [
    glow([[0, "#fffaf0"], [0.05, "#ffe2a8"], [0.1, "#ffae4a99"], [0.2, "#ff8a2a3a"], [0.45, "#ff8a2a12"], [1, "#ff7a1a00"]]),
    glow([[0, "#ffffff"], [0.05, "#fff0cf"], [0.1, "#ffc87899"], [0.2, "#ffa04a36"], [0.45, "#ffa04a10"], [1, "#ff8a2a00"]]),
  ];
  const cold = glow([[0, "#a9bfd6"], [0.1, "#8ba6c4bb"], [0.24, "#7f9cbd22"], [0.5, "#7f9cbd00"]]);

  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const level = new Float32Array(lamps.length);
  let spots: readonly Spot[] = [];
  let width = 0, height = 0, ratio = 1, quality = 1;
  let frame = 0, last = 0, seconds = 0, shown = 0;
  let slowFrames = 0, slowTime = 0, tooSlow = false;
  let visible = false, active: number | null = null;
  let chosen: number | null = null, moment = Date.now() - LEAD_IN, told = "";
  const pointer = { x: 0, y: 0 }, target = { x: 0, y: 0 };

  /** One picture that changes with the minute, for people and devices that cannot take the motion. */
  const calm = (): boolean => reduced.matches || tooSlow;
  const goal = (): number => (chosen === null ? Date.now() : atNepalMinutes(new Date(), chosen).getTime());

  function tell(): void {
    const at = new Date(goal()), minutes = Math.floor(nepalMinutes(at));
    const clock: Clock = { minutes, label: clockLabel(minutes), part: dayPart(heavensAt(at), minutes), live: chosen === null };
    const text = Object.values(clock).join();
    if (text === told) return;
    told = text;
    onClock(clock);
  }

  /** Gathers the lamps in villages along the slopes that are in view, clear of the text. */
  async function settle(): Promise<void> {
    const random = randomSource(41);
    const bell = (): number => random() + random() + random() - 1.5;
    const columns = Math.ceil(width / SURVEY), rows = Math.ceil(height / SURVEY);
    himalaya!.look(0, 0);
    pointer.x = pointer.y = 0;
    const land = await himalaya!.survey(columns, rows);
    // A later change of size has its own survey.
    if (columns !== Math.ceil(width / SURVEY) || rows !== Math.ceil(height / SURVEY)) return;
    const placeAt = (x: number, y: number): Place | null => land[Math.floor((y / height) * rows) * columns + Math.floor((x / width) * columns)] ?? null;
    const frame = section.getBoundingClientRect();
    const words = [...section.querySelectorAll("h2, a, p, label, input")].map((node) => {
      const box = node.getBoundingClientRect();
      return [box.left - frame.left - 14, box.top - frame.top - 12, box.right - frame.left + 14, box.bottom - frame.top + 12] as const;
    });
    const inhabited = (x: number, y: number): boolean => {
      if (x < 12 || x > width - 12 || y < 0 || y > height * 0.95) return false;
      if (words.some(([left, top, right, bottom]) => x > left && x < right && y > top && y < bottom)) return false;
      const place = placeAt(x, y);
      return place !== null && place[1] > HILLS.low && place[1] < HILLS.high;
    };
    const reach = Math.sqrt(width * height) / 15;
    const villages: { x: number; y: number; slope: number; room: number }[] = [];
    for (let attempt = 0; attempt < 4000 && villages.length < 15; attempt++) {
      const x = random() * width, y = random() * height;
      if (!inhabited(x, y)) continue;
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
    spots = taken.map(({ x, y }, index) => {
      const place = placeAt(x, y);
      const away = place === null ? 12 : Math.hypot(place[0], place[2]);
      return { place, x, y, size: (0.62 + 0.55 / (1 + away / 5)) * (0.72 + 1.3 * lamps[index]!.share ** 0.3), phase: random() * 40 };
    });
    if (calm()) drawLamps();
  }

  /** A lamp stays on its slope when the camera moves. */
  const position = ({ place, x, y }: Spot): readonly [number, number] => {
    if (place === null) return [x, y];
    const [across, down] = himalaya!.project(place);
    return [across * width, down * height];
  };

  function draw(passes = 1): void {
    himalaya!.look(pointer.x, -pointer.y);
    himalaya!.setTime(new Date(moment));
    himalaya!.draw(seconds, passes);
    drawLamps();
  }

  function drawLamps(): void {
    const dark = himalaya!.darkness;
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, width, height);
    spots.forEach((spot, index) => {
      const [x, y] = position(spot);
      const lit = level[index]!;
      const focusScale = index === active ? 1.7 : 1;
      if (lit < 1) {
        const reach = 9 * spot.size * focusScale;
        pen.globalAlpha = (index === active ? 1 : 0.62 + 0.3 * (1 - dark)) * (1 - lit);
        pen.drawImage(cold, x - reach, y - reach, reach * 2, reach * 2);
      }
      if (lit > 0) {
        const flicker = 0.9 + 0.1 * Math.sin(seconds * 1.7 + spot.phase) * Math.sin(seconds * 0.9 + spot.phase * 2);
        const reach = 21 * spot.size * focusScale * (0.6 + 0.4 * lit);
        pen.globalAlpha = lit * flicker;
        pen.drawImage(warm[index % 3 === 0 ? 1 : 0]!, x - reach, y - reach, reach * 2, reach * 2);
      }
    });
  }

  /** Lamps come on from the most to the least spoken language. */
  function light(elapsed: number): void {
    for (let index = 0; index < lamps.length; index++) {
      const wanted = voiced.has(lamps[index]!.id) ? 1 : 0;
      if (calm()) level[index] = wanted;
      else if (wanted === 0 || shown > 0.7 + (index / lamps.length) * 5) {
        level[index] = level[index]! + (wanted - level[index]!) * (1 - Math.exp(-elapsed * 4));
      }
    }
  }

  /** Draws fewer pixels on a device that cannot keep up. */
  function ease(took: number): void {
    slowFrames++;
    // The first frames after a change of size are always slow.
    if (slowFrames > 3) slowTime += took;
    if (slowFrames < 6 || slowTime < 900) return;
    const average = slowTime / (slowFrames - 3);
    slowFrames = slowTime = 0;
    if (average < 45) return;
    if (average > 250 || quality < 0.4) {
      tooSlow = true;
      quality = 0.6;
      fit();
      sync();
    } else {
      quality *= Math.max(0.5, Math.min(0.8, Math.sqrt(33 / average)));
      fit();
    }
  }

  function animate(now: number): void {
    frame = requestAnimationFrame(animate);
    const took = now - last, wanted = goal(), away = wanted - moment;
    const busy = Math.abs(away) > 2000 || Math.hypot(target.x - pointer.x, target.y - pointer.y) > 0.01;
    // Clouds move slowly, so 30 frames a second are enough while nothing else changes.
    if (!busy && took < 28) return;
    last = now;
    ease(took);
    const elapsed = Math.min(took / 1000, 0.08);
    seconds += elapsed;
    shown += elapsed;
    moment = Math.abs(away) < 1000 ? wanted : moment + away * (1 - Math.exp(-elapsed * 1.5));
    const follow = 1 - Math.exp(-elapsed * 3);
    pointer.x += (target.x - pointer.x) * follow;
    pointer.y += (target.y - pointer.y) * follow;
    light(elapsed);
    if (!tooSlow) draw();
  }

  function still(): void {
    if (!calm() || width === 0) return;
    pointer.x = pointer.y = 0;
    moment = goal();
    light(0);
    draw(24);
  }

  function sync(): void {
    cancelAnimationFrame(frame);
    last = performance.now();
    slowFrames = slowTime = 0;
    if (calm()) still();
    else if (visible && !document.hidden) frame = requestAnimationFrame(animate);
  }

  function fit(): void {
    ratio = Math.min(devicePixelRatio, 2, Math.sqrt(2.6e6 / (width * height)));
    lights.width = Math.round(width * ratio);
    lights.height = Math.round(height * ratio);
    const share = ratio * quality;
    himalaya!.resize(Math.round(width * share), Math.round(height * share), share < 1.5 && quality === 1 ? 1.5 : 1.2);
  }

  function resize(): void {
    width = section.clientWidth;
    height = section.clientHeight;
    if (width === 0 || height === 0) return;
    fit();
    spots = [];
    void settle();
    active = null;
    onHover(null, 0, 0);
    if (calm()) still();
    else draw(12);
  }

  function nearest(event: MouseEvent): number | null {
    if (event.target instanceof Element && event.target.closest("a, button, h2, p, label, input") !== null) return null;
    const box = section.getBoundingClientRect();
    const x = event.clientX - box.left, y = event.clientY - box.top;
    let best = 24, found: number | null = null;
    spots.forEach((spot, index) => {
      const [left, top] = position(spot);
      const distance = Math.hypot(left - x, top - y);
      if (distance < best) {
        best = distance;
        found = index;
      }
    });
    return found;
  }

  function point(index: number | null): void {
    if (index === active) return;
    active = index;
    const [x, y] = index === null ? [0, 0] : position(spots[index]!);
    onHover(index, x, y);
    if (calm()) drawLamps();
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

  const sizes = new ResizeObserver(resize);
  const watcher = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? false;
    sync();
  }, { threshold: 0.2 });
  const minute = setInterval(() => {
    const before = told;
    tell();
    if (told !== before) still();
  }, 2000);

  function dispose(): void {
    cancelAnimationFrame(frame);
    clearInterval(minute);
    sizes.disconnect();
    watcher.disconnect();
    section.removeEventListener("pointermove", move);
    section.removeEventListener("pointerleave", leave);
    sky.removeEventListener("webglcontextlost", lost);
    reduced.removeEventListener("change", sync);
    document.removeEventListener("visibilitychange", sync);
    himalaya!.dispose();
  }
  function lost(): void {
    dispose();
    onLost();
  }

  sizes.observe(section);
  watcher.observe(section);
  section.addEventListener("pointermove", move);
  section.addEventListener("pointerleave", leave);
  sky.addEventListener("webglcontextlost", lost);
  reduced.addEventListener("change", sync);
  document.addEventListener("visibilitychange", sync);
  tell();
  resize();

  return {
    /** Selects the light under a click or tap. Returns its index, and whether it was already selected. */
    pick(event: MouseEvent): Readonly<{ index: number; again: boolean }> | null {
      const index = nearest(event);
      const again = index !== null && index === active;
      point(index);
      return index === null ? null : { index, again };
    },
    /** Shows another time of today, or the current time again. */
    seek(minutes: number | null): void {
      chosen = minutes;
      tell();
      still();
    },
    update(next: ReadonlySet<string>): void {
      voiced = next;
      if (!calm()) return;
      light(0);
      drawLamps();
    },
    dispose,
  };
}
