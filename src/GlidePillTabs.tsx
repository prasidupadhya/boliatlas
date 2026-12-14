import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import type { JSX } from "preact";

export interface GlidePillOption<T extends string> {
  readonly key: T;
  readonly label: string;
  readonly title?: string;
}

export interface GlidePillTabsProps<T extends string> {
  options: readonly GlidePillOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
}

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

function escapeAttr(value: string): string {
  return typeof CSS !== "undefined" && typeof CSS.escape === "function"
    ? CSS.escape(value)
    : value.replace(/["\\]/g, "\\$&");
}

/** Sliding active capsule + gliding hover capsule segmented pill switch. */
export function GlidePillTabs<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: GlidePillTabsProps<T>): JSX.Element {
  const trackRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const glideRef = useRef<HTMLSpanElement>(null);
  const placedRef = useRef(false);
  const optionSig = options.map((o) => `${o.key}:${o.label}`).join("|");

  useIsomorphicLayoutEffect(() => {
    const track = trackRef.current;
    const indicator = indicatorRef.current;
    if (track === null || indicator === null) return;

    const place = (animate: boolean): void => {
      const tab = track.querySelector<HTMLElement>(`[data-key="${escapeAttr(value)}"]`);
      if (tab === null) return;
      if (!animate) indicator.style.transition = "none";
      indicator.style.transform = `translateX(${tab.offsetLeft}px)`;
      indicator.style.width = `${tab.offsetWidth}px`;
      indicator.dataset.visible = "";
      if (!animate) {
        void indicator.offsetWidth;
        indicator.style.transition = "";
      }
      const left = tab.offsetLeft - 24;
      const right = tab.offsetLeft + tab.offsetWidth + 24;
      if (left < track.scrollLeft) track.scrollTo({ left, behavior: animate ? "smooth" : "auto" });
      else if (right > track.scrollLeft + track.clientWidth) {
        track.scrollTo({ left: right - track.clientWidth, behavior: animate ? "smooth" : "auto" });
      }
    };

    place(placedRef.current);
    placedRef.current = true;

    let lastWidth = track.getBoundingClientRect().width;
    const observer = new ResizeObserver(() => {
      const width = track.getBoundingClientRect().width;
      if (Math.abs(width - lastWidth) < 0.5) return;
      lastWidth = width;
      place(false);
    });
    observer.observe(track);

    let cancelled = false;
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!cancelled) place(false);
      });
    }

    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [value, optionSig]);

  useEffect(() => {
    const track = trackRef.current;
    const glide = glideRef.current;
    if (track === null || glide === null) return;

    const controller = new AbortController();
    const { signal } = controller;
    let shown = false;

    const place = (tab: HTMLElement): void => {
      const bounds = track.getBoundingClientRect();
      const rect = tab.getBoundingClientRect();
      const x = rect.left - bounds.left + track.scrollLeft - track.clientLeft;
      const y = rect.top - bounds.top + track.scrollTop - track.clientTop;
      if (!shown) glide.style.transition = "opacity 180ms ease";
      glide.style.transform = `translate(${x}px, ${y}px)`;
      glide.style.width = `${rect.width}px`;
      glide.style.height = `${rect.height}px`;
      if (!shown) {
        void glide.offsetWidth;
        glide.style.transition = "";
        shown = true;
      }
      glide.dataset.visible = "";
    };

    const hide = (): void => {
      shown = false;
      delete glide.dataset.visible;
    };

    for (const type of ["pointerover", "focusin"] as const) {
      track.addEventListener(
        type,
        (event) => {
          const tab =
            event.target instanceof Element ? event.target.closest<HTMLElement>("[data-pill-tab]") : null;
          if (tab !== null && track.contains(tab)) place(tab);
        },
        { signal },
      );
    }
    track.addEventListener("pointerleave", hide, { signal });
    track.addEventListener(
      "focusout",
      (event) => {
        const focusEvent = event as FocusEvent;
        const inside = focusEvent.relatedTarget instanceof Node && track.contains(focusEvent.relatedTarget);
        if (!inside && !track.matches(":hover")) hide();
      },
      { signal },
    );

    return () => controller.abort();
  }, []);

  return (
    <div class="glide-tabs" role="group" aria-label={ariaLabel} ref={trackRef}>
      <span class="glide-hover" ref={glideRef} aria-hidden="true" />
      <span class="glide-active" ref={indicatorRef} aria-hidden="true" />
      {options.map((option) => {
        const selected = value === option.key;
        return (
          <button
            key={option.key}
            type="button"
            class="glide-tab"
            data-pill-tab=""
            data-key={option.key}
            data-selected={selected ? "" : undefined}
            aria-pressed={selected}
            title={option.title}
            onClick={() => onChange(option.key)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export default GlidePillTabs;
