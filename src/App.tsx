import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren, JSX } from "preact";
import { AudioController, IDLE_AUDIO, type AudioSnapshot } from "./audio.js";
import {
  buildLanguageLookup,
  computeDualDistrictCoverage,
  computeDualNationalCoverage,
  formatPct,
  getDualLanguageStatus,
  getLanguageCoverageStatus,
  getVerifiedLanguageSet,
} from "./coverage.js";
import type {
  AtlasBundle,
  CoverageFilter,
  DistrictGeometry,
  DistrictRecord,
  LanguageCoverageStatus,
  LanguageMeta,
  MapBundle,
  MapModalityMode,
  ModelAvailability,
  ModelModality,
  VoiceModelEntry,
} from "./types.js";
import { CountUp } from "./CountUp.js";
import { GlidePillTabs, type GlidePillOption } from "./GlidePillTabs.js";
import { formatDay, latestCheck, REPO_URL } from "./site.js";
import { VillageLandscape } from "./VillageLandscape.js";

export interface AppProps {
  atlas: AtlasBundle;
  map: MapBundle;
  initialDistrictSlug: string | null;
  siteUrl: string;
}

const MODELS_FILE_URL = `${REPO_URL}/blob/main/data/models.json`;
const COLLAPSED_ROWS = 12;
const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};
const LEGEND_TICKS = [0, 25, 50, 75, 100] as const;

const PROVINCES: Record<DistrictRecord["province"], string> = {
  1: "Koshi",
  2: "Madhesh",
  3: "Bagmati",
  4: "Gandaki",
  5: "Lumbini",
  6: "Karnali",
  7: "Sudurpashchim",
};

const AVAILABILITY_LABEL: Record<ModelAvailability, string> = {
  open_source: "Open source",
  open_weight: "Open weights",
  research_preview: "Research preview",
  hosted_only: "Hosted only",
};

const FILTER_OPTIONS: readonly GlidePillOption<CoverageFilter>[] = [
  {
    key: "nepal_lab",
    label: "Nepali Labs",
    title: "Open speech models built by Nepali labs and independent researchers",
  },
  {
    key: "all",
    label: "Global Open",
    title: "Adds international open-source models covering Nepal's languages",
  },
];

const MODE_OPTIONS: readonly GlidePillOption<MapModalityMode>[] = [
  { key: "both", label: "Both", title: "Text to Speech and Speech Recognition together" },
  { key: "tts", label: "TTS", title: "Text to Speech: models that speak a language" },
  { key: "stt", label: "STT", title: "Speech Recognition: models that transcribe a language" },
];

const MODALITY_NAME: Record<ModelModality, string> = {
  tts: "Text to Speech",
  stt: "Speech Recognition",
};
const MODALITIES: readonly ModelModality[] = ["tts", "stt"];

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

/** Keeps dialogs/popovers mounted briefly on close so enter and exit transitions both glide smoothly. */
function useAnimatedOpen(isOpen: boolean, exitMs = 190): Readonly<{ mounted: boolean; state: "open" | "closing" }> {
  const [mounted, setMounted] = useState(isOpen);

  useIsomorphicLayoutEffect(() => {
    if (isOpen) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    if (typeof window === "undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setMounted(false);
      return;
    }
    const timer = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(timer);
  }, [isOpen, mounted, exitMs]);

  return { mounted, state: isOpen ? "open" : "closing" };
}

/** Keeps an inline drawer mounted through its 0fr <-> 1fr CSS grid transition in both directions. */
function useDrawerState(isOpen: boolean, durationMs = 260): Readonly<{ mounted: boolean; expanded: boolean }> {
  const [mounted, setMounted] = useState(isOpen);
  const [expanded, setExpanded] = useState(isOpen);

  useEffect(() => {
    if (typeof window === "undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setMounted(isOpen);
      setExpanded(isOpen);
      return;
    }
    if (isOpen) {
      setMounted(true);
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => setExpanded(true));
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        window.cancelAnimationFrame(raf2);
      };
    }
    setExpanded(false);
    const timer = window.setTimeout(() => setMounted(false), durationMs);
    return () => window.clearTimeout(timer);
  }, [isOpen, durationMs]);

  return { mounted, expanded };
}

/** Same rule as the registry check: a complete web address. */
function isWebUrl(value: string): boolean {
  try {
    return /^https?:$/.test(new URL(value.trim()).protocol);
  } catch {
    return false;
  }
}

/** Canonical models.json entry builder shared by the rail preview and the interactive PR modal. */
function buildModelEntry(input: {
  name: string;
  lab: string;
  labUrl: string;
  modelUrl: string;
  demoUrl?: string;
  scope: VoiceModelEntry["scope"];
  modality: ModelModality;
  availability: ModelAvailability;
  status: VoiceModelEntry["status"];
  censusLanguageId: string;
  modelLicense: string;
  verifiedAt: string;
  notes?: string;
}): VoiceModelEntry {
  const demo = input.demoUrl?.trim();
  const notes = input.notes?.trim();
  return {
    id: slugifyId(`${input.lab}-${input.name}`),
    name: input.name,
    lab: input.lab,
    labUrl: input.labUrl,
    modelUrl: input.modelUrl,
    ...(demo ? { demoUrl: demo } : {}),
    scope: input.scope,
    modality: input.modality,
    availability: input.availability,
    status: input.status,
    censusLanguageIds: [input.censusLanguageId],
    modelLicense: input.modelLicense,
    verifiedAt: input.verifiedAt,
    ...(notes ? { notes } : {}),
    sample: null,
  };
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select, [tabindex="0"]';

/** Modal behaviour: locks page scroll, keeps Tab inside, closes on Escape, and gives focus back to the opener. */
function useDialog(state: "open" | "closing", onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const open = state === "open";

  useIsomorphicLayoutEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    const opener = document.activeElement;
    root.style.overflow = "hidden";
    ref.current?.focus({ preventScroll: true });
    return () => {
      root.style.overflow = overflow;
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, [open]);

  useIsomorphicLayoutEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
      const dialog = ref.current;
      if (e.key !== "Tab" || dialog === null) return;
      // Focus is stepped by hand because Safari skips links on Tab, which would let it leave the dialog.
      e.preventDefault();
      const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const at = items.indexOf(document.activeElement as HTMLElement);
      items.at(e.shiftKey ? Math.max(at, 0) - 1 : (at + 1) % items.length)?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return ref;
}

/** Copies text and reports the outcome for a moment, including a refused clipboard. */
function useCopy(): Readonly<{ result: "idle" | "copied" | "failed"; copy: (text: string) => Promise<void> }> {
  const [result, setResult] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (result === "idle") return;
    const timer = window.setTimeout(() => setResult("idle"), 2200);
    return () => window.clearTimeout(timer);
  }, [result]);
  return {
    result,
    copy: (text) =>
      navigator.clipboard.writeText(text).then(
        () => setResult("copied"),
        () => setResult("failed"),
      ),
  };
}

function Equalizer(props: { active: boolean }): JSX.Element {
  return (
    <span class={props.active ? "eq is-active" : "eq"} aria-hidden="true">
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}

type ScopedRow = Readonly<{ lang: LanguageMeta; proportion: number }>;
type DualCov = ReturnType<typeof computeDualDistrictCoverage>;
type Contribute = Readonly<{ lang: LanguageMeta; modality: ModelModality }>;
type OnContribute = (lang: LanguageMeta, modality: ModelModality) => void;
type Player = Readonly<{
  audio: AudioSnapshot;
  onToggle: (model: VoiceModelEntry) => void;
  onSeek: (model: VoiceModelEntry, fraction: number) => void;
  onStop: () => void;
}>;
type RGB = readonly [number, number, number];

const SILENT: RGB = [0xe6, 0xe2, 0xd8];
const CRIMSON: RGB = [0xc8, 0x10, 0x2e];
const BLUE: RGB = [0x00, 0x38, 0x93];
const PLUM: RGB = [0x5c, 0x1b, 0x6a];

function lerp(a: RGB, b: RGB, t: number): RGB {
  return [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * t)) as unknown as RGB;
}

function hex(c: RGB): string {
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Ten classes: 0–10% stays hatched warm paper, 90–100% is the full ink of the modality. */
function level(p: number): number {
  return Math.max(0, Math.min(9, Math.floor(p * 10)));
}

function strength(i: number): number {
  return i === 0 ? 0 : 0.1 + (0.9 * i) / 9;
}

function hatchFor(i: number): number {
  return i === 0 ? 0.3 : Math.max(0, 0.18 * (1 - (i / 9) * 1.6));
}

/**
 * Bivariate fill: intensity follows the share reached by either modality; hue starts at plum
 * (balanced) and leans toward crimson (TTS ahead) or blue (STT ahead) with the size of the gap.
 */
function districtPaint(c: DualCov, mode: MapModalityMode): Readonly<{ fill: string; hatch: number; pct: number }> {
  if (mode !== "both") {
    const pct = mode === "tts" ? c.ttsProportion : c.sttProportion;
    const i = level(pct);
    return { fill: hex(lerp(SILENT, mode === "tts" ? CRIMSON : BLUE, strength(i))), hatch: hatchFor(i), pct };
  }
  const gap = c.ttsProportion - c.sttProportion;
  const lean = Math.sqrt(Math.min(1, Math.max(0, (Math.abs(gap) - 0.02) / 0.35)));
  const hue = lerp(PLUM, gap > 0 ? CRIMSON : BLUE, lean);
  const i = level(c.eitherProportion);
  return { fill: hex(lerp(SILENT, hue, strength(i))), hatch: hatchFor(i), pct: c.eitherProportion };
}

function modeShare(c: DualCov, mode: MapModalityMode): number {
  return mode === "both" ? c.eitherProportion : mode === "tts" ? c.ttsProportion : c.sttProportion;
}

function modeSilent(c: DualCov, mode: MapModalityMode) {
  return mode === "both" ? c.topSilentBoth : mode === "tts" ? c.topSilentTts : c.topSilentStt;
}

const RAMP = Array.from({ length: 10 }, (_, i) => i);
const BOTH_KEY = [
  ["Silent", ""],
  ["TTS ahead", hex(CRIMSON)],
  ["STT ahead", hex(BLUE)],
  ["Both covered", hex(PLUM)],
] as const;

/** Browser-runnable pages (GitHub Pages, hosted utilities, Spaces) read as live demos. */
function Dot(props: { modality: ModelModality; off?: boolean }): JSX.Element {
  return <i class={`dot dot-${props.modality}${props.off ? " is-off" : ""}`} aria-hidden="true" />;
}


function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase());
}

function slugFromPath(path: string, valid: ReadonlySet<string>): string | null {
  const slug = path.replace(/^\/+|\/+$/g, "").toLowerCase();
  return valid.has(slug) ? slug : null;
}

