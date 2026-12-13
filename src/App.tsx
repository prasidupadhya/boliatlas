import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren, JSX } from "preact";
import { AudioController, IDLE_AUDIO, type AudioSnapshot } from "./audio.js";
import {
  buildLanguageLookup,
  computeDistrictCoverage,
  computeNationalCoverage,
  formatPct,
  getLanguageCoverageStatus,
  getVerifiedLanguageSet,
} from "./coverage.js";
import type {
  AtlasBundle,
  CoverageFilter,
  DistrictRecord,
  LanguageCoverageStatus,
  LanguageMeta,
  MapBundle,
  ModelAvailability,
  VoiceModelEntry,
} from "./types.js";
import { CountUp } from "./CountUp.js";
import { GlidePillTabs, type GlidePillOption } from "./GlidePillTabs.js";
import { VillageLandscape } from "./VillageLandscape.js";

export interface AppProps {
  atlas: AtlasBundle;
  map: MapBundle;
  initialDistrictSlug: string | null;
  siteUrl: string;
}

const REPO_URL = "https://github.com/prasidupadhya/boliatlas";
const MODELS_FILE_URL = `${REPO_URL}/blob/main/data/models.json`;
const COLLAPSED_ROWS = 12;
const COVERAGE_CLASSES = 10;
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
type Silent = Readonly<{ languageId: string; proportion: number }> | null;
type DistrictCov = Readonly<{ proportion: number; topSilent: Silent }>;
type CoverageClass = Readonly<{ id: string; fill: string; hatch: number }>;
type Player = Readonly<{
  audio: AudioSnapshot;
  onToggle: (model: VoiceModelEntry) => void;
  onSeek: (model: VoiceModelEntry, fraction: number) => void;
  onStop: () => void;
}>;

const SILENT = [0xe6, 0xe2, 0xd8] as const;
const CRIMSON = [0xc8, 0x10, 0x2e] as const;

