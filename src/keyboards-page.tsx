/** The keyboards page. Static: the keys are links, and CSS reads the device filter's radio buttons. */
import type { JSX } from "preact";
import type { KeyboardEntry, Keyboards, KeyboardScript, Platform } from "../scripts/compile-keyboards.js";
import { Out, Page, ScrollTop } from "./pages.js";
import { formatDay, REPO_URL } from "./site.js";

const DEVICES: readonly (readonly [Platform, string])[] = [
  ["iphone", "iPhone"],
  ["android", "Android"],
  ["mac", "Mac"],
  ["windows", "Windows"],
  ["linux", "Linux"],
  ["web", "Web"],
];
const DEVICE_NAME = new Map(DEVICES);

/** 862954 -> "863,000"; 3221377 -> "3.2 million". */
function about(people: number): string {
  return people >= 1e6 ? `${(people / 1e6).toFixed(1)} million` : (Math.round(people / 1000) * 1000).toLocaleString("en-US");
}

/** A new device glides back up to the first keyboard, and each row swiped sideways on a phone starts over. */
const BACK_TO_FIRST = `document.querySelector(".device-filter").addEventListener("change", (event) => {
  for (const row of document.querySelectorAll(".kb-grid")) row.scrollTo({ left: 0, behavior: "instant" });
  const first = document.querySelector(".kb-section");
  const passed = event.currentTarget.getBoundingClientRect().bottom - first.getBoundingClientRect().top > 1;
  if (passed) first.scrollIntoView();
});`;

function Letter(props: { script: KeyboardScript }): JSX.Element {
  return (
    <svg class="key-letter" viewBox="0 0 100 100" aria-hidden="true">
      <path d={props.script.letter} />
    </svg>
  );
}

function Keyboard(props: { keyboard: KeyboardEntry }): JSX.Element {
  const k = props.keyboard;
  return (
    <li class="kb" data-on={k.on.join(" ")}>
      <img
        class="kb-picture"
        src={`/images/keyboards/${k.id}.webp`}
        alt={`${k.name} on screen`}
        width={720}
        height={540}
        loading="lazy"
        decoding="async"
      />
      <div class="kb-head">
        {k.icon !== null && (
          <img class="kb-icon" src={`/images/keyboards/${k.icon}.webp`} alt="" width={40} height={40} loading="lazy" decoding="async" />
        )}
        <div>
          <h3>{k.name}</h3>
          <p class="kb-by">{k.by}</p>
        </div>
      </div>
      <p class="kb-note">{k.note}</p>
      <ul class="kb-links" aria-label={`Get ${k.name}`}>
        {k.links.map((l) => {
          const label = l.label ?? l.on.map((p) => DEVICE_NAME.get(p)).join(", ");
          return (
            <li key={label}>
              <Out href={l.url} aria-label={`${k.name}: ${label}`}>
                {label}
              </Out>
            </li>
          );
        })}
      </ul>
      {(k.source ?? k.ads ?? k.extras ?? k.online) !== undefined && (
        <p class="kb-facts">
          {k.source !== undefined && (
            <Out href={k.source} aria-label={`Source code of ${k.name}`}>
              Source code
            </Out>
          )}
          {k.online && <span>Needs internet</span>}
          {k.ads && <span>Shows ads</span>}
          {k.extras && <span>Has paid extras</span>}
        </p>
      )}
    </li>
  );
}

function Group(props: { id: string; title: string; note: string; keyboards: readonly KeyboardEntry[]; script?: KeyboardScript }): JSX.Element {
  return (
    <section id={props.id} class="credit-section kb-section" aria-labelledby={`${props.id}-title`}>
      <div class="credit-intro">
        {props.script !== undefined && <Letter script={props.script} />}
        <h2 id={`${props.id}-title`}>{props.title}</h2>
        <p>{props.note}</p>
      </div>
      <ul class="kb-grid">
        {props.keyboards.map((k) => (
          <Keyboard key={k.id} keyboard={k} />
        ))}
      </ul>
    </section>
  );
}

export function KeyboardsPage(props: { data: Keyboards }): JSX.Element {
  const { checkedAt, scripts, keyboards, tools } = props.data;
  return (
    <Page
      current="/keyboards"
      foot={
        <>
          {" "}
          · Last updated <time dateTime={checkedAt}>{formatDay(checkedAt)}</time>
        </>
      }
    >
      <div class="credit-hero kb-hero">
        <h1>Keyboards for Nepal’s languages</h1>
        <p>
          {keyboards.length} ways to type on a phone, a computer or the web, all free to start. Each key below is the
          sound k in one of Nepal’s scripts. Press one to see its keyboards.
        </p>
        <nav class="keys" aria-label="Scripts">
          {scripts.map((s) => (
            <a key={s.id} class="key" href={`#${s.id}`}>
              <Letter script={s} />
              <span>{s.name}</span>
            </a>
          ))}
          <a class="key key-space" href="#many">
            <span>Many languages in one keyboard</span>
          </a>
          <a class="key key-space key-tools" href="#tools">
            <span>Fonts and converters</span>
          </a>
        </nav>
      </div>

      <fieldset class="device-filter">
        <legend>Show keyboards for</legend>
        <div class="device-options">
          {[["all", "All devices"] as const, ...DEVICES].map(([value, label]) => (
            <label key={value}>
              <input type="radio" name="device" id={`on-${value}`} value={value} defaultChecked={value === "all"} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {scripts.map((s) => (
        <Group
          key={s.id}
          id={s.id}
          title={s.name}
          note={s.speakers === null ? s.note : `${s.note} About ${about(s.speakers)} people speak the language as their mother tongue.`}
          script={s}
          keyboards={keyboards.filter((k) => k.script === s.id)}
        />
      ))}
      <Group
        id="many"
        title="Many languages"
        note="One install that covers several of Nepal’s languages."
        keyboards={keyboards.filter((k) => k.script === undefined)}
      />
      <Group
        id="tools"
        title="Fonts and converters"
        note="Not keyboards, but useful with one. They show text in another script, or turn it into one."
        keyboards={tools}
      />

      <script dangerouslySetInnerHTML={{ __html: BACK_TO_FIRST }} />
      <ScrollTop />
      <div class="credit-end kb-end">
        <div>
          <h2>Already on your device</h2>
          <p>
            iPhones come with{" "}
            <Out href="https://www.apple.com/ios/feature-availability/#quicktype-keyboard-language-support">
              Nepali and Maithili keyboards
            </Out>
            , and Windows with{" "}
            <Out href="https://learn.microsoft.com/en-us/globalization/windows-keyboard-layouts">a Nepali layout</Out>. Turn
            them on in the keyboard settings.
          </p>
        </div>
        <div>
          <h2>Before you install</h2>
          <p>
            A keyboard can see what you type, so read its privacy policy first. What is written here comes from each
            maker’s own page, checked on {formatDay(checkedAt)}. The pictures and icons belong to the makers.
          </p>
        </div>
        <div>
          <h2>Is a keyboard missing?</h2>
          <p>Send its link and it will be checked and added.</p>
          <Out class="pill pill-ink" href={`${REPO_URL}/issues/new`}>
            Suggest a keyboard
          </Out>
        </div>
      </div>
    </Page>
  );
}