/** "Nepal Bhasa (Kathmandu Valley Newari)" → main "Nepal Bhasa", qualifier "Kathmandu Valley Newari". */
function splitName(lang: LanguageMeta): Readonly<{ main: string; qualifier: string | null }> {
  if (lang.id === "Unknown") return { main: "Not stated", qualifier: null };
  const m = /^(.*?)\s*\((.+)\)$/.exec(lang.displayName);
  return m === null ? { main: lang.displayName, qualifier: null } : { main: m[1] ?? "", qualifier: m[2] ?? null };
}

function shortName(lang: LanguageMeta | undefined, id: string): string {
  return lang === undefined ? id : splitName(lang).main;
}

function nativeOf(lang: LanguageMeta): string {
  return lang.scriptName ?? lang.nativeName ?? "";
}

function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function signedPts(diff: number): string {
  return `${diff >= 0 ? "+" : "−"}${Math.abs(diff * 100).toFixed(1)} pts`;
}

/* ───────────── Icons: authored 16px strokes, 1.75 weight ───────────── */

function Icon(props: { size?: number; children: ComponentChildren }): JSX.Element {
  const size = props.size ?? 16;
  return (
    <svg
      class="icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {props.children}
    </svg>
  );
}

const PlayIcon = (): JSX.Element => (
  <Icon>
    <path d="M5 3.2v9.6L12.6 8z" fill="currentColor" />
  </Icon>
);
const PauseIcon = (): JSX.Element => (
  <Icon>
    <path d="M5.5 3.5v9M10.5 3.5v9" />
  </Icon>
);
const ExternalIcon = (): JSX.Element => (
  <Icon size={14}>
    <path d="M6.5 3.5h-3v9h9v-3M9.5 2.5h4v4M13.5 2.5 7.5 8.5" />
  </Icon>
);
const ArrowRightIcon = (): JSX.Element => (
  <Icon size={14}>
    <path d="M3 8h10M9 4l4 4-4 4" />
  </Icon>
);
const ArrowLeftIcon = (): JSX.Element => (
  <Icon size={14}>
    <path d="M13 8H3M7 4 3 8l4 4" />
  </Icon>
);
const ArrowUpIcon = (): JSX.Element => (
  <Icon size={15}>
    <path d="M8 13V3M4 7l4-4 4 4" />
  </Icon>
);
const ChevronIcon = (): JSX.Element => (
  <Icon size={14}>
    <path class="chevron" d="m4 6 4 4 4-4" />
  </Icon>
);
const ShareIcon = (): JSX.Element => (
  <Icon>
    <path d="M8 2.5v8M4.75 5.5 8 2.25l3.25 3.25M3 9.5v4h10v-4" />
  </Icon>
);
const CheckIcon = (): JSX.Element => (
  <Icon>
    <path d="m3 8.5 3.25 3.25L13 5" />
  </Icon>
);
const VolumeIcon = (): JSX.Element => (
  <Icon size={14}>
    <path d="M2.5 6v4h2.5L8.5 13V3L5 6zM11 5.5a3.5 3.5 0 0 1 0 5" />
  </Icon>
);
const CloseIcon = (): JSX.Element => (
  <Icon size={16}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </Icon>
);
const PlusIcon = (): JSX.Element => (
  <Icon size={13}>
    <path d="M8 3.25v9.5M3.25 8h9.5" />
  </Icon>
);
const CopyIcon = (): JSX.Element => (
  <Icon size={14}>
    <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
    <path d="M3.5 10.5H3a1.5 1.5 0 0 1-1.5-1.5V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5" />
  </Icon>
);
const InfoIcon = (): JSX.Element => (
  <Icon size={14}>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 7.5v3.25M8 5.25h.01" />
  </Icon>
);

function slugifyId(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "custom-voice-model";
}

/* ───────────── App ───────────── */