function mix(t: number): string {
  const c = SILENT.map((p, i) => Math.round(p + ((CRIMSON[i] ?? p) - p) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Ten classes: 0–10% is hatched warm grey, 90–100% is full Simrik crimson. */
const CLASSES: readonly CoverageClass[] = Array.from({ length: COVERAGE_CLASSES }, (_, i) => {
  const t = i / (COVERAGE_CLASSES - 1);
  return {
    id: i === 0 ? "silent-hatch" : `cov-${i}`,
    fill: mix(i === 0 ? 0 : 0.1 + 0.9 * t),
    hatch: i === 0 ? 0.3 : Math.max(0, 0.18 * (1 - t * 1.6)),
  };
});

function classFor(proportion: number): CoverageClass {
  const i = Math.min(COVERAGE_CLASSES - 1, Math.floor(proportion * COVERAGE_CLASSES));
  return CLASSES[i] ?? (CLASSES[0] as CoverageClass);
}

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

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
  const [slug, setSlug] = useState<string | null>(initialDistrictSlug);
  const [hoverSlug, setHoverSlug] = useState<string | null>(null);
  const [audio, setAudio] = useState<AudioSnapshot>(IDLE_AUDIO);
  const [filterInfoOpen, setFilterInfoOpen] = useState(false);
  const [contributeLang, setContributeLang] = useState<LanguageMeta | null>(null);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const lastContributeRef = useRef<LanguageMeta | null>(null);
  if (contributeLang !== null) lastContributeRef.current = contributeLang;
  const filterPopoverAnim = useAnimatedOpen(filterInfoOpen, 170);
  const contributeAnim = useAnimatedOpen(contributeLang !== null, 190);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const mapWrapRef = useRef<HTMLDivElement>(null);
  const filterWrapRef = useRef<HTMLDivElement>(null);
  const sourcesRef = useRef<HTMLElement>(null);
  const controllerRef = useRef<AudioController | null>(null);

  const languages = useMemo(() => buildLanguageLookup(atlas.languages), [atlas]);
  const districtsBySlug = useMemo(() => new Map(atlas.districts.map((d) => [d.slug, d])), [atlas]);
  const geoBySlug = useMemo(() => new Map(map.districts.map((g) => [g.slug, g])), [map]);
  const validSlugs = useMemo(() => new Set(districtsBySlug.keys()), [districtsBySlug]);
  const covered = useMemo(() => getVerifiedLanguageSet(atlas.models, filter), [atlas, filter]);
  const national = useMemo(() => computeNationalCoverage(atlas, filter), [atlas, filter]);
  const districtCoverage = useMemo(
    () => new Map(atlas.districts.map((d) => [d.slug, computeDistrictCoverage(d, covered)])),
    [atlas, covered],
  );
  const alphabetical = useMemo(() => [...atlas.districts].sort((a, b) => a.name.localeCompare(b.name)), [atlas]);
  const voiced = useMemo(
    () => atlas.languages.filter((l) => covered.has(l.id)).sort((a, b) => a.nationalRank - b.nationalRank),
    [atlas, covered],
  );
  // The most spoken mother tongue and its first cleared clip power the hero "Listen" action.
  const lead = useMemo(() => {
    const lang = [...atlas.languages].sort((a, b) => a.nationalRank - b.nationalRank)[0];
    if (lang === undefined) return null;
    const status = getLanguageCoverageStatus(atlas.models, lang.id, filter);
    const model = status.kind === "playable" ? status.playableModels[0] : undefined;
    return model === undefined ? null : { lang, model };
  }, [atlas, filter]);

  const district = slug === null ? null : districtsBySlug.get(slug) ?? null;
  const scopeCoverage = district === null ? null : districtCoverage.get(district.slug) ?? null;
  const headlinePct = scopeCoverage?.proportion ?? national.proportion;

  // Browser back/forward keeps the selection in step with the URL.
  useEffect(() => {
    const onPop = (): void => setSlug(slugFromPath(window.location.pathname, validSlugs));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [validSlugs]);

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
      if (e.key === "Escape") setFilterInfoOpen(false);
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

  function moveTooltip(e: MouseEvent): void {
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

  const scopedRows: readonly ScopedRow[] = useMemo(() => {
    if (district === null) {
      return [...atlas.languages]
        .sort((a, b) => a.nationalRank - b.nationalRank)
        .map((lang) => ({ lang, proportion: lang.nationalProportion }));
    }
    const rows: ScopedRow[] = [];
    for (const row of [...district.languages].sort((a, b) => a.rank - b.rank)) {
      const lang = languages.get(row.languageId);
      if (lang !== undefined && row.proportion > 0) rows.push({ lang, proportion: row.proportion });
    }
    return rows;
  }, [atlas, district, languages]);

  const hovered = hoverSlug === null ? null : districtsBySlug.get(hoverSlug) ?? null;
  const hoveredCoverage = hovered === null ? null : districtCoverage.get(hovered.slug) ?? null;
  const hoverGeo = hoverSlug === null || hoverSlug === slug ? null : geoBySlug.get(hoverSlug) ?? null;
  const selectedGeo = slug === null ? null : geoBySlug.get(slug) ?? null;
  const voiceWord = filter === "nepal_lab" ? "a verified Nepali-lab AI voice" : "a verified open AI voice";
  const scopeName = district === null ? "Nepal" : district.name;
  const districtLangs = scopedRows.filter((r) => r.lang.id !== "Unknown");
  const districtVoiced = districtLangs.filter((r) => covered.has(r.lang.id)).length;
  const goHome = (e: MouseEvent): void => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    scrollToTop();
  };

  const topSilentNational = useMemo(
    () =>
      [...atlas.languages]
        .filter((l) => l.id !== "Unknown" && !covered.has(l.id))
        .sort((a, b) => a.nationalRank - b.nationalRank)[0] ?? null,
    [atlas, covered],
  );
  const verifiedDate = atlas.generatedAt.slice(0, 10);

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
                ariaLabel="Which voices count"
              />
              <button
                type="button"
                class="filter-help"
                aria-label="Explain voice filter options"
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
                  aria-label="Voice filter guide"
                >
                  <div class="filter-popover-head">
                    <strong>Voice filter</strong>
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
                      <dt>Nepali Labs</dt>
                      <dd>
                        Speech models built by Nepali teams and researchers (Ampixa Labs, Sakhiya, Naamche Labs,
                        HimalayaAI).
                      </dd>
                    </div>
                    <div>
                      <dt>Global Open</dt>
                      <dd>
                        Includes Nepali Labs plus international open-source models covering Nepal&apos;s languages
                        (Meta MMS-TTS, AI4Bharat Indic Parler-TTS).
                      </dd>
                    </div>
                  </dl>
                </div>
              )}
            </div>
            <nav class="toplinks" aria-label="Site">
              <a href="#sources">Sources</a>
              <a href={REPO_URL} rel="noopener" target="_blank">
                GitHub
              </a>
            </nav>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1}>
        {/* Hero: the claim, three quiet figures, one clip */}
        <section class="hero shell" aria-labelledby="hero-title">
          <div class="hero-text">
            <h1 id="hero-title" class="claim">
              <CountUp class="headline-pct" to={headlinePct * 100} decimals={1} suffix="%" />
              <span class="claim-rest">
                of {scopeName} has a mother tongue with {voiceWord}
              </span>
            </h1>
            <ul class="metrics num">
              {district === null ? (
                <li>
                  <strong>{compact.format(national.coveredSpeakersEstimate)}</strong> of{" "}
                  {compact.format(atlas.nationalCensusPopulation2021)} speakers
                </li>
              ) : (
                <li>
                  <strong>{signedPts(headlinePct - national.proportion)}</strong> vs Nepal
                </li>
              )}
              <li>
                <strong>
                  <CountUp to={district === null ? national.coveredLanguageCount : districtVoiced} />
                </strong>{" "}
                of {district === null ? atlas.officialCensusMotherTonguesCount : districtLangs.length} languages
              </li>
              <li>
                <strong>
                  <CountUp to={(1 - headlinePct) * 100} decimals={1} suffix="%" />
                </strong>{" "}
                silent
              </li>
            </ul>
            <p class="filter-note">
              {filter === "nepal_lab"
                ? "Nepali Labs: Ampixa, Sakhiya, Naamche & HimalayaAI — switch to Global Open for Meta MMS & AI4Bharat."
                : "Global Open: Nepali Labs plus Meta MMS-TTS & AI4Bharat Indic Parler-TTS open-source checkpoints."}
            </p>
          </div>
          {lead !== null && <HeroListen model={lead.model} label={shortName(lead.lang, lead.lang.id)} player={player} />}
        </section>

        {/* The atlas: same canvas, hairlines only */}
        <section id="atlas-map" class="atlas-map shell" aria-label="Voice coverage map">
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
                <div class="picker">
                  <label for="district-select">District</label>
                  <span class="select-wrap">
                    <select
                      id="district-select"
                      name="district"
                      value={slug ?? ""}
                      onChange={(e) => select(e.currentTarget.value === "" ? null : e.currentTarget.value)}
                    >
                      <option value="">All Nepal (77 districts)</option>
                      {alphabetical.map((d) => (
                        <option key={d.slug} value={d.slug}>
                          {d.name} — {formatPct(districtCoverage.get(d.slug)?.proportion ?? 0)}
                        </option>
                      ))}
                    </select>
                    <ChevronIcon />
                  </span>
                </div>
              </div>

              <div class="map-wrap" ref={mapWrapRef} onMouseMove={moveTooltip} onMouseLeave={() => setHoverSlug(null)}>
                <svg
                  class="map"
                  viewBox={map.viewBox}
                  width={map.width}
                  height={map.height}
                  role="group"
                  aria-label="Map of Nepal's 77 districts, shaded by voice coverage"
                >
                  <defs>
                    <pattern
                      id="hatch-ink"
                      width="6"
                      height="6"
                      patternUnits="userSpaceOnUse"
                      patternTransform="rotate(45)"
                    >
                      <line x1="0" y1="0" x2="0" y2="6" stroke="#111110" stroke-width="1.1" />
                    </pattern>
                    {CLASSES.map((c) => (
                      <pattern
                        key={c.id}
                        id={c.id}
                        width="6"
                        height="6"
                        patternUnits="userSpaceOnUse"
                        patternTransform="rotate(45)"
                      >
                        <rect width="6" height="6" fill={c.fill} />
                        {c.hatch > 0 && (
                          <line x1="0" y1="0" x2="0" y2="6" stroke="#111110" stroke-width="1.1" opacity={c.hatch} />
                        )}
                      </pattern>
                    ))}
                  </defs>
                  {map.districts.map((g) => {
                    const rec = districtsBySlug.get(g.slug);
                    const pct = districtCoverage.get(g.slug)?.proportion ?? 0;
                    const cls = classFor(pct);
                    const name = rec?.name ?? g.slug;
                    return (
                      <g key={g.slug}>
                        <path
                          id={`d-${g.slug}`}
                          class={g.slug === slug ? "district is-selected" : "district"}
                          d={g.d}
                          style={{ fill: cls.fill }}
                          data-district-slug={g.slug}
                          data-district-id={g.id}
                          role="button"
                          tabIndex={0}
                          aria-label={`${name}: ${formatPct(pct)} covered`}
                          aria-pressed={g.slug === slug}
                          onClick={() => select(g.slug)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              select(g.slug);
                            }
                          }}
                          onMouseEnter={() => setHoverSlug(g.slug)}
                        />
                        <path
                          class="district-hatch"
                          d={g.d}
                          style={{ opacity: cls.hatch }}
                          aria-hidden="true"
                        />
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
                        <span class="num">{formatPct(hoveredCoverage.proportion)}</span>
                      </span>
                      <span class="tip-meta">{PROVINCES[hovered.province]} Province</span>
                      {hoveredCoverage.topSilent !== null && (
                        <span class="tip-silent">
                          Top silent:{" "}
                          {shortName(
                            languages.get(hoveredCoverage.topSilent.languageId),
                            hoveredCoverage.topSilent.languageId,
                          )}{" "}
                          <span class="num">{formatPct(hoveredCoverage.topSilent.proportion)}</span>
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>

              <div class="map-foot">
                <figure class="legend" aria-label="Legend: share of residents whose mother tongue has a voice">
                  <span class="legend-end">Silent</span>
                  <span class="legend-scale">
                    <span class="legend-ramp" aria-hidden="true">
                      {CLASSES.map((c) => (
                        <svg key={c.id} viewBox="0 0 24 10" preserveAspectRatio="none">
                          <rect width="24" height="10" fill={`url(#${c.id})`} />
                        </svg>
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
                  <span class="legend-end">Covered</span>
                </figure>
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
                    {districtLangs.length} languages · {districtVoiced} voiced
                  </p>
                </div>
                <LanguageTable
                  key={`${slug ?? "all"}-${filter}`}
                  rows={districtLangs}
                  models={atlas.models}
                  filter={filter}
                  player={player}
                  onContribute={setContributeLang}
                />
              </div>
            </div>
            <aside class="rail">
              {district === null || scopeCoverage === null ? (
                <NationalRail
                  districts={alphabetical}
                  coverage={districtCoverage}
                  languages={languages}
                  topSilent={topSilentNational}
                  onSelect={select}
                  onContribute={setContributeLang}
                />
              ) : (
                <DistrictRail
                  district={district}
                  proportion={scopeCoverage.proportion}
                  nationalProportion={national.proportion}
                  topSilent={scopeCoverage.topSilent}
                  languages={languages}
                  filter={filter}
                  shareUrl={`${siteUrl.replace(/\/+$/, "")}/${district.slug}`}
                  onReset={() => select(null)}
                  onContribute={setContributeLang}
                />
              )}
            </aside>
          </div>
        </section>

        {/* Pitch-black voice gallery */}
        <VoiceStrip key={filter} voiced={voiced} models={atlas.models} filter={filter} player={player} />

        {/* Village landscape with the invitation card */}
        <section class="exhibit" aria-labelledby="invite-title">
          <VillageLandscape />
          <div class="notch">
            <h2 id="invite-title">
              <span class="num">{atlas.officialCensusMotherTonguesCount}</span> mother tongues, one homeland.
            </h2>
            <p>One pull request to data/models.json turns a silent district crimson.</p>
            <a class="pill pill-paper" href={MODELS_FILE_URL} rel="noopener" target="_blank">
              Contribute a Voice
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
                  National Statistics Office, National Population and Housing Census 2021 — mother tongue (
                  {atlas.officialCensusMotherTonguesCount} languages,{" "}
                  <span class="num">{atlas.nationalCensusPopulation2021.toLocaleString("en-US")}</span> people).
                </li>
                <li>District language shares: CLEAR Global / HDX, Nepal language use by district (CC BY-SA).</li>
                <li>
                  Boundaries: Nepal 2020 official 77-district map (Chuche), via l3lackcurtains/nepali-geo-pro-max.
                </li>
              </ul>
            </div>
            <div>
              <h3>Voices</h3>
              <ul>
                <li>Sakhiya, Nikit Hamal — “Voice by Sakhiya”</li>
                <li>Ampixa Labs — Nepali, Nepal Bhasa, Limbu, Gurung, Bantawa, Dhimal</li>
                <li>Naamche Labs — Swar</li>
                <li>HimalayaAI — Himalaya TTS</li>
                <li>AI4Bharat — Indic Parler-TTS (Global Open)</li>
                <li>Meta — MMS-TTS (Global Open)</li>
              </ul>
            </div>
            <div>
              <h3>Method</h3>
              <p>
                A district counts as covered for the share of its people whose mother tongue has at least one
                verified speech model. Each language is counted once, however many labs support it. National
                figures come from national totals, not an average of districts.
              </p>
              <p class="muted">
                Census mother tongue is not the same as the language people speak daily, or how fluently they
                speak it.
              </p>
            </div>
          </div>
          <p class="colophon">
            <span>
              <span class="notranslate">boliatlas</span> · Open data, open source · {atlas.hdxLanguageRowsCount}{" "}
              languages mapped across 77 districts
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
          key={lastContributeRef.current.id}
          lang={lastContributeRef.current}
          verifiedDate={verifiedDate}
          state={contributeAnim.state}
          onClose={() => setContributeLang(null)}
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
      aria-label={v.running ? `Pause ${model.name} sample` : `Play ${model.name} sample`}
      aria-pressed={v.running}
      onClick={() => player.onToggle(model)}
      style={{ "--p": `${(v.progress * 100).toFixed(2)}%` }}
    >
      {v.running ? <PauseIcon /> : <PlayIcon />}
      <span class="num">{v.active && v.state !== "error" ? clock(v.current) : clock(Math.round(v.duration))}</span>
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
      <span>
        {v.running ? "Pause" : "Listen to"} {label} <span class="num">· {time}</span>
      </span>
    </button>
  );
}

function ModelLink(props: { model: VoiceModelEntry }): JSX.Element {
  return (
    <a
      class="model-link"
      href={props.model.modelUrl}
      rel="noopener"
      target="_blank"
      aria-label={`${props.model.name} model page (opens in new tab)`}
    >
      Model page
      <ArrowRightIcon />
    </a>
  );
}

function ModelAction(props: { model: VoiceModelEntry; player: Player }): JSX.Element {
  return props.model.sample === null ? (
    <ModelLink model={props.model} />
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
            <ModelAction model={m} player={props.player} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/* ───────────── Voice ecosystem strip ───────────── */

const VOICES_PER_PAGE = 6;

function VoiceStrip(props: {
  voiced: readonly LanguageMeta[];
  models: readonly VoiceModelEntry[];
  filter: CoverageFilter;
  player: Player;
}): JSX.Element {
  const { voiced, player } = props;
  const [modalLangId, setModalLangId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const lastModalLangRef = useRef<string | null>(null);
  if (modalLangId !== null) lastModalLangRef.current = modalLangId;
  const modalAnim = useAnimatedOpen(modalLangId !== null, 190);

  const entries = voiced
    .map((lang) => ({ lang, status: getLanguageCoverageStatus(props.models, lang.id, props.filter) }))
    .filter((entry) => entry.status.kind !== "silent");
  const pages: (readonly (typeof entries)[number][])[] = [];
  for (let i = 0; i < entries.length; i += VOICES_PER_PAGE) {
    pages.push(entries.slice(i, i + VOICES_PER_PAGE));
  }
  const totalPages = Math.max(1, pages.length);
  const safePage = Math.min(page, totalPages - 1);
  const rangeStart = entries.length === 0 ? 0 : safePage * VOICES_PER_PAGE + 1;
  const rangeEnd = Math.min(entries.length, (safePage + 1) * VOICES_PER_PAGE);

  const playingModel = props.models.find((m) => m.id === player.audio.clipId) ?? null;
  const stageModelRef = useRef<VoiceModelEntry | null>(null);
  const isStageActive =
    playingModel !== null &&
    player.audio.state !== "idle" &&
    modalLangId === null &&
    voiced.some((l) => playingModel.censusLanguageIds.includes(l.id));
  if (isStageActive && playingModel !== null) stageModelRef.current = playingModel;
  const stageModel = isStageActive ? playingModel : stageModelRef.current;

  const activeModalId = modalLangId ?? lastModalLangRef.current;
  const openEntry = entries.find((e) => e.lang.id === activeModalId && e.status.kind !== "silent");
  const openModels = openEntry !== undefined && openEntry.status.kind !== "silent" ? openEntry.status.models : [];
  const totalShare = voiced.reduce((sum, l) => sum + l.nationalProportion, 0);

  useIsomorphicLayoutEffect(() => {
    if (modalLangId === null) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setModalLangId(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [modalLangId]);

  const stageView = stageModel !== null ? clipView(stageModel, player.audio) : null;
  const modalPlaying =
    openEntry !== undefined &&
    playingModel !== null &&
    player.audio.state !== "idle" &&
    playingModel.censusLanguageIds.includes(openEntry.lang.id);

  return (
    <section class="room-ink voices" aria-labelledby="voices-title">
      <div class="shell">
        <div class="voices-head">
          <p class="eyebrow">
            {props.filter === "nepal_lab" ? "Nepali labs" : "Nepali labs · Global open"}
          </p>
          <h2 id="voices-title">Verified voices</h2>
          <div class="voices-head-end">
            <p class="voices-note num">
              {voiced.length} mother tongues, spoken by {formatPct(totalShare)} of Nepal, have a verified AI voice.
            </p>
            {totalPages > 1 && (
              <div class="voices-pager" role="group" aria-label="Browse verified voices">
                {safePage > 0 && (
                  <button
                    type="button"
                    class="pager-btn pager-prev"
                    aria-label="Previous 6 voices"
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                  >
                    <ArrowLeftIcon />
                  </button>
                )}
                <span class="voices-range num">
                  {rangeStart}–{rangeEnd} of {entries.length}
                </span>
                {safePage < totalPages - 1 && (
                  <button
                    type="button"
                    class="pager-btn pager-next"
                    aria-label="Next 6 voices"
                    onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  >
                    <ArrowRightIcon />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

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

        <div class="voice-viewport">
          <div class="voice-track" style={{ "--page": safePage }}>
            {pages.map((group, pageIdx) => (
              <ul key={pageIdx} class="voice-grid" aria-hidden={pageIdx !== safePage}>
                {group.map(({ lang, status }) => {
                  if (status.kind === "silent") return null;
                  const lead = status.kind === "playable" ? status.playableModels[0] : status.models[0];
                  if (lead === undefined) return null;
                  const name = splitName(lang);
                  const labs = [...new Set(status.models.map((m) => m.lab))];
                  const isOpen = modalLangId === lang.id;
                  const open = status.models.some(
                    (m) => m.availability === "open_source" || m.availability === "open_weight",
                  );
                  const cleared = status.kind === "playable";
                  const isCardActive =
                    playingModel !== null &&
                    player.audio.state !== "idle" &&
                    playingModel.censusLanguageIds.includes(lang.id);
                  const isCardRunning =
                    isCardActive && (player.audio.state === "playing" || player.audio.state === "loading");
                  const cls = [
                    "voice",
                    isOpen ? "is-open" : "",
                    isCardActive ? "is-playing" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <li key={lang.id} class={cls}>
                      <div class="voice-top">
                        <span class="voice-native">{nativeOf(lang)}</span>
                        {isCardActive && (
                          <span class="voice-live">
                            <Equalizer active={isCardRunning} />
                            <span>{isCardRunning ? "Playing" : "Paused"}</span>
                          </span>
                        )}
                      </div>
                      <h3 class="voice-name">{name.main}</h3>
                      <p class="voice-meta">
                        <span class="num">
                          {lang.nationalProportion < 0.001 ? "<0.1%" : formatPct(lang.nationalProportion)}
                        </span>{" "}
                        of Nepal · {cleared ? creditLine(lead) : labs.join(", ")}
                      </p>
                      <p class="voice-tags">
                        Verified{open ? " · Open weights" : ""}
                        {cleared ? "" : " · Audio pending"}
                      </p>
                      <div class="voice-action">
                        {cleared ? (
                          <ClipPlayer model={lead} player={player} />
                        ) : (
                          <ModelLink model={lead} />
                        )}
                        {status.models.length > 1 && (
                          <button
                            type="button"
                            class="voice-all"
                            aria-haspopup="dialog"
                            aria-expanded={isOpen}
                            onClick={() => setModalLangId(lang.id)}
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
      </div>

      {modalAnim.mounted && openEntry !== undefined && (
        <div
          class="modal-backdrop"
          data-state={modalAnim.state}
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalLangId(null);
          }}
        >
          <div
            class="modal modal-dark"
            data-state={modalAnim.state}
            role="dialog"
            aria-modal="true"
            aria-labelledby="models-modal-title"
          >
            <div class="modal-head">
              <div>
                <p class="eyebrow">
                  {openModels.length} verified models ·{" "}
                  <span class="num">
                    {openEntry.lang.nationalProportion < 0.001 ? "<0.1%" : formatPct(openEntry.lang.nationalProportion)}
                  </span>{" "}
                  of Nepal
                </p>
                <h3 id="models-modal-title" class="modal-title">
                  {splitName(openEntry.lang).main}
                  {nativeOf(openEntry.lang) !== "" && (
                    <span class="modal-native">{nativeOf(openEntry.lang)}</span>
                  )}
                </h3>
              </div>
              <button
                type="button"
                class="icon-close icon-close-dark"
                aria-label="Close models dialog"
                onClick={() => setModalLangId(null)}
              >
                <CloseIcon />
              </button>
            </div>
            <div class="modal-body">
              <ModelList models={openModels} player={player} />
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
      )}
    </section>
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
  player: Player;
  onContribute: (lang: LanguageMeta) => void;
}): JSX.Element {
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? props.rows : props.rows.slice(0, COLLAPSED_ROWS);
  const max = props.rows.reduce((m, r) => Math.max(m, r.proportion), 0) || 1;
  return (
    <>
      <div class="lang-table">
        <div class="lang-head" aria-hidden="true">
          <span>Language</span>
          <span class="col-num">Share</span>
          <span class="col-bar">Distribution</span>
          <span class="col-status">Voice status</span>
        </div>
        <ol class="lang-list">
        {visible.map(({ lang, proportion }) => (
          <LanguageRow
            key={lang.id}
            lang={lang}
            proportion={proportion}
            scale={max}
            status={getLanguageCoverageStatus(props.models, lang.id, props.filter)}
            player={props.player}
            onContribute={props.onContribute}
          />
        ))}
        </ol>
      </div>
      {props.rows.length > COLLAPSED_ROWS && (
        <button type="button" class="show-all disclosure" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? `Show top ${COLLAPSED_ROWS}` : `Show all ${props.rows.length} rows`}
          <ChevronIcon />
        </button>
      )}
    </>
  );
}

function LanguageRow(props: {
  lang: LanguageMeta;
  proportion: number;
  scale: number;
  status: LanguageCoverageStatus;
  player: Player;
  onContribute: (lang: LanguageMeta) => void;
}): JSX.Element {
  const { lang, proportion, scale, status, player } = props;
  const [open, setOpen] = useState(false);
  const isUnknown = lang.id === "Unknown";
  const models = status.kind === "silent" ? [] : status.models;
  const lead = status.kind === "playable" ? status.playableModels[0] : models[0];
  const name = splitName(lang);
  const native = nativeOf(lang);
  const rowId = `models-${lang.id}`;

  return (
    <li class={status.kind === "silent" ? "lang is-silent" : "lang is-covered"}>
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
        <span class="lang-pct num col-num">
          {formatPct(proportion)}
        </span>
        <span class="lang-bar col-bar" aria-hidden="true">
          <span style={{ width: `${Math.max(1, (proportion / scale) * 100)}%` }} />
        </span>
        <span class="lang-status col-status">
          {lead === undefined ? (
            isUnknown ? (
              <span class="no-voice">—</span>
            ) : (
              <button
                type="button"
                class="no-voice-btn"
                aria-haspopup="dialog"
                aria-label={`No voice yet for ${name.main} — build pull request entry`}
                onClick={() => props.onContribute(lang)}
              >
                <span>No voice yet</span>
                <PlusIcon />
              </button>
            )
          ) : (
            <>
              <ModelAction model={lead} player={player} />
              {models.length > 1 && (
                <button
                  type="button"
                  class="row-more"
                  aria-expanded={open}
                  aria-controls={rowId}
                  aria-label={`${open ? "Hide" : "Show"} all ${models.length} ${name.main} models`}
                  onClick={() => setOpen(!open)}
                >
                  <span class="num">{models.length}</span>
                  <ChevronIcon />
                </button>
              )}
            </>
          )}
        </span>
      </div>
      {lead?.sample != null && player.audio.clipId === lead.id && player.audio.state !== "idle" && (
        <div class="row-detail">
          <NowPlaying model={lead} audio={player.audio} />
        </div>
      )}
      {open && (
        <div class="row-detail" id={rowId}>
          <ModelList models={models} player={player} />
        </div>
      )}
    </li>
  );
}

/* ───────────── Context rail ───────────── */

function NationalRail(props: {
  districts: readonly DistrictRecord[];
  coverage: ReadonlyMap<string, DistrictCov>;
  languages: ReadonlyMap<string, LanguageMeta>;
  topSilent: LanguageMeta | null;
  onSelect: (slug: string) => void;
  onContribute: (lang: LanguageMeta) => void;
}): JSX.Element {
  const pct = (d: DistrictRecord): number => props.coverage.get(d.slug)?.proportion ?? 0;
  const silent = [...props.districts].sort((a, b) => pct(a) - pct(b)).slice(0, 6);
  const sampleLang = props.topSilent;
  const sampleName = sampleLang !== null ? splitName(sampleLang).main : "Maithili";
  const sampleId = sampleLang?.id ?? "mait1250";
  const sampleSlug = slugifyId(sampleName);
  return (
    <>
      <div class="card">
        <h2>Most silent districts</h2>
        <p class="card-note">Lowest share of residents with a voice</p>
        <ol class="ledger">
          {silent.map((d) => {
            const top = props.coverage.get(d.slug)?.topSilent ?? null;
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
        <h2>Add a voice via pull request</h2>
        <p>
          Every verified model is one entry in <code>data/models.json</code>. Click any <strong>No voice yet</strong>{" "}
          language to pre-fill its entry, including its live model page link.
        </p>
        <pre class="snippet" aria-label="Example entry">
          <code>{`{
  "name": "${sampleName} TTS",
  "lab": "Your lab",
  "modelUrl": "https://huggingface.co/your-lab/${sampleSlug}-tts",
  "censusLanguageIds": ["${sampleId}"],
  "status": "verified"
}`}</code>
        </pre>
        <div class="card-actions">
          {sampleLang !== null && (
            <button
              type="button"
              class="pill pill-ink pill-sm"
              aria-haspopup="dialog"
              onClick={() => props.onContribute(sampleLang)}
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
  proportion: number;
  nationalProportion: number;
  topSilent: Silent;
  languages: ReadonlyMap<string, LanguageMeta>;
  filter: CoverageFilter;
  shareUrl: string;
  onReset: () => void;
  onContribute: (lang: LanguageMeta) => void;
}): JSX.Element {
  const { district, proportion, nationalProportion, topSilent } = props;
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState("");
  const silentLang = topSilent === null ? undefined : props.languages.get(topSilent.languageId);

  async function share(): Promise<void> {
    const title = `${district.name} — ${formatPct(proportion)} covered`;
    const done = (msg: string): void => {
      setCopied(true);
      setNote(msg);
      window.setTimeout(() => {
        setCopied(false);
        setNote("");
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
    <>
      <div class="card spotlight-card">
        <h2>District spotlight</h2>
        <p class="district-name">{district.name}</p>
        <p class="district-meta">
          {PROVINCES[district.province]} Province · HQ {titleCase(district.hq)}
        </p>
        <div class="compare">
          <div class="compare-head">
            <span>Voice coverage</span>
            <strong class="num">
              <CountUp to={proportion * 100} decimals={1} suffix="%" />
            </strong>
          </div>
          <div class="compare-track" aria-hidden="true">
            <span class="compare-fill" style={{ width: `${proportion * 100}%` }} />
            <span class="compare-mark" style={{ left: `${nationalProportion * 100}%` }} />
          </div>
          <div class="compare-scale num" aria-hidden="true">
            <span>0%</span>
            <span class="compare-label" style={{ left: `${nationalProportion * 100}%` }}>
              Nepal {formatPct(nationalProportion)}
            </span>
            <span>100%</span>
          </div>
          <p class="compare-note num">
            {signedPts(proportion - nationalProportion)} against the national figure of{" "}
            {formatPct(nationalProportion)}.
          </p>
        </div>
        {topSilent !== null && silentLang !== undefined && (
          <div class="spotlight">
            <h3>Largest silent language</h3>
            <p class="spot-lang">
              <span class="spot-native">{nativeOf(silentLang)}</span>
              <span class="spot-name">{splitName(silentLang).main}</span>
            </p>
            <p class="spot-share">
              <strong class="num">{formatPct(topSilent.proportion)}</strong> of {district.name} speaks it as a
              mother tongue. It has no {props.filter === "nepal_lab" ? "Nepali-lab" : "open"} voice yet.
            </p>
            {silentLang.id !== "Unknown" && (
              <button
                type="button"
                class="pill pill-ghost pill-sm spot-add"
                aria-haspopup="dialog"
                onClick={() => props.onContribute(silentLang)}
              >
                <PlusIcon />
                Add {splitName(silentLang).main} via PR
              </button>
            )}
          </div>
        )}
        <div class="rail-actions">
          <button type="button" class="pill pill-ink pill-block" onClick={() => void share()}>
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
    </>
  );
}

/* ───────────── Pull-request voice entry modal ───────────── */

function ContributeModal(props: {
  lang: LanguageMeta;
  verifiedDate: string;
  state: "open" | "closing";
  onClose: () => void;
}): JSX.Element {
  const { lang, verifiedDate, state, onClose } = props;
  const langName = splitName(lang).main;
  const langSlug = slugifyId(langName);
  const [name, setName] = useState(`${langName} TTS`);
  const [lab, setLab] = useState("Your lab");
  const [labUrl, setLabUrl] = useState("https://huggingface.co/your-lab");
  const [modelUrl, setModelUrl] = useState(`https://huggingface.co/your-lab/${langSlug}-tts`);
  const [scope, setScope] = useState<VoiceModelEntry["scope"]>("nepal_lab");
  const [availability, setAvailability] = useState<ModelAvailability>("open_weight");
  const [status, setStatus] = useState<VoiceModelEntry["status"]>("verified");
  const [license, setLicense] = useState("CC BY-SA 4.0");
  const [copied, setCopied] = useState(false);

  useIsomorphicLayoutEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const entry: VoiceModelEntry = {
    id: slugifyId(`${lab}-${name}`),
    name: name.trim() || `${langName} TTS`,
    lab: lab.trim() || "Your lab",
    labUrl: labUrl.trim() || "https://huggingface.co/your-lab",
    modelUrl: modelUrl.trim() || `https://huggingface.co/your-lab/${langSlug}-tts`,
    scope,
    availability,
    status,
    censusLanguageIds: [lang.id],
    modelLicense: license.trim() || "CC BY-SA 4.0",
    verifiedAt: verifiedDate,
    sample: null,
  };
  const json = JSON.stringify(entry, null, 2);

  async function copyJson(): Promise<void> {
    try {
      await navigator.clipboard.writeText(json);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  }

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
        class="modal modal-light"
        data-state={state}
        role="dialog"
        aria-modal="true"
        aria-labelledby="contribute-modal-title"
      >
        <div class="modal-head">
          <div>
            <p class="eyebrow">
              Add a voice via pull request · Census ID <code>{lang.id}</code>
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
            Paste this entry into <code>data/models.json</code> and open a pull request. Adding a{" "}
            <code>modelUrl</code> automatically creates a live <strong>Model page</strong> link on BoliAtlas.
          </p>

          <div class="pr-form">
            <label class="field">
              <span>Model name</span>
              <input type="text" value={name} onInput={(e) => setName(e.currentTarget.value)} />
            </label>
            <label class="field">
              <span>Lab or creator</span>
              <input type="text" value={lab} onInput={(e) => setLab(e.currentTarget.value)} />
            </label>
            <label class="field field-wide">
              <span>Model page URL (shown on the Model page button)</span>
              <input type="url" value={modelUrl} onInput={(e) => setModelUrl(e.currentTarget.value)} />
            </label>
            <label class="field field-wide">
              <span>Lab URL</span>
              <input type="url" value={labUrl} onInput={(e) => setLabUrl(e.currentTarget.value)} />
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

          <pre class="snippet modal-snippet" aria-label="Generated models.json entry">
            <code>{json}</code>
          </pre>
        </div>

        <div class="modal-foot">
          <button type="button" class="pill pill-ink pill-sm" onClick={() => void copyJson()}>
            {copied ? <CheckIcon /> : <CopyIcon />}
            {copied ? "Copied JSON" : "Copy JSON"}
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
