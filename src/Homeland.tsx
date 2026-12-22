import type { ComponentChildren, JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { formatPct } from "./coverage.js";
import type { mountHomeland } from "./homeland-scene.js";
import { splitName } from "./site.js";
import type { LanguageMeta, ModelModality } from "./types.js";

type Scene = Awaited<ReturnType<typeof mountHomeland>>;

type HomelandProps = Readonly<{
  /** Named languages, most spoken first. */
  languages: readonly LanguageMeta[];
  tts: ReadonlySet<string>;
  stt: ReadonlySet<string>;
  onContribute: (lang: LanguageMeta, modality: ModelModality) => void;
  children: ComponentChildren;
}>;

/** Closing scene. The photograph works alone; the lights are added by script when it comes near the screen. */
export function Homeland(props: HomelandProps): JSX.Element {
  const { languages, tts, stt } = props;
  const sectionRef = useRef<HTMLElement>(null);
  const photoRef = useRef<HTMLImageElement>(null);
  const skyRef = useRef<HTMLCanvasElement>(null);
  const lightsRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<Scene | null>(null);
  const [ready, setReady] = useState(false);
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
            { section, photo: photoRef.current!, sky: skyRef.current!, lights: lightsRef.current! },
            languages.map((l) => ({ id: l.id, share: l.nationalProportion })),
            voicedRef.current,
            (index, x, y) => setTip(index === null ? null : { index, x, y }),
          ),
        )
        .then((scene) => {
          if (disposed) return scene.dispose();
          sceneRef.current = scene;
          scene.update(voicedRef.current);
          setReady(true);
        })
        .catch(() => {});
    }, { rootMargin: "900px 0px" });
    observer.observe(section);
    return () => {
      disposed = true;
      observer.disconnect();
      sceneRef.current?.dispose();
    };
  }, [languages]);

  useEffect(() => sceneRef.current?.update(voiced), [voiced]);

  const lang = tip === null ? null : languages[tip.index]!;
  const missing = (l: LanguageMeta): ModelModality | null => (!tts.has(l.id) ? "tts" : !stt.has(l.id) ? "stt" : null);

  return (
    <section
      class="homeland"
      aria-labelledby="invite-title"
      ref={sectionRef}
      data-ready={ready}
      data-pointing={lang !== null && missing(lang) !== null}
      onClick={(e) => {
        const hit = sceneRef.current?.pick(e);
        if (!hit?.again) return;
        const picked = languages[hit.index]!;
        const modality = missing(picked);
        if (modality !== null) props.onContribute(picked, modality);
      }}
    >
      <picture>
        <source media="(max-width: 720px)" type="image/avif" srcset="/images/poon-hill-tall.avif" />
        <source media="(max-width: 720px)" srcset="/images/poon-hill-tall.jpg" />
        <source type="image/avif" srcset="/images/poon-hill-wide.avif" />
        <img
          class="homeland-photo"
          ref={photoRef}
          src="/images/poon-hill-wide.jpg"
          alt="Annapurna South and Machapuchare before sunrise, seen from Poon Hill"
          loading="lazy"
          decoding="async"
        />
      </picture>
      <canvas class="homeland-sky" ref={skyRef} aria-hidden="true" hidden />
      <canvas class="homeland-lights" ref={lightsRef} aria-hidden="true" />
      <div class="homeland-text shell">
        {props.children}
        <div class="homeland-foot">
          {ready && (
            <p>
              Each light is one of the {languages.length} languages on this map. {voiced.size} have a voice.{" "}
              {languages.length - voiced.size} are still dark.
            </p>
          )}
          <p class="homeland-credit">
            Poon Hill before sunrise.{" "}
            <a href="https://commons.wikimedia.org/wiki/File:Panorama_from_poonhill-2019-BJ.jpg">
              Photo by Bijay Chaurasia
            </a>
            , <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>, cropped and darkened.
          </p>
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
