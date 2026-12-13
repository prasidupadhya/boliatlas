import type { JSX } from "preact";

export interface CountUpProps {
  /** Target numeric value to display and roll toward. */
  to: number;
  /** Fixed decimal places (e.g. 1 for 50.7%). */
  decimals?: number;
  /** Optional suffix rendered beside the digits (e.g. "%"). */
  suffix?: string;
  /** Optional thousands separator (e.g. ","). */
  separator?: string;
  class?: string;
}

function formatNumber(value: number, decimals: number, separator: string): string {
  const fixed = Math.abs(value).toFixed(decimals);
  const parts = fixed.split(".");
  const whole = separator ? (parts[0] ?? "0").replace(/\B(?=(\d{3})+(?!\d))/g, separator) : (parts[0] ?? "0");
  const sign = value < 0 ? "−" : "";
  return decimals > 0 ? `${sign}${whole}.${parts[1] ?? ""}` : `${sign}${whole}`;
}

/**
 * GPU-composited odometer count animation.
 * Each digit reel slides smoothly across a 0–9 CSS pseudo-element strip on the compositor
 * thread, always landing dead-center on its exact digit while keeping clean DOM text for
 * screen readers, copy-paste, and automated assertions.
 */
export function CountUp({
  to,
  decimals = 0,
  suffix = "",
  separator = "",
  class: className,
}: CountUpProps): JSX.Element {
  const formatted = formatNumber(to, decimals, separator);
  let digitTotal = 0;
  for (const ch of formatted) {
    if (ch >= "0" && ch <= "9") digitTotal++;
  }

  let digitSeen = 0;
  const slots: JSX.Element[] = [];
  for (let i = 0; i < formatted.length; i++) {
    const ch = formatted[i]!;
    if (ch >= "0" && ch <= "9") {
      const placeIdx = digitTotal - 1 - digitSeen;
      const stagger = digitSeen;
      digitSeen++;
      const digit = ch.charCodeAt(0) - 48;
      slots.push(
        <span key={`d-${placeIdx}`} class="odo-slot" aria-hidden="true">
          <span
            class="odo-reel"
            style={{
              "--d": digit,
              "--stagger": `${stagger * 35}ms`,
            }}
          />
        </span>,
      );
    } else {
      slots.push(<span key={`s-${i}`} class="odo-sep" data-ch={ch} aria-hidden="true" />);
    }
  }

  return (
    <span class={className ? `count-up num ${className}` : "count-up num"}>
      <span class="sr-only">
        {formatted}
        {suffix}
      </span>
      <span class="odo-group" aria-hidden="true">
        {slots}
        {suffix !== "" && <span class="odo-sep" data-ch={suffix} />}
      </span>
    </span>
  );
}

export default CountUp;
