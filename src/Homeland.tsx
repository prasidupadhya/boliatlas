import type { ComponentChildren, JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { formatPct } from "./coverage.js";
import type { Clock, mountHomeland } from "./homeland-scene.js";
import { splitName } from "./site.js";
import type { LanguageMeta, ModelModality } from "./types.js";

type Scene = NonNullable<Awaited<ReturnType<typeof mountHomeland>>>;

type HomelandProps = Readonly<{
  /** Named languages, most spoken first. */
  languages: readonly LanguageMeta[];
  tts: ReadonlySet<string>;
  stt: ReadonlySet<string>;
  onContribute: (lang: LanguageMeta, modality: ModelModality) => void;
  children: ComponentChildren;
}>;

/** Closing scene, drawn by script when it comes near the screen. A still of it stands in where it cannot be drawn. */
export function Homeland(props: HomelandProps): JSX.Element {
  const { languages, tts, stt } = props;
  const sectionRef = useRef<HTMLElement>(null);
  const skyRef = useRef<HTMLCanvasElement>(null);
  const lightsRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<Scene | null>(null);
  const [clock, setClock] = useState<Clock | null>(null);
  const [failed, setFailed] = useState(false);
  const [tip, setTip] = useState<Readonly<{ index: number; x: number; y: number }> | null>(null);
  const voiced = useMemo(() => new Set(languages.filter((l) => tts.has(l.id) || stt.has(l.id)).map((l) => l.id)), [languages, tts, stt]);
  const voicedRef = useRef(voiced);
  voicedRef.current = voiced;

  useEffect(() => {
    const section = sectionRef.current!;
    let disposed = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      import("./homeland-scene.js")
        .then(({ mountHomeland }) =>
          mountHomeland(
            { section, sky: skyRef.current!, lights: lightsRef.current! },
            languages.map((l) => ({ id: l.id, share: l.nationalProportion })),
            voicedRef.current,
            {
              onHover: (index, x, y) => setTip(index === null ? null : { index, x, y }),
              onClock: setClock,
              onLost: () => setFailed(true),
            },
          ),
        )
        .then((scene) => {
          if (disposed) return scene?.dispose();
          if (scene === null) return setFailed(true);
          sceneRef.current = scene;
          scene.update(voicedRef.current);
        })
        .catch(() => setFailed(true));
    }, { rootMargin: "900px 0px" });
    observer.observe(section);
    return () => {
      disposed = true;
      observer.disconnect();
      sceneRef.current?.dispose();
    };
  }, [languages]);

  useEffect(() => sceneRef.current?.update(voiced), [voiced]);

  const ready = clock !== null && !failed;
  const lang = tip === null || failed ? null : languages[tip.index]!;
  const missing = (l: LanguageMeta): ModelModality | null => (!tts.has(l.id) ? "tts" : !stt.has(l.id) ? "stt" : null);

  return (
    <section
      class="homeland"
      aria-labelledby="invite-title"
      ref={sectionRef}
      data-ready={ready}
      data-still={failed}
      data-pointing={lang !== null && missing(lang) !== null}
      onClick={(e) => {
        const hit = sceneRef.current?.pick(e);
        if (!hit?.again) return;
        const picked = languages[hit.index]!;
        const modality = missing(picked);
        if (modality !== null) props.onContribute(picked, modality);
      }}
    >
      <canvas class="homeland-sky" ref={skyRef} aria-hidden="true" />
      <canvas class="homeland-lights" ref={lightsRef} aria-hidden="true" />
      <div class="homeland-text shell">
        {props.children}
        <div class="homeland-foot">
          {ready && (
            <>
              <p>
                Each light is one of the {languages.length} languages on this map. {voiced.size} have a voice.{" "}
                {languages.length - voiced.size} are still dark.
              </p>
              <div class="homeland-clock" data-live={clock.live}>
                <label for="homeland-time">
                  Machapuchare at <span class="num">{clock.label}</span> in Nepal. {clock.part}.
                </label>
                <input
                  id="homeland-time"
                  type="range"
                  max="1430"
                  step="10"
                  value={clock.minutes}
                  aria-label="Time of day in Nepal"
                  aria-valuetext={`${clock.label}, ${clock.part}`}
                  onInput={(e) => sceneRef.current?.seek(+e.currentTarget.value)}
                />
                <button type="button" onClick={() => sceneRef.current?.seek(null)}>
                  Now
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      {tip !== null && lang !== null && (
        <div
          class="tooltip homeland-tip"
          aria-hidden="true"
          style={{ left: `clamp(110px, ${tip.x}px, calc(100% - 110px))`, top: `${tip.y}px` }}
        >
          <strong>{splitName(lang).main}</strong>
          <span>{formatPct(lang.nationalProportion)} of Nepal</span>
          <span>
            {missing(lang) === null
              ? "Speaks and listens"
              : voiced.has(lang.id)
                ? tts.has(lang.id)
                  ? "Speaks, cannot listen yet"
                  : "Listens, cannot speak yet"
                : "Still silent"}
          </span>
          {missing(lang) !== null && <span class="homeland-tip-act">Select to add a model</span>}
        </div>
      )}
    </section>
  );
}