export function App({ atlas, map, initialDistrictSlug, siteUrl }: AppProps): JSX.Element {
  const [filter, setFilter] = useState<CoverageFilter>("nepal_lab");
  const [mapMode, setMapMode] = useState<MapModalityMode>("both");
  const [slug, setSlug] = useState<string | null>(initialDistrictSlug);
  const [hoverSlug, setHoverSlug] = useState<string | null>(null);
  const [focusSlug, setFocusSlug] = useState<string | null>(null);
  const [audio, setAudio] = useState<AudioSnapshot>(IDLE_AUDIO);
  const [filterInfoOpen, setFilterInfoOpen] = useState(false);
  const [contribute, setContribute] = useState<Contribute | null>(null);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const lastContributeRef = useRef<Contribute | null>(null);
  if (contribute !== null) lastContributeRef.current = contribute;
  const filterPopoverAnim = useAnimatedOpen(filterInfoOpen, 170);
  const contributeAnim = useAnimatedOpen(contribute !== null, 190);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const mapWrapRef = useRef<HTMLDivElement>(null);
  const filterWrapRef = useRef<HTMLDivElement>(null);
  const sourcesRef = useRef<HTMLElement>(null);
  const controllerRef = useRef<AudioController | null>(null);
  const onContribute: OnContribute = (lang, modality) => setContribute({ lang, modality });

  const languages = useMemo(() => buildLanguageLookup(atlas.languages), [atlas]);
  const districtsBySlug = useMemo(() => new Map(atlas.districts.map((d) => [d.slug, d])), [atlas]);
  const geoBySlug = useMemo(() => new Map(map.districts.map((g) => [g.slug, g])), [map]);
  const validSlugs = useMemo(() => new Set(districtsBySlug.keys()), [districtsBySlug]);
  const ttsCovered = useMemo(() => getVerifiedLanguageSet(atlas.models, filter, "tts"), [atlas, filter]);
  const sttCovered = useMemo(() => getVerifiedLanguageSet(atlas.models, filter, "stt"), [atlas, filter]);
  const national = useMemo(() => computeDualNationalCoverage(atlas, filter), [atlas, filter]);
  const districtCoverage = useMemo(
    () => new Map(atlas.districts.map((d) => [d.slug, computeDualDistrictCoverage(d, ttsCovered, sttCovered)])),
    [atlas, ttsCovered, sttCovered],
  );
  const alphabetical = useMemo(() => [...atlas.districts].sort((a, b) => a.name.localeCompare(b.name)), [atlas]);
  const byRank = useMemo(() => [...atlas.languages].sort((a, b) => a.nationalRank - b.nationalRank), [atlas]);
  // The most spoken mother tongue and its first cleared clip power the hero "Listen" action.
  const lead = useMemo(() => {
    const lang = byRank[0];
    if (lang === undefined) return null;
    const status = getLanguageCoverageStatus(atlas.models, lang.id, filter, "tts");
    const model = status.kind === "playable" ? status.playableModels[0] : undefined;
    return model === undefined ? null : { lang, model };
  }, [atlas, byRank, filter]);

  const district = slug === null ? null : districtsBySlug.get(slug) ?? null;
  const scopeCoverage = district === null ? null : districtCoverage.get(district.slug) ?? null;
  const tts = scopeCoverage?.ttsProportion ?? national.tts.proportion;
  const stt = scopeCoverage?.sttProportion ?? national.stt.proportion;
  const either = scopeCoverage?.eitherProportion ?? national.eitherProportion;
  const headlineShare = mapMode === "both" ? either : mapMode === "tts" ? tts : stt;

  // Browser back/forward and bfcache restores keep the selection in step with the URL.
  useEffect(() => {
    const sync = (): void => setSlug(slugFromPath(window.location.pathname, validSlugs));
    window.addEventListener("popstate", sync);
    window.addEventListener("pageshow", sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener("pageshow", sync);
    };
  }, [validSlugs]);

  // Keep the browser tab title and canonical link synchronized on client-side navigation.
  useEffect(() => {
    if (typeof document === "undefined") return;
    document.title =
      district === null
        ? "BoliAtlas — Nepal's Voice Atlas"
        : `${district.name} — ${formatPct(headlineShare)} covered · BoliAtlas`;
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (canonical !== null) {
      const base = siteUrl.replace(/\/+$/, "");
      canonical.href = district === null ? `${base}/` : `${base}/${district.slug}`;
    }
  }, [district, headlineShare, siteUrl]);

  // Any change of scope silences the current clip.
  useEffect(() => {
    controllerRef.current?.stop();
  }, [slug, filter]);

  useEffect(() => () => controllerRef.current?.stop(), []);

  useEffect(() => {
    const el = sourcesRef.current;
    if (el === null || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      setShowScrollTop(Boolean(entry?.isIntersecting));
    }, { threshold: 0.05 });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  function scrollToTop(): void {
    select(null);
    if (typeof window !== "undefined") {
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
    }
  }

  useIsomorphicLayoutEffect(() => {
    if (!filterInfoOpen) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      const wrap = filterWrapRef.current;
      if (wrap?.contains(document.activeElement)) wrap.querySelector<HTMLElement>(".filter-help")?.focus();
      setFilterInfoOpen(false);
    };
    const onPointer = (e: MouseEvent): void => {
      if (filterWrapRef.current !== null && !filterWrapRef.current.contains(e.target as Node)) {
        setFilterInfoOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointer);
    };
  }, [filterInfoOpen]);

  function select(next: string | null): void {
    const path = next === null ? "/" : `/${next}`;
    if (next !== slug) setSlug(next);
    setHoverSlug(null);
    setFilterInfoOpen(false);
    if (typeof window !== "undefined") {
      if (window.location.pathname !== path || window.location.hash !== "") {
        window.history.pushState(null, "", path);
      }
    }
  }

  const player: Player = {
    audio,
    onToggle(model) {
      if (model.sample === null) return;
      if (controllerRef.current === null) controllerRef.current = new AudioController(setAudio);
      controllerRef.current.toggle(model.id, `/${model.sample.file}`);
    },
    onSeek(model, fraction) {
      if (controllerRef.current?.activeClipId === model.id) controllerRef.current.seek(fraction);
    },
    onStop() {
      controllerRef.current?.stop();
    },
  };

  function moveTooltip(e: Readonly<{ clientX: number; clientY: number }>): void {
    const tip = tooltipRef.current;
    const wrap = mapWrapRef.current;
    if (tip === null || wrap === null) return;
    const box = wrap.getBoundingClientRect();
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    const flipX = x > box.width - tip.offsetWidth - 24;
    const flipY = y > box.height - tip.offsetHeight - 24;
    tip.style.transform = `translate(${flipX ? x - tip.offsetWidth - 14 : x + 16}px, ${
      flipY ? y - tip.offsetHeight - 14 : y + 16
    }px)`;
  }

  // Keyboard focus shows the same tooltip as hover, anchored to the middle of the district.
  function focusDistrict(target: string, path: SVGPathElement): void {
    setFocusSlug(target);
    if (!path.matches(":focus-visible")) return;
    setHoverSlug(target);
    const box = path.getBoundingClientRect();
    window.requestAnimationFrame(() =>
      moveTooltip({ clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }),
    );
  }

  // The map is one Tab stop; arrow keys step to the closest district in that direction.
  function onDistrictKey(e: KeyboardEvent, from: DistrictGeometry): void {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      select(from.slug);
      return;
    }
    const step = ARROWS[e.key];
    if (step === undefined) return;
    e.preventDefault();
    let best = Infinity;
    let next: string | null = null;
    for (const g of map.districts) {
      const along = (g.cx - from.cx) * step[0] + (g.cy - from.cy) * step[1];
      const across = Math.abs((g.cx - from.cx) * step[1]) + Math.abs((g.cy - from.cy) * step[0]);
      if (along > across && along + 2 * across < best) {
        best = along + 2 * across;
        next = g.slug;
      }
    }
    if (next !== null) document.getElementById(`d-${next}`)?.focus();
  }

  const scopedRows: readonly ScopedRow[] = useMemo(() => {
    if (district === null) return byRank.map((lang) => ({ lang, proportion: lang.nationalProportion }));
    const rows: ScopedRow[] = [];
    for (const row of [...district.languages].sort((a, b) => a.rank - b.rank)) {
      const lang = languages.get(row.languageId);
      if (lang !== undefined && row.proportion > 0) rows.push({ lang, proportion: row.proportion });
    }
    return rows;
  }, [byRank, district, languages]);

  const hovered = hoverSlug === null ? null : districtsBySlug.get(hoverSlug) ?? null;
  const hoveredCoverage = hovered === null ? null : districtCoverage.get(hovered.slug) ?? null;
  const hoveredSilent = hoveredCoverage === null ? null : modeSilent(hoveredCoverage, mapMode);
  const hoverGeo = hoverSlug === null || hoverSlug === slug ? null : geoBySlug.get(hoverSlug) ?? null;
  const selectedGeo = slug === null ? null : geoBySlug.get(slug) ?? null;
  const scopeName = district === null ? "Nepal" : district.name;
  const districtLangs = scopedRows.filter((r) => r.lang.id !== "Unknown");
  const unstated = scopedRows.find((r) => r.lang.id === "Unknown")?.proportion ?? 0;
  const ttsCount = districtLangs.filter((r) => ttsCovered.has(r.lang.id)).length;
  const sttCount = districtLangs.filter((r) => sttCovered.has(r.lang.id)).length;
  const langTotal = district === null ? atlas.officialCensusMotherTonguesCount : districtLangs.length;
  const goHome = (e: MouseEvent): void => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    scrollToTop();
  };

  const topSilentNational = useMemo(
    () =>
      byRank.find(
        (l) =>
          l.id !== "Unknown" &&
          (mapMode !== "stt" ? !ttsCovered.has(l.id) : true) &&
          (mapMode !== "tts" ? !sttCovered.has(l.id) : true),
      ) ?? null,
    [byRank, mapMode, ttsCovered, sttCovered],
  );
  const namedLanguageCount = useMemo(
    () => atlas.languages.filter((l) => l.id !== "Unknown").length,
    [atlas],
  );
  const lastUpdated = useMemo(() => latestCheck(atlas.models), [atlas]);
  const pctLabel = (c: DualCov): string =>
    mapMode === "both" ? `TTS ${formatPct(c.ttsProportion)} · STT ${formatPct(c.sttProportion)}` : formatPct(modeShare(c, mapMode));

  return (
    <div class="atlas">
      <a href="#main" class="skip-link">
        Skip to content
      </a>

      <header class="topbar">
        <div class="topbar-inner shell">
          <a class="wordmark" href="/" onClick={goHome}>
            <span class="notranslate">BoliAtlas</span>
            <span class="wordmark-sub">
              <span aria-hidden="true">— </span>Nepal&apos;s Voice Atlas
            </span>
          </a>
          <div class="topbar-end">
            <div class="filter-wrap" ref={filterWrapRef}>
              <GlidePillTabs
                options={FILTER_OPTIONS}
                value={filter}
                onChange={setFilter}
                ariaLabel="Which models count"
              />
              <button
                type="button"
                class="filter-help"
                aria-label="Explain model filter options"
                aria-expanded={filterInfoOpen}
                aria-controls="filter-popover"
                onClick={() => setFilterInfoOpen(!filterInfoOpen)}
              >
                <InfoIcon />
              </button>
              {filterPopoverAnim.mounted && (
                <div
                  id="filter-popover"
                  class="filter-popover"
                  data-state={filterPopoverAnim.state}
                  role="region"
                  aria-label="Model filter guide"
                >
                  <div class="filter-popover-head">
                    <strong>Which models count</strong>
                    <button
                      type="button"
                      class="icon-close"
                      aria-label="Close filter guide"
                      onClick={() => setFilterInfoOpen(false)}
                    >
                      <CloseIcon />
                    </button>
                  </div>
                  <dl class="filter-defs">
                    <div>
                      <dt>
                        <Dot modality="tts" /> Text to Speech (TTS)
                      </dt>
                      <dd>Models that speak a language aloud.</dd>
                    </div>
                    <div>
                      <dt>
                        <Dot modality="stt" /> Speech Recognition (STT)
                      </dt>
                      <dd>Models that turn spoken language into text.</dd>
                    </div>
                    <div>
                      <dt>Nepali Labs</dt>
                      <dd>
                        Built by Nepali teams and researchers: Sakhiya &amp; Shrota, Ampixa, Naamche, HimalayaAI,
                        KU ILPRL, AI Lab and more.
                      </dd>
                    </div>
                    <div>
                      <dt>Global Open</dt>
                      <dd>
                        Nepali Labs plus international open models: Meta MMS, AI4Bharat, Bodhan AI, OpenAI Whisper
                        and ARTPARK-IISc.
                      </dd>
                    </div>
                  </dl>
                </div>
              )}
            </div>
            <nav class="toplinks" aria-label="Site">
              <a href="/credits">Sources</a>
              <a href={REPO_URL} rel="noopener" target="_blank">
                GitHub
              </a>
            </nav>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1}>
        {/* Hero: one calm figure, an aligned three-column ledger, one clip */}
        <section class="hero shell" aria-labelledby="hero-title" data-mode={mapMode}>
          <div class="hero-top">
            <h1 id="hero-title" class="claim" data-mode={mapMode}>
              <CountUp class="headline-pct" to={headlineShare * 100} decimals={1} suffix="%" />{" "}
              <span class="claim-rest">
                of {scopeName} has a mother tongue with {filter === "nepal_lab" ? "Nepali-lab" : "open"}{" "}
                {mapMode === "both" ? "speech AI" : mapMode === "tts" ? "text-to-speech" : "speech recognition"}
              </span>
            </h1>
            {lead !== null && <HeroListen model={lead.model} label={shortName(lead.lang, lead.lang.id)} player={player} />}
          </div>
          <div class="hero-stats num" role="group" aria-label="Coverage breakdown">
            <button
              type="button"
              class={`hero-stat hero-stat-tts${mapMode === "stt" ? " is-dim" : ""}${mapMode === "tts" ? " is-focus" : ""}`}
              aria-pressed={mapMode === "tts"}
              onClick={() => setMapMode(mapMode === "tts" ? "both" : "tts")}
            >
              <span class="hero-stat-label">
                <Dot modality="tts" />
                Text to Speech
              </span>
              <span class="hero-stat-row">
                <strong class="hero-stat-val">
                  <CountUp to={tts * 100} decimals={1} suffix="%" />
                </strong>
                <span class="hero-stat-meta">
                  {district === null
                    ? `${national.tts.coveredLanguageCount} of ${langTotal} languages`
                    : `${signedPts(tts - national.tts.proportion)} vs Nepal`}
                </span>
              </span>
            </button>
            <button
              type="button"
              class={`hero-stat hero-stat-stt${mapMode === "tts" ? " is-dim" : ""}${mapMode === "stt" ? " is-focus" : ""}`}
              aria-pressed={mapMode === "stt"}
              onClick={() => setMapMode(mapMode === "stt" ? "both" : "stt")}
            >
              <span class="hero-stat-label">
                <Dot modality="stt" />
                Speech Recognition
              </span>
              <span class="hero-stat-row">
                <strong class="hero-stat-val">
                  <CountUp to={stt * 100} decimals={1} suffix="%" />
                </strong>
                <span class="hero-stat-meta">
                  {district === null
                    ? `${national.stt.coveredLanguageCount} of ${langTotal} languages`
                    : `${signedPts(stt - national.stt.proportion)} vs Nepal`}
                </span>
              </span>
            </button>
            <div class="hero-stat hero-stat-silent">
              <span class="hero-stat-label">
                <span class="dot is-off" aria-hidden="true" />
                Silent
              </span>
              <span class="hero-stat-row">
                <strong class="hero-stat-val">
                  <CountUp to={(1 - headlineShare) * 100} decimals={1} suffix="%" />
                </strong>
                <span class="hero-stat-meta">
                  {unstated >= 0.01
                    ? `incl. ${formatPct(unstated)} not stated`
                    : mapMode === "both"
                      ? "no speech model"
                      : mapMode === "tts"
                        ? "no TTS voice"
                        : "no STT model"}
                </span>
              </span>
            </div>
          </div>
          <p class="filter-note">
            {filter === "nepal_lab"
              ? "Nepali Labs: Sakhiya, Shrota, Ampixa, Naamche, HimalayaAI, KU ILPRL, AI Lab & more."
              : "Global Open: Nepali Labs plus Meta MMS, AI4Bharat, Bodhan AI, OpenAI Whisper & ARTPARK-IISc."}
          </p>
        </section>

        {/* The atlas: same canvas, hairlines only */}
        <section id="atlas-map" class="atlas-map shell" aria-label="Speech coverage map">
          <div class="scope-bar">
            <div class="scope">
              {district === null ? (
                <>
                  <h2 class="scope-name">All Nepal</h2>
                  <span class="scope-meta">77 districts · 7 provinces</span>
                </>
              ) : (
                <>
                  <button type="button" class="back-link" onClick={() => select(null)}>
                    <ArrowLeftIcon />
                    All Nepal
                  </button>
                  <h2 class="scope-name">{district.name}</h2>
                  <span class="scope-meta">
                    {PROVINCES[district.province]} Province · HQ {titleCase(district.hq)}
                  </span>
                </>
              )}
            </div>
            <div class="scope-tools">
              <div class="mode-switch" data-mode={mapMode}>
                <GlidePillTabs options={MODE_OPTIONS} value={mapMode} onChange={setMapMode} ariaLabel="Map modality" />
              </div>
              <div class="picker">
                <label for="district-select">District</label>
                <span class="select-wrap">
                  <select
                    id="district-select"
                    name="district"
                    value={slug ?? ""}
                    onChange={(e) => select(e.currentTarget.value === "" ? null : e.currentTarget.value)}
                  >
                    <option value="">All Nepal</option>
                    {alphabetical.map((d) => (
                      <option key={d.slug} value={d.slug}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                  <ChevronIcon />
                </span>
              </div>
            </div>
          </div>

          <div class="map-wrap" ref={mapWrapRef} onMouseMove={moveTooltip} onMouseLeave={() => setHoverSlug(null)}>
            <svg
              class="map"
              viewBox={map.viewBox}
              width={map.width}
              height={map.height}
              role="group"
              aria-label="Map of Nepal's 77 districts, shaded by speech model coverage. Arrow keys move between districts."
            >
              <defs>
                <pattern id="hatch-ink" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <line x1="0" y1="0" x2="0" y2="6" stroke="#111110" stroke-width="1.1" />
                </pattern>
              </defs>
              {map.districts.map((g) => {
                const rec = districtsBySlug.get(g.slug);
                const c = districtCoverage.get(g.slug);
                const paint = c === undefined ? { fill: hex(SILENT), hatch: 0.3 } : districtPaint(c, mapMode);
                const name = rec?.name ?? g.slug;
                return (
                  <g key={g.slug}>
                    <path
                      id={`d-${g.slug}`}
                      class={g.slug === slug ? "district is-selected" : "district"}
                      d={g.d}
                      style={{ fill: paint.fill }}
                      data-district-slug={g.slug}
                      data-district-id={g.id}
                      role="button"
                      tabIndex={g.slug === (focusSlug ?? slug ?? map.districts[0]?.slug) ? 0 : -1}
                      aria-label={`${name}: ${c === undefined ? "" : pctLabel(c)} covered`}
                      aria-pressed={g.slug === slug}
                      onClick={() => select(g.slug)}
                      onKeyDown={(e) => onDistrictKey(e, g)}
                      onFocus={(e) => focusDistrict(g.slug, e.currentTarget)}
                      onBlur={() => setHoverSlug(null)}
                      onMouseEnter={() => setHoverSlug(g.slug)}
                    />
                    <path class="district-hatch" d={g.d} style={{ opacity: paint.hatch }} aria-hidden="true" />
                  </g>
                );
              })}
              {hoverGeo !== null && <path d={hoverGeo.d} class="district-hover" aria-hidden="true" />}
              {selectedGeo !== null && <path d={selectedGeo.d} class="district-outline" aria-hidden="true" />}
            </svg>
            <div class="tooltip" ref={tooltipRef} hidden={hovered === null} aria-hidden="true">
              {hovered !== null && hoveredCoverage !== null && (
                <>
                  <span class="tip-head">
                    <strong>{hovered.name}</strong>
                    {mapMode !== "both" && <span class="num">{formatPct(modeShare(hoveredCoverage, mapMode))}</span>}
                  </span>
                  {mapMode === "both" &&
                    MODALITIES.map((m) => (
                      <span key={m} class="tip-row">
                        <Dot modality={m} />
                        <span>{MODALITY_NAME[m]}</span>
                        <span class="num">
                          {formatPct(m === "tts" ? hoveredCoverage.ttsProportion : hoveredCoverage.sttProportion)}
                        </span>
                      </span>
                    ))}
                  <span class="tip-meta">
                    {PROVINCES[hovered.province]} Province
                    {mapMode !== "both" && ` · ${MODALITY_NAME[mapMode]}`}
                  </span>
                  {hoveredSilent !== null && (
                    <span class="tip-silent">
                      Top silent: {shortName(languages.get(hoveredSilent.languageId), hoveredSilent.languageId)}{" "}
                      <span class="num">{formatPct(hoveredSilent.proportion)}</span>
                    </span>
                  )}
                </>
              )}
            </div>
          </div>

          <div class="map-foot">
            {mapMode === "both" ? (
              <figure class="legend legend-both" aria-label="Legend: which modality covers more residents">
                {BOTH_KEY.map(([label, color]) => (
                  <span key={label} class="key">
                    <i class={color === "" ? "chip is-silent" : "chip"} style={color === "" ? undefined : { background: color }} />
                    {label}
                  </span>
                ))}
              </figure>
            ) : (
              <figure
                class="legend"
                aria-label={`Legend: share of residents whose mother tongue has a ${MODALITY_NAME[mapMode]} model`}
              >
                <span class="legend-end">Silent</span>
                <span class="legend-scale">
                  <span class="legend-ramp" aria-hidden="true">
                    {RAMP.map((i) => (
                      <i
                        key={i}
                        class={i === 0 ? "chip is-silent" : "chip"}
                        style={{ background: i === 0 ? undefined : hex(lerp(SILENT, mapMode === "tts" ? CRIMSON : BLUE, strength(i))) }}
                      />
                    ))}
                  </span>
                  <span class="legend-ticks num">
                    {LEGEND_TICKS.map((t) => (
                      <span key={t} style={{ left: `${t}%` }}>
                        {t}%
                      </span>
                    ))}
                  </span>
                </span>
                <span class="legend-end">{mapMode.toUpperCase()}</span>
              </figure>
            )}
            <p class="credit-line">Nepal 2020 official 77-district boundary · Census 2021</p>
          </div>
        </section>

        {/* Ledger and context rail: right below the map so district clicks lead directly to its languages */}
        <section class="detail-room" aria-label="Language detail">
          <div class="detail shell">
            <div class="detail-main">
              <div class="ledger-block">
                <div class="section-head">
                  <h2>Mother tongues of {scopeName}</h2>
                  <p class="section-note num">
                    {districtLangs.length} languages · <Dot modality="tts" /> {ttsCount} TTS · <Dot modality="stt" />{" "}
                    {sttCount} STT
                  </p>
                </div>
                <LanguageTable
                  key={`${slug ?? "all"}-${filter}`}
                  rows={districtLangs}
                  models={atlas.models}
                  filter={filter}
                  defaultTab={mapMode === "stt" ? "stt" : "tts"}
                  player={player}
                  onContribute={onContribute}
                />
                {unstated >= 0.01 && (
                  <p class="lang-scroll-hint num">
                    The census data gives no mother tongue for {formatPct(unstated)} of {scopeName}. They count as
                    silent here because no language is known.
                  </p>
                )}
              </div>
            </div>
            <aside class="rail">
              {district === null || scopeCoverage === null ? (
                <NationalRail
                  districts={alphabetical}
                  coverage={districtCoverage}
                  mode={mapMode}
                  languages={languages}
                  topSilent={topSilentNational}
                  exampleDate={lastUpdated}
                  onSelect={select}
                  onContribute={onContribute}
                />
              ) : (
                <DistrictRail
                  key={district.slug}
                  district={district}
                  coverage={scopeCoverage}
                  national={{ tts: national.tts.proportion, stt: national.stt.proportion }}
                  mode={mapMode}
                  languages={languages}
                  filter={filter}
                  shareUrl={`${siteUrl.replace(/\/+$/, "")}/${district.slug}`}
                  onReset={() => select(null)}
                  onContribute={onContribute}
                />
              )}
            </aside>
          </div>
        </section>

        {/* Pitch-black gallery: voices that speak, then models that listen */}
        <VoiceRoom key={filter} languages={byRank} models={atlas.models} filter={filter} player={player} />

        {/* Village landscape with the invitation card */}
        <section class="exhibit" aria-labelledby="invite-title">
          <VillageLandscape />
          <div class="notch">
            <h2 id="invite-title">
              <span class="num">{atlas.officialCensusMotherTonguesCount}</span> mother tongues, one homeland.
            </h2>
            <p>One pull request to data/models.json turns a silent district crimson or blue.</p>
            <a class="pill pill-paper" href={MODELS_FILE_URL} rel="noopener" target="_blank">
              Contribute a Model
            </a>
            <p class="notch-foot" aria-hidden="true">
              Rural Nepal · Census 2021
            </p>
          </div>
        </section>
      </main>

      <footer id="sources" class="sources" ref={sourcesRef}>
        <div class="shell">
          <h2>Sources &amp; Method</h2>
          <div class="sources-grid">
            <div>
              <h3>Data</h3>
              <ul>
                <li>
                  <a href="https://nsonepal.gov.np/">National Statistics Office</a>, Census 2021 mother tongues:{" "}
                  {atlas.officialCensusMotherTonguesCount} languages,{" "}
                  <span class="num">{atlas.nationalCensusPopulation2021.toLocaleString("en-US")}</span> people.
                </li>
                <li>
                  <a href="https://data.humdata.org/dataset/nepal-languages">CLEAR Global / HDX</a>, language shares by
                  district (CC BY-SA).
                </li>
                <li>
                  <a href="https://github.com/l3lackcurtains/nepali-geo-pro-max">nepali-geo-pro-max</a>, Nepal 2020
                  official 77-district boundary (Chuche).
                </li>
              </ul>
            </div>
            <div>
              <h3>Credits</h3>
              <p>
                <span class="num">{atlas.models.length}</span> models from{" "}
                <span class="num">{new Set(atlas.models.map((m) => m.lab)).size}</span> labs and independent authors.
                Each one is credited by name, along with the datasets, base models, typefaces and tools behind this
                site.
              </p>
              <a class="pill pill-ghost pill-sm sources-more" href="/credits">
                All sources &amp; credits
                <ArrowRightIcon />
              </a>
            </div>
            <div>
              <h3>Method</h3>
              <p>
                A district counts as covered for the share of its people whose mother tongue has at least one
                verified model — counted separately for Text to Speech and Speech Recognition. Each language is
                counted once, however many labs support it. National figures come from national totals, not an
                average of districts.
              </p>
              <p class="muted">
                Census mother tongue is not the same as daily speech or fluency. Variety-level checkpoints (such as
                Eastern Tamang, Dangaura Tharu, Eastern Magar, and Western Parbate Kham) map to their Census 2021
                parent rows, and upstream HDX uses code <code>bang1341</code> for the census Bangla row.
              </p>
            </div>
          </div>
          <p class="colophon">
            <span>
              <span class="notranslate">boliatlas</span> · Open data, open source · {namedLanguageCount}{" "}
              languages mapped across 77 districts · Last updated{" "}
              <time class="num" dateTime={lastUpdated}>
                {formatDay(lastUpdated)}
              </time>
            </span>
            <a href={REPO_URL} rel="noopener" target="_blank">
              GitHub
            </a>
          </p>
        </div>
      </footer>
      <button
        type="button"
        class={showScrollTop ? "scroll-top is-visible" : "scroll-top"}
        aria-label="Scroll back to top"
        tabIndex={showScrollTop ? 0 : -1}
        aria-hidden={!showScrollTop}
        onClick={scrollToTop}
      >
        <ArrowUpIcon />
      </button>
      {contributeAnim.mounted && lastContributeRef.current !== null && (
        <ContributeModal
          key={lastContributeRef.current.lang.id + lastContributeRef.current.modality}
          lang={lastContributeRef.current.lang}
          initialModality={lastContributeRef.current.modality}
          state={contributeAnim.state}
          onClose={() => setContribute(null)}
        />
      )}
    </div>
  );
}

/* ───────────── Audio controls ───────────── */

function clipView(model: VoiceModelEntry, audio: AudioSnapshot) {
  const active = audio.clipId === model.id;
  const state = active ? audio.state : "idle";
  const fallback = model.sample === null ? 0 : model.sample.durationMs / 1000;
  const duration = active && audio.duration > 0 ? audio.duration : fallback;
  const current = active ? audio.currentTime : 0;
  const running = state === "playing" || state === "loading";
  return { active, state, duration, current, running, progress: duration > 0 ? Math.min(1, current / duration) : 0 };
}

/** Full player: round play/pause, seekable progress track, tabular time. */
function ClipPlayer(props: { model: VoiceModelEntry; player: Player }): JSX.Element {
  const { model, player } = props;
  const v = clipView(model, player.audio);
  return (
    <div class="clip" data-state={v.state}>
      <button
        type="button"
        class={`play is-${v.state}`}
        aria-label={v.running ? `Pause ${model.name} sample` : `Play ${model.name} sample`}
        aria-pressed={v.running}
        onClick={() => player.onToggle(model)}
      >
        {v.running ? <PauseIcon /> : <PlayIcon />}
      </button>
      <input
        class="seek"
        type="range"
        min={0}
        max={1000}
        step={1}
        value={Math.round(v.progress * 1000)}
        disabled={!v.active || v.state === "error"}
        aria-label={`Seek ${model.name} sample`}
        aria-valuetext={`${clock(v.current)} of ${clock(Math.round(v.duration))}`}
        style={{ "--p": `${(v.progress * 100).toFixed(2)}%` }}
        onInput={(e) => player.onSeek(model, Number(e.currentTarget.value) / 1000)}
      />
      <span class="clip-time num" aria-hidden="true">
        {clock(v.current)} / {clock(Math.round(v.duration))}
      </span>
    </div>
  );
}

/** Compact row action: pill button with icon and clip length. */
function RowPlay(props: { model: VoiceModelEntry; player: Player }): JSX.Element {
  const { model, player } = props;
  const v = clipView(model, player.audio);
  return (
    <button
      type="button"
      class="row-play"
      data-state={v.state}
      aria-label={v.running ? `Pause ${model.name} sample` : `Play ${model.name} sample, ${clock(Math.round(v.duration))}`}
      aria-pressed={v.running}
      onClick={() => player.onToggle(model)}
      style={{ "--p": `${(v.progress * 100).toFixed(2)}%` }}
    >
      {v.running ? <PauseIcon /> : <PlayIcon />}
      <span class="num" aria-hidden="true">{v.active && v.state !== "error" ? clock(v.current) : clock(Math.round(v.duration))}</span>
    </button>
  );
}

/** Hero action: quiet pill that plays the lead clip without the full scrubber. */
function HeroListen(props: { model: VoiceModelEntry; label: string; player: Player }): JSX.Element {
  const { model, label, player } = props;
  const v = clipView(model, player.audio);
  const time = v.active && v.state !== "error" ? clock(v.current) : clock(Math.round(v.duration));
  return (
    <button
      type="button"
      class="pill pill-ghost hero-listen"
      data-state={v.state}
      aria-pressed={v.running}
      onClick={() => player.onToggle(model)}
    >
      {v.running ? <PauseIcon /> : <PlayIcon />}
      <span role="status">
        {v.state === "error" ? (
          "Clip did not load, try again"
        ) : (
          <>
            {v.running ? "Pause" : "Listen to"} {label}{" "}
            <span class="num" aria-hidden="true">
              · {time}
            </span>
          </>
        )}
      </span>
    </button>
  );
}

function ModelLink(props: { model: VoiceModelEntry; showPage?: boolean; compactPage?: boolean }): JSX.Element {
  const { model, showPage = false, compactPage = false } = props;
  const demoHref = model.demoUrl;
  const primaryHref = demoHref ?? model.modelUrl;
  const label = demoHref !== undefined ? "Live demo" : "Model page";
  const pageHref = demoHref !== undefined ? (model.modelUrl !== demoHref ? model.modelUrl : model.labUrl) : undefined;
  const hasSeparatePage = showPage && pageHref !== undefined && pageHref !== primaryHref;
  const primary = (
    <a
      class="model-link"
      href={primaryHref}
      rel="noopener"
      target="_blank"
      aria-label={`${model.name} ${label.toLowerCase()} (opens in new tab)`}
    >
      {label}
      <ArrowRightIcon />
    </a>
  );
  if (!hasSeparatePage) return primary;
  const pageLabel = compactPage ? "Model" : "Model page";
  return (
    <span class="model-links">
      {primary}
      <a
        class="model-link is-secondary"
        href={pageHref}
        rel="noopener"
        target="_blank"
        aria-label={`${model.name} model page on ${model.lab} (opens in new tab)`}
      >
        {pageLabel}
        <ArrowRightIcon />
      </a>
    </span>
  );
}

function ModelAction(props: {
  model: VoiceModelEntry;
  player: Player;
  showPage?: boolean;
  compactPage?: boolean;
}): JSX.Element {
  return props.model.sample === null ? (
    <ModelLink
      model={props.model}
      showPage={props.showPage ?? false}
      compactPage={props.compactPage ?? false}
    />
  ) : (
    <RowPlay model={props.model} player={props.player} />
  );
}

function NowPlaying(props: { model: VoiceModelEntry; audio: AudioSnapshot }): JSX.Element | null {
  const { model, audio } = props;
  if (model.sample === null || audio.clipId !== model.id) return null;
  if (audio.state === "error") {
    return (
      <p class="now-playing is-error" role="status">
        This clip could not load. Press play to try again.
      </p>
    );
  }
  const s = model.sample;
  return (
    <div class="now-playing">
      <VolumeIcon />
      <div>
        <p class="transcript" lang="ne">
          {s.text}
        </p>
        {s.glossEn !== undefined && <p class="gloss">{s.glossEn}</p>}
        <p class="clip-credit">{s.kind === "human" ? s.speakerCredit : s.credit}</p>
      </div>
    </div>
  );
}

function ModelList(props: { models: readonly VoiceModelEntry[]; player: Player }): JSX.Element {
  return (
    <ul class="model-list">
      {props.models.map((m, idx) => (
        <li key={m.id} class="model-row" style={{ "--i": idx }}>
          <span class="model-id">
            <span class="model-name">{m.name}</span>
            <a class="model-lab" href={m.labUrl} rel="noopener" target="_blank">
              {m.lab}
            </a>
          </span>
          <span class="model-tags">
            <span class="tag">{AVAILABILITY_LABEL[m.availability]}</span>
            <span class="tag">{m.modelLicense}</span>
          </span>
          <span class="model-action">
            {m.sample !== null && <RowPlay model={m} player={props.player} />}
            <ModelLink model={m} showPage />
          </span>
        </li>
      ))}
    </ul>
  );
}

/* ───────────── Voice gallery: two shelves in the black room ───────────── */

const VOICES_PER_PAGE = 6;

type ShelfEntry = Readonly<{
  lang: LanguageMeta;
  status: Exclude<LanguageCoverageStatus, Readonly<{ kind: "silent" }>>;
}>;
type ModalTarget = Readonly<{ langId: string; modality: ModelModality }>;

function shareText(p: number): string {
  return p < 0.001 ? "<0.1%" : formatPct(p);
}

function VoiceRoom(props: {
  languages: readonly LanguageMeta[];
  models: readonly VoiceModelEntry[];
  filter: CoverageFilter;
  player: Player;
}): JSX.Element {
  const { languages, models, filter, player } = props;
  const [modal, setModal] = useState<ModalTarget | null>(null);
  const lastModalRef = useRef<ModalTarget | null>(null);
  if (modal !== null) lastModalRef.current = modal;
  const modalAnim = useAnimatedOpen(modal !== null, 190);
  const target = modal ?? lastModalRef.current;
  const targetLang = target === null ? undefined : languages.find((l) => l.id === target.langId);

  const shelves = useMemo(
    () =>
      MODALITIES.map((modality) => ({
        modality,
        entries: languages.flatMap((lang): ShelfEntry[] => {
          const status = getLanguageCoverageStatus(models, lang.id, filter, modality);
          return status.kind === "silent" ? [] : [{ lang, status }];
        }),
      })),
    [languages, models, filter],
  );

  return (
    <section class="room-ink voices" aria-labelledby="voices-title">
      <div class="shell">
        <div class="voices-head">
          <p class="eyebrow">{filter === "nepal_lab" ? "Nepali labs" : "Nepali labs · Global open"}</p>
          <h2 id="voices-title">Verified voices</h2>
          <p class="voices-note">
            Open models that speak Nepal&apos;s mother tongues aloud, and models that listen and write them down.
          </p>
        </div>
        {shelves.map((s) => (
          <VoiceShelf
            key={s.modality}
            modality={s.modality}
            entries={s.entries}
            models={models}
            player={player}
            modalOpen={modal !== null}
            openId={modal !== null && modal.modality === s.modality ? modal.langId : null}
            onOpen={(langId) => setModal({ langId, modality: s.modality })}
          />
        ))}
      </div>
      {modalAnim.mounted && target !== null && targetLang !== undefined && (
        <ModelsModal
          key={`${target.langId}-${target.modality}`}
          lang={targetLang}
          initial={target.modality}
          models={models}
          filter={filter}
          player={player}
          state={modalAnim.state}
          onClose={() => setModal(null)}
        />
      )}
    </section>
  );
}

function VoiceShelf(props: {
  modality: ModelModality;
  entries: readonly ShelfEntry[];
  models: readonly VoiceModelEntry[];
  player: Player;
  modalOpen: boolean;
  openId: string | null;
  onOpen: (langId: string) => void;
}): JSX.Element {
  const { modality, entries, player } = props;
  const [page, setPage] = useState(0);
  const pagerRef = useRef<HTMLDivElement>(null);
  const pages: (readonly ShelfEntry[])[] = [];
  for (let i = 0; i < entries.length; i += VOICES_PER_PAGE) pages.push(entries.slice(i, i + VOICES_PER_PAGE));
  const totalPages = Math.max(1, pages.length);
  const safePage = Math.min(page, totalPages - 1);
  const rangeStart = entries.length === 0 ? 0 : safePage * VOICES_PER_PAGE + 1;
  const rangeEnd = Math.min(entries.length, (safePage + 1) * VOICES_PER_PAGE);
  // The arrow that was pressed disappears on the first and last page, so focus moves to the one that is left.
  const turnTo = (next: number): void => {
    setPage(next);
    window.requestAnimationFrame(() => {
      const pager = pagerRef.current;
      if (pager !== null && !pager.contains(document.activeElement)) pager.querySelector("button")?.focus();
    });
  };
  const share = entries.reduce((sum, e) => sum + e.lang.nationalProportion, 0);
  const modelCount = new Set(entries.flatMap((e) => e.status.models.map((m) => m.id))).size;
  const titleId = `shelf-${modality}-title`;
  const word = modality === "tts" ? "voices" : "recognizers";

  const playingModel = props.models.find((m) => m.id === player.audio.clipId) ?? null;
  const live = (langId: string): boolean =>
    playingModel !== null &&
    playingModel.modality === modality &&
    player.audio.state !== "idle" &&
    playingModel.censusLanguageIds.includes(langId);
  const stageModelRef = useRef<VoiceModelEntry | null>(null);
  const isStageActive =
    modality === "tts" && playingModel !== null && !props.modalOpen && entries.some((e) => live(e.lang.id));
  if (isStageActive) stageModelRef.current = playingModel;
  const stageModel = isStageActive ? playingModel : stageModelRef.current;
  const stageView = stageModel !== null ? clipView(stageModel, player.audio) : null;

  return (
    <section class={`shelf shelf-${modality}`} aria-labelledby={titleId}>
      <div class="shelf-head">
        <div>
          <h3 id={titleId} class="shelf-title">
            <Dot modality={modality} />
            {MODALITY_NAME[modality]} ({modality.toUpperCase()})
          </h3>
          <p class="shelf-meta num">
            {entries.length} languages · {modelCount} models · spoken by {formatPct(share)} of Nepal
          </p>
        </div>
        {totalPages > 1 && (
          <div class="voices-pager" ref={pagerRef} role="group" aria-label={`Browse ${MODALITY_NAME[modality]} languages`}>
            {safePage > 0 && (
              <button
                type="button"
                class="pager-btn pager-prev"
                aria-label={`Previous 6 ${word}`}
                onClick={() => turnTo(safePage - 1)}
              >
                <ArrowLeftIcon />
              </button>
            )}
            <span class="voices-range num" aria-live="polite">
              {rangeStart}–{rangeEnd} of {entries.length}
            </span>
            {safePage < totalPages - 1 && (
              <button
                type="button"
                class="pager-btn pager-next"
                aria-label={`Next 6 ${word}`}
                onClick={() => turnTo(safePage + 1)}
              >
                <ArrowRightIcon />
              </button>
            )}
          </div>
        )}
      </div>

      {modality === "tts" && (
        <div class={isStageActive ? "voice-stage is-open" : "voice-stage"} aria-live="polite">
          <div class="voice-stage-inner">
            {stageModel !== null && stageView !== null && stageModel.sample !== null && (
              <div class="stage-card">
                <div class="stage-bar">
                  <div class="stage-status">
                    <Equalizer active={stageView.state === "playing"} />
                    <span class="eyebrow">
                      {stageView.state === "error"
                        ? "Playback error"
                        : stageView.state === "paused"
                          ? "Paused"
                          : stageView.state === "loading"
                            ? "Loading clip"
                            : "Now playing"}
                    </span>
                    <span class="stage-model">{creditLine(stageModel)}</span>
                  </div>
                  <div class="stage-controls">
                    <span class="stage-progress" aria-hidden="true">
                      <span style={{ width: `${(stageView.progress * 100).toFixed(2)}%` }} />
                    </span>
                    <span class="clip-time num">
                      {clock(stageView.current)} / {clock(Math.round(stageView.duration))}
                    </span>
                    <button
                      type="button"
                      class="pill pill-paper pill-sm stage-toggle"
                      aria-label={stageView.running ? `Pause ${stageModel.name}` : `Resume ${stageModel.name}`}
                      onClick={() => player.onToggle(stageModel)}
                    >
                      {stageView.running ? <PauseIcon /> : <PlayIcon />}
                      <span>{stageView.running ? "Pause" : "Resume"}</span>
                    </button>
                    <button
                      type="button"
                      class="icon-close icon-close-dark"
                      aria-label="Stop playback"
                      onClick={() => player.onStop()}
                    >
                      <CloseIcon />
                    </button>
                  </div>
                </div>
                {stageView.state === "error" ? (
                  <p class="stage-error" role="status">
                    This clip could not load. Press play to try again.
                  </p>
                ) : (
                  <div class="stage-copy">
                    <p class="transcript" lang="ne">
                      {stageModel.sample.text}
                    </p>
                    {stageModel.sample.glossEn !== undefined && <p class="gloss">{stageModel.sample.glossEn}</p>}
                    <p class="clip-credit">
                      {stageModel.sample.kind === "human" ? stageModel.sample.speakerCredit : stageModel.sample.credit}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <div class="voice-viewport">
        <div class="voice-track" style={{ "--page": safePage }}>
          {pages.map((group, pageIdx) => (
            <ul key={pageIdx} class="voice-grid" inert={pageIdx !== safePage}>
              {group.map(({ lang, status }) => {
                const lead = status.kind === "playable" ? status.playableModels[0] : status.models[0];
                if (lead === undefined) return null;
                const isOpen = props.openId === lang.id;
                const cleared = status.kind === "playable";
                const isCardActive = live(lang.id);
                const isCardRunning =
                  isCardActive && (player.audio.state === "playing" || player.audio.state === "loading");
                const labs = [...new Set(status.models.map((m) => m.lab))];
                return (
                  <li
                    key={lang.id}
                    class={["voice", isOpen ? "is-open" : "", isCardActive ? "is-playing" : ""].filter(Boolean).join(" ")}
                  >
                    <div class="voice-top">
                      <span class="voice-native">{nativeOf(lang)}</span>
                      {isCardActive && (
                        <span class="voice-live">
                          <Equalizer active={isCardRunning} />
                          <span>{isCardRunning ? "Playing" : "Paused"}</span>
                        </span>
                      )}
                    </div>
                    <h4 class="voice-name">{splitName(lang).main}</h4>
                    <p class="voice-meta">
                      <span class="num">{shareText(lang.nationalProportion)}</span> of Nepal ·{" "}
                      {cleared || modality === "stt" ? creditLine(lead) : labs.join(", ")}
                    </p>
                    <p class="voice-tags">
                      Verified · {AVAILABILITY_LABEL[lead.availability]}
                      {modality === "stt" ? " · Speech recognition" : cleared ? "" : " · Audio pending"}
                    </p>
                    <div class="voice-action">
                      {cleared ? <ClipPlayer model={lead} player={player} /> : <ModelLink model={lead} showPage />}
                      {status.models.length > 1 && (
                        <button
                          type="button"
                          class="voice-all"
                          aria-haspopup="dialog"
                          aria-expanded={isOpen}
                          onClick={() => props.onOpen(lang.id)}
                        >
                          All {status.models.length} models
                          <ArrowRightIcon />
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          ))}
        </div>
      </div>
    </section>
  );
}

function ModelsModal(props: {
  lang: LanguageMeta;
  initial: ModelModality;
  models: readonly VoiceModelEntry[];
  filter: CoverageFilter;
  player: Player;
  state: "open" | "closing";
  onClose: () => void;
}): JSX.Element {
  const { lang, models, player, onClose } = props;
  const [tab, setTab] = useState<ModelModality>(props.initial);
  const dual = getDualLanguageStatus(models, lang.id, props.filter);
  const lists: Record<ModelModality, readonly VoiceModelEntry[]> = {
    tts: dual.tts.kind === "silent" ? [] : dual.tts.models,
    stt: dual.stt.kind === "silent" ? [] : dual.stt.models,
  };
  const shown = lists[tab];
  const options = MODALITIES.map((m) => ({ key: m, label: `${m.toUpperCase()} (${lists[m].length})`, title: MODALITY_NAME[m] }));
  const playingModel = models.find((m) => m.id === player.audio.clipId) ?? null;
  const modalPlaying =
    tab === "tts" &&
    playingModel !== null &&
    player.audio.state !== "idle" &&
    playingModel.censusLanguageIds.includes(lang.id);

  const dialogRef = useDialog(props.state, onClose);

  return (
    <div
      class="modal-backdrop"
      data-state={props.state}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        class="modal modal-dark"
        data-state={props.state}
        role="dialog"
        aria-modal="true"
        aria-labelledby="models-modal-title"
      >
        <div class="modal-head">
          <div>
            <p class="eyebrow">
              {lists.tts.length + lists.stt.length} verified models ·{" "}
              <span class="num">{shareText(lang.nationalProportion)}</span> of Nepal
            </p>
            <h3 id="models-modal-title" class="modal-title">
              {splitName(lang).main}
              {nativeOf(lang) !== "" && <span class="modal-native">{nativeOf(lang)}</span>}
            </h3>
          </div>
          <button type="button" class="icon-close icon-close-dark" aria-label="Close models dialog" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <div class="modal-body">
          <div class="modal-tabs" data-mode={tab}>
            <GlidePillTabs options={options} value={tab} onChange={setTab} ariaLabel="Model type" />
          </div>
          {shown.length > 0 ? (
            <ModelList key={tab} models={shown} player={player} />
          ) : (
            <p class="modal-empty">
              No verified {MODALITY_NAME[tab]} model for {splitName(lang).main} yet.
            </p>
          )}
          <div class={modalPlaying ? "modal-playing-wrap is-open" : "modal-playing-wrap"}>
            <div class="modal-playing-inner">
              {modalPlaying && playingModel !== null && (
                <div class="modal-playing">
                  <NowPlaying model={playingModel} audio={player.audio} />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function creditLine(model: VoiceModelEntry): string {
  return model.name === model.lab ? model.lab : `${model.name} · ${model.lab}`;
}

/* ───────────── Language table ───────────── */

function LanguageTable(props: {
  rows: readonly ScopedRow[];
  models: readonly VoiceModelEntry[];
  filter: CoverageFilter;
  defaultTab: ModelModality;
  player: Player;
  onContribute: OnContribute;
}): JSX.Element {
  const scrollable = props.rows.length > COLLAPSED_ROWS;
  const [atEnd, setAtEnd] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const max = props.rows.reduce((m, r) => Math.max(m, r.proportion), 0) || 1;

  function syncEnd(el: HTMLElement): void {
    const ended = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
    setAtEnd((prev) => (prev === ended ? prev : ended));
  }

  useEffect(() => {
    const el = scrollRef.current;
    if (!scrollable || el === null) return;
    syncEnd(el);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => syncEnd(el));
    observer.observe(el);
    return () => observer.disconnect();
  }, [scrollable, props.rows.length]);

  return (
    <div class={scrollable ? "lang-table is-scrollable" : "lang-table"}>
      <div class="lang-head" aria-hidden="true">
        <span>Language</span>
        <span class="col-num">Share</span>
        <span class="col-bar">Distribution</span>
        <span class="col-status">Model status</span>
      </div>
      <div class="lang-scroll-wrap" data-fade={scrollable && !atEnd ? "true" : undefined}>
        <div
          ref={scrollRef}
          class={scrollable ? "lang-scroll is-scrollable" : "lang-scroll"}
          tabIndex={scrollable ? 0 : undefined}
          role={scrollable ? "region" : undefined}
          aria-label={scrollable ? `All ${props.rows.length} mother tongues` : undefined}
          onScroll={scrollable ? (e) => syncEnd(e.currentTarget as HTMLElement) : undefined}
        >
          <ol class="lang-list">
            {props.rows.map(({ lang, proportion }) => (
              <LanguageRow
                key={lang.id}
                lang={lang}
                proportion={proportion}
                scale={max}
                dual={getDualLanguageStatus(props.models, lang.id, props.filter)}
                defaultTab={props.defaultTab}
                player={props.player}
                onContribute={props.onContribute}
              />
            ))}
          </ol>
        </div>
      </div>
      {scrollable && (
        <p class="lang-scroll-hint num">
          Scroll inside the list for all {props.rows.length} languages
        </p>
      )}
    </div>
  );
}

function LanguageRow(props: {
  lang: LanguageMeta;
  proportion: number;
  scale: number;
  dual: Readonly<Record<ModelModality, LanguageCoverageStatus>>;
  defaultTab: ModelModality;
  player: Player;
  onContribute: OnContribute;
}): JSX.Element {
  const { lang, proportion, scale, dual, player } = props;
  // A row's own pick holds until the map's modality changes the default for every row.
  const [pick, setPick] = useState<Readonly<{ base: ModelModality; tab: ModelModality }> | null>(null);
  const [open, setOpen] = useState(false);
  const drawer = useDrawerState(open, 260);
  const tab = pick !== null && pick.base === props.defaultTab ? pick.tab : props.defaultTab;
  const status = dual[tab];
  const models = status.kind === "silent" ? [] : status.models;
  const lead = status.kind === "playable" ? status.playableModels[0] : models[0];
  const name = splitName(lang);
  const native = nativeOf(lang);
  const rowId = `models-${lang.id}-${tab}`;
  const code = tab.toUpperCase();
  const isPlayingHere = lead?.sample != null && player.audio.clipId === lead.id && player.audio.state !== "idle";
  const playingDrawer = useDrawerState(isPlayingHere, 220);

  return (
    <li class={`lang ${lead === undefined ? "is-silent" : "is-covered"}`} data-tab={tab}>
      <div class="lang-row">
        <span class="lang-cell">
          <span class="lang-name">{name.main}</span>
          {(native !== "" || name.qualifier !== null) && (
            <span class="lang-sub">
              {native !== "" && <span class="lang-native">{native}</span>}
              {native !== "" && name.qualifier !== null && <span aria-hidden="true"> · </span>}
              {name.qualifier}
            </span>
          )}
        </span>
        <span class="lang-pct num col-num">{formatPct(proportion)}</span>
        <span class="lang-bar col-bar" aria-hidden="true">
          <span style={{ width: `${Math.max(1, (proportion / scale) * 100)}%` }} />
        </span>
        <span class="lang-status col-status">
          <span class="row-tabs" role="group" aria-label={`${name.main} model type`}>
            {MODALITIES.map((m) => (
              <button
                key={m}
                type="button"
                class="row-tab"
                aria-pressed={tab === m}
                aria-label={`${m.toUpperCase()}: ${name.main} ${MODALITY_NAME[m]}${dual[m].kind === "silent" ? " (missing)" : " (verified)"}`}
                onClick={() => {
                  if (m !== tab && isPlayingHere) player.onStop();
                  setPick({ base: props.defaultTab, tab: m });
                  setOpen(false);
                }}
              >
                <Dot modality={m} off={dual[m].kind === "silent"} />
                {m.toUpperCase()}
              </button>
            ))}
          </span>
          <span key={tab} class="row-action">
            {lead === undefined ? (
              <button
                type="button"
                class="no-voice-btn"
                aria-haspopup="dialog"
                aria-label={`Add ${code} for ${name.main} — build pull request entry`}
                onClick={() => props.onContribute(lang, tab)}
              >
                <span>Add {code}</span>
                <PlusIcon />
              </button>
            ) : (
              <>
                <ModelAction model={lead} player={player} showPage={models.length === 1} compactPage />
                {models.length > 1 && (
                  <button
                    type="button"
                    class="row-more"
                    aria-expanded={open}
                    aria-controls={rowId}
                    aria-label={`${open ? "Hide" : "Show"} all ${models.length} ${name.main} ${code} models`}
                    onClick={() => setOpen(!open)}
                  >
                    <span class="num">{models.length}</span>
                    <ChevronIcon />
                  </button>
                )}
              </>
            )}
          </span>
        </span>
      </div>
      {playingDrawer.mounted && lead !== undefined && (
        <div class="row-drawer" data-state={playingDrawer.expanded ? "open" : "closing"}>
          <div class="row-drawer-inner">
            <div class="row-detail">
              <NowPlaying model={lead} audio={player.audio} />
            </div>
          </div>
        </div>
      )}
      {drawer.mounted && models.length > 1 && (
        <div class="row-drawer" id={rowId} data-state={drawer.expanded ? "open" : "closing"}>
          <div class="row-drawer-inner">
            <div class="row-detail">
              <ModelList models={models} player={player} />
            </div>
          </div>
        </div>
      )}
    </li>
  );
}

/* ───────────── Context rail ───────────── */

function NationalRail(props: {
  districts: readonly DistrictRecord[];
  coverage: ReadonlyMap<string, DualCov>;
  mode: MapModalityMode;
  languages: ReadonlyMap<string, LanguageMeta>;
  topSilent: LanguageMeta | null;
  exampleDate: string;
  onSelect: (slug: string) => void;
  onContribute: OnContribute;
}): JSX.Element {
  const { mode } = props;
  const { result, copy } = useCopy();
  const pct = (d: DistrictRecord): number => {
    const c = props.coverage.get(d.slug);
    return c === undefined ? 0 : modeShare(c, mode);
  };
  const silent = [...props.districts].sort((a, b) => pct(a) - pct(b)).slice(0, 6);
  const sampleLang = props.topSilent;
  const sampleName = sampleLang !== null ? splitName(sampleLang).main : "Bhojpuri";
  const sampleId = sampleLang?.id ?? "bhoj1244";
  const sampleSlug = slugifyId(sampleName);
  const modality: ModelModality = mode === "stt" ? "stt" : "tts";
  const suffix = modality === "tts" ? "TTS" : "ASR";
  const sampleJson = JSON.stringify(
    buildModelEntry({
      name: `${sampleName} ${suffix}`,
      lab: "Your lab",
      labUrl: "https://huggingface.co/your-lab",
      modelUrl: `https://huggingface.co/your-lab/${sampleSlug}-${suffix.toLowerCase()}`,
      scope: "nepal_lab",
      modality,
      availability: "open_weight",
      status: "verified",
      censusLanguageId: sampleId,
      modelLicense: "CC BY-SA 4.0",
      verifiedAt: props.exampleDate,
    }),
    null,
    2,
  );

  return (
    <>
      <div class="card" data-mode={mode}>
        <h2>Most silent districts</h2>
        <p class="card-note">
          Lowest share of residents with {mode === "both" ? "any speech model" : `a ${MODALITY_NAME[mode]} model`}
        </p>
        <ol class="ledger">
          {silent.map((d) => {
            const c = props.coverage.get(d.slug);
            const top = c === undefined ? null : modeSilent(c, mode);
            return (
              <li key={d.slug}>
                <button type="button" class="ledger-row" onClick={() => props.onSelect(d.slug)}>
                  <span class="ledger-name">
                    <span>{d.name}</span>
                    {top !== null && (
                      <span class="ledger-tag">{shortName(props.languages.get(top.languageId), top.languageId)}</span>
                    )}
                  </span>
                  <span class="mini-bar" aria-hidden="true">
                    <span style={{ width: `${Math.max(2, pct(d) * 100)}%` }} />
                  </span>
                  <span class="ledger-pct num">{formatPct(pct(d))}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
      <div class="card">
        <h2>Add a model via pull request</h2>
        <p>
          Every verified model is one object in <code>data/models.json</code>. Click any <strong>Add TTS</strong> or{" "}
          <strong>Add STT</strong> row to pre-fill this exact schema.
        </p>
        <div class="snippet-shell">
          <div class="snippet-bar">
            <span>data/models.json</span>
            <button type="button" class="snippet-copy" onClick={() => void copy(sampleJson)}>
              {result === "copied" ? <CheckIcon /> : <CopyIcon />}
              <span aria-live="polite">
                {result === "idle" ? "Copy" : result === "copied" ? "Copied" : "Copy failed"}
              </span>
            </button>
          </div>
          <pre class="snippet" role="region" tabIndex={0} aria-label="Example entry">
            <code>{sampleJson}</code>
          </pre>
        </div>
        <div class="card-actions">
          {sampleLang !== null && (
            <button
              type="button"
              class="pill pill-ink pill-sm"
              aria-haspopup="dialog"
              onClick={() => props.onContribute(sampleLang, modality)}
            >
              <PlusIcon />
              Build PR entry
            </button>
          )}
          <a class="pill pill-ghost pill-sm" href={MODELS_FILE_URL} rel="noopener" target="_blank">
            Open models.json
            <ExternalIcon />
          </a>
        </div>
      </div>
    </>
  );
}

function DistrictRail(props: {
  district: DistrictRecord;
  coverage: DualCov;
  national: Readonly<Record<ModelModality, number>>;
  mode: MapModalityMode;
  languages: ReadonlyMap<string, LanguageMeta>;
  filter: CoverageFilter;
  shareUrl: string;
  onReset: () => void;
  onContribute: OnContribute;
}): JSX.Element {
  const { district, coverage, national, mode } = props;
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState("");
  const copyTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    },
    [],
  );
  const topSilent = modeSilent(coverage, mode);
  const silentLang = topSilent === null ? undefined : props.languages.get(topSilent.languageId);
  const shown = mode === "both" ? MODALITIES : [mode];
  const share = (m: ModelModality): number => (m === "tts" ? coverage.ttsProportion : coverage.sttProportion);
  const missing = mode === "both" ? "TTS or STT model" : `${mode.toUpperCase()} model`;
  // Point the PR at the modality the language still lacks; TTS when it lacks both.
  const addModality: ModelModality = mode === "both" ? "tts" : mode;

  async function shareLink(): Promise<void> {
    const title = `${district.name} — TTS ${formatPct(coverage.ttsProportion)} · STT ${formatPct(coverage.sttProportion)}`;
    const done = (msg: string): void => {
      setCopied(true);
      setNote(msg);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        setNote("");
        copyTimerRef.current = null;
      }, 2400);
    };
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title, url: props.shareUrl });
        return;
      }
      await navigator.clipboard.writeText(props.shareUrl);
      done("Link copied");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      try {
        await navigator.clipboard.writeText(props.shareUrl);
        done("Link copied");
      } catch {
        setNote(props.shareUrl);
      }
    }
  }

  return (
    <div class="card spotlight-card">
      <h2>District spotlight</h2>
      <p class="district-name">{district.name}</p>
      <p class="district-meta">
        {PROVINCES[district.province]} Province · HQ {titleCase(district.hq)}
      </p>
      {shown.map((m) => (
        <div key={m} class={`compare compare-${m}`}>
          <div class="compare-head">
            <span>
              <Dot modality={m} /> {MODALITY_NAME[m]}
            </span>
            <strong class="num">
              <CountUp to={share(m) * 100} decimals={1} suffix="%" />
            </strong>
          </div>
          <div class="compare-track" aria-hidden="true">
            <span class="compare-fill" style={{ width: `${share(m) * 100}%` }} />
            <span class="compare-mark" style={{ left: `${national[m] * 100}%` }} />
          </div>
          <div class="compare-scale num" aria-hidden="true">
            <span>0%</span>
            <span class="compare-label">
              <i class="compare-tick" />
              Nepal {formatPct(national[m])}
            </span>
            <span>100%</span>
          </div>
          <p class="compare-note num">
            {signedPts(share(m) - national[m])} against the national {m.toUpperCase()} figure.
          </p>
        </div>
      ))}
      {topSilent !== null && silentLang !== undefined && (
        <div class="spotlight">
          <h3>Largest silent language</h3>
          <p class="spot-lang">
            <span class="spot-native">{nativeOf(silentLang)}</span>
            <span class="spot-name">{splitName(silentLang).main}</span>
          </p>
          <p class="spot-share">
            <strong class="num">{formatPct(topSilent.proportion)}</strong> of {district.name} speaks it as a mother
            tongue. It has no {props.filter === "nepal_lab" ? "Nepali-lab" : "open"} {missing} yet.
          </p>
          <button
            type="button"
            class="pill pill-ghost pill-sm spot-add"
            aria-haspopup="dialog"
            onClick={() => props.onContribute(silentLang, addModality)}
          >
            <PlusIcon />
            Add {splitName(silentLang).main} via PR
          </button>
        </div>
      )}
      <div class="rail-actions">
        <button type="button" class="pill pill-ink pill-block" onClick={() => void shareLink()}>
          {copied ? <CheckIcon /> : <ShareIcon />}
          {copied ? "Link copied" : `Share ${district.name}`}
        </button>
        <button type="button" class="pill pill-ghost pill-block" onClick={props.onReset}>
          <ArrowLeftIcon />
          Back to All Nepal
        </button>
        <p class="share-note" role="status" aria-live="polite">
          {note}
        </p>
      </div>
    </div>
  );
}

/* ───────────── Pull-request model entry modal ───────────── */

function ContributeModal(props: {
  lang: LanguageMeta;
  initialModality?: ModelModality;
  state: "open" | "closing";
  onClose: () => void;
}): JSX.Element {
  const { lang, state, onClose } = props;
  const langName = splitName(lang).main;
  const langSlug = slugifyId(langName);
  // The dialog only ever renders in the browser; sv-SE formats the local day as YYYY-MM-DD.
  const today = new Date().toLocaleDateString("sv-SE");
  const defaultName = (m: ModelModality): string => `${langName} ${m === "tts" ? "TTS" : "ASR"}`;
  const defaultUrl = (m: ModelModality): string => `https://huggingface.co/your-lab/${langSlug}-${m === "tts" ? "tts" : "asr"}`;
  const [modality, setModality] = useState<ModelModality>(props.initialModality ?? "tts");
  const [name, setName] = useState(defaultName(modality));
  const [lab, setLab] = useState("Your lab");
  const [labUrl, setLabUrl] = useState("https://huggingface.co/your-lab");
  const [modelUrl, setModelUrl] = useState(defaultUrl(modality));
  const [demoUrl, setDemoUrl] = useState("");
  const [scope, setScope] = useState<VoiceModelEntry["scope"]>("nepal_lab");
  const [availability, setAvailability] = useState<ModelAvailability>("open_weight");
  const [status, setStatus] = useState<VoiceModelEntry["status"]>("verified");
  const [license, setLicense] = useState("CC BY-SA 4.0");
  const [notes, setNotes] = useState("");
  const { result, copy } = useCopy();
  const dialogRef = useDialog(state, onClose);

  function switchModality(next: ModelModality): void {
    // Only untouched defaults follow the modality; anything typed by hand stays.
    if (name === defaultName(modality)) setName(defaultName(next));
    if (modelUrl === defaultUrl(modality)) setModelUrl(defaultUrl(next));
    setModality(next);
  }

  const badUrls = [modelUrl, demoUrl, labUrl].filter((u) => u.trim() !== "" && !isWebUrl(u));
  const entry = buildModelEntry({
    name: name.trim() || defaultName(modality),
    lab: lab.trim() || "Your lab",
    labUrl: labUrl.trim() || "https://huggingface.co/your-lab",
    modelUrl: modelUrl.trim() || defaultUrl(modality),
    demoUrl,
    scope,
    modality,
    availability,
    status,
    censusLanguageId: lang.id,
    modelLicense: license.trim() || "CC BY-SA 4.0",
    verifiedAt: today,
    notes,
  });
  const json = JSON.stringify(entry, null, 2);

  return (
    <div
      class="modal-backdrop"
      data-state={state}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        class="modal modal-light"
        data-state={state}
        role="dialog"
        aria-modal="true"
        aria-labelledby="contribute-modal-title"
      >
        <div class="modal-head">
          <div>
            <p class="eyebrow">
              Add a model via pull request · Census ID <code>{lang.id}</code>
            </p>
            <h3 id="contribute-modal-title" class="modal-title">
              {langName}
              {nativeOf(lang) !== "" && <span class="modal-native">{nativeOf(lang)}</span>}
            </h3>
          </div>
          <button
            type="button"
            class="icon-close"
            aria-label="Close pull request dialog"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>

        <div class="modal-body">
          <p class="modal-lead">
            Paste this entry into <code>data/models.json</code> and open a pull request. <code>modelUrl</code> creates
            the <strong>Model page</strong> link; adding <code>demoUrl</code> also pairs a <strong>Live demo</strong>{" "}
            button.
          </p>

          <div class="pr-form">
            <label class="field field-wide">
              <span>Modality</span>
              <select
                name="modality"
                value={modality}
                onChange={(e) => switchModality(e.currentTarget.value as ModelModality)}
              >
                <option value="tts">Text to Speech (TTS)</option>
                <option value="stt">Speech Recognition (STT)</option>
              </select>
            </label>
            <label class="field">
              <span>Model name</span>
              <input type="text" value={name} onInput={(e) => setName(e.currentTarget.value)} />
            </label>
            <label class="field">
              <span>Lab or creator</span>
              <input type="text" value={lab} onInput={(e) => setLab(e.currentTarget.value)} />
            </label>
            <label class="field">
              <span>Model page URL</span>
              <input
                type="url"
                name="modelUrl"
                value={modelUrl}
                aria-invalid={badUrls.includes(modelUrl)}
                onInput={(e) => setModelUrl(e.currentTarget.value)}
              />
            </label>
            <label class="field">
              <span>Live demo URL (optional)</span>
              <input
                type="url"
                name="demoUrl"
                placeholder="https://example.org/demo"
                value={demoUrl}
                aria-invalid={badUrls.includes(demoUrl)}
                onInput={(e) => setDemoUrl(e.currentTarget.value)}
              />
            </label>
            <label class="field">
              <span>Lab URL</span>
              <input
                type="url"
                name="labUrl"
                value={labUrl}
                aria-invalid={badUrls.includes(labUrl)}
                onInput={(e) => setLabUrl(e.currentTarget.value)}
              />
            </label>
            <label class="field">
              <span>Notes (optional)</span>
              <input
                type="text"
                name="notes"
                placeholder="Architecture, corpus, or benchmark"
                value={notes}
                onInput={(e) => setNotes(e.currentTarget.value)}
              />
            </label>
            <label class="field">
              <span>Filter group</span>
              <select
                value={scope}
                onChange={(e) => setScope(e.currentTarget.value as VoiceModelEntry["scope"])}
              >
                <option value="nepal_lab">Nepali Labs (nepal_lab)</option>
                <option value="global_open">Global Open (global_open)</option>
              </select>
            </label>
            <label class="field">
              <span>Status</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.currentTarget.value as VoiceModelEntry["status"])}
              >
                <option value="verified">verified</option>
                <option value="candidate">candidate</option>
              </select>
            </label>
            <label class="field">
              <span>Availability</span>
              <select
                value={availability}
                onChange={(e) => setAvailability(e.currentTarget.value as ModelAvailability)}
              >
                <option value="open_weight">Open weights</option>
                <option value="open_source">Open source</option>
                <option value="research_preview">Research preview</option>
                <option value="hosted_only">Hosted only</option>
              </select>
            </label>
            <label class="field">
              <span>License</span>
              <input type="text" value={license} onInput={(e) => setLicense(e.currentTarget.value)} />
            </label>
          </div>

          <pre class="snippet modal-snippet" role="region" tabIndex={0} aria-label="Generated models.json entry">
            <code>{json}</code>
          </pre>
        </div>

        <div class="modal-foot">
          <p class="form-error" role="status">
            {badUrls.length > 0 && "Links must start with https:// and be complete."}
          </p>
          <button
            type="button"
            class="pill pill-ink pill-sm"
            disabled={badUrls.length > 0}
            onClick={() => void copy(json)}
          >
            {result === "copied" ? <CheckIcon /> : <CopyIcon />}
            <span aria-live="polite">
              {result === "idle" ? "Copy JSON" : result === "copied" ? "Copied JSON" : "Copy failed, select the text"}
            </span>
          </button>
          <a class="pill pill-ghost pill-sm" href={MODELS_FILE_URL} rel="noopener" target="_blank">
            Open data/models.json
            <ExternalIcon />
          </a>
        </div>
      </div>
    </div>
  );
}
