export type AudioState = "idle" | "loading" | "playing" | "paused" | "error";

export type AudioSnapshot = Readonly<{
  clipId: string | null;
  state: AudioState;
  /** Seconds played of the active clip. */
  currentTime: number;
  /** Seconds, once metadata has loaded; 0 before that. */
  duration: number;
}>;

export type AudioListener = (snapshot: AudioSnapshot) => void;

export const IDLE_AUDIO: AudioSnapshot = { clipId: null, state: "idle", currentTime: 0, duration: 0 };

/**
 * One shared <audio> element for the whole page. Nothing is created or fetched
 * until the first play() call, so server rendering and first paint stay audio-free.
 */
export class AudioController {
  private element: HTMLAudioElement | null = null;
  private clipId: string | null = null;
  private state: AudioState = "idle";
  private raf = 0;
  private readonly listener: AudioListener;

  constructor(listener: AudioListener) {
    this.listener = listener;
  }

  private startTicker(): void {
    if (this.raf !== 0 || typeof requestAnimationFrame === "undefined") return;
    const step = (): void => {
      if (this.state !== "playing" || this.element === null || this.clipId === null) {
        this.raf = 0;
        return;
      }
      this.emit("playing");
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  private stopTicker(): void {
    if (this.raf !== 0 && typeof cancelAnimationFrame !== "undefined") {
      cancelAnimationFrame(this.raf);
    }
    this.raf = 0;
  }

  get activeClipId(): string | null {
    return this.clipId;
  }

  play(clipId: string, src: string): void {
    const el = this.ensureElement();
    if (el === null) return;
    this.halt(el);
    this.clipId = clipId;
    this.emit("loading");
    el.src = src;
    el.load();
    this.start(el, clipId);
  }

  /** Starts a clip, pauses it while it loads or plays, resumes it when paused, or retries it after an error. */
  toggle(clipId: string, src: string): void {
    if (this.clipId !== clipId || this.state === "error") this.play(clipId, src);
    else if (this.state === "paused") this.resume();
    else this.pause();
  }

  pause(): void {
    this.stopTicker();
    if (this.element === null || this.clipId === null) return;
    this.element.pause();
    this.emit("paused");
  }

  resume(): void {
    const el = this.element;
    if (el === null || this.clipId === null) return;
    this.emit("loading");
    this.start(el, this.clipId);
  }

  /** Jumps the active clip to a fraction (0–1) of its length. */
  seek(fraction: number): void {
    const el = this.element;
    if (el === null || this.clipId === null || !Number.isFinite(el.duration) || el.duration <= 0) return;
    el.currentTime = Math.min(1, Math.max(0, fraction)) * el.duration;
    this.emit(this.state);
  }

  stop(): void {
    this.stopTicker();
    if (this.element !== null) this.halt(this.element);
    if (this.clipId !== null) {
      this.clipId = null;
      this.emit("idle");
    }
  }

  private start(el: HTMLAudioElement, clipId: string): void {
    el.play().catch((err: unknown) => {
      // A newer play(), pause() or stop() interrupts this one; only report real failures for the live clip.
      if (this.clipId !== clipId) return;
      if (err instanceof DOMException && err.name === "AbortError") return;
      this.emit("error");
    });
  }

  private emit(state: AudioState): void {
    this.state = state;
    const el = this.element;
    const live = this.clipId !== null && el !== null;
    this.listener({
      clipId: this.clipId,
      state,
      currentTime: live ? el.currentTime : 0,
      duration: live && Number.isFinite(el.duration) ? el.duration : 0,
    });
  }

  private halt(el: HTMLAudioElement): void {
    el.pause();
    el.removeAttribute("src");
    el.load();
  }

  private ensureElement(): HTMLAudioElement | null {
    if (this.element !== null) return this.element;
    if (typeof window === "undefined" || typeof Audio === "undefined") return null;
    const el = new Audio();
    el.preload = "none";
    const refresh = (): void => {
      if (this.clipId !== null) this.emit(this.state);
    };
    el.addEventListener("playing", () => {
      if (this.clipId !== null) {
        this.emit("playing");
        this.startTicker();
      }
    });
    el.addEventListener("waiting", () => {
      this.stopTicker();
      if (this.clipId !== null && this.state === "playing") this.emit("loading");
    });
    el.addEventListener("timeupdate", refresh);
    el.addEventListener("loadedmetadata", refresh);
    el.addEventListener("durationchange", refresh);
    el.addEventListener("ended", () => {
      this.stopTicker();
      this.clipId = null;
      this.emit("idle");
    });
    el.addEventListener("error", () => {
      this.stopTicker();
      // Clearing src during halt() also fires "error"; ignore it when nothing is active.
      if (this.clipId !== null && el.getAttribute("src") !== null) this.emit("error");
    });
    this.element = el;
    return el;
  }
}
