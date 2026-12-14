import { useEffect, useRef } from "preact/hooks";

export function VillageLandscape() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    let disposed = false;
    let started = false;
    let cleanup: (() => void) | undefined;

    const start = (): void => {
      if (started || disposed) return;
      started = true;
      void import("./village-three.js")
        .then(({ mountVillage }) => {
          if (!disposed) cleanup = mountVillage(canvas);
        })
        .catch(() => {});
    };

    // Start immediately if user is near the footer, otherwise preload eagerly during idle right after hydration
    // so the 3D scene is already rendered by the time the user scrolls down (animation pauses off-screen).
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          observer.disconnect();
          start();
        }
      },
      { rootMargin: "900px 0px" },
    );
    observer.observe(canvas.parentElement!);

    type IdleWindow = Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const win = window as IdleWindow;
    let idleHandle: number | null = null;
    let timerHandle: number | null = null;
    if (typeof win.requestIdleCallback === "function") {
      idleHandle = win.requestIdleCallback(() => {
        observer.disconnect();
        start();
      }, { timeout: 600 });
    } else {
      timerHandle = win.setTimeout(() => {
        observer.disconnect();
        start();
      }, 150);
    }

    return () => {
      disposed = true;
      observer.disconnect();
      if (idleHandle !== null && typeof win.cancelIdleCallback === "function") {
        win.cancelIdleCallback(idleHandle);
      }
      if (timerHandle !== null) win.clearTimeout(timerHandle);
      cleanup?.();
    };
  }, []);
  return <canvas ref={ref} class="village" data-village-backdrop="true" aria-hidden="true" />;
}
